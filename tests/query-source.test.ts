import { describe, expect, it } from 'vitest';

import { hasUnsupportedFilters, sortAndCutToLimit } from '../src/query-source';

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
}

const OLDEST: Item = { name: 'oldest', startTime: new Date('2026-11-30T10:00:00') };
const MIDDLE: Item = { name: 'middle', startTime: new Date('2026-11-30T11:00:00') };
const NEWEST: Item = { name: 'newest', startTime: new Date('2026-11-30T12:00:00') };
const UNDATED: Item = { name: 'undated', startTime: null };

const getNames = (items: Item[]): string[] => items.map((item) => item.name);
const getStartTime = (item: Item): Date | null => item.startTime;

describe('sortAndCutToLimit', () => {
  it('should keep the newest items by default', () => {
    expect(
      getNames(sortAndCutToLimit([OLDEST, NEWEST, MIDDLE], getStartTime, { limit: 2 })),
    ).toEqual(['newest', 'middle']);
  });

  it('should keep the oldest items for an oldest-first query', () => {
    expect(
      getNames(
        sortAndCutToLimit([NEWEST, OLDEST, MIDDLE], getStartTime, {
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
          sortAndCutToLimit([UNDATED, NEWEST, OLDEST], getStartTime, {
            limit: 2,
            order,
          }),
        ),
      ).toEqual(expected);
    },
  );

  it('should keep every item without a limit', () => {
    expect(
      getNames(sortAndCutToLimit([OLDEST, NEWEST, MIDDLE], getStartTime, {})),
    ).toEqual(['newest', 'middle', 'oldest']);
  });
});
