import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveMedia } from '../../src/ha/resolved-media';
import { resolvedMediaSchema, type ResolvedMedia } from '../../src/ha/types';
import { homeAssistantWSRequest } from '../../src/ha/ws-request';
import { errorToConsole } from '../../src/utils/basic';
import type * as UtilsBasic from '../../src/utils/basic';
import { createHASS } from '../test-utils';

vi.mock('../../src/ha/ws-request', () => ({
  homeAssistantWSRequest: vi.fn(),
}));
vi.mock('../../src/utils/basic', async (importOriginal) => ({
  ...(await importOriginal<typeof UtilsBasic>()),
  errorToConsole: vi.fn(),
}));

describe('resolveMedia', () => {
  const mediaContentID = 'media-123';
  const resolvedMedia: ResolvedMedia = {
    mime_type: 'video/mp4',
    url: 'http://media',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should resolve the media with Home Assistant', async () => {
    vi.mocked(homeAssistantWSRequest).mockResolvedValueOnce(resolvedMedia);

    const hass = createHASS();
    const result = await resolveMedia(hass, mediaContentID);

    expect(homeAssistantWSRequest).toHaveBeenCalledWith(
      hass,
      resolvedMediaSchema,
      expect.objectContaining({
        type: 'media_source/resolve_media',
        media_content_id: mediaContentID,
      }),
    );
    expect(result).toEqual(resolvedMedia);
  });

  it('should ask Home Assistant again when the same media is resolved again', async () => {
    const freshResolvedMedia: ResolvedMedia = {
      mime_type: 'video/mp4',
      url: 'http://fresh-media',
    };
    vi.mocked(homeAssistantWSRequest)
      .mockResolvedValueOnce(resolvedMedia)
      .mockResolvedValueOnce(freshResolvedMedia);

    const hass = createHASS();
    expect(await resolveMedia(hass, mediaContentID)).toBe(resolvedMedia);
    expect(await resolveMedia(hass, mediaContentID)).toBe(freshResolvedMedia);
    expect(homeAssistantWSRequest).toHaveBeenCalledTimes(2);
  });

  it('should return null and log the error when the request fails', async () => {
    const error = new Error('fail');
    vi.mocked(homeAssistantWSRequest).mockRejectedValueOnce(error);

    expect(await resolveMedia(createHASS(), mediaContentID)).toBeNull();
    expect(errorToConsole).toHaveBeenCalledWith(error);
  });
});
