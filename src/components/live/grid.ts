import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';

import type { CameraManagerEpoch } from '../../camera-manager/lifecycle.js';
import type { CallSession } from '../../card-controller/call/types.js';
import type { StateWatcherSubscriptionInterface } from '../../card-controller/hass/state-watcher.js';
import type { PreservedFrameManager } from '../../card-controller/preserved-frame-manager.js';
import type { MicrophoneState } from '../../card-controller/types.js';
import type { ViewManagerEpoch } from '../../card-controller/view/types.js';
import type { MediaGridSelected } from '../../components-lib/media-grid-controller.js';
import type { LiveConfig } from '../../config/schema/live.js';
import type { CardWideConfig } from '../../config/schema/types.js';
import type { HomeAssistant } from '../../ha/types.js';
import liveGridStyle from '../../scss/live-grid.scss?inline';
import { contentsChanged } from '../../utils/basic.js';
import { getLiveGridCameraIDs } from '../../view/layout.js';

import './carousel.js';

@customElement('advanced-camera-card-live-grid')
export class AdvancedCameraCardLiveGrid extends LitElement {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public stateWatcher?: StateWatcherSubscriptionInterface;

  @property({ attribute: false })
  public viewManagerEpoch?: ViewManagerEpoch;

  @property({ attribute: false })
  public liveConfig?: LiveConfig;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public cameraManagerEpoch?: CameraManagerEpoch;

  @property({ attribute: false })
  public preservedFrameManager?: PreservedFrameManager;

  @property({ attribute: false })
  public microphoneState?: MicrophoneState;

  @property({ attribute: false })
  public call?: CallSession;

  @property({ attribute: false })
  public callConnecting?: boolean;

  @property({ type: Boolean, reflect: true })
  public locked?: boolean;

  @property({ attribute: false, hasChanged: contentsChanged })
  public triggeredCameraIDs?: Set<string>;

  private _renderCarousel(cameraID?: string): TemplateResult {
    const view = this.viewManagerEpoch?.manager.getView();
    const carouselCameraID = cameraID ?? view?.camera;

    // Get the camera's grid width factor from its dimensions config.
    const gridWidthFactor = cameraID
      ? this.cameraManagerEpoch?.manager.getStore().getCameraConfig(cameraID)?.dimensions
          ?.grid?.width_factor
      : undefined;

    return html`
      <advanced-camera-card-live-carousel
        grid-id=${ifDefined(cameraID)}
        grid-width-factor=${ifDefined(gridWidthFactor)}
        .hass=${this.hass}
        .stateWatcher=${this.stateWatcher}
        .viewManagerEpoch=${this.viewManagerEpoch}
        .viewFilterCameraID=${cameraID}
        .autoHeight=${!cameraID}
        .liveConfig=${this.liveConfig}
        .cardWideConfig=${this.cardWideConfig}
        .cameraManagerEpoch=${this.cameraManagerEpoch}
        .preservedFrameManager=${this.preservedFrameManager}
        .microphoneState=${this.microphoneState}
        .call=${this.call}
        .callConnecting=${this.callConnecting}
        .locked=${this.locked}
        ?triggered=${carouselCameraID &&
        !!this.triggeredCameraIDs?.has(carouselCameraID)}
        ?transmitting=${this.microphoneState?.muted === false &&
        !!this.call?.answered &&
        this.call.cameraID === carouselCameraID}
      >
      </advanced-camera-card-live-carousel>
    `;
  }

  private _gridSelectCamera(cameraID: string): void {
    this.viewManagerEpoch?.manager.setViewByParameters({
      params: {
        camera: cameraID,
      },
    });
  }

  private _getGridCameraIDs(): Set<string> | null {
    const view = this.viewManagerEpoch?.manager.getView();
    const cameraManager = this.cameraManagerEpoch?.manager;
    return view && cameraManager ? getLiveGridCameraIDs(view, cameraManager) : null;
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('viewManagerEpoch') && this._getGridCameraIDs()) {
      void import('../media-grid.js');
    }
  }

  protected render(): TemplateResult | void {
    const cameraIDs = this._getGridCameraIDs();
    if (!cameraIDs) {
      return this._renderCarousel();
    }

    return html`
      <advanced-camera-card-media-grid
        .selected=${this.viewManagerEpoch?.manager.getView()?.camera}
        .displayConfig=${this.liveConfig?.display}
        @advanced-camera-card:media-grid:selected=${(
          ev: CustomEvent<MediaGridSelected>,
        ) => this._gridSelectCamera(ev.detail.selected)}
      >
        ${[...cameraIDs].map((cameraID) => this._renderCarousel(cameraID))}
      </advanced-camera-card-media-grid>
    `;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(liveGridStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-live-grid': AdvancedCameraCardLiveGrid;
  }
}
