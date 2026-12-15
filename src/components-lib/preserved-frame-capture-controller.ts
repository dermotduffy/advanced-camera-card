import type { ReactiveController, ReactiveControllerHost } from 'lit';

import type { PreservedFrameManager } from '../card-controller/preserved-frame-manager';
import type {
  MediaLoadedInfo,
  MediaLoadedInfoEventDetail,
  UnsubscribeCallback,
} from '../types';
import {
  sharedDocumentVisibility,
  type DocumentVisibility,
} from '../utils/document-visibility';
import type { ZoomSettingsObserved } from './zoom/types';

interface PreservedFrameCaptureControllerOptions {
  getManager: () => PreservedFrameManager | null;
  getMediaLoadedInfo: () => MediaLoadedInfo | null;

  // The zoom and pan the media is shown at, preserved with its frame.
  getZoom?: () => ZoomSettingsObserved | null;

  documentVisibility?: DocumentVisibility;
}

/**
 * Preserves the last frame of the media that is about to be hidden/unloaded.
 */
export class PreservedFrameCaptureController implements ReactiveController {
  private _options: PreservedFrameCaptureControllerOptions;
  private _documentVisibility: DocumentVisibility;

  private _unsubscribeDocumentVisibility: UnsubscribeCallback | null = null;

  constructor(
    host: ReactiveControllerHost & HTMLElement,
    options: PreservedFrameCaptureControllerOptions,
  ) {
    this._options = options;
    this._documentVisibility = options.documentVisibility ?? sharedDocumentVisibility;

    host.addEventListener('advanced-camera-card:media:loaded', this._handleMediaLoaded);
    host.addController(this);
  }

  public hostConnected(): void {
    this._unsubscribeDocumentVisibility = this._documentVisibility.subscribe(
      (visible) => {
        if (!visible) {
          this._capture(this._options.getMediaLoadedInfo());
        }
      },
    );
  }

  public hostDisconnected(): void {
    this._unsubscribeDocumentVisibility?.();
    this._unsubscribeDocumentVisibility = null;
  }

  private _handleMediaLoaded = (ev: CustomEvent<MediaLoadedInfoEventDetail>): void => {
    const { info, signal } = ev.detail;
    if (info.targetID && info.mediaPlayerController) {
      this._options
        .getManager()
        ?.captureOnAbort(
          info.targetID,
          info.mediaPlayerController,
          signal,
          this._options.getZoom,
        );
    }
  };

  private _capture(info: MediaLoadedInfo | null): void {
    const manager = this._options.getManager();
    if (!manager || !info?.targetID || !info.mediaPlayerController) {
      return;
    }

    manager
      .capture(
        info.targetID,
        info.mediaPlayerController,
        this._options.getZoom?.() ?? null,
      )
      .catch(() => {});
  }
}
