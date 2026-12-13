import { describe, expect, it } from 'vitest';

import { deepQuery, deepQueryAll } from '../browser/dom';
import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../browser/fake-frigate';
import { MountedCardFactory, type MountedCard } from '../browser/mounted-card';
import {
  clickThumbnail,
  createGenericCameraHASS,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  RESIZE_LOOP_CONSOLE_ERROR,
  waitForThumbnails,
} from '../browser/test-utils';

// The harness sets Home Assistant's `--ha-border-radius-lg` to 12px.
const ROUND = '12px';
const SQUARE = '0px';

const getCorners = (element: Element): string[] => {
  const style = getComputedStyle(element);
  return [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ];
};

const waitForElement = async (card: MountedCard, selector: string): Promise<Element> =>
  await card.waitForRender(() => deepQuery(card.card, selector), `the ${selector}`);

const mountViewer = async (): Promise<MountedCard> => {
  const { card } = await mountCardWithFrigate(
    [createTestFrigateEvent('newer', EVENT_TIME_NEWER)],
    {
      view: { default: 'clips' },
      menu: { style: 'none' },
      status_bar: { style: 'none' },
    },
  );
  await waitForThumbnails(card, 1);
  await clickThumbnail(card.card, 0);
  return card;
};

describe('media corners', () => {
  it('should not round live media when not in a grid', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({ menu: { style: 'outside', position: 'top' } }),
      createGenericCameraHASS(),
    );

    expect(
      getCorners(await waitForElement(card, 'advanced-camera-card-live-carousel')),
    ).toEqual([SQUARE, SQUARE, SQUARE, SQUARE]);
  });

  it('should not round viewed media when not in a grid', async () => {
    const card = await mountViewer();

    expect(
      getCorners(await waitForElement(card, 'advanced-camera-card-viewer-carousel')),
    ).toEqual([SQUARE, SQUARE, SQUARE, SQUARE]);
  });

  it('should round every corner of grid cells', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          createStillImageCameraConfig(),
          createStillImageCameraConfig('camera.kitchen'),
        ],
        live: { display: { mode: 'grid' } },
      }),
      createGenericCameraHASS({ cameras: ['camera.kitchen'] }),
      { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
    );

    const cells = await card.waitForRender(() => {
      const found = deepQueryAll(
        card.card,
        'advanced-camera-card-live-carousel[grid-id]',
      );
      return found.length === 2 ? found : null;
    }, 'two grid cells');

    expect(cells.map(getCorners)).toEqual([
      [ROUND, ROUND, ROUND, ROUND],
      [ROUND, ROUND, ROUND, ROUND],
    ]);
  });
});
