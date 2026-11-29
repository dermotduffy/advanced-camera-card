import { describe, expect, it } from 'vitest';

import { getFolderEndTimes } from '../../../../src/card-controller/folders/ha/folder-end-time';

describe('getFolderEndTimes', () => {
  const NOV_28 = new Date(2026, 10, 28);
  const NOV_29 = new Date(2026, 10, 29);
  const DEC_1 = new Date(2026, 11, 1);

  // Folders are named for their date, optionally followed by a suffix.
  const getEndTimes = (folders: string[], parentEnd?: Date): Record<string, unknown> =>
    Object.fromEntries(
      getFolderEndTimes(
        folders,
        (folder) =>
          folder.startsWith('2026') ? new Date(`${folder.slice(0, 10)}T00:00:00`) : null,
        parentEnd,
      ),
    );

  it('should return no end times without folders', () => {
    expect(getEndTimes([])).toEqual({});
  });

  it('should end a folder when the next later folder starts', () => {
    expect(getEndTimes(['2026-11-27', '2026-11-28', '2026-11-29'])).toEqual({
      '2026-11-27': NOV_28,
      '2026-11-28': NOV_29,
      '2026-11-29': null,
    });
  });

  it('should end a folder when the next later folder starts, whatever order they are listed in', () => {
    expect(getEndTimes(['2026-11-29', '2026-11-27', '2026-11-28'])).toEqual({
      '2026-11-27': NOV_28,
      '2026-11-28': NOV_29,
      '2026-11-29': null,
    });
  });

  it('should end the latest folder when its parent ends', () => {
    expect(getEndTimes(['2026-11-28', '2026-11-29'], DEC_1)).toEqual({
      '2026-11-28': NOV_29,
      '2026-11-29': DEC_1,
    });
  });

  it('should end a folder no later than its parent ends', () => {
    expect(getEndTimes(['2026-11-27', '2026-11-29'], NOV_28)).toEqual({
      '2026-11-27': NOV_28,
      '2026-11-29': NOV_28,
    });
  });

  it('should give folders that share a start the same end time', () => {
    expect(
      getEndTimes(['2026-11-27 front', '2026-11-27 back', '2026-11-28 front']),
    ).toEqual({
      '2026-11-27 front': NOV_28,
      '2026-11-27 back': NOV_28,
      '2026-11-28 front': null,
    });
  });

  it('should give a folder without a start no end time, and not end other folders with it', () => {
    expect(getEndTimes(['2026-11-27', 'Favorites', '2026-11-29'])).toEqual({
      '2026-11-27': NOV_29,
      '2026-11-29': null,
    });
  });
});
