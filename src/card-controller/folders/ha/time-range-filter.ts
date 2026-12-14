import { sub, type Duration } from 'date-fns';

import type { TimeBasedDataQuery } from '../../../query-source';

// The longest that media is assumed to last.
const MEDIA_MAX_DURATION: Duration = { hours: 24 };

/**
 * Filter folders to those that *may* contain media within a time range.
 *
 * Media in a folder is assumed to start between the folder's start time and its
 * assumed end time (see `getFolderEndTimes`). Media is also assumed to last at
 * most 24 hours, so media starting up to 24 hours before the time range may
 * still meet the time criteria. The function returns:
 *
 * - Folders without a start time.
 * - Folders that *may* contain media starting between 24 hours before the time
 *   range starts and when it ends.
 *
 * For example, given day folders `23`, `24`, `25` and `26` and a time range of
 * 10:00 to 12:00 on the 25th: media in `23` starts before the 24th, so is
 * assumed to end before the 25th, and `26` starts after the time range ends, so
 * only `24` and `25` are included.
 *
 * Without a time range, every folder is included.
 */
export const filterFoldersByTimeRange = <T>(
  folders: T[],
  timeRange: Partial<TimeBasedDataQuery>,
  getStartTime: (folder: T) => Date | null,
  getEndTime: (folder: T) => Date | null,
): T[] => {
  const { start, end } = timeRange;
  if (!start && !end) {
    return folders;
  }

  const earliestMediaStart = start ? sub(start, MEDIA_MAX_DURATION) : null;

  return folders.filter((folder) => {
    const folderStart = getStartTime(folder);
    const folderEnd = getEndTime(folder);
    return (
      !folderStart ||
      ((!end || folderStart <= end) &&
        (!earliestMediaStart || !folderEnd || folderEnd > earliestMediaStart))
    );
  });
};
