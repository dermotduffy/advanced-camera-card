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
  suppressLoadingImage: boolean;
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

  private _loadedImage: { camera?: Camera } | null = null;

  constructor(host: ReactiveControllerHost, config: LiveLoadingImageControllerConfig) {
    this._host = host;
    this._config = config;
  }

  public shouldShowImage(): boolean {
    const { camera, targetID, liveConfig, preservedFrameManager, suppressLoadingImage } =
      this._config.getOptions();
    return (
      !!liveConfig?.show_image_during_load &&
      !suppressLoadingImage &&
      !this._config.isMediaLoaded() &&
      this._config.isStreamLive() &&
      // A preserved frame of the camera can be shown even without its entity.
      (!!camera?.getConfig().camera_entity ||
        (!!targetID && !!preservedFrameManager?.has(targetID)))
    );
  }

  public isImageLoaded(): boolean {
    return (
      !!this._loadedImage &&
      this._loadedImage.camera === this._config.getOptions().camera
    );
  }

  public handleImageLoaded = (ev: CustomEvent<MediaLoadedInfoEventDetail>): void => {
    const wasLoaded = this.isImageLoaded();

    const loaded = { camera: this._config.getOptions().camera };
    this._loadedImage = loaded;

    if (!wasLoaded) {
      this._host.requestUpdate();
    }

    onAbort(ev.detail.signal, () => {
      // The host may have loaded another image before this one went away.
      if (this._loadedImage === loaded) {
        this._loadedImage = null;
        this._host.requestUpdate();
      }
    });
  };
}
