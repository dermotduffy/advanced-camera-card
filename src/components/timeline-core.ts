import {
  css,
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { createRef, ref, type Ref } from 'lit/directives/ref.js';
import type { IdType } from 'vis-timeline/esnext';

import type { CameraManagerEpoch } from '../camera-manager/lifecycle';
import type { FoldersManager } from '../card-controller/folders/manager';
import type { ViewItemManager } from '../card-controller/view/item-manager';
import type { ViewManagerEpoch } from '../card-controller/view/types';
import type { ResolvedThumbnailStyle } from '../components-lib/thumbnail/resolve-style';
import { TimelineController } from '../components-lib/timeline/controller';
import {
  ThumbnailDataRequestEvent,
  type ThumbnailDataRequest,
  type TimelineItemClickAction,
} from '../components-lib/timeline/types';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import type { ThumbnailsControlBaseConfig } from '../config/schema/common/controls/thumbnails';
import type { TimelineCoreComponentConfig } from '../config/schema/common/controls/timeline';
import type { CardWideConfig } from '../config/schema/types';
import type { HomeAssistant } from '../ha/types';
import { localize } from '../localize/localize';
import timelineCoreStyle from '../scss/timeline-core.scss?inline';
import { contentsChanged } from '../utils/basic';
import type { UnifiedQueryBuilder } from '../view/unified-query-builder';

import './date-picker.js';

import type { AdvancedCameraCardDatePicker, DatePickerEvent } from './date-picker.js';

import './icon';

import { renderNotificationBlockFromText } from './notification/block';

import './thumbnail/thumbnail.js';

/**
 * A simple thumbnail wrapper class for use in the timeline where Lit data
 * bindings are not available.
 */
@customElement('advanced-camera-card-timeline-thumbnail')
export class AdvancedCameraCardTimelineThumbnail extends LitElement {
  @property({ attribute: true })
  public item?: IdType;

  @property({ attribute: 'thumbnail-style' })
  public thumbnailStyle?: ResolvedThumbnailStyle;

  static styles = css`
    advanced-camera-card-thumbnail {
      height: var(--advanced-camera-card-thumbnail-height);
      width: var(--advanced-camera-card-thumbnail-width);
    }
    advanced-camera-card-thumbnail[thumbnail-style='panel'] {
      width: var(--advanced-camera-card-thumbnail-with-details-panel-width);

      /* Keep the full size height so the details fit beside a wide image. */
      height: var(--advanced-camera-card-thumbnail-size);
    }
  `;

  /**
   * Master render method.
   * @returns A rendered template.
   */
  protected render(): TemplateResult | void {
    if (!this.item) {
      return html``;
    }

    /* Special note on what's going on here:
     *
     * This component does not have access to a variety of properties required
     * to render a thumbnail component, as there's no way to pass them in via the
     * string-based tooltip that timeline supports. Instead dispatch an event to
     * request HASS which the timeline adds to the event object before execution
     * continues.
     */

    const dataRequest: ThumbnailDataRequest = {
      item: this.item,
    };
    this.dispatchEvent(
      new ThumbnailDataRequestEvent(
        `advanced-camera-card:timeline:thumbnail-data-request`,
        {
          composed: true,
          bubbles: true,
          detail: dataRequest,
        },
      ),
    );

    if (
      !dataRequest.hass ||
      !dataRequest.cameraManagerEpoch ||
      !dataRequest.viewItemManager ||
      !dataRequest.media ||
      !dataRequest.viewManagerEpoch
    ) {
      return html``;
    }

    return html` <advanced-camera-card-thumbnail
      .hass=${dataRequest.hass}
      .cameraManagerEpoch=${dataRequest.cameraManagerEpoch}
      .viewItemManager=${dataRequest.viewItemManager}
      .item=${dataRequest.media}
      .viewManagerEpoch=${dataRequest.viewManagerEpoch}
      .thumbnailStyle=${this.thumbnailStyle}
      .size=${dataRequest.size}
      .aspectRatio=${dataRequest.aspectRatio}
    >
    </advanced-camera-card-thumbnail>`;
  }
}

@customElement('advanced-camera-card-timeline-core')
export class AdvancedCameraCardTimelineCore extends LitElement {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public viewManagerEpoch?: ViewManagerEpoch;

  @property({ attribute: false, hasChanged: contentsChanged })
  public timelineConfig?: TimelineCoreComponentConfig;

  @property({ attribute: false })
  public thumbnailConfig?: ThumbnailsControlBaseConfig;

  // Whether or not this is a mini-timeline (in mini-mode the component takes a
  // supportive role for other views).
  @property({ attribute: true, type: Boolean, reflect: true })
  public mini = false;

  @property({ attribute: false })
  public cameraManagerEpoch?: CameraManagerEpoch;

  @property({ attribute: false })
  public foldersManager?: FoldersManager;

  @property({ attribute: false })
  public queryBuilder?: UnifiedQueryBuilder;

  @property({ attribute: false })
  public conditionStateManager?: ConditionStateManagerReadonlyInterface;

  @property({ attribute: false })
  public viewItemManager?: ViewItemManager;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public itemClickAction?: TimelineItemClickAction;

  @property({ type: Boolean, reflect: true })
  public locked?: boolean;

  private _refDatePicker: Ref<AdvancedCameraCardDatePicker> = createRef();
  private _refTimeline: Ref<HTMLElement> = createRef();
  private _controller: TimelineController = new TimelineController(this);

  protected render(): TemplateResult | void {
    if (!this.hass || !this.timelineConfig) {
      return;
    }

    const view = this.viewManagerEpoch?.manager.getView();
    const isAwaitingAnyQuery = !!view?.context?.loading?.query && !view.query;

    if (isAwaitingAnyQuery) {
      if (!this.mini) {
        return renderNotificationBlockFromText(localize('error.awaiting_media'), {
          icon: 'mdi:chart-gantt',
          in_progress: true,
        });
      }
      return;
    }

    if (!view?.query || !view.query.hasNodes()) {
      if (!this.mini) {
        return renderNotificationBlockFromText(
          localize('error.no_camera_or_media_for_timeline'),
          { icon: 'mdi:chart-gantt' },
        );
      }
      return;
    }

    const panMode = this._controller.getEffectivePanMode();

    const panTitle =
      panMode === 'pan'
        ? localize('config.common.controls.timeline.pan_modes.pan')
        : panMode === 'seek'
          ? localize('config.common.controls.timeline.pan_modes.seek')
          : panMode === 'seek-in-media'
            ? localize('config.common.controls.timeline.pan_modes.seek-in-media')
            : localize('config.common.controls.timeline.pan_modes.seek-in-camera');
    const panIcon =
      panMode === 'pan'
        ? 'mdi:pan-horizontal'
        : panMode === 'seek'
          ? 'mdi:filmstrip-box-multiple'
          : panMode === 'seek-in-media'
            ? 'mdi:play-box-lock'
            : 'mdi:camera-lock';

    return html` <div
      @advanced-camera-card:timeline:thumbnail-data-request=${this._controller
        .handleThumbnailDataRequest}
      class="timeline"
      ${ref(this._refTimeline)}
    >
      <div class="timeline-tools">
        ${this._controller.shouldSupportSeeking()
          ? html` <advanced-camera-card-icon
              .icon=${{ icon: panIcon }}
              @click=${() => this._controller.cyclePanMode()}
              aria-label="${panTitle}"
              title="${panTitle}"
            >
            </advanced-camera-card-icon>`
          : ''}
        <advanced-camera-card-date-picker
          ${ref(this._refDatePicker)}
          @advanced-camera-card:date-picker:change=${(
            ev: CustomEvent<DatePickerEvent>,
          ) => {
            if (ev.detail.date) {
              this._controller.setTimelineDate(ev.detail.date);
            }
          }}
        >
        </advanced-camera-card-date-picker>
      </div>
    </div>`;
  }

  /**
   * Determine if the component should be updated.
   * @param _changedProps The changed properties.
   * @returns
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected shouldUpdate(_changedProps: PropertyValues): boolean {
    return !!this.hass && !!this.cameraManagerEpoch;
  }

  /**
   * Called when an update will occur.
   * @param changedProps The changed properties
   */
  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('hass')) {
      this._controller.setHass(this.hass ?? null);
    }

    if (
      [
        'viewManagerEpoch',
        'cameraManagerEpoch',
        'viewItemManager',
        'timelineConfig',
        'mini',
        'thumbnailConfig',
        'conditionStateManager',
        'foldersManager',
        'queryBuilder',
      ].some((prop) => changedProps.has(prop))
    ) {
      this._controller.setOptions({
        cameraManagerEpoch: this.cameraManagerEpoch,
        foldersManager: this.foldersManager,
        queryBuilder: this.queryBuilder,
        viewItemManager: this.viewItemManager,
        conditionStateManager: this.conditionStateManager,
        timelineConfig: this.timelineConfig,
        mini: this.mini,
        thumbnailConfig: this.thumbnailConfig,
        query: this.viewManagerEpoch?.manager.getView()?.query ?? undefined,
      });
    }
  }

  protected updated(changedProperties: PropertyValues): void {
    super.updated(changedProperties);

    const element = this._refTimeline.value;
    const view = this.viewManagerEpoch?.manager.getView();

    if (!element || !view) {
      this._controller.destroyTimeline();
    } else if (this._controller.createTimelineIfNecessary(element, view)) {
      // If the timeline was just created, give it one frame to draw itself.
      // Failure to do so may result in subsequent calls to
      // `this._timeline.setwindow()` being entirely ignored. Example case:
      // Clicking the timeline control on a recording thumbnail.
      window.requestAnimationFrame(() =>
        this._controller.setView(this.viewManagerEpoch ?? null),
      );
      return;
    }

    void this._controller.setView(this.viewManagerEpoch ?? null);
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(timelineCoreStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-timeline-thumbnail': AdvancedCameraCardTimelineThumbnail;
    'advanced-camera-card-timeline-core': AdvancedCameraCardTimelineCore;
  }
}
