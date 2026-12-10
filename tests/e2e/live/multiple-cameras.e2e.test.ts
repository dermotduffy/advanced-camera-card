import { expect, type Locator } from 'playwright/test';

import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { test } from '../fixtures';
import { expectToPlay, showCard, STAIRWELL_VIDEO_SIZE } from '../test-utils';
import { GO2RTC_URL, SHORT_WATCH, TEST_SIGNAL_VIDEO_SIZE } from './test-utils';

const CAMERAS: RawAdvancedCameraCardConfig[] = [
  {
    id: 'test_signal',
    title: 'Test Signal',
    live_provider: 'go2rtc',
    go2rtc: { url: GO2RTC_URL, stream: 'test_signal', modes: ['webrtc'] },
  },
  {
    id: 'stairwell',
    title: 'Stairwell',
    live_provider: 'go2rtc',
    go2rtc: { url: GO2RTC_URL, stream: 'stairwell', modes: ['webrtc'] },
  },
];

const getProvider = (card: Locator, cameraID: string): Locator =>
  card.locator(`advanced-camera-card-live-provider[target-id="${cameraID}"]`);

test('should show the camera chosen from the menu', async ({ page }) => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: CAMERAS,
  });

  await expectToPlay(
    getProvider(card, 'test_signal').locator('video'),
    TEST_SIGNAL_VIDEO_SIZE,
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
  await expect(getProvider(card, 'test_signal')).not.toBeInViewport();
  await expectToPlay(
    getProvider(card, 'stairwell').locator('video'),
    STAIRWELL_VIDEO_SIZE,
    SHORT_WATCH,
  );
});

test('should play every camera at once in a grid', async ({ page }) => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: CAMERAS,
    live: { display: { mode: 'grid' } },
  });

  await expect(getProvider(card, 'test_signal')).toBeInViewport();
  await expect(getProvider(card, 'stairwell')).toBeInViewport();

  await Promise.all([
    expectToPlay(
      getProvider(card, 'test_signal').locator('video'),
      TEST_SIGNAL_VIDEO_SIZE,
      SHORT_WATCH,
    ),
    expectToPlay(
      getProvider(card, 'stairwell').locator('video'),
      STAIRWELL_VIDEO_SIZE,
      SHORT_WATCH,
    ),
  ]);
});
