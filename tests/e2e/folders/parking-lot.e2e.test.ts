import { expect } from 'playwright/test';

import {
  CAMERA_PARKING_LOT,
  FOLDER_PARKING_LOT,
  VIDEO_SIZE_PARKING_LOT,
} from '../../../sandbox/setup/const';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { test } from '../fixtures';
import { expectToPlay, showCard } from '../test-utils';

// `../../../sandbox/assets/parking-lot/clips/` holds this many clips.
const COUNT_CLIPS = 8;

// `../../../sandbox/setup/setup.ts` splits the clips evenly across this many day
// folders.
const COUNT_DAYS = 2;

// The live view's thumbnails stay on screen below the video.
const CARD_CONFIG: RawAdvancedCameraCardConfig = {
  type: 'custom:advanced-camera-card',
  cameras: [CAMERA_PARKING_LOT],
  folders: [FOLDER_PARKING_LOT],
  live: { controls: { thumbnails: { mode: 'below' } } },
};

test('should show folder clips as thumbnails in the live view', async ({ page }) => {
  const card = await showCard(page, CARD_CONFIG);
  const thumbnails = card.locator('advanced-camera-card-thumbnail');

  await expect(thumbnails).toHaveCount(COUNT_CLIPS);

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

test('should play a folder clip opened from the live view', async ({ page }) => {
  const card = await showCard(page, CARD_CONFIG);

  // The card puts the newest clip on the right and scrolls the thumbnails to it,
  // so the rightmost thumbnail is the one fully on screen.
  await card.locator('advanced-camera-card-thumbnail').last().click();

  await expectToPlay(
    card.locator('advanced-camera-card-viewer-provider video'),
    VIDEO_SIZE_PARKING_LOT,
    { watchSeconds: 2, frameTimeoutSeconds: 1 },
  );
});

test('should navigate from the clips up to their parent and down into a day', async ({
  page,
}) => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: [CAMERA_PARKING_LOT],

    // The card lets the user go up from the clips to their day folders only in
    // unrestricted navigation.
    //
    // See: https://github.com/dermotduffy/advanced-camera-card/issues/2984
    folders: [{ ...FOLDER_PARKING_LOT, navigation: 'unrestricted' }],
    view: { default: 'folders' },
  });

  const gallery = card.locator('advanced-camera-card-gallery');
  const up = gallery.locator('advanced-camera-card-thumbnail[slot="up"]');
  const items = gallery.locator('advanced-camera-card-thumbnail:not([slot="up"])');

  await expect(items).toHaveCount(COUNT_CLIPS);

  await up.click();
  await expect(items).toHaveCount(COUNT_DAYS);

  await items.first().click();
  await expect(items).toHaveCount(COUNT_CLIPS / COUNT_DAYS);
  await expect(up).toHaveCount(1);
});
