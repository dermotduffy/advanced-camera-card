import { describe, expect, it } from 'vitest';

import { filterFoldersByCursor } from '../../../src/ha/browse-media/cursor-filter';
import type { QueryOrder, SortKey } from '../../../src/query-source';

interface Folder {
  name: string;
  start: Date | null;
  end: Date | null;
}

const createFolder = (name: string, start?: string, end?: string): Folder => ({
  name,
  start: start ? new Date(start) : null,
  end: end ? new Date(end) : null,
});

const UNDATED = createFolder('undated');
const DAY_10 = createFolder('10', '2026-11-10T00:00:00', '2026-11-11T00:00:00');
const DAY_11 = createFolder('11', '2026-11-11T00:00:00', '2026-11-12T00:00:00');
const DAY_12 = createFolder('12', '2026-11-12T00:00:00');
const FOLDERS = [UNDATED, DAY_10, DAY_11, DAY_12];

const filter = (cursorTime: string | null, order: QueryOrder): string[] => {
  const cursor: SortKey = {
    startTime: cursorTime ? new Date(cursorTime) : null,
    isFolder: false,
    id: 'cursor',
  };
  return filterFoldersByCursor(
    FOLDERS,
    cursor,
    order,
    (folder) => folder.start,
    (folder) => folder.end,
  ).map((folder) => folder.name);
};

describe('filterFoldersByCursor', () => {
  describe('newest first', () => {
    it('should keep folders that start before or at the cursor', () => {
      expect(filter('2026-11-11T00:00:00', 'newest-first')).toEqual([
        'undated',
        '10',
        '11',
      ]);
    });

    it('should keep only undated folders for a cursor without a start time', () => {
      expect(filter(null, 'newest-first')).toEqual(['undated']);
    });
  });

  describe('oldest first', () => {
    it('should keep folders that end after the cursor', () => {
      expect(filter('2026-11-11T00:00:00', 'oldest-first')).toEqual([
        'undated',
        '11',
        '12',
      ]);
    });

    it('should keep every folder for a cursor without a start time', () => {
      expect(filter(null, 'oldest-first')).toEqual(['undated', '10', '11', '12']);
    });
  });
});
