import { expect } from 'playwright/test';

import {
  CAMERA_ENTITY_PARKING_LOT,
  LIGHT_ENTITY_PARKING_LOT_LIGHTS,
  VIDEO_SIZE_PARKING_LOT,
} from '../../../../sandbox/setup/const';
import { test } from '../../fixtures';
import {
  expectLiveToPlay,
  VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
} from '../../live/test-utils';
import {
  chooseFromSubmenu,
  getSubmenuButton,
  isFullscreen,
  pauseForRecording,
  unhideMenu,
  waitForEntityState,
} from '../../test-utils';
import { showExample } from '../test-utils';

test.describe(() => {
  // Playwright retries this test for home-assistant/core#197236, as
  // `../../live/ha.e2e.test.ts` explains.
  test.describe.configure({ retries: 1 });

  test(
    'should toggle the lights, then enter and leave fullscreen, from a submenu',
    { lock: [LIGHT_ENTITY_PARKING_LOT_LIGHTS] },
    async ({ page, recording }) => {
      const card = await showExample(page, {
        // The light's own card shows each toggle.
        additionalCards: [{ type: 'entity', entity: LIGHT_ENTITY_PARKING_LOT_LIGHTS }],
      });

      const submenuButton = getSubmenuButton(card, 'mdi:menu');

      await expectLiveToPlay(
        card,
        CAMERA_ENTITY_PARKING_LOT,
        VIDEO_SIZE_PARKING_LOT,
        VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
      );

      // Ensure the entity card is shown to have some visual feedback when the
      // light is toggled.
      await recording.include(page.locator('hui-entity-card'));

      await unhideMenu(card);
      await chooseFromSubmenu(submenuButton, 'Lights');
      await waitForEntityState(page, LIGHT_ENTITY_PARKING_LOT_LIGHTS);
      await pauseForRecording(page);

      await unhideMenu(card);
      await chooseFromSubmenu(submenuButton, 'Fullscreen');
      await expect.poll(() => isFullscreen(page)).toBe(true);
      await recording.include(card);
      await pauseForRecording(page);

      await unhideMenu(card);
      await chooseFromSubmenu(submenuButton, 'Fullscreen');
      await expect.poll(() => isFullscreen(page)).toBe(false);
      await pauseForRecording(page);
    },
  );
});
