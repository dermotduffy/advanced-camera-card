import type { CameraManager } from '../camera-manager/manager';
import type { FoldersManager } from '../card-controller/folders/manager';
import {
  getFurthestItem,
  getViewItemSortKey,
  sortItems,
} from '../card-controller/view/sort';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import {
  QuerySource,
  sortByKeyWithLimit,
  type LimitedDataQuery,
  type QueryCursor,
  type QueryFailure,
  type QueryOutcome,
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
  ): Promise<QueryOutcome<ViewItem[]>> {
    return await this._catchQueryFailure(query, async () => {
      const span = query.getSpan();
      if (!span || span.reference === 'last') {
        const { results, failures } = await this._fetchFromQuery(
          query,
          span ? { limit: span.before } : {},
          options,
        );
        return { results: sortItems(results), failures };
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
      return {
        results: sortItems([...before.results, ...after.results]),
        failures: [...before.failures, ...after.failures],
      };
    });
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
  ): Promise<QueryOutcome<ViewItem[]> | null> {
    return await this._catchQueryFailure(query, async () => {
      const furthest = getFurthestItem(existingResults, direction);
      if (!furthest) {
        return null;
      }

      return await this._fetchBeyondCursor(
        query,
        getViewItemSortKey(furthest),
        chunkSize,
        direction,
        options,
      );
    });
  }

  // The runner treats every camera and folder of the query as failed when it
  // throws an error outside the managers themselves (e.g. while sorting).
  private async _catchQueryFailure<T>(
    query: UnifiedQuery,
    run: () => Promise<T>,
  ): Promise<T | QueryOutcome<ViewItem[]>> {
    try {
      return await run();
    } catch (error) {
      const failures: QueryFailure[] = [];
      const cameraIDs = query.getAllCameraIDs();
      if (cameraIDs.size) {
        failures.push({ error, source: QuerySource.Camera, ids: cameraIDs });
      }
      const folderIDs = new Set(
        query.getFolderQueries().map((folderQuery) => folderQuery.folder.id),
      );
      if (folderIDs.size) {
        failures.push({ error, source: QuerySource.Folder, ids: folderIDs });
      }
      return { results: [], failures };
    }
  }

  private async _fetchBeyondCursor(
    query: UnifiedQuery,
    cursor: QueryCursor,
    chunkSize: number,
    direction: QueryExtendDirection,
    options?: QueryRunnerOptions,
  ): Promise<QueryOutcome<ViewItem[]>> {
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
  ): Promise<QueryOutcome<ViewItem[]>> {
    const items: ViewItem[] = [];
    const failures: QueryFailure[] = [];

    const mediaQueries = query.getMediaQueries();
    if (mediaQueries.length) {
      const outcome = await this._cameraManager.executeMediaQueries(
        mediaQueries.map((node) => ({ ...node, ...request })),
        { allowCached: options?.allowCached },
      );
      items.push(...outcome.results);
      failures.push(...outcome.failures);
    }

    for (const folderQuery of query.getFolderQueries()) {
      const outcome = await this._foldersManager.expandFolder(
        { ...folderQuery, ...request },
        this._conditionStateManager.getState(),
        { allowCached: options?.allowCached },
      );
      items.push(...outcome.results);
      failures.push(...outcome.failures);
    }

    // Each node keeps `limit` results by itself, so the runner keeps `limit` of
    // all their results together.
    return {
      results:
        request.limit === undefined
          ? items
          : sortByKeyWithLimit(items, getViewItemSortKey, request),
      failures,
    };
  }
}
