import { describe, expect, it, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';

import { MountedCardFactory } from '../browser/mounted-card';
import {
  CARD_INITIALIZED_MESSAGE,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCardConfig,
  reconnectCard,
} from '../browser/test-utils';

const MOTION_ENTITY = 'binary_sensor.motion';

interface PictureElement extends Element {
  delegatedActions: boolean;
}

describe('AdvancedCameraCardElements', () => {
  it('should have a picture element listen for its own taps', async () => {
    // See: https://github.com/dermotduffy/advanced-camera-card/issues/2664
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        elements: [
          { type: 'icon', icon: 'mdi:cow', tap_action: { action: 'more-info' } },
        ],
      }),
      createGenericCameraHASS(),
    );

    const element = await card.waitForSelector<PictureElement>('hui-icon-element');

    // Home Assistant has this element wait for the container rendering it to
    // dispatch the action for it. This card cannot do that as we require
    // "behind" the elements to be able to receive pointer interactions.
    expect(element.delegatedActions).toBe(false);
  });

  it('should show a conditional menu icon when its condition becomes true after the user returns to the dashboard tab', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [createInitializedAutomation()],
        menu: { style: 'outside' },
        elements: [
          {
            type: 'custom:advanced-camera-card-conditional',
            conditions: [{ condition: 'state', entity: MOTION_ENTITY, state: 'on' }],
            elements: [
              {
                type: 'custom:advanced-camera-card-menu-icon',
                icon: 'mdi:motion-sensor',
                title: 'Motion',
              },
            ],
          },
        ],
      }),
      createGenericCameraHASS({ entities: { [MOTION_ENTITY]: 'off' } }),
    );

    await reconnectCard(card);

    card.setEntityState(MOTION_ENTITY, 'on');
    await card.findControl('Motion');
  });

  it('should show a conditional menu icon when the screen becomes narrow', async () => {
    onTestFinished(() => page.viewport(1280, 800));
    await page.viewport(1280, 800);
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [createInitializedAutomation()],
        menu: { style: 'outside' },
        elements: [
          {
            type: 'custom:advanced-camera-card-conditional',
            conditions: [{ condition: 'screen', media_query: '(max-width: 600px)' }],
            elements: [
              {
                type: 'custom:advanced-camera-card-menu-icon',
                icon: 'mdi:cellphone',
                title: 'Narrow',
              },
            ],
          },
        ],
      }),
      createGenericCameraHASS(),
    );

    // Wait until the card is idle, as initializing and loading media also make
    // it evaluate its conditional elements.
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    await page.viewport(500, 800);

    await card.findControl('Narrow');
  });
});
