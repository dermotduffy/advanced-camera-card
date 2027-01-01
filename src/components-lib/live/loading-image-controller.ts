import type { ReactiveControllerHost } from 'lit';

import type { Camera } from '../../camera-manager/camera';
import type { PreservedFrameManager } from '../../card-controller/preserved-frame-manager';
import type { LiveConfig } from '../../config/schema/live';
import type { MediaLoadedInfoEventDetail } from '../../types';
import { onAbort } from '../../utils/abort-signal';

export interface LiveLoadingImageControllerOptions {
  camera?: Camera;
  targetID?: string;
  liveConfig?: LiveConfig;
  preservedFrameManager?: PreservedFrameManager;

  // Whether the card has reported the camera's media as unavailable.
  mediaFailed: boolean;
}

interface LiveLoadingImageControllerConfig {
  getOptions: () => LiveLoadingImageControllerOptions;
  isMediaLoaded: () => boolean;
  isStreamLive: () => boolean;
}

/**
 * Decides whether a live provider shows a temporary loading image (a snapshot
 * or preserved frame of its camera) while its real stream loads.
 */
export class LiveLoadingImageController {
  private _host: ReactiveControllerHost;
  private _config: LiveLoadingImageControllerConfig;

  // Aborts when the last-loaded image goes away.
  private _loadedImageSignal: AbortSignal | null = null;

  constructor(host: ReactiveControllerHost, config: LiveLoadingImageControllerConfig) {
    this._host = host;
    this._config = config;
  }

  public shouldShowImage(): boolean {
    const { camera, targetID, liveConfig, preservedFrameManager, mediaFailed } =
      this._config.getOptions();
    return (
      !!liveConfig?.show_image_during_load &&
      !mediaFailed &&
      !this._config.isMediaLoaded() &&
      this._config.isStreamLive() &&
      // A preserved frame of the camera can be shown even without its entity.
      (!!camera?.getConfig().camera_entity ||
        (!!targetID && !!preservedFrameManager?.has(targetID)))
    );
  }

  public isImageLoaded(): boolean {
    return !!this._loadedImageSignal;
  }

  public handleImageLoaded = (ev: CustomEvent<MediaLoadedInfoEventDetail>): void => {
    const { signal } = ev.detail;
    const wasLoaded = this.isImageLoaded();

    this._loadedImageSignal = signal;
    if (!wasLoaded) {
      this._host.requestUpdate();
    }

    onAbort(signal, () => {
      // The host may have loaded another image before this one went away.
      if (this._loadedImageSignal === signal) {
        this._loadedImageSignal = null;
        this._host.requestUpdate();
      }
    });
  };
}
