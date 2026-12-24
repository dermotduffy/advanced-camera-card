import { assert, describe, it } from 'vitest';

import { clickElement, deepQuery } from '../../browser/dom';
import {
  createTestFrigateReview,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../../browser/fake-frigate';
import {
  createInitializedAutomation,
  getThumbnails,
  hoverThumbnail,
  reconnectCard,
  waitForThumbnails,
} from '../../browser/test-utils';

describe('AdvancedCameraCardEffects', () => {
  it('should show the check effect when an item is marked reviewed after the user returns to the dashboard tab', async () => {
    const { card } = await mountCardWithFrigate(
      [],
      { view: { default: 'reviews' }, automations: [createInitializedAutomation()] },
      [createTestFrigateReview('review', EVENT_TIME_NEWER)],
    );
    await waitForThumbnails(card, 1);

    await reconnectCard(card);

    await hoverThumbnail(card, 0);
    const control = deepQuery(
      getThumbnails(card.card)[0],
      'advanced-camera-card-icon.review',
    );
    assert(control);
    await clickElement(control);
    await card.waitForSelector('advanced-camera-card-effect-check');
  });
});
