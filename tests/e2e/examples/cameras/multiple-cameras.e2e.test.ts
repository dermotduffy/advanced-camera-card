import {
  CAMERA_ENTITY_PARKING_LOT,
  CAMERA_ENTITY_STAIRWELL,
  VIDEO_SIZE_PARKING_LOT,
  VIDEO_SIZE_STAIRWELL,
} from '../../../../sandbox/setup/const';
import { test } from '../../fixtures';
import {
  expectLiveToPlay,
  getNextCameraButton,
  WEBRTC_SURFACE_HA_PROVIDER,
} from '../../live/test-utils';
import { showCard } from '../../test-utils';
import { pauseForViewer } from '../test-utils';

// The "Multiple cameras" example in `docs/examples.md`.
test.describe(() => {
  // Playwright retries this test for home-assistant/core#197236, as
  // `../../live/ha.e2e.test.ts` explains.
  test.describe.configure({ retries: 1 });

  test('should scroll to the next camera, then choose a camera from the menu', async ({
    page,
  }) => {
    const card = await showCard(page, {
      type: 'custom:advanced-camera-card',
      cameras: [
        { camera_entity: CAMERA_ENTITY_PARKING_LOT },
        { camera_entity: CAMERA_ENTITY_STAIRWELL },
      ],
    });
    await expectLiveToPlay(
      card,
      CAMERA_ENTITY_PARKING_LOT,
      VIDEO_SIZE_PARKING_LOT,
      WEBRTC_SURFACE_HA_PROVIDER,
    );

    await getNextCameraButton(card).click();
    await expectLiveToPlay(
      card,
      CAMERA_ENTITY_STAIRWELL,
      VIDEO_SIZE_STAIRWELL,
      WEBRTC_SURFACE_HA_PROVIDER,
    );

    await card
      .getByRole('button', { name: 'Iris / Default View / Unhide menu' })
      .click();
    await pauseForViewer(page);
    await card.getByRole('button', { name: 'Cameras' }).click();
    await pauseForViewer(page);
    await card.getByRole('menuitem', { name: 'Parking Lot' }).click();
    await expectLiveToPlay(
      card,
      CAMERA_ENTITY_PARKING_LOT,
      VIDEO_SIZE_PARKING_LOT,
      WEBRTC_SURFACE_HA_PROVIDER,
    );
  });
});
