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

import { actionHandler } from '../action-handler-directive.js';
import type { CameraManagerEpoch } from '../camera-manager/lifecycle.js';
import type { FoldersManager } from '../card-controller/folders/manager.js';
import type { ViewItemManager } from '../card-controller/view/item-manager.js';
import { RemoveContextViewModifier } from '../card-controller/view/modifiers/remove-context.js';
import type { ViewManagerEpoch } from '../card-controller/view/types.js';
import {
  getUpFolderItem,
  navigateDownIntoFolder,
  navigateToMedia,
  navigateUp,
  type FolderNavigationParamaters,
} from '../components-lib/navigation.js';
import {
  getThumbnailCarouselSlides,
  type ThumbnailCarouselSlides,
} from '../components-lib/thumbnail/carousel-slides.js';
import { setThumbnailDimensionsStyle } from '../components-lib/thumbnail/dimensions.js';
import {
  resolveThumbnailStyle,
  type ResolvedThumbnailStyle,
} from '../components-lib/thumbnail/resolve-style.js';
import type { ThumbnailsControlConfig } from '../config/schema/common/controls/thumbnails.js';
import type { CardWideConfig } from '../config/schema/types.js';
import type { HomeAssistant } from '../ha/types.js';
import thumbnailCarouselStyle from '../scss/thumbnail-carousel.scss?inline';
import type { Interaction } from '../types.js';
import { stopEventFromActivatingCardWideActions } from '../utils/action.js';
import type { CarouselDirection } from '../utils/embla/carousel-controller.js';
import { fireAdvancedCameraCardEvent } from '../utils/fire-advanced-camera-card-event.js';
import { showMediaInfoNotification } from '../utils/media-actions.js';
import { ViewItemClassifier } from '../view/item-classifier.js';
import type { ViewFolder, ViewItem, ViewMedia } from '../view/item.js';
import { UnifiedQueryBuilder } from '../view/unified-query-builder.js';
import { getBooleanQueryFilter } from '../view/utils/query-filter.js';

import './carousel.js';
import './thumbnail/thumbnail.js';

interface ThumbnailMediaSelect {
  media: ViewMedia;
}

@customElement('advanced-camera-card-thumbnail-carousel')
export class AdvancedCameraCardThumbnailCarousel extends LitElement {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public viewManagerEpoch?: ViewManagerEpoch;

  @property({ attribute: false })
  public cameraManagerEpoch?: CameraManagerEpoch;

  @property({ attribute: false })
  public foldersManager?: FoldersManager;

  @property({ attribute: false })
  public viewItemManager?: ViewItemManager;

  @property({ attribute: false })
  public config?: ThumbnailsControlConfig;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public fadeThumbnails = false;

  @property({ type: Boolean, reflect: true })
  public locked?: boolean;

  private _thumbnails: TemplateResult[] = [];
  private _builder: UnifiedQueryBuilder | null = null;

  private _getFolderNavOptions(): FolderNavigationParamaters | undefined {
    return this.viewManagerEpoch && this.foldersManager && this._builder
      ? {
          viewManagerEpoch: this.viewManagerEpoch,
          foldersManager: this.foldersManager,
          builder: this._builder,
        }
      : undefined;
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (
      (changedProps.has('cameraManagerEpoch') || changedProps.has('foldersManager')) &&
      this.cameraManagerEpoch &&
      this.foldersManager
    ) {
      this._builder = new UnifiedQueryBuilder(
        this.cameraManagerEpoch.manager,
        this.foldersManager,
      );
    }

    if (changedProps.has('config')) {
      setThumbnailDimensionsStyle(this, this.config ?? null);
      const direction = this._getDirection();
      if (direction) {
        this.setAttribute('direction', direction);
      } else {
        this.removeAttribute('direction');
      }
    }

    const renderProperties = [
      'cameraManagerEpoch',
      'config',
      'transitionEffect',
      'viewManagerEpoch',
    ] as const;
    if (renderProperties.some((prop) => changedProps.has(prop))) {
      this._thumbnails = this._renderThumbnails();
    }

    if (changedProps.has('viewManagerEpoch')) {
      this.style.setProperty(
        '--advanced-camera-card-carousel-thumbnail-opacity',
        !this.fadeThumbnails || this._getSelectedSlide() === null ? '1.0' : '0.4',
      );
    }
  }

  private _getSlides(upFolder: ViewFolder | null): ThumbnailCarouselSlides | null {
    if (!this.config) {
      return null;
    }
    const queryResults = this.viewManagerEpoch?.manager.getView()?.queryResults;
    return getThumbnailCarouselSlides({
      results: queryResults?.getResults() ?? [],
      selected: queryResults?.getSelectedResult() ?? null,
      order: this.config.order,
      upFolder,
    });
  }

  private _getSelectedSlide(): number | null {
    const upFolder = getUpFolderItem(this._getFolderNavOptions());
    return this._getSlides(upFolder)?.selectedIndex ?? null;
  }

