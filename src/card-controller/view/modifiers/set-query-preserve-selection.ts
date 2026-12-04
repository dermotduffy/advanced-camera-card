import type { View } from '../../../view/view';
import { SetQueryViewModifier } from './set-query';

// Sets a view's query and results, selecting in the new results the result the
// view has selected, if the new results include it.
export class SetQueryPreserveSelectionViewModifier extends SetQueryViewModifier {
  public modify(view: View): boolean {
    const selected = view.queryResults?.getSelectedResult();
    this._queryResults?.selectResultIfFound((item) => item === selected);
    return super.modify(view);
  }
}
