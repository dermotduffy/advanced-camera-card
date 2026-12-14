import type { QueryResults } from '../../../view/query-results';
import type { UnifiedQuery } from '../../../view/unified-query';
import type { View } from '../../../view/view';
import type { ViewModifier } from '../types';

export class SetQueryViewModifier implements ViewModifier {
  private _query?: UnifiedQuery | null;
  protected _queryResults?: QueryResults | null;

  constructor(options?: {
    query?: UnifiedQuery | null;
    queryResults?: QueryResults | null;
  }) {
    this._query = options?.query;
    this._queryResults = options?.queryResults;
  }

  public modify(view: View): boolean {
    if (this._query !== undefined) {
      view.query = this._query;
    }
    if (this._queryResults !== undefined) {
      view.queryResults = this._queryResults;
    }
    return true;
  }
}
