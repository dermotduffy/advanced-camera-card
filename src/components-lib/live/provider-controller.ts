import type { ReactiveController, ReactiveControllerHost } from 'lit';

import type { Camera } from '../../camera-manager/camera';
import type { CameraLifecycleState } from '../../camera-manager/lifecycle';
import type { StateWatcherSubscriptionInterface } from '../../card-controller/hass/state-watcher';
import { MEDIA_UNAVAILABLE_REASONS } from '../../card-controller/issues/issues/media-unavailable';
import type { Notification } from '../../config/schema/actions/types';
import type { ResolvedLiveProvider } from '../../config/schema/cameras';
import type { LiveConfig } from '../../config/schema/live';
import type { HomeAssistant } from '../../ha/types';
import { localize } from '../../localize/localize';
import type { MediaLoadedInfoEventDetail } from '../../types';
import { isValidAspectRatio } from '../../utils/basic';
import { getResolvedLiveProvider } from '../../utils/live-provider';
import { LazyLoadController } from '../lazy-load-controller';
import { MediaLoadWatchdogController } from '../media-load-watchdog-controller';
import { MediaLoadedInfoSinkController } from '../media-loaded-info-sink-controller';
import { createMediaNotification } from '../notification/media';
import { PreservedFrameCaptureController } from '../preserved-frame-capture-controller';
import type { ZoomSettingsObserved } from '../zoom/types';
import { isAudioIntendedOnLoad } from './audio-intent';
import { getLifecycleNotification } from './lifecycle-notification';
import { StreamLivenessController } from './liveness/stream-liveness-controller';
import {
  LiveLoadingImageController,
  type LiveLoadingImageControllerOptions,
} from './loading-image-controller';
import { LiveSubstreamTransitionController } from './substream-transition-controller';

export interface LiveProviderControllerOptions
  extends LiveLoadingImageControllerOptions {
  hass?: HomeAssistant;
  cameraLifecycleState?: CameraLifecycleState;
  stateWatcher?: StateWatcherSubscriptionInterface;
  cameraTitle?: string;
  zoomSettingsObserved?: ZoomSettingsObserved;
  zoomEnabled: boolean;
  forceSelected: boolean;
  locked?: boolean;
}

export type LiveProviderLoadingIndicator =
  // Icon in the corner of the frame.
  | { type: 'icon'; hasLoadingImage: boolean }

  // Notification that fills the frame (e.g. disabled `show_image_during_load`).
  // With `isDelayed`, the host waits a few seconds before showing it, so that it
  // does not flash briefly for a stream that loads quickly.
  | { type: 'notification'; notification: Notification; isDelayed: boolean };

export interface CameraProvider {
  camera: Camera;
  provider: ResolvedLiveProvider;
}

export interface LivePlayerDetails {
  currentCameraProvider: CameraProvider;

  // The camera and provider of the next stream, which a hidden player loads
  // during a substream transition.
  nextCameraProvider?: CameraProvider;

  loadingIndicator?: LiveProviderLoadingIndicator;

  // Whether the media, loading image or camera's aspect ratio gives a size.
  isSized: boolean;
}

export class LiveProviderController implements ReactiveController {
  private _host: ReactiveControllerHost & HTMLElement;
  private _getOptions: () => LiveProviderControllerOptions;

  private _mediaLoadedInfoSinkController: MediaLoadedInfoSinkController;
  private _streamLivenessController: StreamLivenessController;
  private _lazyLoadController: LazyLoadController;
  private _liveLoadingImageController: LiveLoadingImageController;
  private _liveSubstreamTransitionController: LiveSubstreamTransitionController;

  // The options that `hostUpdate` last applied.
  private _liveConfig: LiveConfig | null = null;
  private _forceSelected: boolean | null = null;
  private _camera: Camera | null = null;

  private _zoomed = false;

