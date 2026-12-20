import {
  html,
  LitElement,
  nothing,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { guard } from 'lit/directives/guard.js';
import { createRef, ref, type Ref } from 'lit/directives/ref.js';
import { repeat } from 'lit/directives/repeat.js';

import type { Camera } from '../../camera-manager/camera.js';
import type { CameraLifecycleState } from '../../camera-manager/lifecycle.js';
import type { StateWatcherSubscriptionInterface } from '../../card-controller/hass/state-watcher.js';
import type { PreservedFrameManager } from '../../card-controller/preserved-frame-manager.js';
import {
  LiveProviderController,
  type CameraProvider,
  type LiveProviderLoadingIndicator,
} from '../../components-lib/live/provider-controller.js';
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
  MediaPlayer,
  MediaPlayerController,
  MediaPlayerElement,
} from '../../types.js';
import { fireAdvancedCameraCardEvent } from '../../utils/fire-advanced-camera-card-event.js';
import { getResolvedLiveProvider } from '../../utils/live-provider.js';

import '../icon.js';

import { renderNotificationBlock } from '../notification/block.js';

import './../media-dimensions-container';

@customElement('advanced-camera-card-live-provider')
export class AdvancedCameraCardLiveProvider extends LitElement implements MediaPlayer {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public camera?: Camera;

  @property({ attribute: false })
  public cameraLifecycleState?: CameraLifecycleState;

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
  // from, and which is preserved with the camera's frame. If not specified, the
  // zoomer falls back to the settings preserved with the camera's last frame
  // (if any).
  @property({ attribute: false })
  public zoomSettingsObserved?: ZoomSettingsObserved;

  // Whether the user's gestures can zoom and pan (requests in `zoomSettings` always
  // apply).
  @property({ attribute: false })
  public zoomEnabled = true;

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

  // Whether the card has reported the camera's media as unavailable.
  @property({ attribute: false })
  public mediaFailed = false;

  private _controller = new LiveProviderController(this, () => ({
    hass: this.hass,
    camera: this.camera,
    cameraLifecycleState: this.cameraLifecycleState,
    stateWatcher: this.stateWatcher,
    targetID: this.targetID,
    liveConfig: this.liveConfig,
    cameraTitle: this.cameraTitle,
    preservedFrameManager: this.preservedFrameManager,
    zoomSettingsObserved: this.zoomSettingsObserved,
    zoomEnabled: this.zoomEnabled,
    forceSelected: this.forceSelected,
    locked: this.locked,
    mediaFailed: this.mediaFailed,
  }));

  private _refProvider: Ref<MediaPlayerElement> = createRef();
  private _refLoadingImage: Ref<HTMLElement> = createRef();

  protected createRenderRoot(): HTMLElement | DocumentFragment {
    const root = super.createRenderRoot();
    root.addEventListener(
      'advanced-camera-card:media:loaded',
      this._stopLoadingImageLoad,
    );
    root.addEventListener(
      'advanced-camera-card:media:loaded',
      this._stopCurrentPlayerEvent,
    );
    root.addEventListener(
      'advanced-camera-card:live:error',
      this._stopCurrentPlayerEvent,
    );
    return root;
  }

  // This provider's shadow root stops the loading image's media loaded event as
  // late as possible: the image is still sized and zoomed, but never counted as
  // loaded media by this provider or anything above it.
  private _stopLoadingImageLoad = (ev: Event): void => {
    const loadingImage = this._refLoadingImage.value;
    if (loadingImage && ev.composedPath().includes(loadingImage)) {
      ev.stopPropagation();
    }
  };

