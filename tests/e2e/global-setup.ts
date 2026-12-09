import { constants } from 'node:http2';

import { addMinutes } from 'date-fns';
import { z } from 'zod';

import { sleep } from '../../src/utils/sleep';

const HA_URL = 'http://localhost:8123';
const CLIENT_ID = `${HA_URL}/`;

// Home Assistant refuses connections until it has booted.
const BOOT_TIMEOUT_MINUTES = 5;
const BOOT_POLL_INTERVAL_SECONDS = 1;

const onboardingStepsSchema = z.array(
  z.object({
    step: z.string(),
    done: z.boolean(),
  }),
);
type OnboardingSteps = z.infer<typeof onboardingStepsSchema>;

/**
 * Wait for Home Assistant to boot, then return its onboarding steps, or `null`
 * once onboarding is over.
 */
const waitForOnboardingSteps = async (): Promise<OnboardingSteps | null> => {
  const deadline = addMinutes(new Date(), BOOT_TIMEOUT_MINUTES);

  while (new Date() < deadline) {
    let response: Response | null = null;
    try {
      response = await fetch(`${HA_URL}/api/onboarding`);
    } catch {
      // Home Assistant is not listening yet.
    }

    if (response?.status === constants.HTTP_STATUS_NOT_FOUND) {
      return null;
    }
    if (response?.ok) {
      return onboardingStepsSchema.parse(await response.json());
    }

    // Home Assistant offers nothing to wait on while it boots, so poll.
    await sleep(BOOT_POLL_INTERVAL_SECONDS);
  }

  throw new Error(
    `Home Assistant did not answer at ${HA_URL} within ${BOOT_TIMEOUT_MINUTES} minutes`,
  );
};

const post = async (
  path: string,
  body: Record<string, unknown>,
  accessToken?: string,
): Promise<unknown> => {
  const response = await fetch(`${HA_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`POST ${path} failed: ${response.status} ${await response.text()}`);
  }
  return await response.json();
};

const getAccessToken = async (authCode: string): Promise<string> => {
  const response = await fetch(`${HA_URL}/auth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: authCode,
      client_id: CLIENT_ID,
    }),
  });
  if (!response.ok) {
    throw new Error(
      `Token exchange failed: ${response.status} ${await response.text()}`,
    );
  }
  const { access_token: accessToken } = z
    .object({ access_token: z.string() })
    .parse(await response.json());
  return accessToken;
};

const flowResultSchema = z.object({
  flow_id: z.string(),
  type: z.string(),
});

/**
 * Complete a flow that has a single form: a config flow, which adds an
 * integration, or an options flow, which sets an integration's options.
 */
const completeFlow = async (
  path: string,
  handler: string,
  input: Record<string, unknown>,
  accessToken: string,
): Promise<unknown> => {
  const form = flowResultSchema.parse(await post(path, { handler }, accessToken));
  const result = await post(`${path}/${form.flow_id}`, input, accessToken);
  if (flowResultSchema.parse(result).type !== 'create_entry') {
    throw new Error(`Flow for ${handler} failed: ${JSON.stringify(result)}`);
  }
  return result;
};

/**
 * Add an integration through its config flow, and return its config entry ID.
 */
const addIntegration = async (
  domain: string,
  input: Record<string, unknown>,
  accessToken: string,
): Promise<string> => {
  const result = await completeFlow(
    '/api/config/config_entries/flow',
    domain,
    input,
    accessToken,
  );
  return z.object({ result: z.object({ entry_id: z.string() }) }).parse(result).result
    .entry_id;
};

/**
 * Onboard Home Assistant on the stack's first start, and add the integrations
 * for the stack's other services.
 */
export default async (): Promise<void> => {
  const steps = await waitForOnboardingSteps();
  if (!steps || steps.every((step) => step.done)) {
    return;
  }

  // An earlier run stopped after creating the user, and the steps left need
  // that user's password, which the prior run did not keep.
  if (steps.find((step) => step.step === 'user')?.done) {
    throw new Error(
      'Home Assistant is partly onboarded. Run `yarn test:e2e:down` and try again.',
    );
  }

  const { auth_code: authCode } = z.object({ auth_code: z.string() }).parse(
    await post('/api/onboarding/users', {
      client_id: CLIENT_ID,
      name: 'Test',
      username: 'test',

      // Onboarding requires a password, but nothing uses it: Home Assistant
      // logs the test browser in because it is on a trusted network.
      password: crypto.randomUUID(),
      language: 'en',
    }),
  );
  const accessToken = await getAccessToken(authCode);

  await post('/api/onboarding/core_config', {}, accessToken);

  // Home Assistant sends no analytics by default.
  await post('/api/onboarding/analytics', {}, accessToken);
  await post(
    '/api/onboarding/integration',
    { client_id: CLIENT_ID, redirect_uri: CLIENT_ID },
    accessToken,
  );

  // The Frigate integration depends on MQTT, so MQTT is added first.
  await addIntegration(
    'mqtt',
    {
      broker: 'mqtt',
      port: 1883,

      // Disable client and broker certificates.
      other_settings: { set_client_cert: false, set_ca_cert: 'off' },
    },
    accessToken,
  );
  const frigateEntryID = await addIntegration(
    'frigate',
    { url: 'http://frigate:5000' },
    accessToken,
  );

  // Configure Frigate to use its own go2rtc for WebRTC until
  // https://github.com/home-assistant/core/pull/197236 is merged.
  await completeFlow(
    '/api/config/config_entries/options/flow',
    frigateEntryID,
    { enable_webrtc: true },
    accessToken,
  );
};
