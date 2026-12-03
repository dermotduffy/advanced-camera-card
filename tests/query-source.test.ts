import { describe, expect, it } from 'vitest';

import {
  hasUnsupportedFilters,
  sortByKey,
  sortByKeyWithLimit,
  type SortKey,
} from '../src/query-source';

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
