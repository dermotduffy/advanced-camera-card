import type { UnsubscribeCallback } from '../types.js';
import { sharedDocumentVisibility } from '../utils/document-visibility.js';

/**
 * Call a Home Assistant player's visibility handler when `DocumentVisibility`
 * reports a change, in place of the player's own `visibilitychange` listener.
 *
 * In the companion apps, the handler stops the stream when the page is hidden
 * and starts a new one when the page is shown. See:
 * https://github.com/home-assistant/frontend/pull/55887
 *
 * Android WebView hides the page for a moment as it enters fullscreen.
 * `DocumentVisibility` counts the page as visible for that moment, so the
 * stream keeps playing.
 *
 * Call after the player's own `connectedCallback`, which adds the listener that
 * this removes.
 */
export const subscribeToDocumentVisibility = (
  handler?: () => void,
): UnsubscribeCallback | null => {
  if (!handler) {
    return null;
  }
  document.removeEventListener('visibilitychange', handler);
  return sharedDocumentVisibility.subscribe(() => handler());
};
