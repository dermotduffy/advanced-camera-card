import type { ThumbnailOrder } from '../../config/schema/common/controls/thumbnails';
import type { ViewFolder, ViewItem } from '../../view/item';

export interface ThumbnailCarouselSlides {
  items: ViewItem[];
  selectedIndex: number | null;
}

interface ThumbnailCarouselSlidesOptions {
  results: ViewItem[];
  selected: ViewItem | null;
  order: ThumbnailOrder;
  upFolder: ViewFolder | null;
}

export const getThumbnailCarouselSlides = (
  options: ThumbnailCarouselSlidesOptions,
): ThumbnailCarouselSlides => {
  const results =
    options.order === 'newest-first' ? [...options.results].reverse() : options.results;
  const items = options.upFolder ? [options.upFolder, ...results] : results;

  return {
    items,
    selectedIndex: options.selected ? items.indexOf(options.selected) : null,
  };
};
