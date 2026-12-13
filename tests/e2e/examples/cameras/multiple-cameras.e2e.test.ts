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
  VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
} from '../../live/test-utils';
import { chooseFromSubmenu, showCard, unhideMenu } from '../../test-utils';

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
      VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
    );

    await getNextCameraButton(card).click();
    await expectLiveToPlay(
      card,
      CAMERA_ENTITY_STAIRWELL,
      VIDEO_SIZE_STAIRWELL,
      VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
    );

    await unhideMenu(card, { pause: true });
    await chooseFromSubmenu(
      card.getByRole('button', { name: 'Cameras' }),
      'Parking Lot',
      {
        pause: true,
      },
    );
    await expectLiveToPlay(
      card,
      CAMERA_ENTITY_PARKING_LOT,
      VIDEO_SIZE_PARKING_LOT,
      VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
    );
  });
});
