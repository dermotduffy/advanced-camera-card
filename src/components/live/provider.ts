import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { guard } from 'lit/directives/guard.js';
import { createRef, ref, type Ref } from 'lit/directives/ref.js';

import type { Camera } from '../../camera-manager/camera.js';
import type { StateWatcherSubscriptionInterface } from '../../card-controller/hass/state-watcher.js';
import { MEDIA_UNAVAILABLE_REASONS } from '../../card-controller/issues/issues/media-unavailable.js';
import type { PreservedFrameManager } from '../../card-controller/preserved-frame-manager.js';
import { LazyLoadController } from '../../components-lib/lazy-load-controller.js';
import { isAudioIntendedOnLoad } from '../../components-lib/live/audio-intent.js';
import {
  StreamLivenessController,
  type StreamFailure,
} from '../../components-lib/live/liveness/stream-liveness-controller.js';
import { MediaLoadWatchdogController } from '../../components-lib/media-load-watchdog-controller.js';
import { MediaLoadedInfoSinkController } from '../../components-lib/media-loaded-info-sink-controller.js';
import { PreservedFrameCaptureController } from '../../components-lib/preserved-frame-capture-controller.js';
import type {
  PartialZoomSettings,
  ZoomSettingsObserved,
} from '../../components-lib/zoom/types.js';
import type { LiveConfig } from '../../config/schema/live.js';
import type { CardWideConfig } from '../../config/schema/types.js';
import type { HomeAssistant } from '../../ha/types.js';
import { localize } from '../../localize/localize.js';
import liveProviderStyle from '../../scss/live-provider.scss?inline';
import type {
  MediaLoadedInfoEventDetail,
  MediaPlayer,
  MediaPlayerController,
  MediaPlayerElement,
} from '../../types.js';
import { onAbort } from '../../utils/abort-signal.js';
import { isValidAspectRatio } from '../../utils/basic.js';
import { fireAdvancedCameraCardEvent } from '../../utils/fire-advanced-camera-card-event.js';
import { getResolvedLiveProvider } from '../../utils/live-provider.js';

import '../icon.js';

import { renderMediaNotification } from '../notification/media.js';

import './../media-dimensions-container';

@customElement('advanced-camera-card-live-provider')
export class AdvancedCameraCardLiveProvider extends LitElement implements MediaPlayer {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public camera?: Camera;

  @property({ attribute: false })
  public stateWatcher?: StateWatcherSubscriptionInterface;

  // The BASE camera ID (camera property may be a substream)
  // Note: The end-to-end tests find a camera's provider by this attribute.
  @property({ attribute: 'target-id', reflect: true })
  public targetID?: string;

  @property({ attribute: false })
  public liveConfig?: LiveConfig;

  // The camera's title, used for ARIA support, as tooltip, and to identify the
  // camera in error messages.
  @property({ attribute: false })
  public cameraTitle?: string;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public preservedFrameManager?: PreservedFrameManager;

  @property({ attribute: false })
  public zoomSettings?: PartialZoomSettings | null;

  // The zoom and pan last reported for this camera, which the zoomer starts
  // from.
  @property({ attribute: false })
  public zoomStartSettings?: ZoomSettingsObserved | null;

  @property({ attribute: false })
  public zoom = true;

  // Whether to force this slide to behave as if it is selected and
  // intersecting. Set by the carousel on its currently-selected slide so
  // `live.preload` actually warms up the active stream. See
  // `LazyLoadConfiguration.forceSelected`.
  @property({ attribute: false })
  public forceSelected = false;

  // When true the UI lock is active and the native video controls must be
  // suppressed: those controls expose pause/play/cast/etc. directly on the
  // media element.
  @property({ attribute: false })
  public locked?: boolean;

  // When true, suppress the loading image (show_image_during_load). Set while
  // the camera's failed media is being retried, so the loading image doesn't
  // flash back in on every retry.
  @property({ attribute: false })
  public suppressLoadingImage = false;

  private _mediaLoadedInfoSinkController = new MediaLoadedInfoSinkController(this, {
    getTargetID: () => this.targetID ?? null,
  });

  private _streamLivenessController = new StreamLivenessController(this, {
    getTargetID: () => this.targetID ?? null,
    getHASS: () => this.hass ?? null,
    getCamera: () => this.camera ?? null,
    getStateWatcher: () => this.stateWatcher ?? null,
  });

