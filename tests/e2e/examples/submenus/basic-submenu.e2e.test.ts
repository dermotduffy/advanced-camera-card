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
  pauseForViewer,
  showCard,
  unhideMenu,
  waitForEntityState,
} from '../../test-utils';

// The "Basic submenu" example in `docs/examples.md`.
test.describe(() => {
  // Playwright retries this test for home-assistant/core#197236, as
  // `../../live/ha.e2e.test.ts` explains.
  test.describe.configure({ retries: 1 });

  test(
    'should toggle the lights, then enter and leave fullscreen, from a submenu',
    { lock: [LIGHT_ENTITY_PARKING_LOT_LIGHTS] },
    async ({ page, recording }) => {
      const card = await showCard(
        page,
        {
          type: 'custom:advanced-camera-card',
          cameras: [{ camera_entity: CAMERA_ENTITY_PARKING_LOT }],
          elements: [
            {
              type: 'custom:advanced-camera-card-menu-submenu',
              icon: 'mdi:menu',
              items: [
                {
                  title: 'Lights',
                  icon: 'mdi:lightbulb',
                  entity: LIGHT_ENTITY_PARKING_LOT_LIGHTS,
                  tap_action: { action: 'toggle' },
                },
                {
                  title: 'Google',
                  icon: 'mdi:google',
                  tap_action: { action: 'url', url_path: 'https://www.google.com' },
                },
                {
                  title: 'Fullscreen',
                  icon: 'mdi:fullscreen',
                  tap_action: {
                    action: 'custom:advanced-camera-card-action',
                    advanced_camera_card_action: 'fullscreen',
                  },
                },
              ],
            },
          ],
        },
        // The light's own card shows each toggle.
        [{ type: 'entity', entity: LIGHT_ENTITY_PARKING_LOT_LIGHTS }],
      );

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

      await unhideMenu(card, { pause: true });
      await chooseFromSubmenu(submenuButton, 'Lights', { pause: true });
      await waitForEntityState(page, LIGHT_ENTITY_PARKING_LOT_LIGHTS);
      await pauseForViewer(page);

      await unhideMenu(card, { pause: true });
      await chooseFromSubmenu(submenuButton, 'Fullscreen', { pause: true });
      await expect.poll(() => isFullscreen(page)).toBe(true);
      await recording.include(card);
      await pauseForViewer(page);

      await unhideMenu(card, { pause: true });
      await chooseFromSubmenu(submenuButton, 'Fullscreen', { pause: true });
      await expect.poll(() => isFullscreen(page)).toBe(false);
      await pauseForViewer(page);
    },
  );
});
