import { assert, describe, it } from 'vitest';

import { MountedCardFactory, type MountedCard } from './mounted-card';
import { createGenericCameraHASS, createStillImageCardConfig } from './test-utils';

const mount = async (): Promise<MountedCard> =>
  await MountedCardFactory.createFromSource(
    createStillImageCardConfig(),
    createGenericCameraHASS(),
  );

// See: https://github.com/dermotduffy/advanced-camera-card/issues/2939
describe('MountedCard teardown', () => {
  // The two tests run in order: the first leaves the card mid-resize, which is
  // what the second must not see.
  it('should let a test end inside a resize of its card', async () => {
    const card = await mount();
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    const container = card.card.parentElement;
    assert(container);
    container.style.width = '900px';

    // Resolved within the ResizeObserver callback that reports the new width,
    // so the test ends while the browser is still resizing the rest of the
    // card.
    await new Promise<void>((resolve) => {
      const observer = new ResizeObserver(() => {
        if (zoomer.offsetWidth === 900) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(zoomer);
    });
  });

  it('should mount the next card without a console error', async () => {
    const card = await mount();
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    // `MountedCard` fails any test whose card logs an unexpected console error.
  });
});
