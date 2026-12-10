import { expect, type Locator } from 'playwright/test';

import {
  CAMERA_PARKING_LOT,
  CAMERA_STAIRWELL,
  FOLDER_PARKING_LOT,
  VIDEO_SIZE_PARKING_LOT,
  VIDEO_SIZE_STAIRWELL,
} from '../../../sandbox/setup/const';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { test } from '../fixtures';
import { expectToPlay, showCard } from '../test-utils';
import { SHORT_WATCH } from './test-utils';

const CARD_CONFIG: RawAdvancedCameraCardConfig = {
  type: 'custom:advanced-camera-card',
  cameras: [CAMERA_PARKING_LOT, CAMERA_STAIRWELL],
  folders: [FOLDER_PARKING_LOT],
};

const getProvider = (card: Locator, cameraID: string): Locator =>
  card.locator(`advanced-camera-card-live-provider[target-id="${cameraID}"]`);

test('should show the camera chosen from the menu', async ({ page }) => {
  const card = await showCard(page, CARD_CONFIG);

  await expectToPlay(
    getProvider(card, 'parking_lot').locator('video'),
    VIDEO_SIZE_PARKING_LOT,
    SHORT_WATCH,
  );

  // Navigate the card menu to select the second camera.
  await card.getByRole('button', { name: 'Iris / Default View / Unhide menu' }).click();
  await card.getByRole('button', { name: 'Cameras' }).click();
  await card.getByRole('menuitem', { name: 'Stairwell' }).click();

  await expect(
    card.locator('advanced-camera-card-status-bar').getByText('Stairwell'),
  ).toBeVisible();
  await expect(getProvider(card, 'stairwell')).toBeInViewport();
  await expect(getProvider(card, 'parking_lot')).not.toBeInViewport();
  await expectToPlay(
    getProvider(card, 'stairwell').locator('video'),
    VIDEO_SIZE_STAIRWELL,
    SHORT_WATCH,
  );
});

test('should play every camera at once in a grid', async ({ page }) => {
  const card = await showCard(page, {
    ...CARD_CONFIG,
    live: { display: { mode: 'grid' } },
  });

  await expect(getProvider(card, 'parking_lot')).toBeInViewport();
  await expect(getProvider(card, 'stairwell')).toBeInViewport();

  await Promise.all([
    expectToPlay(
      getProvider(card, 'parking_lot').locator('video'),
      VIDEO_SIZE_PARKING_LOT,
      SHORT_WATCH,
    ),
    expectToPlay(
      getProvider(card, 'stairwell').locator('video'),
      VIDEO_SIZE_STAIRWELL,
      SHORT_WATCH,
    ),
  ]);
});
