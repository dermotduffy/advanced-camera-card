import { sortByKey, type SortKey } from '../../query-source';
import type { ViewItem } from '../../view/item';
import { ViewItemClassifier } from '../../view/item-classifier';
import type { QueryExtendDirection } from '../../view/types';

export const getViewItemSortKey = (item: ViewItem): SortKey => ({
  startTime: item.getStartTime(),
  isFolder: ViewItemClassifier.isFolder(item),
  id: item.getID(),
});

export const sortItems = <T extends ViewItem>(itemArray: T[]): T[] =>
  sortByKey(itemArray, getViewItemSortKey);

/**
 * The first or last of `items` in the sort order.
 */
export const getFurthestItem = <T extends ViewItem>(
  items: T[],
  direction: QueryExtendDirection,
): T | null => {
  const sorted = sortItems(items);
  return (direction === 'before' ? sorted[0] : sorted.at(-1)) ?? null;
};
