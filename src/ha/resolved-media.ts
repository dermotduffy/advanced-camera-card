import { errorToConsole } from '../utils/basic';
import { resolvedMediaSchema, type HomeAssistant, type ResolvedMedia } from './types';
import { homeAssistantWSRequest } from './ws-request';

/**
 * Resolve a given media source item. Callers should not cache the result: a
 * resolved URL can stop working at any time (e.g. its signature expires, or the
 * media source revokes it).
 * @param hass The Home Assistant object.
 * @param mediaContentID The media content ID.
 * @returns The resolved media or `null`.
 */
export const resolveMedia = async (
  hass: HomeAssistant,
  mediaContentID: string,
): Promise<ResolvedMedia | null> => {
  const request = {
    type: 'media_source/resolve_media',
    media_content_id: mediaContentID,
  };
  try {
    return await homeAssistantWSRequest(hass, resolvedMediaSchema, request);
  } catch (e) {
    errorToConsole(e);
    return null;
  }
};
