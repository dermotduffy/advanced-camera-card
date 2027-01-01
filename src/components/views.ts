import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';

import type { CameraManagerEpoch } from '../camera-manager/lifecycle.js';
import type { CallSession } from '../card-controller/call/types.js';
import type { FoldersManager } from '../card-controller/folders/manager.js';
import type { StateWatcherSubscriptionInterface } from '../card-controller/hass/state-watcher.js';
import type { IssuePresence } from '../card-controller/issues/types.js';
import type { MicrophoneManager } from '../card-controller/microphone-manager.js';
import type { PreservedFrameManager } from '../card-controller/preserved-frame-manager.js';
import type { MicrophoneState } from '../card-controller/types.js';
import type { ViewItemManager } from '../card-controller/view/item-manager.js';
import type { ViewManagerEpoch } from '../card-controller/view/types.js';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types.js';
import type {
  AdvancedCameraCardConfig,
  CardWideConfig,
} from '../config/schema/types.js';
import type { RawAdvancedCameraCardConfig } from '../config/types.js';
import type { DeviceRegistryManager } from '../ha/registry/device/index.js';
import type { HomeAssistant } from '../ha/types.js';
import viewsStyle from '../scss/views.scss?inline';
import { contentsChanged } from '../utils/basic.js';
import type { UnifiedQueryBuilder } from '../view/unified-query-builder.js';

import './surround.js';
// As a special case: The diagnostics view is not dynamically loaded in case
// something goes wrong.
import './diagnostics.js';

@customElement('advanced-camera-card-views')
export class AdvancedCameraCardViews extends LitElement {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public stateWatcher?: StateWatcherSubscriptionInterface;

  @property({ attribute: false })
  public viewManagerEpoch?: ViewManagerEpoch;

  @property({ attribute: false })
  public cameraManagerEpoch?: CameraManagerEpoch;

  @property({ attribute: false })
  public preservedFrameManager?: PreservedFrameManager;

  @property({ attribute: false })
  public foldersManager?: FoldersManager;

  @property({ attribute: false })
  public queryBuilder?: UnifiedQueryBuilder;

  @property({ attribute: false })
  public viewItemManager?: ViewItemManager;

  @property({ attribute: false })
  public config?: AdvancedCameraCardConfig;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public rawConfig?: RawAdvancedCameraCardConfig;

  @property({ attribute: false })
  public hide?: boolean;

  @property({ attribute: false })
  public microphoneManager?: MicrophoneManager;

  @property({ attribute: false })
  public microphoneState?: MicrophoneState;

  @property({ attribute: false })
  public call?: CallSession;

  @property({ attribute: false })
  public callConnecting?: boolean;

  @property({ attribute: false })
  public locked?: boolean;

  @property({ attribute: false })
  public drawerPinned?: boolean;

  @property({ attribute: false, hasChanged: contentsChanged })
  public triggeredCameraIDs?: Set<string>;

  @property({ attribute: false })
  public deviceRegistryManager?: DeviceRegistryManager;

  @property({ attribute: false })
  public issues?: IssuePresence;

