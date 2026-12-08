import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../const';
import { findBestMediaTimeIndex } from '../../utils/find-best-media-time-index';
import { QueryResults } from '../../view/query-results';
import type { QueryExtendDirection } from '../../view/types';
import { UnifiedQueryRunner } from '../../view/unified-query-runner';
import type { View } from '../../view/view';
import type { CardViewAPI } from '../types';
import { SetQueryViewModifier } from './modifiers/set-query';
import { SetQueryPreserveSelectionViewModifier } from './modifiers/set-query-preserve-selection';
import type { QueryExecutorOptions, ViewModifier } from './types';

/**
 * This class executes media queries and returns an array of ViewModifiers that
 * can be applied to a view. This allows a view to be set when the user acts,
 * and if a query is made as part of this view the result can be applied later.
 */
export class ViewQueryExecutor {
  private _api: CardViewAPI;

  constructor(api: CardViewAPI) {
    this._api = api;
  }

  public async getQueryModifiers(
    view: View,
    queryExecutorOptions?: QueryExecutorOptions,
  ): Promise<ViewModifier[] | null> {
    if (!view.query) {
      return null;
    }

    const runner = new UnifiedQueryRunner(
      this._api.getCameraManager(),
      this._api.getFoldersManager(),
      this._api.getConditionStateManager(),
    );

    const items = await runner.execute(view.query, {
      allowCached: queryExecutorOptions?.allowCached,
    });

    const results = new QueryResults({ results: items });

    // By default, the executor selects no result when the span's reference is a
    // sort key, as the newest result may be far from the key. However,
    // `_applyResultSelection` below may still select the result at the
    // reference.
    const span = view.query.getSpan();
    if (span && span.reference !== 'last') {
      results.resetSelectedResult();
    }
    const queryResults = this._applyResultSelection(results, queryExecutorOptions);

    return queryResults
      ? [
          new SetQueryViewModifier({
            queryResults,
          }),
        ]
      : null;
  }

  /**
   * Fetch the next media in a direction beyond the view's results. Returns
   * modifiers that extend the view's query and results to cover it, or null when
   * there is no more media.
   */
  public async getExtendedQueryModifiers(
    view: View,
    direction: QueryExtendDirection,
  ): Promise<ViewModifier[] | null> {
    const results = view.queryResults?.getResults();
    if (!view.query || !results) {
      return null;
    }

    const runner = new UnifiedQueryRunner(
      this._api.getCameraManager(),
      this._api.getFoldersManager(),
      this._api.getConditionStateManager(),
    );

    const extended = await runner.extend(
      view.query,
      results,
      direction,
      this.getQueryChunkSize(),
      {
        // A fetch after the shown results reaches the newest media, so is made
        // fresh: a cache filled earlier cannot hold media that has arrived since.
        allowCached: direction === 'before',
      },
    );

    return extended
      ? [
          new SetQueryPreserveSelectionViewModifier({
            query: extended.query,
            queryResults: new QueryResults({ results: extended.results }),
          }),
        ]
      : null;
  }

  private _applyResultSelection(
    queryResults: QueryResults,
    options?: QueryExecutorOptions,
  ): QueryResults | null {
    if (options?.rejectResults?.(queryResults)) {
      return null;
    }

    const timeSelection = options?.selectResult?.time;
    if (options?.selectResult?.id) {
      queryResults.selectBestResult((media) =>
        media.findIndex((m) => m.getID() === options.selectResult?.id),
      );
    } else if (options?.selectResult?.func) {
      queryResults.selectResultIfFound(options.selectResult.func);
    } else if (timeSelection) {
      queryResults.selectBestResult((itemArray) =>
        findBestMediaTimeIndex(
          itemArray,
          timeSelection.time,
          timeSelection.favorCameraID,
        ),
      );
    }

    return queryResults;
  }

  public getQueryChunkSize(): number {
    return (
      this._api.getConfigManager().getConfig()?.performance?.features
        ?.media_chunk_size ?? MEDIA_CHUNK_SIZE_DEFAULT
    );
  }
}
