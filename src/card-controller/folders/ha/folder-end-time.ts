import { min } from 'date-fns';
import { sortBy } from 'lodash-es';

/**
 * Get the assumed end time of each dated folder among sibling folders: the time
 * before which the media in the folder is assumed to start. Folders without a
 * start time have no entry. The latest folder maps to null when there is no
 * `parentEnd` as its end time is unknown.
 *
 * A folder only has a start time, so it ends when the next later sibling starts,
 * and no later than `parentEnd`, the end time of the folder that holds the
 * siblings. Folders that share a start time share an end time.
 *
 * A folder's title is *not* used to detect the end: a title such as
 * `2026-11-29` cannot say whether the folder holds a day or a week, so ending
 * it with the day would miss media. Ending it with the next sibling can only
 * open a folder that holds nothing of interest (slightly less efficient but
 * correct).
 */
export const getFolderEndTimes = <T>(
  folders: readonly T[],
  getStartTime: (folder: T) => Date | null,
  parentEnd?: Date,
): Map<T, Date | null> => {
  const starts = new Map<T, Date>();
  for (const folder of folders) {
    const start = getStartTime(folder);
    if (start) {
      starts.set(folder, start);
    }
  }

  const sortedStarts = sortBy([...starts.values()], (start) => start.getTime());

  const endTimes = new Map<T, Date | null>();
  for (const [folder, start] of starts) {
    const nextStart = sortedStarts.find((other) => other > start);
    const ends = [...(nextStart ? [nextStart] : []), ...(parentEnd ? [parentEnd] : [])];
    endTimes.set(folder, ends.length ? min(ends) : null);
  }
  return endTimes;
};