  @property({ attribute: false })
  public conditionStateManager?: ConditionStateManagerReadonlyInterface;

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('viewManagerEpoch') || changedProps.has('config')) {
      const view = this.viewManagerEpoch?.manager.getView();
      if (view?.is('live') || this._shouldLivePreload()) {
        void import('./live/index.js');
      }
      if (view?.isGalleryView()) {
        void import('./gallery/gallery.js');
      } else if (view?.isViewerView()) {
        void import('./viewer/index.js');
      } else if (view?.is('image')) {
        void import('./image.js');
      } else if (view?.is('timeline')) {
        void import('./timeline.js');
      }
    }

    if (changedProps.has('hide')) {
      if (this.hide) {
        this.setAttribute('hidden', '');
      } else {
        this.removeAttribute('hidden');
      }
    }
  }

  private _shouldLivePreload(): boolean {
    const view = this.viewManagerEpoch?.manager.getView();
    return (
      // Special case: Never preload for diagnostics -- we want that to be as
      // minimal as possible.
      !!this.config?.live.preload && !view?.is('diagnostics')
    );
  }

  protected render(): TemplateResult | void {
    // Only essential items should be added to the below list, since we want the
    // overall views pane to render in ~almost all cases (e.g. for a camera
    // initialization error to display, `view` and `cameraConfig` may both be
    // undefined, but we still want to render).
    if (!this.hass || !this.config || !this.cardWideConfig) {
      return html``;
    }

    const view = this.viewManagerEpoch?.manager.getView();

    // Render but hide the live view if there's a message, or if it's preload
    // mode and the view is not live.
    const liveClasses = {
      hidden: this._shouldLivePreload() && !view?.is('live'),
    };
    const overallClasses = {
      hidden: !!this.hide,
    };

    const thumbnailConfig = view?.is('live')
      ? this.config.live.controls.thumbnails
      : view?.isViewerView()
        ? this.config.media_viewer.controls.thumbnails
        : view?.is('timeline')
          ? this.config.timeline.controls.thumbnails
          : undefined;

    const miniTimelineConfig = view?.is('live')
      ? this.config.live.controls.timeline
      : view?.isViewerView()
        ? this.config.media_viewer.controls.timeline
        : undefined;

    const cameraManager = this.cameraManagerEpoch?.manager;
    const cameraConfig = view?.camera
      ? cameraManager?.getStore().getCameraConfig(view.camera) ?? null
      : null;

    return html` <advanced-camera-card-surround
      class="${classMap(overallClasses)}"
      .hass=${this.hass}
      .viewManagerEpoch=${this.viewManagerEpoch}
      .thumbnailConfig=${!this.hide ? thumbnailConfig : undefined}
      .timelineConfig=${!this.hide ? miniTimelineConfig : undefined}
      .cameraManagerEpoch=${this.cameraManagerEpoch}
      .foldersManager=${this.foldersManager}
      .queryBuilder=${this.queryBuilder}
      .conditionStateManager=${this.conditionStateManager}
      .viewItemManager=${this.viewItemManager}
      .cardWideConfig=${this.cardWideConfig}
      .locked=${this.locked}
      .drawerPinned=${this.drawerPinned}
    >
      ${!this.hide && view?.is('image')
        ? html` <advanced-camera-card-image
            .imageConfig=${this.config.image}
            .viewManagerEpoch=${this.viewManagerEpoch}
            .hass=${this.hass}
            .cameraConfig=${cameraConfig}
          >
          </advanced-camera-card-image>`
        : ``}
      ${!this.hide && view?.isGalleryView()
        ? html` <advanced-camera-card-gallery
            .hass=${this.hass}
            .viewManagerEpoch=${this.viewManagerEpoch}
            .galleryConfig=${this.config.media_gallery}
            .cameraManagerEpoch=${this.cameraManagerEpoch}
            .foldersManager=${this.foldersManager}
            .queryBuilder=${this.queryBuilder}
            .viewItemManager=${this.viewItemManager}
            .cardWideConfig=${this.cardWideConfig}
          >
          </advanced-camera-card-gallery>`
        : ``}
      ${!this.hide && view?.isViewerView()
        ? html`
            <advanced-camera-card-viewer
              .hass=${this.hass}
              .viewManagerEpoch=${this.viewManagerEpoch}
              .viewerConfig=${this.config.media_viewer}
              .cameraManagerEpoch=${this.cameraManagerEpoch}
              .foldersManager=${this.foldersManager}
              .cardWideConfig=${this.cardWideConfig}
              .viewItemManager=${this.viewItemManager}
            >
            </advanced-camera-card-viewer>
          `
        : ``}
      ${!this.hide && view?.is('timeline')
        ? html` <advanced-camera-card-timeline
            .hass=${this.hass}
            .viewManagerEpoch=${this.viewManagerEpoch}
            .timelineConfig=${this.config.timeline}
            .cameraManagerEpoch=${this.cameraManagerEpoch}
            .conditionStateManager=${this.conditionStateManager}
            .foldersManager=${this.foldersManager}
            .queryBuilder=${this.queryBuilder}
            .viewItemManager=${this.viewItemManager}
            .cardWideConfig=${this.cardWideConfig}
          >
          </advanced-camera-card-timeline>`
        : ``}
      ${!this.hide && view?.is('diagnostics')
        ? html` <advanced-camera-card-diagnostics
            .hass=${this.hass}
            .rawConfig=${this.rawConfig}
            .deviceRegistryManager=${this.deviceRegistryManager}
            .issues=${this.issues}
            .microphoneDiagnostics=${this.microphoneManager?.getDiagnostics()}
          >
          </advanced-camera-card-diagnostics>`
        : ``}
      ${
        // Note: Subtle difference in condition below vs the other views in
        // order to always render the live view for live.preload mode.
        this._shouldLivePreload() || (!this.hide && view?.is('live'))
          ? html`
              <advanced-camera-card-live
                .hass=${this.hass}
                .stateWatcher=${this.stateWatcher}
                .viewManagerEpoch=${this.viewManagerEpoch}
                .liveConfig=${this.config.live}
                .cameraManagerEpoch=${this.cameraManagerEpoch}
                .preservedFrameManager=${this.preservedFrameManager}
                .cardWideConfig=${this.cardWideConfig}
                .microphoneManager=${this.microphoneManager}
                .microphoneState=${this.microphoneState}
                .call=${this.call}
                .callConnecting=${this.callConnecting}
                .locked=${this.locked}
                .triggeredCameraIDs=${this.triggeredCameraIDs}
                class="${classMap(liveClasses)}"
              >
              </advanced-camera-card-live>
            `
          : ``
      }
    </advanced-camera-card-surround>`;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(viewsStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-views': AdvancedCameraCardViews;
  }
}
