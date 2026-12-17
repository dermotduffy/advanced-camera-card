import type { ZoomSettingsObserved } from '../components-lib/zoom/types';
import type { MediaPlayerController, UnsubscribeCallback } from '../types';
import { onAbort } from '../utils/abort-signal';
import { getSecondsRemaining } from '../utils/date/duration';
import {
  sharedPreservedFrameStore,
  type PreservedFrame,
  type PreservedFrameCallback,
  type PreservedFrameKey,
  type PreservedFrameStore,
} from '../utils/preserved-frame-store';
import type { CardPreservedFrameAPI } from './types';

/**
 * Preserves the last frame of a camera's live media, so that frame can stand in
 * for the camera's image when the stream next loads.
 */
export class PreservedFrameManager {
  private _api: CardPreservedFrameAPI;
  private _store: PreservedFrameStore;

  // The preserved frame a player is showing for each camera ID.
  private _showingFrames = new Map<string, PreservedFrame>();

  constructor(api: CardPreservedFrameAPI, store?: PreservedFrameStore) {
    this._api = api;
    this._store = store ?? sharedPreservedFrameStore;
  }

  public get(cameraID: string): PreservedFrame | null {
    return this._store.get(this._getKey(cameraID), this._getMaxAgeSeconds(cameraID));
  }

  /**
   * The most recently preserved zoom and pan for the camera, even when their
   * frame is still being encoded.
   */
  public getZoom(cameraID: string): ZoomSettingsObserved | null {
    return this._store.getZoom(this._getKey(cameraID), this._getMaxAgeSeconds(cameraID));
  }

  public has(cameraID: string): boolean {
    return !!this.get(cameraID);
  }

  public getSecondsUntilExpired(cameraID: string, frame: PreservedFrame): number {
    return getSecondsRemaining(frame.date, this._getMaxAgeSeconds(cameraID));
  }

  /**
   * Preserve the player's current frame, with its zoom and pan, as the camera's
   * frame. Nothing is preserved unless the camera's `image` config sets
   * `preserve_frame_seconds`.
   */
  public async capture(
    cameraID: string,
    player: MediaPlayerController,
    zoom?: ZoomSettingsObserved | null,
  ): Promise<void> {
    const maxAgeSeconds = this._getMaxAgeSeconds(cameraID);
    if (maxAgeSeconds > 0) {
      await this._capture(this._getKey(cameraID), maxAgeSeconds, player, zoom);
    }
  }

  /**
   * Preserve the player's frame when `signal` aborts, with the zoom and pan that
   * `getZoomSettingsObserved` returns at that point.
   */
  public captureOnAbort(
    cameraID: string,
    player: MediaPlayerController,
    signal: AbortSignal,
    getZoomSettingsObserved?: () => ZoomSettingsObserved | null,
  ): void {
    const maxAgeSeconds = this._getMaxAgeSeconds(cameraID);
    if (maxAgeSeconds <= 0) {
      return;
    }

    const key = this._getKey(cameraID);
    onAbort(signal, () => {
      this._capture(key, maxAgeSeconds, player, getZoomSettingsObserved?.()).catch(
        () => {},
      );
    });
  }

  /**
   * Call `callback` whenever a new frame is preserved for the camera, including
   * by another card that shares this card's frames.
   */
  public subscribe(
    cameraID: string,
    callback: PreservedFrameCallback,
  ): UnsubscribeCallback {
    return this._store.subscribe(this._getKey(cameraID), callback);
  }

  /** Record that a player is showing `frame` for the camera until `signal`
   * aborts. */
  public setShowing(cameraID: string, frame: PreservedFrame, signal: AbortSignal): void {
    this._showingFrames.set(cameraID, frame);
    this._api.getCardElementManager().update();

    onAbort(signal, () => {
      this._showingFrames.delete(cameraID);
      this._api.getCardElementManager().update();
    });
  }

  /** The preserved frame a player is showing for the camera, if any. */
  public getShowingFrame(cameraID: string): PreservedFrame | null {
    return this._showingFrames.get(cameraID) ?? null;
  }

  // The camera's own setting applies to every stream for the camera (i.e.
  // including substreams).
  private _getMaxAgeSeconds(cameraID: string): number {
    return (
      this._api.getCameraManager().getStore().getCamera(cameraID)?.getConfig().image
        .preserve_frame_seconds ?? 0
    );
  }

  private async _capture(
    key: PreservedFrameKey,
    maxAgeSeconds: number,
    player: MediaPlayerController,
    zoom?: ZoomSettingsObserved | null,
  ): Promise<void> {
    // Keep the zoom of the previous frame when the card has not reported one.
    const pending = {
      date: new Date(),
      zoom: zoom ?? this._store.getZoom(key, maxAgeSeconds) ?? undefined,
    };
    this._store.setPendingFrame(key, pending);
    try {
      const url = await player.getFrameURL(true);
      if (url) {
        this._store.set(key, { url, ...pending });
      }
    } finally {
      this._store.clearPendingFrame(key, pending);
    }
  }

  private _getKey(cameraID: string): PreservedFrameKey {
    return {
      cardID: this._api.getConfigManager().getConfig()?.card_id,
      cameraID,
    };
  }
}