  @state()
  private _zoomed = false;

  @state()
  private _loadingImageLoaded = false;

  // The zoom and pan preserved with the target's frame when this provider first
  // read them (see `_getZoomStartSettings`).
  private _frameZoomStartSettings: {
    targetID: string;
    zoom: ZoomSettingsObserved | null;
  } | null = null;

  // The zoom and pan this provider's zoomer last reported, which it shows until
  // it reports others, even when a view rebuilt from an older one (e.g. at the
  // end of a call) takes them out of `zoomStartSettings`.
  private _reportedZoom: ZoomSettingsObserved | null = null;

  private _refProvider: Ref<MediaPlayerElement> = createRef();
  private _refLiveImage: Ref<HTMLElement> = createRef();

  private _lazyLoadController: LazyLoadController = new LazyLoadController(this);

  constructor() {
    super();

    // Watch for media that fails to load. The constructor registers it as a
    // controller on this host.
    new MediaLoadWatchdogController(this, {
      getTargetID: () => this.targetID ?? null,
      isLoadExpected: () =>
        this._shouldLoad() &&
        // Don't report media unavailable for configuration errors as retries
        // cannot possible help, and a message is already rendered.
        !this._getConfigurationError() &&
        // Specific > generic: Don't replace existing failures flagged with
        // liveness detectors.
        !this._streamLivenessController.getFailure(),
    });

    // Preserve the last frame of the media this provider plays. The constructor
    // registers it as a controller on this host.
    new PreservedFrameCaptureController(this, {
      getManager: () => this.preservedFrameManager ?? null,
      getMediaLoadedInfo: () => this._mediaLoadedInfoSinkController.get(),
      getZoom: () => this._getZoomStartSettings(),
    });
  }

  protected createRenderRoot(): HTMLElement | DocumentFragment {
    const root = super.createRenderRoot();
    root.addEventListener(
      'advanced-camera-card:media:loaded',
      this._stopLoadingImageLoad,
    );
    root.addEventListener('advanced-camera-card:zoom:change', this._zoomChangeHandler);
    return root;
  }

  // This provider's shadow root stops the loading image's media loaded event as
  // late as possible: the image is still sized and zoomed, but never counted as
  // loaded media by this provider or anything above it.
  private _stopLoadingImageLoad = (ev: Event): void => {
    const liveImage = this._refLiveImage.value;
    if (
      // With the image provider, the live image is the stream itself.
      getResolvedLiveProvider(this.camera?.getConfig()) !== 'image' &&
      liveImage &&
      ev.composedPath().includes(liveImage)
    ) {
      ev.stopPropagation();
    }
  };

  // A note on dynamic imports:
  //
  // We gather the dynamic live provider import promises and do not consider the
  // update of the element complete until these imports have returned. Without
  // this behavior calls to the media methods (e.g. `mute()`) may throw if the
  // underlying code is not yet loaded.
  //
  // Test case: A card with a non-live view, but live pre-loaded, attempts to
  // call mute() when the <advanced-camera-card-live> element first renders in
  // the background. These calls fail without waiting for loading here.
  private _importPromises: Promise<unknown>[] = [];

  public async getMediaPlayerController(): Promise<MediaPlayerController | null> {
    await this.updateComplete;
    return (await this._refProvider.value?.getMediaPlayerController()) ?? null;
  }

  /**
   * Determine if a camera image should be shown in lieu of the real stream
   * while loading.
   * @returns`true` if an image should be shown.
   */
  private _shouldShowImageDuringLoading(): boolean {
    return (
      !this.suppressLoadingImage &&
      !this._mediaLoadedInfoSinkController.has() &&
      // A preserved frame of the camera can be shown even without its entity.
      (!!this.camera?.getConfig()?.camera_entity || this._hasPreservedFrame()) &&
      !!this.hass &&
      !!this.liveConfig?.show_image_during_load &&
      this._streamLivenessController.isLive()
    );
  }