  private _stopCurrentPlayerEvent = (ev: Event): void => {
    const player = this._refProvider.value;

    // Stop propagation of the event if it's from the current player during a
    // substream transition, as this provider would mistake it for an event from
    // the next player.
    if (
      this._controller.isInSubstreamTransition() &&
      player &&
      ev.composedPath().includes(player)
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

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('liveConfig')) {
      if (this.liveConfig?.show_image_during_load) {
        this._importPromises.push(import('./providers/image.js'));
      }
      if (this.liveConfig?.zoomable) {
        this._importPromises.push(import('../zoomer.js'));
      }
    }

    if (changedProps.has('camera')) {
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

  override async getUpdateComplete(): Promise<boolean> {
    // See 'A note on dynamic imports' above for explanation of why this is
    // necessary.
    const result = await super.getUpdateComplete();
    await Promise.all(this._importPromises);
    this._importPromises = [];
    return result;
  }

  private _renderContainer(camera: Camera, template: TemplateResult): TemplateResult {
    const { dimensions } = camera.getConfig();
    const intermediateTemplate = html` <advanced-camera-card-media-dimensions-container
      .dimensionsConfig=${dimensions}
    >
      ${template}
    </advanced-camera-card-media-dimensions-container>`;

    return html` ${this.liveConfig?.zoomable
      ? html` <advanced-camera-card-zoomer
          .defaultSettings=${guard([dimensions?.layout], () =>
            dimensions?.layout
              ? {
                  pan: dimensions.layout.pan,
                  zoom: dimensions.layout.zoom,
                }
              : undefined,
          )}
          .settings=${this.zoomSettings}
          .startSettings=${this._controller.getZoomStartSettings()}
          .zoomEnabled=${this.zoomEnabled}
          .dimensionsConfig=${dimensions}
          @advanced-camera-card:zoom:zoomed=${() => this._controller.setZoomed(true)}
          @advanced-camera-card:zoom:unzoomed=${() => this._controller.setZoomed(false)}
        >
          ${intermediateTemplate}
        </advanced-camera-card-zoomer>`
      : intermediateTemplate}`;
  }

  protected render(): TemplateResult | void {
    const notification = this._controller.getBlockingNotification();
    const playerDetails = this._controller.getPlayerDetails();

    // Players size the frame once their media, loading image or configured aspect
    // ratio gives it a size, otherwise (e.g. for notifications) the provider falls
    // back to a default aspect ratio.
    this.toggleAttribute('sized', !!playerDetails?.isSized);

    if (notification || playerDetails) {
      // Set title and ariaLabel from the provided label property.
      this.title = this.cameraTitle ?? '';
      this.ariaLabel = this.cameraTitle ?? '';
    }

    if (notification) {
      return renderNotificationBlock(notification);
    }
    if (!playerDetails) {
      return;
    }

    const { currentCameraProvider, nextCameraProvider, loadingIndicator } =
      playerDetails;

    // If there's a `nextCameraProvider` (i.e. during a substream transition) then
    // render both players. The next player stays hidden until it loads, and has no
    // `ref` so that media actions (e.g. pause) control the actual player that the
    // user sees. Once the next player loads, the controller returns only its
    // `CameraProvider`, and `repeat` keeps its element while removing the current
    // player.
    const cameraProviders = nextCameraProvider
      ? [currentCameraProvider, nextCameraProvider]
      : [currentCameraProvider];

    const shouldShowLoadingImage =
      loadingIndicator?.type === 'icon' && loadingIndicator.hasLoadingImage;

    const isCurrentPlayerHidden =
      shouldShowLoadingImage || loadingIndicator?.type === 'notification';

    return html`${this._renderContainer(
      currentCameraProvider.camera,
      html`
        ${shouldShowLoadingImage ? this._renderLoadingImage() : html``}
        ${repeat(
          cameraProviders,
          ({ camera }) => camera.getID(),
          (cameraProvider) =>
            cameraProvider === currentCameraProvider
              ? this._renderPlayer(
                  cameraProvider,
                  isCurrentPlayerHidden,
                  this._refProvider,
                )
              : this._renderPlayer(cameraProvider, true),
        )}
      `,
    )}
    ${this._renderLoadingIndicator(loadingIndicator)}`;
  }

  private _renderLoadingImage(): TemplateResult {
    return html`<advanced-camera-card-live-image
      ${ref(this._refLoadingImage)}
      .hass=${this.hass}
      .camera=${this.camera}
      .targetID=${this.targetID}
      .cameraTitle=${this.cameraTitle}
      .preservedFrameManager=${this.preservedFrameManager}
      @advanced-camera-card:media:loaded=${this._controller.handleLoadingImageLoaded}
    >
    </advanced-camera-card-live-image>`;
  }

  private _renderPlayer(
    { camera, provider }: CameraProvider,
    isHidden: boolean,
    playerRef?: Ref<MediaPlayerElement>,
  ): TemplateResult {
    const classes = { hidden: isHidden };
    const refDirective = playerRef ? ref(playerRef) : nothing;
    const controls = this._controller.shouldShowBuiltinControls();

    return provider === 'ha'
      ? html` <advanced-camera-card-live-ha
          ${refDirective}
          class=${classMap(classes)}
          .hass=${this.hass}
          .camera=${camera}
          .targetID=${this.targetID}
          .preferAudioStream=${this._controller.shouldPreferAudioStream()}
          ?controls=${controls}
        >
        </advanced-camera-card-live-ha>`
      : provider === 'go2rtc'
        ? html`<advanced-camera-card-live-go2rtc
            ${refDirective}
            class=${classMap(classes)}
            .hass=${this.hass}
            .camera=${camera}
            .targetID=${this.targetID}
            .cameraTitle=${this.cameraTitle}
            ?controls=${controls}
          >
          </advanced-camera-card-live-go2rtc>`
        : provider === 'go2rtc-experimental'
          ? html`<advanced-camera-card-live-go2rtc-experimental
              ${refDirective}
              class=${classMap(classes)}
              .hass=${this.hass}
              .camera=${camera}
              .targetID=${this.targetID}
              .cameraTitle=${this.cameraTitle}
              .cardWideConfig=${this.cardWideConfig}
              ?controls=${controls}
            >
            </advanced-camera-card-live-go2rtc-experimental>`
          : provider === 'webrtc-card'
            ? html`<advanced-camera-card-live-webrtc-card
                ${refDirective}
                class=${classMap(classes)}
                .hass=${this.hass}
                .camera=${camera}
                .targetID=${this.targetID}
                .cameraTitle=${this.cameraTitle}
                .cardWideConfig=${this.cardWideConfig}
                ?controls=${controls}
              >
              </advanced-camera-card-live-webrtc-card>`
            : provider === 'jsmpeg'
              ? html` <advanced-camera-card-live-jsmpeg
                  ${refDirective}
                  class=${classMap(classes)}
                  .hass=${this.hass}
                  .camera=${camera}
                  .targetID=${this.targetID}
                  .cameraTitle=${this.cameraTitle}
                  .cardWideConfig=${this.cardWideConfig}
                >
                </advanced-camera-card-live-jsmpeg>`
              : html`<advanced-camera-card-live-image
                  ${refDirective}
                  class=${classMap(classes)}
                  .hass=${this.hass}
                  .camera=${camera}
                  .targetID=${this.targetID}
                  .cameraTitle=${this.cameraTitle}
                  .preservedFrameManager=${this.preservedFrameManager}
                >
                </advanced-camera-card-live-image>`;
  }

  private _renderLoadingIndicator(
    loadingIndicator?: LiveProviderLoadingIndicator,
  ): TemplateResult {
    if (!loadingIndicator) {
      return html``;
    }

    if (loadingIndicator.type === 'icon') {
      return html`<advanced-camera-card-icon
        title=${localize('error.awaiting_live')}
        .icon=${{ icon: 'mdi:progress-helper' }}
        @click=${() =>
          fireAdvancedCameraCardEvent(this, 'issue:notify', 'media_unavailable')}
      ></advanced-camera-card-icon>`;
    }

    return html`<div
      class=${classMap({ fill: true, delayed: loadingIndicator.isDelayed })}
    >
      ${renderNotificationBlock(loadingIndicator.notification)}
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
