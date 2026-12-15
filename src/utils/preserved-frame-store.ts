import { isEqual } from 'lodash-es';

import { LRUCache } from '../cache/lru';
import type { ZoomSettingsObserved } from '../components-lib/zoom/types';
import type { AdvancedCameraCardConfig } from '../config/schema/types';
import type { DataURL, UnsubscribeCallback } from '../types';

export interface PreservedFrame {
  url: DataURL;
  date: Date;

  // The zoom and pan the frame was shown at, if known.
  zoom?: ZoomSettingsObserved | null;
}

export interface PreservedFrameKey {
  // Cards without a `card_id` share frames for the same camera ID.
  cardID?: AdvancedCameraCardConfig['card_id'];
  cameraID: string;
}

// The zoom of a frame whose encoding has not finished yet.
interface PendingZoom {
  zoom: ZoomSettingsObserved | null;
  date: Date;
}

// A stored frame and the number of the capture its zoom comes from.
interface StoredFrame {
  frame: PreservedFrame;
  capture: number;
}

export type PreservedFrameCallback = () => void;

// Arbitrary cap on how many frames to store. The LRU cache may hold up to twice
// this, so 16 frames at 4K is roughly 16-32MB (each a 1-2 MB `data:` URL).
const PRESERVED_FRAME_STORE_CAPACITY = 8;

/**
 * An in-memory store of the most recent frame for each card and camera. Frames
 * are lost when the page is closed or reloaded, and once the store is full, the
 * frames read or stored least recently are dropped first.
 */
export class PreservedFrameStore {
  private _frames = new LRUCache<string, StoredFrame>(PRESERVED_FRAME_STORE_CAPACITY);

  // The zooms of the captures still being encoded for each key, by capture
  // number. Captures are numbered in the order they start, so a later capture
  // has a higher number even when both start in the same millisecond. Not an
  // LRU cache: when many cameras unload at once, one would drop the zooms of
  // captures still in flight. Each capture removes its own entry as it ends
  // (`endCapture`), so this holds only the captures in flight.
  private _pendingZooms = new Map<string, Map<number, PendingZoom>>();
  private _lastCapture = 0;
  private _callbacks = new Map<string, Set<PreservedFrameCallback>>();

  public get(key: PreservedFrameKey, maxAgeSeconds: number): PreservedFrame | null {
    const frame = this._frames.get(this._encodeKey(key))?.frame;
    return frame && this.getSecondsUntilExpired(frame, maxAgeSeconds) > 0 ? frame : null;
  }

  /**
   * The zoom of the newest capture for `key`, stored or still being encoded: a
   * card that Home Assistant builds anew when the old one unloads starts before
   * the old card's frame is encoded (measured: 1-5 s in an emulator).
   */
  public getZoom(
    key: PreservedFrameKey,
    maxAgeSeconds: number,
  ): ZoomSettingsObserved | null {
    const encodedKey = this._encodeKey(key);
    let newest: { capture: number; zoom: ZoomSettingsObserved | null } | null = null;

    const stored = this._frames.get(encodedKey);
    if (stored) {
      // The zoom expires with its frame, and a capture older than the stored
      // one never wins, even once the stored frame has expired.
      newest = {
        capture: stored.capture,
        zoom: this.get(key, maxAgeSeconds) ? stored.frame.zoom ?? null : null,
      };
    }
    for (const [capture, pending] of this._pendingZooms.get(encodedKey) ?? []) {
      if (
        (!newest || capture > newest.capture) &&
        this.getSecondsUntilExpired(pending, maxAgeSeconds) > 0
      ) {
        newest = { capture, zoom: pending.zoom };
      }
    }
    return newest?.zoom ?? null;
  }

  public getSecondsUntilExpired(frame: { date: Date }, maxAgeSeconds: number): number {
    return maxAgeSeconds - (new Date().getTime() - frame.date.getTime()) / 1000;
  }

  /**
   * Start a capture of a frame shown at `zoom`, and report that zoom until the
   * capture ends (`endCapture`). Returns the capture's number, for `set` and
   * `endCapture`.
   *
   * shortcut: a card built while the encoding later fails keeps this zoom
   * without a frame; upgrade if that shows up in practice.
   */
  public startCapture(
    key: PreservedFrameKey,
    zoom: ZoomSettingsObserved | null,
    date: Date,
  ): number {
    const capture = ++this._lastCapture;
    const encodedKey = this._encodeKey(key);
    const pending = this._pendingZooms.get(encodedKey) ?? new Map();
    pending.set(capture, { zoom, date });
    this._pendingZooms.set(encodedKey, pending);
    return capture;
  }

  /** End a capture: its zoom is reported only with its frame, if stored. */
  public endCapture(key: PreservedFrameKey, capture: number): void {
    const encodedKey = this._encodeKey(key);
    const pending = this._pendingZooms.get(encodedKey);
    pending?.delete(capture);
    if (pending?.size === 0) {
      this._pendingZooms.delete(encodedKey);
    }
  }

  /**
   * Store `frame` for `key`, from `capture` (see `startCapture`). A frame stored
   * without a capture counts as the newest capture.
   */
  public set(
    key: PreservedFrameKey,
    frame: PreservedFrame,
    capture = ++this._lastCapture,
  ): void {
    const encodedKey = this._encodeKey(key);
    const stored = this._frames.get(encodedKey);

    // A frame never replaces a newer one, e.g. when its encoding finishes after
    // that of a frame captured later.
    //
    // shortcut: after the clock steps back, the date check refuses the newest
    // capture's frame and so drops its zoom, upgrade to the capture number alone
    // if clock changes turn out to matter.
    if (stored && (stored.frame.date > frame.date || stored.capture > capture)) {
      return;
    }

    if (stored?.frame.url !== frame.url) {
      this._frames.set(encodedKey, { frame, capture });
      this._callbacks.get(encodedKey)?.forEach((callback) => callback());
    } else {
      // The same picture keeps its date, so it expires as before, but takes the
      // zoom of the newer capture (e.g. a still image zoomed in).
      this._frames.set(encodedKey, {
        frame: isEqual(stored.frame.zoom, frame.zoom)
          ? stored.frame
          : { ...stored.frame, zoom: frame.zoom },
        capture,
      });
    }
  }

  /** Call `callback` whenever a new frame is stored for `key`. */
  public subscribe(
    key: PreservedFrameKey,
    callback: PreservedFrameCallback,
  ): UnsubscribeCallback {
    const encodedKey = this._encodeKey(key);
    const callbacks = this._callbacks.get(encodedKey) ?? new Set();
    callbacks.add(callback);
    this._callbacks.set(encodedKey, callbacks);
    return () => {
      callbacks.delete(callback);
    };
  }

  private _encodeKey(key: PreservedFrameKey): string {
    return JSON.stringify([key.cardID, key.cameraID]);
  }
}

// Shared by every card on the page, since Home Assistant may rebuild a card
// (e.g. on a return to its dashboard) and the rebuilt card must be able to find
// its frames.
export const sharedPreservedFrameStore = new PreservedFrameStore();