  constructor(
    host: ReactiveControllerHost & HTMLElement,
    getOptions: () => LiveProviderControllerOptions,
  ) {
    this._host = host;
    this._getOptions = getOptions;

    // Lit runs controllers in the order they are added: this controller goes
    // first, as `hostUpdate` configures the controllers below.
    host.addController(this);

    const getTargetID = (): string | null => getOptions().targetID ?? null;
    const getCamera = (): Camera | null => getOptions().camera ?? null;

    this._mediaLoadedInfoSinkController = new MediaLoadedInfoSinkController(host, {
      getTargetID,
    });
    this._streamLivenessController = new StreamLivenessController(host, {
      getTargetID,
      getHASS: () => getOptions().hass ?? null,
      getCamera,
      getStateWatcher: () => getOptions().stateWatcher ?? null,
    });
    this._lazyLoadController = new LazyLoadController(host);
    this._liveLoadingImageController = new LiveLoadingImageController(host, {
      getOptions,
      isMediaLoaded: () => this._mediaLoadedInfoSinkController.has(),
      isStreamLive: () => this._streamLivenessController.isLive(),
    });
    this._liveSubstreamTransitionController = new LiveSubstreamTransitionController(
      host,
      getOptions,
    );

    // Watch for media that fails to load.
    new MediaLoadWatchdogController(host, {
      getTargetID,

      // The watchdog restarts its loading timeout whenever the attempt ID changes.
      // Use the camera ID, which changes when a substream transition starts (the
      // target ID does not), so that each stream gets the full time to load.
      getAttemptID: () => getCamera()?.getID(),
      isLoadExpected: () =>
        this._lazyLoadController.isLoaded() &&
        // Don't report media unavailable when switching back to a stream that's
        // already loaded.
        !this._isStreamLoaded() &&
        // Don't report media unavailable for configuration errors as retries
        // cannot possibly help, and a message is already rendered.
        !this._getConfigurationError() &&
        // Specific > generic: Don't replace existing failures flagged with
        // liveness detectors.
        !this._streamLivenessController.getFailure(),
    });

    // Preserve the last frame of the media that the host plays.
    new PreservedFrameCaptureController(host, {
      getManager: () => getOptions().preservedFrameManager ?? null,
      getMediaLoadedInfo: () => this._mediaLoadedInfoSinkController.get(),
      getZoomSettingsObserved: () => getOptions().zoomSettingsObserved ?? null,
    });
  }

  public hostUpdate(): void {
    const options = this._getOptions();
    const liveConfig = options.liveConfig ?? null;
    const camera = options.camera ?? null;

    if (
      liveConfig !== this._liveConfig ||
      options.forceSelected !== this._forceSelected
    ) {
      this._liveConfig = liveConfig;
      this._forceSelected = options.forceSelected;
      this._lazyLoadController.setConfiguration({
        lazyLoad: liveConfig?.lazy_load,
        lazyUnloadConditions: liveConfig?.lazy_unload,
        forceSelected: options.forceSelected,
      });
    }

    if (camera !== this._camera) {
      this._camera = camera;
      this._streamLivenessController.reset(
        this._isStreamLoaded() ? 'stream-resumed' : 'stream-changed',
      );
    }
  }

  /**
   * Get the notification that the host should render in place of its player,
   * or null when there is none.
   */
  public getBlockingNotification(): Notification | null {
    const camera = this._getRenderableCamera();
    if (!camera) {
      return null;
    }

    // A camera that is still initializing or has failed to initialize renders a
    // placeholder instead of its stream.
    const { cameraLifecycleState, cameraTitle: targetTitle } = this._getOptions();
    const lifecycleNotification = getLifecycleNotification(
      cameraLifecycleState ?? null,
      targetTitle,
    );
    if (lifecycleNotification) {
      return lifecycleNotification;
    }

    // If a card *re*-initializes (e.g. was already initialized and then there's
    // a use of the editor to change the config), cameras will re-initialize in
    // place, which means they might be asked to render (here) while not yet
    // being initialized. This can cause spurious errors (e.g. lack of resolved
    // endpoints). Instead, simply never render uninitialized cameras.
    if (!camera.isInitialized()) {
      return this._getAwaitingNotification();
    }

    const configurationError = this._getConfigurationError();
    if (configurationError) {
      return createMediaNotification({
        icon: 'mdi:camera',
        title: localize('error.configuration_error'),
        detail: configurationError,
        targetTitle,
      });
    }

    // A detector reports the stream is silently lost (the camera entity is
    // unavailable, or the stream stalled): render a reconnecting placeholder,
    // which unmounts the provider and unloads it via the existing media-loaded
    // abort. The message names the specific cause.
    const failure = this._streamLivenessController.getFailure();
    if (failure?.renderPlaceholder) {
      const { localizationKey: textKey, icon } =
        MEDIA_UNAVAILABLE_REASONS[failure.reason];
      return createMediaNotification({ icon, title: localize(textKey), targetTitle });
    }

    return null;
  }

  /**
   * Get the details necessary for a host to render the player, or null when
   * it should render no player.
   */
  public getPlayerDetails(): LivePlayerDetails | null {
    const camera = this._getRenderableCamera();
    if (!camera || this.getBlockingNotification()) {
      return null;
    }

    // During a substream transition, the host keeps playing the current stream
    // until the next stream loads.
    const cameraBeingReplaced =
      this._liveSubstreamTransitionController.getCameraBeingReplaced();
    const currentCamera = cameraBeingReplaced ?? camera;
    const nextCamera = cameraBeingReplaced ? camera : null;

    const currentCameraProvider = this._getCameraProvider(currentCamera);
    const showImageDuringLoad = this._liveLoadingImageController.shouldShowImage();
    const loadingIndicator = this._getLoadingIndicator(
      currentCameraProvider.provider,
      showImageDuringLoad,
    );

    return {
      currentCameraProvider,
      ...(nextCamera && { nextCameraProvider: this._getCameraProvider(nextCamera) }),
      ...(loadingIndicator && { loadingIndicator }),
      isSized:
        this._mediaLoadedInfoSinkController.has() ||
        (showImageDuringLoad && this._liveLoadingImageController.isImageLoaded()) ||
        isValidAspectRatio(currentCamera.getConfig().dimensions?.aspect_ratio),
    };
  }

