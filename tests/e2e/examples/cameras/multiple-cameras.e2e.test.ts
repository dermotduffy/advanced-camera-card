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
import { chooseFromSubmenu, unhideMenu } from '../../test-utils';
import { showExample } from '../test-utils';

test.describe(() => {
  // Playwright retries this test for home-assistant/core#197236, as
  // `../../live/ha.e2e.test.ts` explains.
  test.describe.configure({ retries: 1 });

  test('should scroll to the next camera, then choose a camera from the menu', async ({
    page,
  }) => {
    const card = await showExample(page);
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

    await unhideMenu(card);
    await chooseFromSubmenu(
      card.getByRole('button', { name: 'Cameras' }),
      'Parking Lot',
    );
    await expectLiveToPlay(
      card,
      CAMERA_ENTITY_PARKING_LOT,
      VIDEO_SIZE_PARKING_LOT,
      VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
    );
  });
});
