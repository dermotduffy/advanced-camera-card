import type { CameraManager } from '../camera-manager/manager';
import type { FoldersManager } from '../card-controller/folders/manager';
import {
  getFurthestItem,
  getViewItemSortKey,
  sortItems,
} from '../card-controller/view/sort';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import { sortByKeyWithLimit, type LimitedDataQuery } from '../query-source';
import type { ViewItem } from '../view/item';
import type { QueryExtendDirection } from '../view/types';
import type { QuerySpan, UnifiedQuery } from '../view/unified-query';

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
      return sortItems(await this._fetch(query, {}, options));
    }
    if (span.reference === 'last') {
      return sortItems(await this._fetch(query, { limit: span.before }, options));
    }

    const [before, after] = await Promise.all([
      this._fetch(
        query,
        { limit: span.before, order: 'newest-first', cursor: span.reference },
        options,
      ),
      this._fetch(
        query,
        {
          limit: span.after,
          order: 'oldest-first',
          cursor: {
            ...span.reference,
            // Explicitly include the reference item, so the span covers it.
            inclusive: true,
          },
        },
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

    const chunk = await this._fetch(
      query,
      {
        limit: chunkSize,
        order: direction === 'before' ? 'newest-first' : 'oldest-first',
        cursor: getViewItemSortKey(furthest),
      },
      options,
    );
    if (!chunk.length) {
      return null;
    }

    // The runner widens the query's span by the chunk, so the query still covers
    // every result shown.
    const span = query.getSpan();
    return {
      query: span
        ? query.cloneWithSpan(this._getExtendedSpan(span, direction, chunkSize))
        : query,
      results: sortItems([...existingResults, ...chunk]),
    };
  }

  // Returns the span widened by the chunk size on the side of the new results.
  private _getExtendedSpan(
    span: QuerySpan,
    direction: QueryExtendDirection,
    chunkSize: number,
  ): QuerySpan {
    // A span from the last result counts back from it, so results added after it
    // grow `before` too.
    return direction === 'after' && span.reference !== 'last'
      ? { ...span, after: span.after + chunkSize }
      : { ...span, before: span.before + chunkSize };
  }

  private async _fetch(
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
