import { describe, expect, it, vi } from 'vitest';

import {
  catchRequestFailure,
  getFailedIDs,
  getItemsBeyondCursor,
  getTimeRangeBeyondCursor,
  hasUnsupportedFilters,
  logQueryFailures,
  mergeRequestOutcomes,
  QuerySource,
  sortByKey,
  sortByKeyWithLimit,
  type SortKey,
} from '../src/query-source';

describe('catchRequestFailure', () => {
  const ids = new Set(['id-1', 'id-2']);

  it('should return the results of a request that succeeds', async () => {
    expect(
      await catchRequestFailure(QuerySource.Camera, ids, async () => 'media'),
    ).toEqual({ results: 'media', failures: [] });
  });

  it.each([[QuerySource.Camera], [QuerySource.Folder]])(
    'should return the failure of a %s request that fails',
    async (source: QuerySource) => {
      const error = new Error('request failed');

      expect(
        await catchRequestFailure(source, ids, async () => {
          throw error;
        }),
      ).toEqual({ results: null, failures: [{ error, source, ids }] });
    },
  );
});

describe('mergeRequestOutcomes', () => {
  it('should return every result and failure of the requests', () => {
    const first = {
      error: new Error(),
      source: QuerySource.Camera,
      ids: new Set(['a']),
    };
    const second = {
      error: new Error(),
      source: QuerySource.Folder,
      ids: new Set(['b']),
    };

    expect(
      mergeRequestOutcomes([
        { results: 'one', failures: [] },
        { results: null, failures: [first] },
        { results: 'two', failures: [second] },
      ]),
    ).toEqual({ results: ['one', 'two'], failures: [first, second] });
  });

  it('should return no results and no failures without requests', () => {
    expect(mergeRequestOutcomes([])).toEqual({ results: [], failures: [] });
  });
});

describe('getFailedIDs', () => {
  it('should return the IDs of the failures of one source, once each', () => {
    const failures = [
      { error: new Error(), source: QuerySource.Camera, ids: new Set(['a', 'b']) },
      { error: new Error(), source: QuerySource.Camera, ids: new Set(['b']) },
      { error: new Error(), source: QuerySource.Folder, ids: new Set(['c']) },
    ];

    expect(getFailedIDs(failures, QuerySource.Camera)).toEqual(new Set(['a', 'b']));
    expect(getFailedIDs(failures, QuerySource.Folder)).toEqual(new Set(['c']));
  });
});

describe('logQueryFailures', () => {
  it('should log the error of each failure', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockReturnValue(undefined);

    logQueryFailures([
      { error: new Error('first'), source: QuerySource.Camera, ids: new Set(['a']) },
      { error: new Error('second'), source: QuerySource.Folder, ids: new Set(['b']) },
    ]);

    expect(consoleSpy).toHaveBeenNthCalledWith(1, 'first');
    expect(consoleSpy).toHaveBeenNthCalledWith(2, 'second');
    consoleSpy.mockRestore();
  });
});

describe('hasUnsupportedFilters', () => {
  it('should return false for empty query', () => {
    expect(hasUnsupportedFilters({})).toBeFalsy();
  });

  it('should return false when all filters are supported', () => {
    const result = hasUnsupportedFilters(
      {
        favorite: true,
        tags: new Set(['tag']),
        what: new Set(['person']),
        where: new Set(['yard']),
        reviewed: false,
        severity: new Set(['high' as const]),
      },
      {
        favorite: true,
        tags: true,
        what: true,
        where: true,
        reviewed: true,
        severity: true,
      },
    );
    expect(result).toBeFalsy();
  });

  describe('should detect unsupported filter', () => {
    it('favorite', () => {
      expect(hasUnsupportedFilters({ favorite: true })).toBeTruthy();
    });

    it('tags', () => {
      expect(hasUnsupportedFilters({ tags: new Set(['tag']) })).toBeTruthy();
    });

    it('what', () => {
      expect(hasUnsupportedFilters({ what: new Set(['person']) })).toBeTruthy();
    });

    it('where', () => {
      expect(hasUnsupportedFilters({ where: new Set(['yard']) })).toBeTruthy();
    });

    it('reviewed', () => {
      expect(hasUnsupportedFilters({ reviewed: false })).toBeTruthy();
    });

    it('severity', () => {
      expect(
        hasUnsupportedFilters({
          severity: new Set(['high' as const]),
        }),
      ).toBeTruthy();
    });
  });

  describe('should ignore empty sets', () => {
    it('tags', () => {
      expect(hasUnsupportedFilters({ tags: new Set() })).toBeFalsy();
    });

    it('what', () => {
      expect(hasUnsupportedFilters({ what: new Set() })).toBeFalsy();
    });

    it('where', () => {
      expect(hasUnsupportedFilters({ where: new Set() })).toBeFalsy();
    });

    it('severity', () => {
      expect(hasUnsupportedFilters({ severity: new Set() })).toBeFalsy();
    });
  });
});

