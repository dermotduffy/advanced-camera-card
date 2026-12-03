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
 * The `count` items closest to `target` that are either earlier or later, or all
 * of them without a `count`.
 */
export const getClosestItems = <T extends ViewItem>(
  items: T[],
  target: T,
  direction: QueryExtendDirection,
  count = Infinity,
): T[] => {
  const sorted = sortItems([target, ...items]);
  const targetIndex = sorted.indexOf(target);
  return direction === 'earlier'
    ? sorted.slice(Math.max(0, targetIndex - count), targetIndex)
    : sorted.slice(targetIndex + 1, targetIndex + 1 + count);
};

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
