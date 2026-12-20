import type { MediaMetadata } from '../types';

/**
 * Merge multiple media metadata objects.
 */
export const mergeMediaMetadata = (metadata: MediaMetadata[]): MediaMetadata => {
  const merge = (key: keyof MediaMetadata): Set<string> =>
    new Set(metadata.flatMap((entry) => [...(entry[key] ?? [])]));

  const days = merge('days');
  const tags = merge('tags');
  const where = merge('where');
  const what = merge('what');

  return {
    ...(days.size && { days }),
    ...(tags.size && { tags }),
    ...(where.size && { where }),
    ...(what.size && { what }),
  };
};
