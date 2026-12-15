import { fireAdvancedCameraCardEvent } from '../../../utils/fire-advanced-camera-card-event';

export interface LiveStreamChange {
  // Whether the stream being replaced was muted.
  muted: boolean;
}

// Dispatched when a live provider is about to replace the stream it plays with
// another stream of the same camera (e.g. a substream).
export const dispatchLiveStreamChangeEvent = (
  element: EventTarget,
  change: LiveStreamChange,
): void => {
  fireAdvancedCameraCardEvent<LiveStreamChange>(element, 'live:stream-change', change);
};

declare global {
  interface HTMLElementEventMap {
    'advanced-camera-card:live:stream-change': CustomEvent<LiveStreamChange>;
  }
}
