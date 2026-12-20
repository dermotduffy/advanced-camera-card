import { max, min } from 'date-fns';
import { orderBy, uniqBy } from 'lodash-es';

import { QUERY_LIMIT_DEFAULT } from './const';
import type { Severity } from './severity';
import { errorToConsole, isTruthy } from './utils/basic';
import type { PartialDateRange } from './utils/date/range';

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

  // An engine returns only the results that come after this cursor in `order`
  // (e.g. the key of the last result on the previous page).
  cursor: QueryCursor;
}

// A query as an engine receives it: what, and optionally how much, to fetch.
export type Limited<T> = T & Partial<LimitedDataQuery>;

// A request that failed, and the cameras or folders it was for.
export interface QueryFailure {
  error: unknown;
  source: QuerySource;
  ids: ReadonlySet<string>;
}

// What a query fetched, and the requests that failed. A camera may have both
// results and failures as its media may take several requests (e.g. events and
// recordings).
export interface QueryOutcome<T> {
  results: T;
  failures: QueryFailure[];
}

/**
 * Run a request for the media of the given cameras or folders. Returns the
 * failure when the request throws an exception, so that the caller can still
 * return the media of its other requests.
 */
export const catchRequestFailure = async <T>(
  source: QuerySource,
  ids: ReadonlySet<string>,
  request: () => Promise<T>,
): Promise<QueryOutcome<T | null>> => {
  try {
    return { results: await request(), failures: [] };
  } catch (error) {
    return { results: null, failures: [{ error, source, ids }] };
  }
};

/**
 * Merge the outcomes of several requests into one that has all of their results
 * and failures.
 */
export const mergeRequestOutcomes = <T>(
  outcomes: QueryOutcome<T | null>[],
): QueryOutcome<T[]> => ({
  results: outcomes.map((outcome) => outcome.results).filter(isTruthy),
  failures: outcomes.flatMap((outcome) => outcome.failures),
});

export const getFailedIDs = (
  failures: QueryFailure[],
  source: QuerySource,
): Set<string> =>
  new Set(
    failures
      .filter((failure) => failure.source === source)
      .flatMap((failure) => [...failure.ids]),
  );

export const logQueryFailures = (failures: QueryFailure[]): void =>
  failures.forEach(({ error }) => errorToConsole(error));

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

export interface QueryCursor extends SortKey {
  // An engine also returns the result with the same ID as the cursor, when the
  // cursor has an ID.
  inclusive?: boolean;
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
 * Keep the items that come after `cursor` in `order`, and the item with the
 * same ID as an inclusive cursor.
 */
export const getItemsBeyondCursor = <T>(
  items: T[],
  getSortKey: (item: T) => SortKey,
  cursor: QueryCursor,
  order: QueryOrder,
): T[] => {
  const isAtCursor = (key: SortKey): boolean =>
    cursor.id !== null && key.id === cursor.id;
  const entries = items.map((item) => ({ key: getSortKey(item), item }));

  // Sort the cursor itself (not the item) in with the items to find where it
  // falls: the cursor is taken from a result of an earlier fetch, which `items`
  // often lacks (e.g. in a gallery of cameras and folders, a camera clip may be
  // the cursor for the next page of a folder, and as each source is fetched
  // separately, the clip is not in `items`).
  const cursorEntry = { key: cursor };

  // `sortByKey` keeps only one of two entries with the same ID, so the item with
  // the cursor's ID stays out of the sort.
  const sorted = sortByKey(
    [...entries.filter(({ key }) => !isAtCursor(key)), cursorEntry],
    (entry) => entry.key,
  );
  const cursorIndex = sorted.indexOf(cursorEntry);
  const beyond = new Set(
    order === 'oldest-first'
      ? sorted.slice(cursorIndex + 1)
      : sorted.slice(0, cursorIndex),
  );

  return entries
    .filter(
      (entry) => beyond.has(entry) || (!!cursor.inclusive && isAtCursor(entry.key)),
    )
    .map(({ item }) => item);
};

/**
 * The time range of the results of `query` that may come after its cursor, or
 * null when no result with a start time comes after the cursor.
 */
export const getTimeRangeBeyondCursor = (
  query: Partial<TimeBasedDataQuery> & Partial<LimitedDataQuery>,
): PartialDateRange | null => {
  const range = { start: query.start, end: query.end };
  if (!query.cursor) {
    return range;
  }

  const cursorTime = query.cursor.startTime;
  if (query.order === 'oldest-first') {
    // A cursor without a start time counts as the oldest, so every result with
    // a start time comes after it.
    return cursorTime
      ? { ...range, start: range.start ? max([range.start, cursorTime]) : cursorTime }
      : range;
  }

  // A cursor without a start time counts as the oldest, so no result with a
  // start time comes after it.
  return cursorTime
    ? { ...range, end: range.end ? min([range.end, cursorTime]) : cursorTime }
    : null;
};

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