  /**
   * Whether the host keeps playing the current stream while the next stream
   * loads.
   */
  public isInSubstreamTransition(): boolean {
    return !!this._liveSubstreamTransitionController.getCameraBeingReplaced();
  }

  /**
   * Get the zoom and pan that the host's zoomer should start from.
   */
  public getZoomStartSettings(): ZoomSettingsObserved | null {
    const { zoomSettingsObserved, targetID, preservedFrameManager } = this._getOptions();
    return (
      zoomSettingsObserved ??
      (targetID ? preservedFrameManager?.getZoom(targetID) : null) ??
      null
    );
  }

  public setZoomed(zoomed: boolean): void {
    if (zoomed !== this._zoomed) {
      this._zoomed = zoomed;
      this._host.requestUpdate();
    }
  }

  // Builtin (native) video controls require all four conditions:
  // - controls.builtin: user config enables native controls.
  // - zoomEnabled: Whether digital zoom/panning is allowed (this will be false
  //   when a 'gesture' type PTZ control is active).
  // - !_zoomed: the user has not actually digital zoomed in (when zoomed, we
  //   want to hide the controls).
  // - !locked: the UI lock is not active.
  public shouldShowBuiltinControls(): boolean {
    const { liveConfig, zoomEnabled, locked } = this._getOptions();
    return !!liveConfig?.controls.builtin && zoomEnabled && !this._zoomed && !locked;
  }

  /**
   * Whether the player should choose a stream with audio from the start.
   */
  public shouldPreferAudioStream(): boolean {
    const { forceSelected, liveConfig } = this._getOptions();
    return forceSelected && isAudioIntendedOnLoad(liveConfig?.auto_unmute ?? []);
  }

  public handleLoadingImageLoaded = (
    ev: CustomEvent<MediaLoadedInfoEventDetail>,
  ): void => this._liveLoadingImageController.handleImageLoaded(ev);

  // Returns the camera, or null when the host should render nothing at all.
  private _getRenderableCamera(): Camera | null {
    const { hass, liveConfig, camera } = this._getOptions();
    return this._lazyLoadController.isLoaded() && hass && liveConfig && camera
      ? camera
      : null;
  }

  private _getCameraProvider(camera: Camera): CameraProvider {
    return { camera, provider: getResolvedLiveProvider(camera.getConfig()) };
  }

  private _isStreamLoaded(): boolean {
    // During a substream transition, ignore the loaded media, as it's from the
    // current stream rather than the next.
    return this._mediaLoadedInfoSinkController.has() && !this.isInSubstreamTransition();
  }

  private _getLoadingIndicator(
    provider: ResolvedLiveProvider,
    showImageDuringLoad: boolean,
  ): LiveProviderLoadingIndicator | null {
    if (this.isInSubstreamTransition()) {
      // Show the loading icon but no loading image, as the current stream is
      // still visible.
      return { type: 'icon', hasLoadingImage: false };
    }
    if (showImageDuringLoad) {
      // The `image` player is itself the picture that a loading image would show.
      return { type: 'icon', hasLoadingImage: provider !== 'image' };
    }
    if (this._isStreamLoaded() || this._streamLivenessController.getFailure()) {
      return null;
    }
    return {
      type: 'notification',
      notification: this._getAwaitingNotification(),
      // Don't delay the notification once the card has reported the media as
      // unavailable.
      isDelayed: !this._getOptions().mediaFailed,
    };
  }

  private _getAwaitingNotification(): Notification {
    return createMediaNotification({
      icon: null,
      title: localize('error.awaiting_live'),
      targetTitle: this._getOptions().cameraTitle,
    });
  }

  // Returns the reason this camera cannot stream at all, or null when it can.
  private _getConfigurationError(): string | null {
    const { camera, hass } = this._getOptions();
    const cameraConfig = camera?.getConfig();
    const provider = getResolvedLiveProvider(cameraConfig);

    if (
      provider !== 'ha' &&
      provider !== 'image' &&
      !(cameraConfig?.camera_entity && cameraConfig.always_error_if_entity_unavailable)
    ) {
      return null;
    }

    if (!cameraConfig?.camera_entity) {
      return localize('error.no_live_camera');
    }
    if (!hass?.states[cameraConfig.camera_entity]) {
      return localize('error.live_camera_not_found');
    }
    return null;
  }
}
