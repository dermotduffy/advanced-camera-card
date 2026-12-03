import type { CameraManager } from '../camera-manager/manager';
import type { FoldersManager } from '../card-controller/folders/manager';
import {
  getClosestItems,
  getFurthestItem,
  getViewItemSortKey,
  sortItems,
} from '../card-controller/view/sort';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import { sortByKeyWithLimit, type QueryOrder } from '../query-source';
import type { ViewItem } from '../view/item';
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
    const limit = query.getLimit();
    const limitOption = limit === null ? {} : { limit };

    // Execute media queries
    const mediaQueries = query.getMediaQueries();
    if (mediaQueries.length > 0) {
      const items = await this._cameraManager.executeMediaQueries(
        mediaQueries.map((node) => ({ ...node, ...limitOption })),
        { allowCached: options?.allowCached },
      );
      allItems.push(...(items ?? []));
    }

    // Execute folder queries
    const folderQueries = query.getFolderQueries();
    for (const folderQuery of folderQueries) {
      const items = await this._foldersManager.expandFolder(
        { ...folderQuery, ...limitOption },
        this._conditionStateManager.getState(),
        { allowCached: options?.allowCached },
      );
      allItems.push(...(items ?? []));
    }

    // Each query stops at the limit by itself: the limit is re-applied here
    // across the full merged set.
    return sortItems(
      limit === null
        ? allItems
        : sortByKeyWithLimit(allItems, getViewItemSortKey, { limit }),
    );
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
   * Extend a query by the `chunkSize` items nearest to `existingResults` in
   * `direction`.
   */
  public async extend(
    query: UnifiedQuery,
    existingResults: ViewItem[],
    direction: QueryExtendDirection,
    chunkSize: number,
    options?: QueryRunnerOptions,
  ): Promise<{ query: UnifiedQuery; results: ViewItem[] } | null> {
    const furthest = getFurthestItem(existingResults, direction);
    if (!furthest) {
      return null;
    }

    const items: ViewItem[] = [];

    // The camera manager can only page from a start time.
    const mediaQueries = query.getMediaQueries();
    const furthestTime = furthest.getStartTime();

    if (mediaQueries.length && furthestTime) {
      const media = await this._cameraManager.extendMediaQueries(
        mediaQueries,
        existingResults,
        direction,
        furthestTime,
        chunkSize,
        { allowCached: options?.allowCached },
      );
      items.push(...(media ?? []));
    }

    const order: QueryOrder = direction === 'earlier' ? 'newest-first' : 'oldest-first';
    for (const folderQuery of query.getFolderQueries()) {
      const folderItems = await this._foldersManager.expandFolder(
        {
          ...folderQuery,
          limit: chunkSize,
          order,
          cursor: getViewItemSortKey(furthest),
        },
        this._conditionStateManager.getState(),
        { allowCached: options?.allowCached },
      );
      items.push(...(folderItems ?? []));
    }

    // Only the `chunkSize` items nearest to `furthest` are added. Each query
    // stops at its own limit: `chunkSize` is applied here across all of them.
    const chunk = getClosestItems(items, furthest, direction, chunkSize);

    // New items that are not past `furthest` are all added, as a previous fetch
    // may have missed them (e.g. several media started in the same second, but
    // the previous fetch only returned some of them due to its limit).
    const missed = getClosestItems(
      items,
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
