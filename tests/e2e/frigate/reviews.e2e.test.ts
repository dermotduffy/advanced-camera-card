import { expect } from 'playwright/test';

import {
  CAMERA_ENTITY_STAIRWELL,
  VIDEO_SIZE_STAIRWELL,
} from '../../../sandbox/setup/const';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { test } from '../fixtures';
import { expectToPlay, showCard } from '../test-utils';

// `scripts/e2e/seed-frigate.sh` makes no seed with fewer than this many reviews.
const MIN_REVIEWS = 5;

// The live view's thumbnails stay on screen below the video.
const CARD_CONFIG: RawAdvancedCameraCardConfig = {
  type: 'custom:advanced-camera-card',
  cameras: [{ camera_entity: CAMERA_ENTITY_STAIRWELL }],
  live: { controls: { thumbnails: { mode: 'below' } } },
};

test('should show Frigate reviews as thumbnails in the live view', async ({ page }) => {
  const card = await showCard(page, CARD_CONFIG);
  const thumbnails = card.locator('advanced-camera-card-thumbnail');

  await expect.poll(() => thumbnails.count()).toBeGreaterThanOrEqual(MIN_REVIEWS);

  // A thumbnail fetches its image only once it is on screen, and the card
  // scrolls the thumbnails, so any of them may be the one on screen.
  await expect
    .poll(() =>
      thumbnails
        .locator('img')
        .evaluateAll(
          (images: HTMLImageElement[]) =>
            images.filter((image) => image.naturalWidth > 0).length,
        ),
    )
    .toBeGreaterThan(0);
});

test('should play a Frigate review opened from the live view', async ({ page }) => {
  const card = await showCard(page, CARD_CONFIG);

  // The card puts the newest review on the right and scrolls the thumbnails to
  // it, so the rightmost thumbnail is the one fully on screen.
  await card.locator('advanced-camera-card-thumbnail').last().click();

  await expectToPlay(
    card.locator('advanced-camera-card-viewer-provider video'),
    VIDEO_SIZE_STAIRWELL,
    { watchSeconds: 2, frameTimeoutSeconds: 1 },
  );
});
