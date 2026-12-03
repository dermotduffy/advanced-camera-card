import { orderBy, uniqBy } from 'lodash-es';

import { QUERY_LIMIT_DEFAULT } from './const';
import type { Severity } from './severity';

export enum QuerySource {
  // Camera queries are handled by CameraManager.
  Camera = 'camera',

  // Folder queries are handled by FolderManager.
  Folder = 'folder',
}

export interface BaseQuery {
  source: QuerySource;
}

export interface TimeBasedDataQuery {
  start: Date;
  end: Date;
}

export type QueryOrder = 'newest-first' | 'oldest-first';

export interface LimitedDataQuery {
  limit: number;

  // Whether the limit keeps the media that start newest (the default) or oldest.
  order: QueryOrder;
}

// A query as an engine receives it: what, and optionally how much, to fetch.
export type Limited<T> = T & Partial<LimitedDataQuery>;

/**
 * Filter properties that can be applied to queries.
 * Not all query types support all filters -- engines reject unsupported ones.
 */
export interface QueryFilters {
  favorite?: boolean;
  tags?: Set<string>;
  what?: Set<string>;
  where?: Set<string>;
  reviewed?: boolean;
  severity?: Set<Severity>;
}

/**
 * Declares which filters a query handler supports.
 * Used by hasUnsupportedFilters() to check compatibility.
 */
interface SupportedFilters {
  favorite?: boolean;
  tags?: boolean;
  what?: boolean;
  where?: boolean;
  reviewed?: boolean;
  severity?: boolean;
}

/**
 * Check if a query has filters that aren't supported.
 * Returns true if the query has any filter that isn't in the supported set.
 */
export const hasUnsupportedFilters = (
  query: QueryFilters,
  supported: SupportedFilters = {},
): boolean => {
  return (
    (!supported.favorite && query.favorite !== undefined) ||
    (!supported.tags && !!query.tags?.size) ||
    (!supported.what && !!query.what?.size) ||
    (!supported.where && !!query.where?.size) ||
    (!supported.reviewed && query.reviewed !== undefined) ||
    (!supported.severity && !!query.severity?.size)
  );
};

/**
 * What a result is sorted by: start time, then folders before media, then ID.
 * A query's `limit` keeps the newest or oldest results in this order, and the
 * view layer lists items in the same order.
 */
export interface SortKey {
  // A result without a start time counts as the oldest.
  startTime: Date | null;
  isFolder: boolean;

  // Results with the same ID are duplicates, but results without an ID are not.
  id: string | null;
}

/**
 * Sort items oldest first, keeping only the first of items with the same ID.
 */
export const sortByKey = <T>(items: T[], getSortKey: (item: T) => SortKey): T[] =>
  orderBy(
    uniqBy(
      items.map((item) => ({ item, key: getSortKey(item) })),
      ({ item, key }) => key.id ?? item,
    ),
    [
      ({ key }) => key.startTime?.getTime() ?? -Infinity,
      ({ key }) => (key.isFolder ? 0 : 1),
      ({ key }) => key.id ?? '',
    ],
  ).map(({ item }) => item);

/**
 * The newest or oldest of `items`, as `query` orders and limits them.
 */
export const sortByKeyWithLimit = <T>(
  items: T[],
  getSortKey: (item: T) => SortKey,
  query: Partial<LimitedDataQuery>,
): T[] => {
  const sorted = sortByKey(items, getSortKey);
  return (query.order === 'oldest-first' ? sorted : sorted.reverse()).slice(
    0,
    query.limit ?? QUERY_LIMIT_DEFAULT,
  );
};