  private _handleMediaClick(item: ViewMedia): void {
    fireAdvancedCameraCardEvent<ThumbnailMediaSelect>(
      this,
      'thumbnails-carousel:media-select',
      { media: item },
    );
    if (this.viewManagerEpoch) {
      navigateToMedia(item, {
        viewManagerEpoch: this.viewManagerEpoch,
        modifiers: [new RemoveContextViewModifier(['timeline', 'mediaViewer'])],
      });
    }
  }

  private _renderThumbnail(
    item: ViewItem,
    selected: boolean,
    clickCallback: (item: ViewItem, ev: Event) => void,
    seekTarget?: Date,
    filterReviewed?: boolean,
    filterFavorite?: boolean,
  ): TemplateResult {
    const classes = {
      embla__slide: true,
      'slide-selected': selected,
    };

    return html` <advanced-camera-card-thumbnail
      clickable
      class="${classMap(classes)}"
      .cameraManagerEpoch=${this.cameraManagerEpoch}
      .hass=${this.hass}
      .filterReviewed=${filterReviewed}
      .filterFavorite=${filterFavorite}
      .item=${item}
      .viewManagerEpoch=${this.viewManagerEpoch}
      .viewItemManager=${this.viewItemManager}
      .seek=${seekTarget &&
      ViewItemClassifier.isMedia(item) &&
      item.includesTime(seekTarget)
        ? seekTarget
        : undefined}
      .thumbnailStyle=${this._getResolvedThumbnailStyle() ?? undefined}
      .size=${this.config?.size}
      .aspectRatio=${this.config?.aspect_ratio}
      ?show_favorite_control=${this.config?.show_favorite_control}
      ?show_timeline_control=${this.config?.show_timeline_control}
      ?show_download_control=${this.config?.show_download_control}
      ?show_review_control=${this.config?.show_review_control}
      ?show_info_control=${this.config?.show_info_control}
      .actionHandler=${actionHandler({ hasHold: true })}
      @action=${(ev: CustomEvent<Interaction>) => {
        stopEventFromActivatingCardWideActions(ev);

        if (ev.detail.action === 'tap') {
          clickCallback(item, ev);
        } else if (ev.detail.action === 'hold') {
          showMediaInfoNotification(this, item, {
            hass: this.hass,
            cameraManager: this.cameraManagerEpoch?.manager,
            viewItemManager: this.viewItemManager,
            viewManagerEpoch: this.viewManagerEpoch,
            filterReviewed,
            filterFavorite,
          });
        }
      }}
    >
    </advanced-camera-card-thumbnail>`;
  }

  private _renderThumbnails(): TemplateResult[] {
    const upFolder = getUpFolderItem(this._getFolderNavOptions());
    const slides = this._getSlides(upFolder);
    if (!slides) {
      return [];
    }
    const view = this.viewManagerEpoch?.manager.getView();

    const clickHandler = (item: ViewItem, ev: Event) => {
      stopEventFromActivatingCardWideActions(ev);
      if (item === upFolder) {
        navigateUp(this._getFolderNavOptions());
      } else if (ViewItemClassifier.isMedia(item)) {
        this._handleMediaClick(item);
      } else if (ViewItemClassifier.isFolder(item)) {
        navigateDownIntoFolder(item, this._getFolderNavOptions());
      }
    };

    return slides.items.map((item, index) =>
      this._renderThumbnail(
        item,
        index === slides.selectedIndex,
        clickHandler,
        view?.context?.mediaViewer?.seek,
        getBooleanQueryFilter('reviewed', view?.query, item) ?? undefined,
        getBooleanQueryFilter('favorite', view?.query, item) ?? undefined,
      ),
    );
  }

  private _getDirection(): CarouselDirection | null {
    if (this.config?.mode === 'left' || this.config?.mode === 'right') {
      return 'vertical';
    } else if (this.config?.mode === 'above' || this.config?.mode === 'below') {
      return 'horizontal';
    }
    return null;
  }

  private _getResolvedThumbnailStyle(): ResolvedThumbnailStyle | null {
    if (!this.config) {
      return null;
    }
    return resolveThumbnailStyle(this.config, {
      placement:
        this._getDirection() === 'vertical'
          ? 'surround-vertical'
          : 'surround-horizontal',
    });
  }

  protected render(): TemplateResult | void {
    if (!this._thumbnails.length || !this.config?.mode || this.config.mode === 'none') {
      return;
    }

    return html`<advanced-camera-card-carousel
      class="${classMap({ fade: this.fadeThumbnails })}"
      direction=${this._getDirection() ?? 'horizontal'}
      .selected=${this._getSelectedSlide()}
      .dragFree=${true}
    >
      ${this._thumbnails}
    </advanced-camera-card-carousel> `;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(thumbnailCarouselStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-thumbnail-carousel': AdvancedCameraCardThumbnailCarousel;
  }
}
