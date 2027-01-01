import type { ZodType } from 'zod';

import { localize } from '../localize/localize';
import { AdvancedCameraCardError, type Endpoint } from '../types';
import { createAbortSignalWithTimeout } from '../utils/abort-signal';
import { homeAssistantGetSignedURLIfNecessary } from './sign-path';
import type { HomeAssistant } from './types';

const decodeURLComponent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const encodeBasicAuth = (username: string, password: string): string => {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return `Basic ${btoa(binary)}`;
};

interface URLCredentials {
  url: string;
  authorization?: string;
}

/**
 * Extract credentials embedded in a URL into an HTTP Basic Authorization
 * header, since fetch() rejects URLs containing credentials. Returns the URL
 * unchanged if it cannot be parsed as an absolute URL or has no credentials.
 */
const stripURLCredentials = (url: string): URLCredentials => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url };
  }

  if (!parsed.username && !parsed.password) {
    return { url };
  }

  const username = decodeURLComponent(parsed.username);
  const password = decodeURLComponent(parsed.password);
  parsed.username = '';
  parsed.password = '';

  return {
    url: parsed.toString(),
    authorization: encodeBasicAuth(username, password),
  };
};

/**
 * Fetch a JSON response from a signed or unsigned endpoint and validate it
 * against a Zod schema.
 * May throw.
 *
 * @param hass Home Assistant instance.
 * @param endpoint The endpoint to fetch from (string or Endpoint object).
 * @param schema The Zod schema to validate the response against.
 * @returns The parsed data or throws if fetch/validation fails.
 */
export const homeAssistantSignAndFetch = async <T>(
  hass: HomeAssistant,
  endpoint: Endpoint,
  schema: ZodType<T>,
  options?: {
    timeoutSeconds?: number;
  },
): Promise<T> => {
  // Keep any embedded credentials out of error messages and logged contexts.
  const sanitizedEndpoint: Endpoint = {
    ...endpoint,
    endpoint: stripURLCredentials(endpoint.endpoint).url,
  };

  let url: string | null;
  try {
    url = await homeAssistantGetSignedURLIfNecessary(hass, endpoint);
  } catch (error) {
    throw new AdvancedCameraCardError(localize('error.failed_sign'), {
      endpoint: sanitizedEndpoint,
      error,
    });
  }

  if (!url) {
    throw new AdvancedCameraCardError(localize('error.failed_sign'), {
      endpoint: sanitizedEndpoint,
    });
  }

  const { url: fetchURL, authorization } = stripURLCredentials(url);

  const signal = options?.timeoutSeconds
    ? createAbortSignalWithTimeout(options.timeoutSeconds)
    : null;

  let response: Response;
  try {
    response = await fetch(fetchURL, {
      ...(signal && { signal }),
      ...(authorization && { headers: { Authorization: authorization } }),
    });
  } catch (error) {
    throw new AdvancedCameraCardError(`${localize('error.failed_fetch')}: ${fetchURL}`, {
      endpoint: sanitizedEndpoint,
      error,
    });
  }

  if (!response.ok) {
    throw new AdvancedCameraCardError(localize('error.failed_response'), {
      endpoint: sanitizedEndpoint,
      response,
    });
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch (error) {
    throw new AdvancedCameraCardError(localize('error.invalid_response'), {
      endpoint: sanitizedEndpoint,
      response,
      error,
    });
  }

  const parsed = schema.safeParse(data);

  if (!parsed.success) {
    throw new AdvancedCameraCardError(localize('error.invalid_response'), {
      endpoint: sanitizedEndpoint,
      data,
      error: parsed.error,
    });
  }

  return parsed.data;
};
