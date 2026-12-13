import { describe, expect, it } from 'vitest';

import { deepQuery } from '../browser/dom';
import { mountCardWithFrigate } from '../browser/fake-frigate';
import { getBlockNotificationText } from '../browser/test-utils';

describe('AdvancedCameraCardSurround', () => {
  it('should not show a thumbnail strip when there are no thumbnails', async () => {
    const { card } = await mountCardWithFrigate([], {
      view: { default: 'clip' },
      media_viewer: { controls: { thumbnails: { mode: 'below' } } },
    });

    // The viewer only says there is no media once its query has returned. To
    // avoid checking for the strip too early, wait for that message.
    const noMediaText = 'No media to display';
    await card.waitForRender(
      () => getBlockNotificationText(card.card).includes(noMediaText) || null,
      `the "${noMediaText}" notification`,
    );

    expect(deepQuery(card.card, 'advanced-camera-card-thumbnail-carousel')).toBeNull();
  });
});
