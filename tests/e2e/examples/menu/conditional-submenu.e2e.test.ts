import { expect, type Locator } from 'playwright/test';

import {
  CAMERA_ENTITY_PARKING_LOT,
  CAMERA_ENTITY_STAIRWELL,
  LIGHT_ENTITY_PARKING_LOT_LIGHTS,
  LIGHT_ENTITY_STAIRWELL_LAMP,
  LIGHT_ENTITY_STAIRWELL_LIGHTS,
  VIDEO_SIZE_PARKING_LOT,
  VIDEO_SIZE_STAIRWELL,
} from '../../../../sandbox/setup/const';
import { test } from '../../fixtures';
import {
  expectLiveToPlay,
  getNextCameraButton,
  VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
} from '../../live/test-utils';
import {
  chooseFromSubmenu,
  getSubmenuButton,
  pauseForRecording,
  waitForEntityState,
} from '../../test-utils';
import { showExample } from '../test-utils';

test.describe(() => {
  // Playwright retries this test for home-assistant/core#197236, as
  // `../../live/ha.e2e.test.ts` explains.
  test.describe.configure({ retries: 1 });

  test(
    "should show each camera's submenu",
    {
      lock: [
        LIGHT_ENTITY_PARKING_LOT_LIGHTS,
        LIGHT_ENTITY_STAIRWELL_LAMP,
        LIGHT_ENTITY_STAIRWELL_LIGHTS,
      ],
    },
    async ({ page }) => {
      const card = await showExample(page);

      const getStateIcon = (title: string): Locator =>
        card.getByRole('button', { name: title, exact: true });

      await expectLiveToPlay(
        card,
        CAMERA_ENTITY_PARKING_LOT,
        VIDEO_SIZE_PARKING_LOT,
        VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
      );
      await expect(getStateIcon('Parking Lot Lights')).toBeVisible();

      // This example's submenus are permanent, so they show while the menu is
      // hidden.
      await chooseFromSubmenu(getSubmenuButton(card, 'mdi:car'), 'Parking Lot Lights');
      await waitForEntityState(page, LIGHT_ENTITY_PARKING_LOT_LIGHTS);

      await pauseForRecording(page);

      await getNextCameraButton(card).click();
      await expectLiveToPlay(
        card,
        CAMERA_ENTITY_STAIRWELL,
        VIDEO_SIZE_STAIRWELL,
        VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
      );
      await expect(getStateIcon('Parking Lot Lights')).toHaveCount(0);
      await expect(getStateIcon('Stairwell Lights')).toBeVisible();
      await expect(getStateIcon('Stairwell Lamp')).toBeVisible();
      await expect(getSubmenuButton(card, 'mdi:car')).toHaveCount(0);

      await chooseFromSubmenu(getSubmenuButton(card, 'mdi:stairs'), 'Stairwell Lamp');
      await waitForEntityState(page, LIGHT_ENTITY_STAIRWELL_LAMP);

      await pauseForRecording(page);
    },
  );
});