  // The zoom and pan this provider's zoomer starts from, and the ones preserved
  // with its next frame: those its zoomer last reported, else those reported in
  // this card, else those preserved with the camera's frame (e.g. by a card that
  // Home Assistant has since replaced), as a zoomer without a size has not
  // reported them to this card yet. The latter are read once per target, as the
  // zoomer reads its start settings only when it activates: the frame they came
  // from may expire or be replaced before this card leaves.
  //
  // shortcut: a zoom or pan not yet reported when the media unloads (a request,
  // or a gesture within the zoomer's report throttle) is not preserved (the
  // zoom and pan reported before it are); upgrade if changes at unload turn out
  // to matter.
  private _getZoomStartSettings(): ZoomSettingsObserved | null {
    if (!this.liveConfig?.zoomable) {
      return null;
    }
    if (this._reportedZoom) {
      return this._reportedZoom;
    }
    if (this.zoomStartSettings) {
      return this.zoomStartSettings;
    }
    if (!this.targetID || !this.preservedFrameManager) {
      return null;
    }
    if (this._frameZoomStartSettings?.targetID !== this.targetID) {
      this._frameZoomStartSettings = {
        targetID: this.targetID,
        // A request is applied instead of the start settings.
        zoom: this.zoomSettings
          ? null
          : this.preservedFrameManager.getZoom(this.targetID),
      };
    }
    return this._frameZoomStartSettings.zoom;
  }

  private _zoomChangeHandler = (ev: Event): void => {
    this._reportedZoom = (ev as CustomEvent<ZoomSettingsObserved>).detail;
  };

  private _hasPreservedFrame(): boolean {
    return !!this.targetID && !!this.preservedFrameManager?.has(this.targetID);
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('liveConfig') || changedProps.has('forceSelected')) {
      this._lazyLoadController.setConfiguration({
        lazyLoad: this.liveConfig?.lazy_load,
        lazyUnloadConditions: this.liveConfig?.lazy_unload,
        forceSelected: this.forceSelected,
      });
    }

    if (changedProps.has('liveConfig')) {
      if (this.liveConfig?.show_image_during_load) {
        this._importPromises.push(import('./providers/image.js'));
      }
      if (this.liveConfig?.zoomable) {
        this._importPromises.push(import('../zoomer.js'));
      }
    }

