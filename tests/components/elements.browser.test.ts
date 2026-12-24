import { describe, expect, it } from 'vitest';

import { MountedCardFactory } from '../browser/mounted-card';
import {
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
});
