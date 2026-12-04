import type { QueryOrder, SortKey } from '../../query-source';

/**
 * Keep the folders that *may* hold media that comes after `cursor` in `order`,
 * assuming a folder's media starts between the folder's start and end times.
 */
export const filterFoldersByCursor = <T>(
  folders: T[],
  cursor: SortKey,
  order: QueryOrder,
  getStartTime: (folder: T) => Date | null,
  getEndTime: (folder: T) => Date | null,
): T[] => {
  const cursorTime = cursor.startTime;

  return folders.filter((folder) => {
    const folderStart = getStartTime(folder);

    // Media in a folder without a start time may start at any time.
    if (!folderStart) {
      return true;
    }

    // Media without a date of its own inherits its folder's, so all media in a
    // dated folder is by definition newer than a cursor without a start time.
    if (order === 'newest-first') {
      return !!cursorTime && folderStart <= cursorTime;
    }

    const folderEnd = getEndTime(folder);
    return !cursorTime || !folderEnd || folderEnd > cursorTime;
  });
};