interface Item {
  name: string;
  startTime: Date | null;
  isFolder?: boolean;

  // Defaults to the name when not given.
  id?: string | null;
}

const TIME = new Date('2026-11-30T11:00:00');
const OLDEST: Item = { name: 'oldest', startTime: new Date('2026-11-30T10:00:00') };
const MIDDLE: Item = { name: 'middle', startTime: TIME };
const NEWEST: Item = { name: 'newest', startTime: new Date('2026-11-30T12:00:00') };
const UNDATED: Item = { name: 'undated', startTime: null };

const getNames = (items: Item[]): string[] => items.map((item) => item.name);
const getSortKey = (item: Item): SortKey => ({
  startTime: item.startTime,
  isFolder: !!item.isFolder,
  id: item.id === undefined ? item.name : item.id,
});

describe('sortByKey', () => {
  it('should sort the oldest first', () => {
    expect(getNames(sortByKey([NEWEST, OLDEST, MIDDLE], getSortKey))).toEqual([
      'oldest',
      'middle',
      'newest',
    ]);
  });

  it('should sort an item without a start time as the oldest', () => {
    expect(getNames(sortByKey([OLDEST, UNDATED], getSortKey))).toEqual([
      'undated',
      'oldest',
    ]);
  });

  it('should sort folders before media that start at the same time', () => {
    const media: Item = { name: 'a-media', startTime: TIME };
    const folder: Item = { name: 'b-folder', startTime: TIME, isFolder: true };

    expect(getNames(sortByKey([media, folder], getSortKey))).toEqual([
      'b-folder',
      'a-media',
    ]);
  });

  it('should sort media that start at the same time by ID', () => {
    const b: Item = { name: 'b', startTime: TIME };
    const a: Item = { name: 'a', startTime: TIME };
    const undatedB: Item = { name: 'undated-b', startTime: null };
    const undatedA: Item = { name: 'undated-a', startTime: null };

    expect(getNames(sortByKey([b, undatedB, a, undatedA], getSortKey))).toEqual([
      'undated-a',
      'undated-b',
      'a',
      'b',
    ]);
  });

  it('should keep only the first of items with the same ID', () => {
    const first: Item = { name: 'first', startTime: TIME, id: 'id' };
    const second: Item = { name: 'second', startTime: TIME, id: 'id' };

    expect(getNames(sortByKey([first, second, OLDEST], getSortKey))).toEqual([
      'oldest',
      'first',
    ]);
  });

  describe('with items that have no ID', () => {
    const first: Item = { name: 'first', startTime: TIME, id: null };
    const second: Item = { name: 'second', startTime: TIME, id: null };

    it('should keep all of them in the given order', () => {
      expect(getNames(sortByKey([first, second], getSortKey))).toEqual([
        'first',
        'second',
      ]);
    });

    it('should keep a repeated item once', () => {
      expect(getNames(sortByKey([first, second, first], getSortKey))).toEqual([
        'first',
        'second',
      ]);
    });

    it('should sort them before items with an ID', () => {
      const withID: Item = { name: 'with-id', startTime: TIME };

      expect(getNames(sortByKey([withID, first], getSortKey))).toEqual([
        'first',
        'with-id',
      ]);
      expect(getNames(sortByKey([first, withID], getSortKey))).toEqual([
        'first',
        'with-id',
      ]);
    });
  });
});

