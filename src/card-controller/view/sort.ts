import { orderBy, uniqBy } from 'lodash-es';

import { getStartTimeSortKey } from '../../query-source';
import type { ViewItem } from '../../view/item';
import { ViewItemClassifier } from '../../view/item-classifier';
import type { QueryExtendDirection } from '../../view/types';

/**
 * Sort items oldest first by when they start. An item without a start sorts as
 * the oldest. When the time is the same, folders come before media, after which
 * items are ordered by ID.
 */
export const sortItems = <T extends ViewItem>(itemArray: T[]): T[] => {
  return orderBy(
    // Ensure uniqueness by the ID (if specified), otherwise all elements
    // are assumed to be unique.
    uniqBy(itemArray, (item) => item.getID() ?? item),

    [
      (item) => getStartTimeSortKey(item.getStartTime()),
      (item) => (ViewItemClassifier.isFolder(item) ? 0 : 1),
      (item) => item.getID() ?? '',
    ],
    ['asc', 'asc', 'asc'],
  );
};

export const getNewestItems = <T extends ViewItem>(items: T[], count: number): T[] =>
  sortItems(items).slice(-count);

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
