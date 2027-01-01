import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { homeAssistantSignAndFetch } from '../../src/ha/fetch';
import { homeAssistantGetSignedURLIfNecessary } from '../../src/ha/sign-path';
import type { AdvancedCameraCardError, Endpoint } from '../../src/types';
import { createHASS } from '../test-utils';

vi.mock('../../src/ha/sign-path');

// @vitest-environment jsdom
describe('homeAssistantSignAndFetch', () => {
  const response = {
    val: 10,
  };
  const schema = z.object({
    val: z.number(),
  });
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('should return parsed data on successful call with endpoint', async () => {
    const endpoint: Endpoint = { endpoint: 'http://example.com' };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://example.com',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    const hass = createHASS();
    expect(await homeAssistantSignAndFetch(hass, endpoint, schema)).toEqual(response);
    expect(homeAssistantGetSignedURLIfNecessary).toHaveBeenCalledWith(hass, endpoint);
    expect(fetchMock).toHaveBeenCalledWith('http://example.com', {});
  });

  it('should pass timeout signal when timeoutSeconds is provided', async () => {
    const endpoint: Endpoint = { endpoint: 'http://example.com' };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://example.com',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    expect(
      await homeAssistantSignAndFetch(createHASS(), endpoint, schema, {
        timeoutSeconds: 5,
      }),
    ).toEqual(response);
    expect(fetchMock).toHaveBeenCalledWith('http://example.com', {
      signal: expect.any(AbortSignal),
    });
  });

  it('should use basic auth for credentials embedded in the URL', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://user:pass@example.com/api/streams?src=cam',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    const endpoint: Endpoint = {
      endpoint: 'http://user:pass@example.com/api/streams?src=cam',
    };
    expect(await homeAssistantSignAndFetch(createHASS(), endpoint, schema)).toEqual(
      response,
    );
    expect(fetchMock).toHaveBeenCalledWith('http://example.com/api/streams?src=cam', {
      headers: {
        Authorization: 'Basic dXNlcjpwYXNz',
      },
    });
  });

  it('should use basic auth for a password without a username', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://:pass@example.com/api/streams',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    await homeAssistantSignAndFetch(
      createHASS(),
      { endpoint: 'http://:pass@example.com/api/streams' },
      schema,
    );
    expect(fetchMock).toHaveBeenCalledWith('http://example.com/api/streams', {
      headers: {
        Authorization: 'Basic OnBhc3M=',
      },
    });
  });

  it('should decode and UTF-8 encode credentials embedded in the URL', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://us%C3%A9r:p%40ss@example.com/api/streams',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    await homeAssistantSignAndFetch(
      createHASS(),
      { endpoint: 'http://us%C3%A9r:p%40ss@example.com/api/streams' },
      schema,
      { timeoutSeconds: 5 },
    );
    expect(fetchMock).toHaveBeenCalledWith('http://example.com/api/streams', {
      signal: expect.any(AbortSignal),
      headers: {
        Authorization: 'Basic dXPDqXI6cEBzcw==',
      },
    });
  });

  it('should leave malformed percent-encoded credentials as-is', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://user%zz:pass@example.com/api/streams',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    await homeAssistantSignAndFetch(
      createHASS(),
      { endpoint: 'http://user%zz:pass@example.com/api/streams' },
      schema,
    );
    expect(fetchMock).toHaveBeenCalledWith('http://example.com/api/streams', {
      headers: {
        Authorization: 'Basic dXNlciV6ejpwYXNz',
      },
    });
  });

  it('should fetch relative endpoints unchanged', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      '/api/streams?src=cam',
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    await homeAssistantSignAndFetch(
      createHASS(),
      { endpoint: '/api/streams?src=cam' },
      schema,
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/streams?src=cam', {});
  });

  it('should sign path if requested', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue('http://signed');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });

    const endpoint: Endpoint = {
      endpoint: 'http://example.com',
      sign: true,
    };
    const hass = createHASS();
    expect(await homeAssistantSignAndFetch(hass, endpoint, schema)).toEqual(response);
    expect(homeAssistantGetSignedURLIfNecessary).toHaveBeenCalledWith(hass, endpoint);
    expect(fetchMock).toHaveBeenCalledWith('http://signed', {});
  });

  it('should throw on sign failure', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockRejectedValueOnce(
      new Error('Sign failed'),
    );

    const endpoint: Endpoint = {
      endpoint: 'http://example.com',
      sign: true,
    };
    await expect(
      homeAssistantSignAndFetch(createHASS(), endpoint, schema),
    ).rejects.toThrow(/Could not sign Home Assistant URL/);
  });

  it('should throw if sign endpoint returns null', async () => {
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(null);

    const endpoint: Endpoint = {
      endpoint: 'http://example.com',
      sign: true,
    };
    await expect(
      homeAssistantSignAndFetch(createHASS(), endpoint, schema),
    ).rejects.toThrow(/Could not sign Home Assistant URL/);
  });

  it('should throw on fetch failure', async () => {
    const endpoint: Endpoint = { endpoint: 'http://example.com' };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://example.com',
    );
    fetchMock.mockRejectedValueOnce(new Error('Fetch failed'));

    try {
      await homeAssistantSignAndFetch(createHASS(), endpoint, schema);
      expect.fail('Should have thrown');
    } catch (e) {
      const error = e as AdvancedCameraCardError;
      expect(error.message).toMatch(/Could not fetch URL/);
      expect(error.context).toEqual({
        endpoint,
        error: expect.any(Error),
      });
      const context = error.context as { error: Error };
      expect(context.error.message).toBe('Fetch failed');
    }
  });

  it('should redact credentials from fetch failure errors', async () => {
    const endpoint: Endpoint = {
      endpoint: 'http://user:pass@example.com/api/streams?src=cam',
    };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://user:pass@example.com/api/streams?src=cam',
    );
    fetchMock.mockRejectedValueOnce(new Error('Fetch failed'));

    try {
      await homeAssistantSignAndFetch(createHASS(), endpoint, schema);
      expect.fail('Should have thrown');
    } catch (e) {
      const error = e as AdvancedCameraCardError;
      expect(error.message).toBe(
        'Could not fetch URL: http://example.com/api/streams?src=cam',
      );
      expect(error.context).toEqual({
        endpoint: { endpoint: 'http://example.com/api/streams?src=cam' },
        error: expect.any(Error),
      });
    }
  });

  it('should throw on non-ok response', async () => {
    const endpoint: Endpoint = { endpoint: 'http://example.com' };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://example.com',
    );
    const response = {
      ok: false,
      status: 404,
      statusText: 'Not Found',
    } as Response;
    fetchMock.mockResolvedValueOnce(response);

    try {
      await homeAssistantSignAndFetch(createHASS(), endpoint, schema);
      expect.fail('Should have thrown');
    } catch (e) {
      expect((e as AdvancedCameraCardError).message).toMatch(
        /Failed to receive response/,
      );
      expect((e as AdvancedCameraCardError).context).toEqual({
        endpoint,
        response,
      });
    }
  });

  it('should throw on JSON parse failure', async () => {
    const endpoint: Endpoint = { endpoint: 'http://example.com' };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://example.com',
    );
    const response = {
      ok: true,
      json: async () => {
        throw new Error('JSON error');
      },
    } as unknown as Response;
    fetchMock.mockResolvedValueOnce(response);

    try {
      await homeAssistantSignAndFetch(createHASS(), endpoint, schema);
      expect.fail('Should have thrown');
    } catch (e) {
      const error = e as AdvancedCameraCardError;
      expect(error.message).toMatch(/Received invalid response/);
      expect(error.context).toEqual({
        endpoint,
        response,
        error: expect.any(Error),
      });
      const context = error.context as { error: Error };
      expect(context.error.message).toBe('JSON error');
    }
  });

  it('should throw on schema validation failure', async () => {
    const endpoint: Endpoint = { endpoint: 'http://example.com' };
    vi.mocked(homeAssistantGetSignedURLIfNecessary).mockResolvedValue(
      'http://example.com',
    );
    const data = { val: 'string' };
    const response = {
      ok: true,
      json: async () => data,
    } as unknown as Response;
    fetchMock.mockResolvedValueOnce(response);

    try {
      await homeAssistantSignAndFetch(createHASS(), endpoint, schema);
      expect.fail('Should have thrown');
    } catch (e) {
      expect((e as AdvancedCameraCardError).message).toMatch(
        /Received invalid response/,
      );
      expect((e as AdvancedCameraCardError).context).toMatchObject({
        endpoint,
        data,
        error: expect.any(z.ZodError),
      });
    }
  });
});
