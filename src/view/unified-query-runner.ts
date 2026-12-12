import type { CameraManager } from '../camera-manager/manager';
import type { FoldersManager } from '../card-controller/folders/manager';
import {
  getFurthestItem,
  getViewItemSortKey,
  sortItems,
} from '../card-controller/view/sort';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import {
  sortByKeyWithLimit,
  type LimitedDataQuery,
  type QueryCursor,
} from '../query-source';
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
    const span = query.getSpan();
    if (!span) {
      return sortItems(await this._fetchFromQuery(query, {}, options));
    }
    if (span.reference === 'last') {
      return sortItems(
        await this._fetchFromQuery(query, { limit: span.before }, options),
      );
    }

    const [before, after] = await Promise.all([
      this._fetchBeyondCursor(query, span.reference, span.before, 'before', options),
      this._fetchBeyondCursor(
        query,
        // Explicitly include the reference item, so the span covers it.
        { ...span.reference, inclusive: true },
        span.after,
        'after',
        options,
      ),
    ]);
    return sortItems([...before, ...after]);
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
   * Fetch the `chunkSize` items nearest to `existingResults` in `direction`.
   */
  public async fetchChunk(
    query: UnifiedQuery,
    existingResults: ViewItem[],
    chunkSize: number,
    direction: QueryExtendDirection,
    options?: QueryRunnerOptions,
  ): Promise<ViewItem[] | null> {
    const furthest = getFurthestItem(existingResults, direction);
    if (!furthest) {
      return null;
    }

    const chunk = await this._fetchBeyondCursor(
      query,
      getViewItemSortKey(furthest),
      chunkSize,
      direction,
      options,
    );
    return chunk.length ? chunk : null;
  }

  private async _fetchBeyondCursor(
    query: UnifiedQuery,
    cursor: QueryCursor,
    chunkSize: number,
    direction: QueryExtendDirection,
    options?: QueryRunnerOptions,
  ): Promise<ViewItem[]> {
    return await this._fetchFromQuery(
      query,
      {
        limit: chunkSize,
        order: direction === 'before' ? 'newest-first' : 'oldest-first',
        cursor,
      },
      options,
    );
  }

  private async _fetchFromQuery(
    query: UnifiedQuery,
    request: Partial<LimitedDataQuery>,
    options?: QueryRunnerOptions,
  ): Promise<ViewItem[]> {
    const items: ViewItem[] = [];

    const mediaQueries = query.getMediaQueries();
    if (mediaQueries.length) {
      const media = await this._cameraManager.executeMediaQueries(
        mediaQueries.map((node) => ({ ...node, ...request })),
        { allowCached: options?.allowCached },
      );
      items.push(...(media ?? []));
    }

    for (const folderQuery of query.getFolderQueries()) {
      const folderItems = await this._foldersManager.expandFolder(
        { ...folderQuery, ...request },
        this._conditionStateManager.getState(),
        { allowCached: options?.allowCached },
      );
      items.push(...(folderItems ?? []));
    }

    // Each node keeps `limit` results by itself, so the runner keeps `limit` of
    // all their results together.
    return request.limit === undefined
      ? items
      : sortByKeyWithLimit(items, getViewItemSortKey, request);
  }
}