    if (changedProps.has('camera')) {
      this._streamLivenessController.reset();
      this._loadingImageLoaded = false;

      const provider = getResolvedLiveProvider(this.camera?.getConfig());
      if (provider === 'jsmpeg') {
        this._importPromises.push(import('./providers/jsmpeg.js'));
      } else if (provider === 'ha') {
        this._importPromises.push(import('./providers/ha.js'));
      } else if (provider === 'webrtc-card') {
        this._importPromises.push(import('./providers/webrtc-card.js'));
      } else if (provider === 'image') {
        this._importPromises.push(import('./providers/image.js'));
      } else if (provider === 'go2rtc') {
        this._importPromises.push(import('./providers/go2rtc/index.js'));
      } else if (provider === 'go2rtc-experimental') {
        this._importPromises.push(import('./providers/go2rtc-experimental/index.js'));
      }
    }
  }

  // Whether this provider should be loading media at all.
  private _shouldLoad(): boolean {
    return this._lazyLoadController.isLoaded();
  }

  // Returns the reason this camera cannot stream at all, or null when it can.
  private _getConfigurationError(): string | null {
    const cameraConfig = this.camera?.getConfig();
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
    if (!this.hass?.states[cameraConfig.camera_entity]) {
      return localize('error.live_camera_not_found');
    }
    return null;
  }

  override async getUpdateComplete(): Promise<boolean> {
    // See 'A note on dynamic imports' above for explanation of why this is
    // necessary.
    const result = await super.getUpdateComplete();
    await Promise.all(this._importPromises);
    this._importPromises = [];
    return result;
  }

  // Builtin (native) video controls require all four conditions:
  // - controls.builtin: user config enables native controls.
  // - zoom: Whether digital zoom/panning is allowed (this will be false when a
  //   'gesture' type PTZ control is active).
  // - !_zoomed: the user has not actually digital zoomed in (when zoomed, we
  //   want to hide the controls).
  // - !locked: the UI lock is not active.
  private _getEffectiveBuiltinControls(): boolean {
    return (
      !!this.liveConfig?.controls.builtin && this.zoom && !this._zoomed && !this.locked
    );
  }

  private _renderContainer(template: TemplateResult): TemplateResult {
    const config = this.camera?.getConfig();
    const intermediateTemplate = html` <advanced-camera-card-media-dimensions-container
      .dimensionsConfig=${config?.dimensions}
    >
      ${template}
    </advanced-camera-card-media-dimensions-container>`;

    return html` ${this.liveConfig?.zoomable
      ? html` <advanced-camera-card-zoomer
          .defaultSettings=${guard([config?.dimensions?.layout], () =>
            config?.dimensions?.layout
              ? {
                  pan: config.dimensions.layout.pan,
                  zoom: config.dimensions.layout.zoom,
                }
              : undefined,
          )}
          .settings=${this.zoomSettings}
          .startSettings=${this._getZoomStartSettings()}
          .zoom=${this.zoom}
          .dimensionsConfig=${config?.dimensions}
          @advanced-camera-card:zoom:zoomed=${() => (this._zoomed = true)}
          @advanced-camera-card:zoom:unzoomed=${() => (this._zoomed = false)}
        >
          ${intermediateTemplate}
        </advanced-camera-card-zoomer>`
      : intermediateTemplate}`;
  }

  private _getNotification(failure: StreamFailure | null): TemplateResult | null {
    // If a card *re*-initializes (e.g. was already initialized and then there's
    // a use of the editor to change the config), cameras will re-initialize in
    // place, which means they might be asked to render (here) while not yet
    // being initialized. This can cause spurious errors (e.g. lack of resolved
    // endpoints). Instead, simply never render uninitialized cameras.
    if (!this.camera?.isInitialized()) {
      return renderMediaNotification({
        icon: null,
        title: localize('error.awaiting_live'),
        targetTitle: this.cameraTitle,
      });
    }

    const configurationError = this._getConfigurationError();
    if (configurationError) {
      return renderMediaNotification({
        icon: 'mdi:camera',
        title: localize('error.configuration_error'),
        detail: configurationError,
        targetTitle: this.cameraTitle,
      });
    }

    // A detector reports the stream is silently lost (the camera entity is
    // unavailable, or the stream stalled): render a reconnecting placeholder,
    // which unmounts the provider and unloads it via the existing media-loaded
    // abort. The message names the specific cause.
    if (failure?.renderPlaceholder) {
      const { localizationKey: textKey, icon } =
        MEDIA_UNAVAILABLE_REASONS[failure.reason];
      return renderMediaNotification({
        icon,
        title: localize(textKey),
        targetTitle: this.cameraTitle,
      });
    }

    return null;
  }

  protected render(): TemplateResult | void {
    const cameraConfig = this.camera?.getConfig();
    if (
      !this._shouldLoad() ||
      !this.hass ||
      !this.liveConfig ||
      !this.camera ||
      !cameraConfig
    ) {
      // Nothing is drawn at all, so nothing is filling the frame.
      this.toggleAttribute('sized', false);
      return;
    }

    // Set title and ariaLabel from the provided label property.
    this.title = this.cameraTitle ?? '';
    this.ariaLabel = this.cameraTitle ?? '';

    const failure = this._streamLivenessController.getFailure();
    const notification = this._getNotification(failure);

    const shouldShowImageDuringLoading = this._shouldShowImageDuringLoading();
    const mediaLoaded = this._mediaLoadedInfoSinkController.has();
    const loadingImageLoaded = shouldShowImageDuringLoading && this._loadingImageLoaded;

    // Mark the host `sized` when something gives the frame a size: loaded
    // media, a loaded snapshot ("loading image"), or a camera aspect ratio that
    // the media dimensions container applies to the media itself. A
    // notification takes the place of the media, so it supplies no size at all.
    // Absent a size CSS reserves a default aspect ratio so the frame (whose
    // loading/error fill is absolutely positioned) doesn't collapse.
    this.toggleAttribute(
      'sized',
      !notification &&
        (mediaLoaded ||
          loadingImageLoaded ||
          isValidAspectRatio(cameraConfig.dimensions?.aspect_ratio)),
    );

    if (notification) {
      return notification;
    }

    const provider = getResolvedLiveProvider(cameraConfig);

    const classes = {
      hidden: shouldShowImageDuringLoading,
    };

    return html`${this._renderContainer(html`
      ${shouldShowImageDuringLoading || provider === 'image'
        ? html` <advanced-camera-card-live-image
            ${ref(this._refProvider)}
            ${ref(this._refLiveImage)}
            .hass=${this.hass}
            .camera=${this.camera}
            .targetID=${this.targetID}
            .cameraTitle=${this.cameraTitle}
            .preservedFrameManager=${this.preservedFrameManager}
            class=${classMap({
              ...classes,
              // The image provider is providing the temporary loading image,
              // so it should not be hidden.
              hidden: false,
            })}
            @advanced-camera-card:media:loaded=${(
              ev: CustomEvent<MediaLoadedInfoEventDetail>,
            ) => {
              if (provider !== 'image') {
                this._loadingImageLoaded = true;

                // Should the image unload, the provider returns to unsized.
                onAbort(ev.detail.signal, () => (this._loadingImageLoaded = false));
              }
            }}
          >
          </advanced-camera-card-live-image>`
        : html``}
      ${provider === 'ha'
        ? html` <advanced-camera-card-live-ha
            ${ref(this._refProvider)}
            class=${classMap(classes)}
            .hass=${this.hass}
            .camera=${this.camera}
            .targetID=${this.targetID}
            .preferAudioStream=${this.forceSelected &&
            isAudioIntendedOnLoad(this.liveConfig?.auto_unmute ?? [])}
            ?controls=${this._getEffectiveBuiltinControls()}
          >
          </advanced-camera-card-live-ha>`
        : provider === 'go2rtc'
          ? html`<advanced-camera-card-live-go2rtc
              ${ref(this._refProvider)}
              class=${classMap(classes)}
              .hass=${this.hass}
              .camera=${this.camera}
              .targetID=${this.targetID}
              .cameraTitle=${this.cameraTitle}
              ?controls=${this._getEffectiveBuiltinControls()}
            >
            </advanced-camera-card-live-go2rtc>`
          : provider === 'go2rtc-experimental'
            ? html`<advanced-camera-card-live-go2rtc-experimental
                ${ref(this._refProvider)}
                class=${classMap(classes)}
                .hass=${this.hass}
                .camera=${this.camera}
                .targetID=${this.targetID}
                .cameraTitle=${this.cameraTitle}
                .cardWideConfig=${this.cardWideConfig}
                ?controls=${this._getEffectiveBuiltinControls()}
              >
              </advanced-camera-card-live-go2rtc-experimental>`
            : provider === 'webrtc-card'
              ? html`<advanced-camera-card-live-webrtc-card
                  ${ref(this._refProvider)}
                  class=${classMap(classes)}
                  .hass=${this.hass}
                  .camera=${this.camera}
                  .targetID=${this.targetID}
                  .cameraTitle=${this.cameraTitle}
                  .cardWideConfig=${this.cardWideConfig}
                  ?controls=${this._getEffectiveBuiltinControls()}
                >
                </advanced-camera-card-live-webrtc-card>`
              : provider === 'jsmpeg'
                ? html` <advanced-camera-card-live-jsmpeg
                    ${ref(this._refProvider)}
                    class=${classMap(classes)}
                    .hass=${this.hass}
                    .camera=${this.camera}
                    .targetID=${this.targetID}
                    .cameraTitle=${this.cameraTitle}
                    .cardWideConfig=${this.cardWideConfig}
                  >
                  </advanced-camera-card-live-jsmpeg>`
                : html``}
    `)}
    ${failure || mediaLoaded
      ? ''
      : this._renderLoadingOverlay(shouldShowImageDuringLoading)}`;
  }

  // The loading status drawn on top of the mounted provider while its media has
  // not loaded: a subtle corner spinner over a snapshot that is already filling
  // the frame, or a full "waiting for live" state. The cases that render nothing
  // (a failure, or media already loaded) are handled at the call site.
  private _renderLoadingOverlay(showImageDuringLoading: boolean): TemplateResult {
    if (showImageDuringLoading) {
      return html`<advanced-camera-card-icon
        title=${localize('error.awaiting_live')}
        .icon=${{ icon: 'mdi:progress-helper' }}
        @click=${() =>
          fireAdvancedCameraCardEvent(this, 'issue:notify', 'media_unavailable')}
      ></advanced-camera-card-icon>`;
    }

    return html`<div class="fill">
      ${renderMediaNotification({
        icon: null,
        title: localize('error.awaiting_live'),
        targetTitle: this.cameraTitle,
      })}
    </div>`;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(liveProviderStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-live-provider': AdvancedCameraCardLiveProvider;
  }
}
