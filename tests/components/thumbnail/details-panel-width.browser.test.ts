import { describe, expect, it } from 'vitest';

import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../../browser/fake-frigate';
import { getThumbnails, waitForThumbnails } from '../../browser/test-utils';

const getPanelThumbnailWidth = async (
  overrides?: Record<string, string>,
): Promise<number> => {
  const { card } = await mountCardWithFrigate(
    [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
    {
      view: { default: 'clip', ...(overrides && { theme: { overrides } }) },
      media_viewer: {
        controls: { thumbnails: { mode: 'below', size: 100, style: 'panel' } },
      },
    },
  );
  await waitForThumbnails(card, 1);
  return getThumbnails(card.card)[0].getBoundingClientRect().width;
};

describe('thumbnail details panel width', () => {
  it('should add 150px to the thumbnail size by default', async () => {
    expect(await getPanelThumbnailWidth()).toBeCloseTo(250, 0);
  });

  it('should take a theme override', async () => {
    expect(
      await getPanelThumbnailWidth({
        '--advanced-camera-card-thumbnail-details-panel-width-min': '250px',
      }),
    ).toBeCloseTo(350, 0);
  });
});
