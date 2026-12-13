import { assert, describe, expect, it } from 'vitest';

import type { PartialAdvancedCameraCardConfig } from '../../src/config/types';
import { MountedCardFactory, type MountedCard } from './mounted-card';
import { createGenericCameraHASS, createStillImageCardConfig } from './test-utils';

const mount = async (
  overrides?: PartialAdvancedCameraCardConfig,
): Promise<MountedCard> =>
  await MountedCardFactory.createFromSource(
    createStillImageCardConfig(overrides),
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

describe('MountedCard waitForRender', () => {
  it('should see a transition finish', async () => {
    // The card hides a popup status bar a few seconds after media loads, a DOM
    // change that would re-run the wait and pass this test regardless. To avoid
    // the test passing inadvertently, disable the status bar.
    const card = await mount({ status_bar: { style: 'none' } });

    // The card changes the DOM while media loads, which would re-run the wait.
    // To avoid the test passing inadvertently, start the transition after that.
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    // The browser stops a transition's end event at the nearest shadow root. To
    // prove the wait listens there, put the element in the card's shadow root.
    const shadowRoot = card.card.shadowRoot;
    assert(shadowRoot);

    const element = document.createElement('div');
    element.style.opacity = '0';

    // The card's grid lays out again up to 300ms after media loads, which would
    // re-run the wait. To avoid the test passing inadvertently, transition for
    // longer than that.
    element.style.transition = 'opacity 1s linear';
    shadowRoot.append(element);

    // The browser transitions only from a style it has already computed.
    expect(getComputedStyle(element).opacity).toBe('0');
    element.style.opacity = '1';

    // The browser is still running the transition, so only its end can satisfy
    // the wait below.
    expect(getComputedStyle(element).opacity).not.toBe('1');

    await card.waitForRender(
      () => (getComputedStyle(element).opacity === '1' ? true : null),
      'the element drawn at its final opacity',
    );
  });
});
