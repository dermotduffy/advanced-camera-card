// Sets up the sandbox's Home Assistant for tests and development. The sandbox
// runs this on every start, so it skips whatever an earlier start set up.
//
// Node runs this file as it is, in a container that holds only this folder and
// may start before `yarn install`, so it can only import types from `src/` but
// not code or packages.

import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { constants } from 'node:http2';
import { join } from 'node:path';

import { MEDIA_DIRECTORY_PARKING_LOT } from './const.ts';
import { DASHBOARD_CONFIG, DASHBOARD_URL_PATH } from './dashboard.ts';

const HA_URL = 'http://home-assistant:8123';
const CLIENT_ID = `${HA_URL}/`;

// Home Assistant serves the mounted `dist/` folder at this path.
const CARD_RESOURCE_URL = '/local/advanced-camera-card/advanced-camera-card.js';

// The parking lot camera's clips and their thumbnails, e.g. `01-car.mp4` and
// `01-car.jpg`, and the local media directory Home Assistant shares with this
// container.
const CLIPS_DIRECTORY_PARKING_LOT = '/assets/parking-lot/clips';
const MEDIA = '/media';

// Parking lot clips are split evenly across this many days, ending "yesterday".
const COUNT_DAYS_PARKING_LOT = 2;

// Each day's clip starts at this hour...
const CLIP_FIRST_HOUR_PARKING_LOT = 9;

// ... and this far apart.
const CLIP_INTERVAL_MINUTES_PARKING_LOT = 30;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getString = (value: unknown, key: string): string => {
  const field = isRecord(value) ? value[key] : null;
  if (typeof field !== 'string') {
    throw new Error(`No "${key}" string in ${JSON.stringify(value)}`);
  }
  return field;
};

/**
 * Whether a list from Home Assistant has an item with all of `fields`.
 */
const hasItem = (list: unknown, fields: Record<string, unknown>): boolean =>
  Array.isArray(list) &&
  list.some(
    (item: unknown) =>
      isRecord(item) &&
      Object.entries(fields).every(([key, value]) => item[key] === value),
  );

const request = async (path: string, init: RequestInit = {}): Promise<unknown> => {
  const response = await fetch(`${HA_URL}${path}`, init);
  if (!response.ok) {
    throw new Error(`${path} failed: ${response.status} ${await response.text()}`);
  }
  return await response.json();
};

const post = async (
  path: string,
  body: Record<string, unknown>,
  accessToken?: string,
): Promise<unknown> =>
  await request(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify(body),
  });

/**
 * Return Home Assistant's onboarding steps, or `null` once onboarding is over.
 */
const getOnboardingSteps = async (): Promise<unknown> => {
  const response = await fetch(`${HA_URL}/api/onboarding`);
  return response.status === constants.HTTP_STATUS_NOT_FOUND
    ? null
    : await response.json();
};

/**
 * Log in as Home Assistant's only user, and return an access token. Home
 * Assistant needs no password from the sandbox's network.
 */
const getAccessToken = async (): Promise<string> => {
  const flow = await post('/auth/login_flow', {
    client_id: CLIENT_ID,
    handler: ['trusted_networks', null],
    redirect_uri: CLIENT_ID,
  });
  const tokens = await request('/auth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: getString(flow, 'result'),
      client_id: CLIENT_ID,
    }),
  });
  return getString(tokens, 'access_token');
};

/**
 * Complete a flow that has a single form: a config flow, which adds an
 * integration, or an options flow, which sets an integration's options. Choose
 * `menuOption` to reach the form of a flow that starts with a menu.
 */
