import { describe, expect, it } from 'vitest';

import { deepQuery } from '../browser/dom';
import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../browser/fake-frigate';
import {
  clickThumbnail,
  createInitializedAutomation,
  createStillImageCameraConfig,
  getBlockNotificationText,
  reconnectCard,
  waitForMediaViewerMedia,
  waitForThumbnailIDs,
} from '../browser/test-utils';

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

  it('should persist thumbnails and allow opening their media when the user returns to the dashboard tab', async () => {
    const { card } = await mountCardWithFrigate(
      [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
      {
        automations: [createInitializedAutomation()],
        cameras: [{ ...createStillImageCameraConfig(), media: { type: 'events' } }],
        live: { controls: { thumbnails: { mode: 'below' } } },
      },
    );
    await waitForThumbnailIDs(card, ['event']);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    await reconnectCard(card);

    // Wait for the live picture to load again, which pushes the thumbnails down.
    await card.events.waitForCount('advanced-camera-card:media:loaded', 2);

    await waitForThumbnailIDs(card, ['event']);
    await clickThumbnail(card, 0);
    await waitForMediaViewerMedia(card, 'event=event');
  });
});