describe('getItemsBeyondCursor', () => {
  const cursor = getSortKey(MIDDLE);

  it.each([
    ['newest-first' as const, ['undated', 'oldest']],
    ['oldest-first' as const, ['newest']],
  ])('should keep the items after the cursor, %s', (order, expected) => {
    expect(
      getNames(
        getItemsBeyondCursor(
          [NEWEST, UNDATED, MIDDLE, OLDEST],
          getSortKey,
          cursor,
          order,
        ),
      ),
    ).toEqual(expected);
  });

  it.each([
    ['newest-first' as const, ['a']],
    ['oldest-first' as const, ['c']],
  ])(
    'should keep items that start at the time of the cursor and come after it by ID, %s',
    (order, expected) => {
      const a: Item = { name: 'a', startTime: TIME };
      const c: Item = { name: 'c', startTime: TIME };

      expect(
        getNames(
          getItemsBeyondCursor([c, a], getSortKey, { ...cursor, id: 'b' }, order),
        ),
      ).toEqual(expected);
    },
  );

  it('should not keep an item with the ID of the cursor', () => {
    const moved: Item = { name: 'moved', startTime: NEWEST.startTime, id: 'middle' };

    expect(
      getNames(getItemsBeyondCursor([moved], getSortKey, cursor, 'oldest-first')),
    ).toEqual([]);
  });

  it.each([
    ['newest-first' as const, ['undated', 'middle', 'oldest']],
    ['oldest-first' as const, ['newest', 'middle']],
  ])(
    'should also keep the item with the ID of an inclusive cursor, %s',
    (order, expected) => {
      expect(
        getNames(
          getItemsBeyondCursor(
            [NEWEST, UNDATED, MIDDLE, OLDEST],
            getSortKey,
            { ...cursor, inclusive: true },
            order,
          ),
        ),
      ).toEqual(expected);
    },
  );

  it('should keep the item with the ID of an inclusive cursor among items that start at the same time', () => {
    const a: Item = { name: 'a', startTime: TIME };
    const b: Item = { name: 'b', startTime: TIME };
    const c: Item = { name: 'c', startTime: TIME };

    expect(
      getNames(
        getItemsBeyondCursor(
          [c, a, b],
          getSortKey,
          { ...getSortKey(b), inclusive: true },
          'oldest-first',
        ),
      ),
    ).toEqual(['c', 'b']);
  });

  it('should keep only the items after an inclusive cursor when no item has its ID', () => {
    expect(
      getNames(
        getItemsBeyondCursor(
          [NEWEST, OLDEST],
          getSortKey,
          { ...cursor, inclusive: true },
          'oldest-first',
        ),
      ),
    ).toEqual(['newest']);
  });

  it('should keep an item without an ID after a cursor without an ID', () => {
    const newer: Item = { name: 'newer', startTime: NEWEST.startTime, id: null };

    expect(
      getNames(
        getItemsBeyondCursor(
          [newer],
          getSortKey,
          { ...cursor, id: null },
          'oldest-first',
        ),
      ),
    ).toEqual(['newer']);
  });

  it.each([
    ['newest-first' as const, ['a-undated']],
    ['oldest-first' as const, ['oldest', 'c-undated']],
  ])(
    'should keep the items after a cursor without a start time, %s',
    (order, expected) => {
      const a: Item = { name: 'a-undated', startTime: null };
      const c: Item = { name: 'c-undated', startTime: null };

      expect(
        getNames(
          getItemsBeyondCursor(
            [OLDEST, c, a],
            getSortKey,
            { startTime: null, isFolder: false, id: 'b-undated' },
            order,
          ),
        ),
      ).toEqual(expected);
    },
  );
});

