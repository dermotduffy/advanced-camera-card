import type { LitElement, ReactiveController } from 'lit';

import { getViewItemSortKey } from '../../card-controller/view/sort';
import type { ViewManagerEpoch } from '../../card-controller/view/types';
import type { GalleryExtendEvent } from '../../components/gallery/types';
import {
  thumbnailsControlBaseDefaults,
  type ThumbnailsControlBaseConfig,
} from '../../config/schema/common/controls/thumbnails';
import { getItemsBeyondCursor } from '../../query-source';
import type { ViewItem } from '../../view/item';
import { ViewItemClassifier } from '../../view/item-classifier';
import type { QueryExtendDirection } from '../../view/types';
import type { View } from '../../view/view';
import {
  getThumbnailDimensions,
  setThumbnailDimensionsStyle,
} from '../thumbnail/dimensions';
import {
  DETAILS_PANEL_WIDTH,
  resolveThumbnailStyle,
  type ResolvedThumbnailStyle,
} from '../thumbnail/resolve-style';
import type { GalleryColumnCountRoundMethod } from './gallery-core-controller';

// The narrowest a media column may be, regardless of the thumbnail size.
const MEDIA_DETAILS_PANEL_COLUMN_WIDTH_MIN = 250;

// A folder details panel shows only a name, a count and a date range so needs
// less space.
const FOLDER_DETAILS_PANEL_WIDTH = 170;

export class GalleryController implements ReactiveController {
  private _host: LitElement;
  private _items: ViewItem[] | null = null;
  private _scrollTarget: ViewItem | null = null;
  private _foldersOnly = false;
  private _width: number | null = null;

  private _thumbnailConfig: ThumbnailsControlBaseConfig | null = null;
  private _resolvedStyle: ResolvedThumbnailStyle | null = null;

  private _resizeObserver: ResizeObserver;

  public constructor(host: LitElement) {
    this._host = host;
    this._host.addController(this);

    this._resizeObserver = new ResizeObserver(() => this._setWidth());
  }

  public hostConnected(): void {
    this._resizeObserver.observe(this._host);
  }

  public hostDisconnected(): void {
    this._resizeObserver.disconnect();
    this._width = null;
    this._setResolvedStyle();
  }

  public getItems(): ViewItem[] | null {
    return this._items;
  }

  public getScrollTarget(): ViewItem | null {
    return this._scrollTarget;
  }

  private _setWidth(): void {
    const width = this._host.clientWidth;
    if (width === this._width) {
      return;
    }
    this._width = width;

    if (this._setResolvedStyle()) {
      this._host.requestUpdate();
    }
  }

  private _setResolvedStyle(): boolean {
    const previous = this._resolvedStyle;
    this._resolvedStyle = this._thumbnailConfig
      ? resolveThumbnailStyle(this._thumbnailConfig, {
          placement: 'grid',
          availableWidth: this._width ?? undefined,
        })
      : null;
    return this._resolvedStyle !== previous;
  }

  /**
   * Set items from view query results.
   * Media is reversed so newest appears first in the gallery.
   */
  public setItemsFromView(newView?: View | null, oldView?: View | null): void {
    const newResults = newView?.queryResults?.getResults() ?? null;
    this._scrollTarget = newView ? this._getScrollTarget(newView) : null;
    if (newResults === null) {
      this._items = null;
      return;
    }

    if (!this._items || oldView?.queryResults?.getResults() !== newResults) {
      // Gallery places the most recent media at the top (the query results
      // place the most recent media at the end for use in the viewer).
      this._items = [...newResults].reverse();
    }

    this._foldersOnly = this._items?.every((item) => ViewItemClassifier.isFolder(item));
  }

  /**
   * Get the result the gallery scrolls to: the selected result, otherwise the
   * result at the reference of the query's span, otherwise the next result
   * after that reference.
   */
  private _getScrollTarget(view: View): ViewItem | null {
    const selected = view.queryResults?.getSelectedResult();
    if (selected) {
      return selected;
    }
    const span = view.query?.getSpan();
    const results = view.queryResults?.getResults();
    if (!span || span.reference === 'last' || !results) {
      return null;
    }
    return (
      getItemsBeyondCursor(
        results,
        getViewItemSortKey,
        { ...span.reference, inclusive: true },
        'oldest-first',
      )[0] ?? null
    );
  }

  public setThumbnailConfig(thumbnailConfig?: ThumbnailsControlBaseConfig): void {
    this._thumbnailConfig = thumbnailConfig ?? null;
    this._setResolvedStyle();

    setThumbnailDimensionsStyle(
      this._host,
      thumbnailConfig ?? thumbnailsControlBaseDefaults,
    );
  }

  public getResolvedThumbnailStyle(): ResolvedThumbnailStyle | null {
    return this._resolvedStyle;
  }

  public getColumnWidth(): number {
    const { width } = getThumbnailDimensions(
      this._thumbnailConfig ?? thumbnailsControlBaseDefaults,
    );
    if (this._resolvedStyle !== 'panel') {
      return width;
    }

    return this._foldersOnly
      ? width + FOLDER_DETAILS_PANEL_WIDTH
      : Math.max(MEDIA_DETAILS_PANEL_COLUMN_WIDTH_MIN, width + DETAILS_PANEL_WIDTH);
  }

  public getColumnCountRoundMethod(): GalleryColumnCountRoundMethod {
    return this._resolvedStyle === 'panel' ? 'floor' : 'ceil';
  }

  public async extend(
    ev: CustomEvent<GalleryExtendEvent>,
    direction: QueryExtendDirection,
    viewManagerEpoch?: ViewManagerEpoch,
  ): Promise<void> {
    await viewManagerEpoch?.manager.setViewWithExtendedQuery(direction);
    ev.detail.resolve();
  }
}
