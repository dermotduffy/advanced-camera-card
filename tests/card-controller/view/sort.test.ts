import { describe, expect, it } from 'vitest';

import {
  getClosestItems,
  getFurthestItem,
  getNewestItems,
  sortItems,
} from '../../../src/card-controller/view/sort.js';
import { ViewFolder } from '../../../src/view/item.js';
import { createFolder } from '../../test-utils.js';
import { TestViewMedia } from '../../view/test-utils';

describe('sortItems', () => {
  const media_1 = new TestViewMedia({
    id: 'id-1',
    startTime: new Date('2023-04-29T14:25'),
    cameraID: 'camera-1',
  });
  const media_2 = new TestViewMedia({
    id: 'id-2',
    startTime: new Date('2023-04-29T14:26'),
    cameraID: 'camera-1',
  });
  const media_3_dup_id = new TestViewMedia({
    id: 'id-2',
    startTime: new Date('2023-04-29T14:26'),
    cameraID: 'camera-1',
  });
  const media_4_no_id = new TestViewMedia({
    id: null,
    startTime: new Date('2023-04-29T14:27'),
    cameraID: 'camera-1',
  });

  it('should preserve the sort of media that is already in order', () => {
    const media = [media_1, media_2];
    expect(sortItems(media)).toEqual(media);
  });
  it('should put media in order of start time', () => {
    expect(sortItems([media_2, media_1])).toEqual([media_1, media_2]);
  });
  it('should remove items with a duplicate ID', () => {
    expect(sortItems([media_1, media_2, media_3_dup_id])).toEqual([media_1, media_2]);
  });
  it('should remove repeats of the same item when it has no ID', () => {
    expect(sortItems([media_1, media_2, media_4_no_id, media_4_no_id])).toEqual([
      media_1,
      media_2,
      media_4_no_id,
    ]);
  });
  it('should sort items without a start time first, as the oldest', () => {
    const undated = new TestViewMedia({ id: 'undated' });
    expect(sortItems([media_2, undated, media_1])).toEqual([undated, media_1, media_2]);
  });

  it('should sort folders and media together by start time', () => {
    const folder = new ViewFolder(createFolder(), [], {
      id: 'folder',
      startTime: new Date('2023-04-29T14:25:30'),
    });
    expect(sortItems([media_2, folder, media_1])).toEqual([media_1, folder, media_2]);
  });

  it('should sort folders before media that start at the same time', () => {
    const folder = new ViewFolder(createFolder(), [], {
      id: 'folder',
      startTime: media_1.getStartTime(),
    });
    expect(sortItems([media_1, folder])).toEqual([folder, media_1]);
  });

  it('should sort items that start at the same time by ID', () => {
    const later = new TestViewMedia({ id: 'b', startTime: media_1.getStartTime() });
    const earlier = new TestViewMedia({ id: 'a', startTime: media_1.getStartTime() });
    expect(sortItems([later, earlier])).toEqual([earlier, later]);
  });

  it('should sort consistently regardless of item order', () => {
    const undatedMedia = new TestViewMedia({ id: 'undated-media' });
    const undatedFolder = new ViewFolder(createFolder(), [], { id: 'undated-folder' });
    const datedFolder = new ViewFolder(createFolder(), [], {
      id: 'dated-folder',
      startTime: media_2.getStartTime(),
    });
    const expected = [undatedFolder, undatedMedia, media_1, datedFolder, media_2];

    for (const items of [
      [media_2, datedFolder, undatedMedia, media_1, undatedFolder],
      [undatedMedia, media_1, media_2, undatedFolder, datedFolder],
      [datedFolder, undatedFolder, media_2, undatedMedia, media_1],
    ]) {
      expect(sortItems(items)).toEqual(expected);
    }
  });
});

describe('getNewestItems', () => {
  it('should keep the newest items up to the count', () => {
    const createMedia = (id: string, startTime: string) =>
      new TestViewMedia({ id, startTime: new Date(startTime) });
    const oldest = createMedia('oldest', '2026-11-30T08:00:00');
    const middle = createMedia('middle', '2026-11-30T09:00:00');
    const newest = createMedia('newest', '2026-11-30T10:00:00');

    expect(getNewestItems([newest, oldest, middle], 2)).toEqual([middle, newest]);
  });
});

describe('getClosestItems', () => {
  const createMedia = (id: string, startTime: string) =>
    new TestViewMedia({ id, startTime: new Date(startTime) });

  const target = createMedia('target', '2026-11-30T10:00:00');
  const before2 = createMedia('before-2', '2026-11-30T08:00:00');
  const before1 = createMedia('before-1', '2026-11-30T09:00:00');
  const after1 = createMedia('after-1', '2026-11-30T11:00:00');
  const after2 = createMedia('after-2', '2026-11-30T12:00:00');
  const items = [after2, before2, after1, before1];

  it.each([
    ['earlier' as const, 1, [before1]],
    ['earlier' as const, 5, [before2, before1]],
    ['later' as const, 1, [after1]],
    ['later' as const, 5, [after1, after2]],
  ])(
    'should keep the %s items nearest the target, up to %s',
    (direction, count, expected) => {
      expect(getClosestItems(items, target, direction, count)).toEqual(expected);
    },
  );

  it.each([
    ['earlier' as const, [before2, before1]],
    ['later' as const, [after1, after2]],
  ])('should keep every %s item without a count', (direction, expected) => {
    expect(getClosestItems(items, target, direction)).toEqual(expected);
  });

  it('should order items that start with the target by ID', () => {
    const tiedBefore = createMedia('a-tied', '2026-11-30T10:00:00');
    const tiedAfter = createMedia('z-tied', '2026-11-30T10:00:00');

    expect(getClosestItems([tiedAfter, tiedBefore], target, 'earlier', 5)).toEqual([
      tiedBefore,
    ]);
    expect(getClosestItems([tiedAfter, tiedBefore], target, 'later', 5)).toEqual([
      tiedAfter,
    ]);
  });
});

describe('getFurthestItem', () => {
  const createMedia = (id: string, startTime: string) =>
    new TestViewMedia({ id, startTime: new Date(startTime) });

  const earliest = createMedia('earliest', '2026-11-30T08:00:00');
  const middle = createMedia('middle', '2026-11-30T09:00:00');
  const latest = createMedia('latest', '2026-11-30T10:00:00');

  it.each([
    ['earlier' as const, earliest],
    ['later' as const, latest],
  ])('should return the furthest %s item', (direction, expected) => {
    expect(getFurthestItem([middle, latest, earliest], direction)).toBe(expected);
  });

  it('should return null without items', () => {
    expect(getFurthestItem([], 'earlier')).toBeNull();
  });
});
