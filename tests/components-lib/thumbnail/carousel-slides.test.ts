import { describe, expect, it } from 'vitest';

import { getThumbnailCarouselSlides } from '../../../src/components-lib/thumbnail/carousel-slides';
import { ViewFolder } from '../../../src/view/item';
import { createFolder } from '../../test-utils';
import { TestViewMedia } from '../../view/test-utils';

const oldest = new TestViewMedia({ id: 'oldest' });
const middle = new TestViewMedia({ id: 'middle' });
const newest = new TestViewMedia({ id: 'newest' });

const upFolder = new ViewFolder(createFolder(), []);

type CarouselSlidesOptions = Parameters<typeof getThumbnailCarouselSlides>[0];

const createOptions = (
  options?: Partial<CarouselSlidesOptions>,
): CarouselSlidesOptions => ({
  results: [oldest, middle, newest],
  selected: null,
  order: 'oldest-first',
  upFolder: null,
  ...options,
});

describe('getThumbnailCarouselSlides', () => {
  describe('items', () => {
    it('should show the results oldest first', () => {
      const slides = getThumbnailCarouselSlides(createOptions());

      expect(slides.items).toEqual([oldest, middle, newest]);
    });

    it('should show the results newest first', () => {
      const slides = getThumbnailCarouselSlides(
        createOptions({ order: 'newest-first' }),
      );

      expect(slides.items).toEqual([newest, middle, oldest]);
    });

    it('should show the up folder before the results', () => {
      const slides = getThumbnailCarouselSlides(
        createOptions({ upFolder, order: 'newest-first' }),
      );

      expect(slides.items).toEqual([upFolder, newest, middle, oldest]);
    });

    it('should leave the results in their order', () => {
      const results = [oldest, middle, newest];

      getThumbnailCarouselSlides(createOptions({ results, order: 'newest-first' }));

      expect(results).toEqual([oldest, middle, newest]);
    });
  });

  describe('selectedIndex', () => {
    it('should select the newest slide last when oldest first', () => {
      const slides = getThumbnailCarouselSlides(createOptions({ selected: newest }));

      expect(slides.selectedIndex).toBe(2);
    });

    it('should select the newest slide first when newest first', () => {
      const slides = getThumbnailCarouselSlides(
        createOptions({ selected: newest, order: 'newest-first' }),
      );

      expect(slides.selectedIndex).toBe(0);
    });

    it('should count the up folder as a slide', () => {
      const slides = getThumbnailCarouselSlides(
        createOptions({ selected: newest, upFolder, order: 'newest-first' }),
      );

      expect(slides.selectedIndex).toBe(1);
    });

    it('should select no slide without a selected result', () => {
      const slides = getThumbnailCarouselSlides(createOptions());

      expect(slides.selectedIndex).toBeNull();
    });
  });
});