describe('getTimeRangeBeyondCursor', () => {
  const cursorTime = new Date('2026-11-30T10:00:00.400');
  const cursor: SortKey = { startTime: cursorTime, isFolder: false, id: 'cursor' };
  const start = new Date('2026-11-01T00:00:00');
  const end = new Date('2026-12-01T00:00:00');

  it('should keep the time range of a query without a cursor', () => {
    expect(getTimeRangeBeyondCursor({ start, end })).toEqual({ start, end });
  });

  it.each([
    ['newest-first' as const, { start, end: cursorTime }],
    ['oldest-first' as const, { start: cursorTime, end }],
  ])('should narrow the time range to the cursor, %s', (order, expected) => {
    expect(getTimeRangeBeyondCursor({ start, end, order, cursor })).toEqual(expected);
  });

  it('should narrow the time range to the cursor, newest-first by default', () => {
    expect(getTimeRangeBeyondCursor({ cursor })).toEqual({ end: cursorTime });
  });

  it.each([
    ['newest-first' as const, { end: new Date('2026-11-30T10:00:00.300') }],
    ['oldest-first' as const, { start: new Date('2026-11-30T10:00:00.500') }],
  ])('should keep a start or end already closer to the cursor, %s', (order, range) => {
    expect(getTimeRangeBeyondCursor({ ...range, order, cursor })).toEqual(range);
  });

  it('should return null for a cursor without a start time, newest-first', () => {
    expect(
      getTimeRangeBeyondCursor({
        start,
        end,
        order: 'newest-first',
        cursor: { ...cursor, startTime: null },
      }),
    ).toBeNull();
  });

  it('should keep the time range for a cursor without a start time, oldest-first', () => {
    expect(
      getTimeRangeBeyondCursor({
        start,
        end,
        order: 'oldest-first',
        cursor: { ...cursor, startTime: null },
      }),
    ).toEqual({ start, end });
  });
});

describe('sortByKeyWithLimit', () => {
  it('should keep the newest items by default', () => {
    expect(
      getNames(sortByKeyWithLimit([OLDEST, NEWEST, MIDDLE], getSortKey, { limit: 2 })),
    ).toEqual(['newest', 'middle']);
  });

  it('should keep the oldest items for an oldest-first query', () => {
    expect(
      getNames(
        sortByKeyWithLimit([NEWEST, OLDEST, MIDDLE], getSortKey, {
          limit: 2,
          order: 'oldest-first',
        }),
      ),
    ).toEqual(['oldest', 'middle']);
  });

  it.each([
    ['newest-first' as const, ['newest', 'oldest']],
    ['oldest-first' as const, ['undated', 'oldest']],
  ])(
    'should count an item without a start time as the oldest, %s',
    (order, expected) => {
      expect(
        getNames(
          sortByKeyWithLimit([UNDATED, NEWEST, OLDEST], getSortKey, {
            limit: 2,
            order,
          }),
        ),
      ).toEqual(expected);
    },
  );

  it('should keep every item without a limit', () => {
    expect(
      getNames(sortByKeyWithLimit([OLDEST, NEWEST, MIDDLE], getSortKey, {})),
    ).toEqual(['newest', 'middle', 'oldest']);
  });

  describe('with items that start at the same time', () => {
    const folder: Item = { name: 'folder', startTime: TIME, isFolder: true };
    const a: Item = { name: 'a', startTime: TIME };
    const b: Item = { name: 'b', startTime: TIME };
    const c: Item = { name: 'c', startTime: TIME };

    it('should keep the media with the highest IDs as the newest', () => {
      expect(
        getNames(sortByKeyWithLimit([a, folder, c, b], getSortKey, { limit: 2 })),
      ).toEqual(['c', 'b']);
    });

    it('should keep folders, then media with the lowest IDs, as the oldest', () => {
      expect(
        getNames(
          sortByKeyWithLimit([c, b, a, folder], getSortKey, {
            limit: 2,
            order: 'oldest-first',
          }),
        ),
      ).toEqual(['folder', 'a']);
    });
  });

  it('should count items with the same ID as one towards the limit', () => {
    const first: Item = { name: 'first', startTime: TIME, id: 'id' };
    const second: Item = { name: 'second', startTime: TIME, id: 'id' };

    expect(
      getNames(sortByKeyWithLimit([first, second, OLDEST], getSortKey, { limit: 2 })),
    ).toEqual(['first', 'oldest']);
  });
});
