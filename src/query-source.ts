import { orderBy } from 'lodash-es';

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
 * A start time to sort by, where an item without one counts as the oldest.
 */
export const getStartTimeSortKey = (startTime: Date | null): number =>
  startTime?.getTime() ?? -Infinity;

/**
 * The newest or oldest of `items`, as `query` orders and limits them.
 */
export const sortAndCutToLimit = <T>(
  items: T[],
  getStartTime: (item: T) => Date | null,
  query: Partial<LimitedDataQuery>,
): T[] =>
  orderBy(
    items,
    (item) => getStartTimeSortKey(getStartTime(item)),
    query.order === 'oldest-first' ? 'asc' : 'desc',
  ).slice(0, query.limit ?? QUERY_LIMIT_DEFAULT);
