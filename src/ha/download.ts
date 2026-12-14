import type { Endpoint } from '../types';
import { canonicalizeHAURL } from './canonical-url';
import { resolveMedia } from './resolved-media';
import type { HomeAssistant } from './types';

export const getMediaDownloadPath = async (
  hass: HomeAssistant,
  contentID?: string | null,
): Promise<Endpoint | null> => {
  if (!contentID) {
    return null;
  }
  const resolvedMedia = await resolveMedia(hass, contentID);
  return resolvedMedia ? { endpoint: canonicalizeHAURL(hass, resolvedMedia.url) } : null;
};
