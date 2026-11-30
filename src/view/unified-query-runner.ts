import type { CameraManager } from '../camera-manager/manager';
import type { FoldersManager } from '../card-controller/folders/manager';
import { sortItems } from '../card-controller/view/sort';
import type { ConditionStateManagerReadonlyInterface } from '../condition-trigger/conditions/types';
import type { ViewItem } from '../view/item';
import type { QueryExtendDirection } from '../view/types';
import { UnifiedQuery } from '../view/unified-query';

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
      const items = await this._cameraManager.executeMediaQueries(mediaQueries, {
        allowCached: options?.allowCached,
      });
      allItems.push(...(items ?? []));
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
   * Extend a query by fetching additional media in a direction (earlier/later).
   */
  public async extend(
    query: UnifiedQuery,
    existingResults: ViewItem[],
    direction: QueryExtendDirection,
    options?: QueryRunnerOptions,
  ): Promise<{ query: UnifiedQuery; results: ViewItem[] } | null> {
    const mediaQueries = query.getMediaQueries();
    const nonExtendableQueries = query.getNonMediaQueries();

    if (mediaQueries.length === 0) {
      return null;
    }

    const extension = await this._cameraManager.extendMediaQueries(
      mediaQueries,
      existingResults,
      direction,
      { allowCached: options?.allowCached },
    );

    if (!extension) {
      return null;
    }

    const extendedQuery = new UnifiedQuery();
    for (const mediaQuery of extension.queries) {
      extendedQuery.addNode(mediaQuery);
    }
    for (const node of nonExtendableQueries) {
      extendedQuery.addNode(node);
    }

    return { query: extendedQuery, results: extension.results };
  }
}
