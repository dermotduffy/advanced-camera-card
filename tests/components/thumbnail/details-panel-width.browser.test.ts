import { assert, describe, expect, it } from 'vitest';

import { deepQuery } from '../../browser/dom';
import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../../browser/fake-frigate';
import { getThumbnails, waitForThumbnails } from '../../browser/test-utils';

const getPanelThumbnail = async (
  view: 'clip' | 'clips',
  overrides?: Record<string, string>,
): Promise<HTMLElement> => {
  const { card } = await mountCardWithFrigate(
    [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
    {
      view: { default: view, ...(overrides && { theme: { overrides } }) },
      media_viewer: {
        controls: { thumbnails: { mode: 'below', size: 100, style: 'panel' } },
      },
      media_gallery: { controls: { thumbnails: { size: 100, style: 'panel' } } },
    },
  );
  await waitForThumbnails(card, 1);
  return getThumbnails(card.card)[0];
};

const WIDE = {
  '--advanced-camera-card-thumbnail-details-panel-width-min': '250px',
};

describe('thumbnail details panel width', () => {
  it('should add 150px to the thumbnail size by default', async () => {
    const thumbnail = await getPanelThumbnail('clip');

    expect(thumbnail.getBoundingClientRect().width).toBeCloseTo(250, 0);
  });

  it('should take a theme override', async () => {
    const thumbnail = await getPanelThumbnail('clip', WIDE);

    expect(thumbnail.getBoundingClientRect().width).toBeCloseTo(350, 0);
  });

  it('should keep the gallery image visible despite a theme override', async () => {
    const thumbnail = await getPanelThumbnail('clips', WIDE);
    const image = deepQuery(thumbnail, 'advanced-camera-card-thumbnail-feature');
    assert(image);

    expect(image.getBoundingClientRect().width).toBeGreaterThan(50);
  });
});