const completeFlow = async (
  path: string,
  handler: string,
  input: Record<string, unknown>,
  accessToken: string,
  menuOption?: string,
): Promise<unknown> => {
  const start = await post(path, { handler }, accessToken);
  const flowPath = `${path}/${getString(start, 'flow_id')}`;
  if (menuOption && getString(start, 'type') === 'menu') {
    await post(flowPath, { next_step_id: menuOption }, accessToken);
  }

  const result = await post(flowPath, input, accessToken);
  if (getString(result, 'type') !== 'create_entry') {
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
  menuOption?: string,
): Promise<string> => {
  const result = await completeFlow(
    '/api/config/config_entries/flow',
    domain,
    input,
    accessToken,
    menuOption,
  );
  return getString(isRecord(result) ? result.result : null, 'entry_id');
};

/**
 * Send one command over Home Assistant's websocket API, and return its result.
 */
const callWebSocket = async (
  accessToken: string,
  command: Record<string, unknown>,
): Promise<unknown> => {
  const socket = new WebSocket(`${HA_URL.replace(/^http/, 'ws')}/api/websocket`);
  try {
    return await new Promise((resolve, reject) => {
      socket.addEventListener('error', () =>
        reject(new Error(`No websocket for ${JSON.stringify(command)}`)),
      );
      socket.addEventListener('message', (event) => {
        const message: unknown = JSON.parse(String(event.data));
        const type = isRecord(message) ? message.type : null;

        if (type === 'auth_required') {
          socket.send(JSON.stringify({ type: 'auth', access_token: accessToken }));
        } else if (type === 'auth_ok') {
          socket.send(JSON.stringify({ ...command, id: 1 }));
        } else if (isRecord(message) && type === 'result' && message.success === true) {
          resolve(message.result);
        } else {
          reject(
            new Error(`${JSON.stringify(command)} failed: ${JSON.stringify(message)}`),
          );
        }
      });
    });
  } finally {
    socket.close();
  }
};

const pad = (value: number): string => String(value).padStart(2, '0');

/**
 * Copy the parking lot camera's clips into Home Assistant's media directory, in
 * a folder for each of the days before today, each clip named after its start
 * time on that day.
 */
const copyAndDateParkingLotClipsToMediaDirectory = async (): Promise<void> => {
  const files = (await readdir(CLIPS_DIRECTORY_PARKING_LOT))
    .filter((file) => /\.(jpg|mp4)$/.test(file))
    .sort();
  const clips = [...new Set(files.map((file) => file.replace(/\.[^.]+$/, '')))];
  const clipsPerDay = Math.ceil(clips.length / COUNT_DAYS_PARKING_LOT);
  const directory = join(MEDIA, MEDIA_DIRECTORY_PARKING_LOT);

  // Remove older versions from prior runs (if any).
  await rm(directory, { recursive: true, force: true });

  const today = new Date();
  for (const [index, clip] of clips.entries()) {
    const start = new Date(today);
    start.setDate(
      today.getDate() - COUNT_DAYS_PARKING_LOT + Math.floor(index / clipsPerDay),
    );
    start.setHours(
      CLIP_FIRST_HOUR_PARKING_LOT,
      (index % clipsPerDay) * CLIP_INTERVAL_MINUTES_PARKING_LOT,
      0,
      0,
    );

    // e.g. `01-car` on 8 December at 09:00:00 local time becomes
    // `2026-12-08/09:00:00-car`, which the card reads as the browser's local time.
    const day = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    const time = `${pad(start.getHours())}:${pad(start.getMinutes())}:${pad(start.getSeconds())}`;
    const dayDirectory = join(directory, day);
    const label = clip.replace(/^\d+-/, '');
    const name = `${time}-${label}`;

    await mkdir(dayDirectory, { recursive: true });

    for (const file of files.filter((file) => file.startsWith(`${clip}.`))) {
      await copyFile(
        join(CLIPS_DIRECTORY_PARKING_LOT, file),
        join(dayDirectory, name + file.slice(clip.length)),
      );
    }
  }
};

const setUp = async (): Promise<void> => {
  await copyAndDateParkingLotClipsToMediaDirectory();

  const steps = await getOnboardingSteps();
  const isDone = (step: string): boolean =>
    steps === null || hasItem(steps, { step, done: true });

  if (!isDone('user')) {
    await post('/api/onboarding/users', {
      client_id: CLIENT_ID,
      name: 'Developer',
      username: 'developer',

      // Onboarding requires a password, but nothing uses it: Home Assistant
      // logs in anything on the sandbox's network without one.
      password: randomUUID(),
      language: 'en',
    });
  }

  const accessToken = await getAccessToken();

  if (!isDone('core_config')) {
    await post('/api/onboarding/core_config', {}, accessToken);
  }
  if (!isDone('analytics')) {
    // Home Assistant sends no analytics by default.
    await post('/api/onboarding/analytics', {}, accessToken);
  }
  if (!isDone('integration')) {
    await post(
      '/api/onboarding/integration',
      { client_id: CLIENT_ID, redirect_uri: CLIENT_ID },
      accessToken,
    );
  }

  const entries = await request('/api/config/config_entries/entry', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  // The Frigate integration depends on MQTT, so MQTT is added first.
  if (!hasItem(entries, { domain: 'mqtt' })) {
    await addIntegration(
      'mqtt',
      {
        broker: 'mqtt',
        port: 1883,

        // Disable client and broker certificates.
        other_settings: { set_client_cert: false, set_ca_cert: 'off' },
      },
      accessToken,

      // Home Assistant first shows a menu of ways to connect.
      'broker',
    );
  }
  if (!hasItem(entries, { domain: 'frigate' })) {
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
  }

  const resources = await callWebSocket(accessToken, { type: 'lovelace/resources' });
  if (!hasItem(resources, { url: CARD_RESOURCE_URL })) {
    await callWebSocket(accessToken, {
      type: 'lovelace/resources/create',
      res_type: 'module',
      url: CARD_RESOURCE_URL,
    });
  }

  // Skip an existing dashboard, so that changes made to it in Home Assistant
  // survive a restart.
  const dashboards = await callWebSocket(accessToken, {
    type: 'lovelace/dashboards/list',
  });
  if (!hasItem(dashboards, { url_path: DASHBOARD_URL_PATH })) {
    await callWebSocket(accessToken, {
      type: 'lovelace/dashboards/create',
      url_path: DASHBOARD_URL_PATH,
      mode: 'storage',
      title: 'Advanced Camera Card',
      require_admin: false,
      show_in_sidebar: true,
    });
    await callWebSocket(accessToken, {
      type: 'lovelace/config/save',
      url_path: DASHBOARD_URL_PATH,
      config: DASHBOARD_CONFIG,
    });
  }
};

setUp().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
