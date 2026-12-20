import type { QueryOutcome } from '../../../query-source';
import type { ViewItem } from '../../../view/item';
import { QueryResults } from '../../../view/query-results';
import type { QueryExtendDirection } from '../../../view/types';
import { createExtendedSpan } from '../../../view/unified-query';
import type { View } from '../../../view/view';
import { sortItems } from '../sort';
import type { ViewModifier } from '../types';

// Adds a chunk to the view's query and results as they are when this modifier is
// applied, so that the view keeps chunks fetched in parallel.
export class AddChunkViewModifier implements ViewModifier {
  private _chunk: QueryOutcome<ViewItem[]>;
  private _chunkSize: number;
  private _direction: QueryExtendDirection;

  constructor(
    chunk: QueryOutcome<ViewItem[]>,
    chunkSize: number,
    direction: QueryExtendDirection,
  ) {
    this._chunk = chunk;
    this._chunkSize = chunkSize;
    this._direction = direction;
  }

  public modify(view: View): boolean {
    const queryResults = view.queryResults;
    const results = queryResults?.getResults();
    if (!view.query || !queryResults || !results) {
      return false;
    }

    // The chunk holds fewer than `chunkSize` items when the sources run out or
    // fail, but the span still grows by `chunkSize`, so that a re-run of the query
    // asks for as many items as were requested.
    const span = view.query.getSpan();
    if (span) {
      view.query = view.query.clone({
        span: createExtendedSpan(span, this._chunkSize, this._direction),
      });
    }

    const selected = queryResults.getSelectedResult();
    view.queryResults = new QueryResults({
      results: sortItems([...results, ...this._chunk.results]),
      failures: [...queryResults.getFailures(), ...this._chunk.failures],
    });
    view.queryResults.selectResultIfFound((item) => item === selected);
    return true;
  }
}
