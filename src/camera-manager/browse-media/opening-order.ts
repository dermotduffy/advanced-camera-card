import type { BrowseMediaMetadata, RichBrowseMedia } from '../../ha/browse-media/types';
import type { BrowseMediaOpeningOrder } from '../../ha/browse-media/walker';
import type { Limited } from '../../query-source';
import type { MediaQuery } from '../types';

export const getBrowseMediaStartTime = (
  media: RichBrowseMedia<BrowseMediaMetadata>,
): Date | null => media._metadata?.startTime ?? null;

// Returns null without a limit: the walker could then never stop early so there
// is no need to order the opening of folders -- they will just all be opened in
// parallel.
export const createOpeningOrder = (
  query: Limited<MediaQuery>,
): BrowseMediaOpeningOrder<BrowseMediaMetadata> | null => {
  const limit = query.limit;
  return limit === undefined
    ? null
    : {
        order: query.order ?? 'newest-first',
        getStartTime: getBrowseMediaStartTime,

        // A source may list the same media in more than one folder, so each
        // media item counts once.
        canStopOpening: (results, isCountable) =>
          new Set(
            results
              .filter((media) => isCountable(getBrowseMediaStartTime(media)))
              .map((media) => media.media_content_id),
          ).size >= limit,
      };
};
