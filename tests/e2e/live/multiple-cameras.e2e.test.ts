import {
  CAMERA_PARKING_LOT,
  CAMERA_STAIRWELL,
  FOLDER_PARKING_LOT,
  VIDEO_SIZE_PARKING_LOT,
  VIDEO_SIZE_STAIRWELL,
} from '../../../sandbox/setup/const';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { test } from '../fixtures';
import { showCard } from '../test-utils';
import { expectLiveToPlay } from './test-utils';

const CARD_CONFIG: RawAdvancedCameraCardConfig = {
  type: 'custom:advanced-camera-card',
  cameras: [CAMERA_PARKING_LOT, CAMERA_STAIRWELL],
  folders: [FOLDER_PARKING_LOT],
};

test('should play every camera at once in a grid', async ({ page }) => {
  const card = await showCard(page, {
    ...CARD_CONFIG,
    live: { display: { mode: 'grid' } },
  });

  await Promise.all([
    expectLiveToPlay(card, 'parking_lot', VIDEO_SIZE_PARKING_LOT, 'video'),
    expectLiveToPlay(card, 'stairwell', VIDEO_SIZE_STAIRWELL, 'video'),
  ]);
});
