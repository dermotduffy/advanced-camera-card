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
 * The earliest or latest of `items`.
 */
export const getFurthestItem = <T extends ViewItem>(
  items: T[],
  direction: QueryExtendDirection,
): T | null => {
  const sorted = sortItems(items);
  return (direction === 'earlier' ? sorted[0] : sorted.at(-1)) ?? null;
};
