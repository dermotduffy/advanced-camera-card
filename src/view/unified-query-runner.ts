import type { CameraManager } from '../camera-manager/manager';
import type { FoldersManager } from '../card-controller/folders/manager';
import {
  getClosestItems,
  getFurthestItem,
  getViewItemSortKey,
  sortItems,
} from '../card-controller/view/sort';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import { sortByKeyWithLimit } from '../query-source';
import type { ViewItem, ViewMedia } from '../view/item';
import { ViewItemClassifier } from '../view/item-classifier';
import type { QueryExtendDirection } from '../view/types';
import type { UnifiedQuery } from '../view/unified-query';

interface QueryRunnerOptions {
  allowCached?: boolean;
}

/**
 * UnifiedQueryRunner routes UnifiedQuery nodes to the appropriate managers.
 */
export class UnifiedQueryRunner {
  private _cameraManager: CameraManager;
  private _foldersManager: FoldersManager;
  private _conditionStateManager: ConditionStateManagerReadonlyInterface;

  constructor(
    cameraManager: CameraManager,
    foldersManager: FoldersManager,
    conditionStateManager: ConditionStateManagerReadonlyInterface,
  ) {
    this._cameraManager = cameraManager;
    this._foldersManager = foldersManager;
    this._conditionStateManager = conditionStateManager;
  }

  public async execute(
    query: UnifiedQuery,
    options?: QueryRunnerOptions,
  ): Promise<ViewItem[]> {
    const allItems: ViewItem[] = [];

    // Execute media queries
    const mediaQueries = query.getMediaQueries();
    if (mediaQueries.length > 0) {
      const limit = query.getLimit();
      const items = await this._cameraManager.executeMediaQueries(
        mediaQueries.map((node) => ({ ...node, ...(limit !== null && { limit }) })),
        { allowCached: options?.allowCached },
      );

      // Each media query stops at the limit by itself, so their merged media is
      // cut to it again. Only camera media is cut: folders do not currently
      // support limits.
      allItems.push(
        ...(limit === null
          ? items ?? []
          : sortByKeyWithLimit(items ?? [], getViewItemSortKey, { limit })),
      );
    }

    // Execute folder queries
    const folderQueries = query.getFolderQueries();
    for (const folderQuery of folderQueries) {
      const items = await this._foldersManager.expandFolder(
        folderQuery,
        this._conditionStateManager.getState(),
        { allowCached: options?.allowCached },
      );
      allItems.push(...(items ?? []));
    }

    return sortItems(allItems);
  }

  public areResultsFresh(resultsTimestamp: Date, query: UnifiedQuery): boolean {
    const mediaQueries = query.getMediaQueries();
    if (
      mediaQueries.length > 0 &&
      !this._cameraManager.areMediaQueriesResultsFresh(resultsTimestamp, mediaQueries)
    ) {
      return false;
    }

    const folderQueries = query.getFolderQueries();
    for (const folderQuery of folderQueries) {
      if (!this._foldersManager.areResultsFresh(resultsTimestamp, folderQuery)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Extend a query by the `chunkSize` camera media nearest to `existingResults` in
   * `direction`.
   */
  public async extend(
    query: UnifiedQuery,
    existingResults: ViewItem[],
    direction: QueryExtendDirection,
    chunkSize: number,
    options?: QueryRunnerOptions,
  ): Promise<{ query: UnifiedQuery; results: ViewItem[] } | null> {
    const mediaQueries = query.getMediaQueries();

    // Folder media is ignored (neither removed nor extended): folders do not
    // support limits, so their media can be older or newer than all the camera
    // media in `existingResults`.
    const furthest = getFurthestItem(
      existingResults.filter(
        (item): item is ViewMedia =>
          ViewItemClassifier.isMedia(item) && !!item.getCameraID(),
      ),
      direction,
    );
    const furthestTime = furthest?.getStartTime();

    if (!mediaQueries.length || !furthest || !furthestTime) {
      return null;
    }

    const media = await this._cameraManager.extendMediaQueries(
      mediaQueries,
      existingResults,
      direction,
      furthestTime,
      chunkSize,
      { allowCached: options?.allowCached },
    );

    if (!media) {
      return null;
    }

    // Only the `chunkSize` media nearest to `furthest` are added. Each query
    // stops at its own limit: `chunkSize` is applied here across all of them.
    const chunk = getClosestItems(media, furthest, direction, chunkSize);

    // New media that is not past `furthest` is all added, as a previous fetch
    // may have missed it (e.g. several media started in the same second, but
    // the previous fetch only returned some of them due to its limit).
    const missed = getClosestItems(
      media,
      furthest,
      direction === 'earlier' ? 'later' : 'earlier',
    );

    if (!chunk.length && !missed.length) {
      return null;
    }

    const limit = query.getLimit();
    return {
      query: limit === null ? query : query.cloneWithLimit(limit + chunkSize),
      results: sortItems([...existingResults, ...missed, ...chunk]),
    };
  }
}
