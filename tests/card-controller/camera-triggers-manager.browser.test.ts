import { describe, expect, it } from 'vitest';

import type {
  PartialAdvancedCameraCardConfig,
  RawAdvancedCameraCardConfig,
} from '../../src/config/types';
import { createLogAction } from '../../src/utils/action';
import { deepQuery } from '../browser/dom';
import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../browser/fake-frigate';
import { MountedCardFactory } from '../browser/mounted-card';
import {
  CAMERA_ENTITY,
  CARD_INITIALIZED_MESSAGE,
  clickThumbnail,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  reconnectCard,
  RESIZE_LOOP_CONSOLE_ERROR,
  waitForMediaViewerMedia,
  waitForThumbnails,
} from '../browser/test-utils';

const MOTION_ENTITY = 'binary_sensor.motion';

const TRIGGERED_MESSAGE = /camera triggered/;
const createTriggeredAutomation = (): RawAdvancedCameraCardConfig => ({
  triggers: [{ trigger: 'triggered' }],
  actions: [createLogAction(TRIGGERED_MESSAGE.source)],
});

const createTriggeredIconConfig = (
  cameraTitle: string,
  config?: PartialAdvancedCameraCardConfig,
): PartialAdvancedCameraCardConfig =>
  createStillImageCardConfig({
    cameras: [
      {
        ...createStillImageCameraConfig(),
        title: cameraTitle,
        triggers: { entities: [MOTION_ENTITY] },
      },
    ],
    menu: { style: 'outside' },
    elements: [
      {
        type: 'custom:advanced-camera-card-conditional',
        conditions: [{ condition: 'triggered', triggered: [CAMERA_ENTITY] }],
        elements: [
          {
            type: 'custom:advanced-camera-card-menu-icon',
            icon: 'mdi:motion-sensor',
            title: 'Triggered',
          },
        ],
      },
    ],
    ...config,
  });

describe('CameraTriggersManager', () => {
  it('should trigger a camera whose entity is on when a new configuration changes the camera', async () => {
    const card = await MountedCardFactory.createFromSource(
      createTriggeredIconConfig('Before'),
      createGenericCameraHASS({ entities: { [MOTION_ENTITY]: 'on' } }),
    );
    await card.findControl('Triggered');

    // Add the first template to the configuration, so that the card has to load
    // its template renderer. The camera is then ready before the card sets a view.
    card.setConfig(
      createTriggeredIconConfig('After', {
        automations: [
          {
            triggers: [{ trigger: 'config' }],
            actions: [createLogAction('started with {{ acc.camera }}')],
          },
        ],
      }),
    );

    await card.console.waitForMessage(/started with camera/);
    await card.findControl('Triggered');
  });

  it('should trigger a camera whose entity turned on while the user was on another dashboard tab', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          {
            ...createStillImageCameraConfig(),
            triggers: { entities: [MOTION_ENTITY] },
          },
        ],
        automations: [createInitializedAutomation(), createTriggeredAutomation()],
      }),
      createGenericCameraHASS({ entities: { [MOTION_ENTITY]: 'off' } }),
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    expect(card.console.countMessages(TRIGGERED_MESSAGE)).toBe(0);
    card.detach();

    // Give the card the entity's new state only after it is back on the
    // page, as Home Assistant does.
    card.attach();
    card.setEntityState(MOTION_ENTITY, 'on');

    await card.console.waitForMessage(TRIGGERED_MESSAGE);
  });

  it('should trigger a camera whose entity is on when the configuration changed while the user was on another dashboard tab', async () => {
    const config = {
      cameras: [
        {
          ...createStillImageCameraConfig(),
          triggers: { entities: [MOTION_ENTITY] },
        },
      ],
      automations: [createInitializedAutomation(), createTriggeredAutomation()],
    };
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig(config),
      createGenericCameraHASS({ entities: { [MOTION_ENTITY]: 'off' } }),
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
    card.setEntityState(MOTION_ENTITY, 'on');
    await card.console.waitForMessage(TRIGGERED_MESSAGE);

    card.detach();
    card.setConfig(createStillImageCardConfig({ ...config, view: { dim: true } }));
    card.attach();
    card.renewHASS();

    await card.console.waitForMessage(TRIGGERED_MESSAGE, { count: 2 });
  });

  it('should persist clip when the user returns to the dashboard tab while a camera is still triggered', async () => {
    const hassOptions = { entities: { [MOTION_ENTITY]: 'off' } };
    const { card } = await mountCardWithFrigate(
      [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
      {
        cameras: [
          {
            ...createStillImageCameraConfig(),
            triggers: { entities: [MOTION_ENTITY] },
          },
        ],
        view: { default: 'clips', triggers: { actions: { trigger: 'live' } } },
        automations: [createInitializedAutomation(), createTriggeredAutomation()],
      },
      [],
      { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
      hassOptions,
    );
    await waitForThumbnails(card, 1);
    await clickThumbnail(card, 0);
    await waitForMediaViewerMedia(card, 'event=event');
    card.setEntityState(MOTION_ENTITY, 'on');
    await card.console.waitForMessage(TRIGGERED_MESSAGE);

    await reconnectCard(card);

    await card.console.waitForMessage(TRIGGERED_MESSAGE, { count: 2 });
    await waitForMediaViewerMedia(card, 'event=event');
    expect(deepQuery(card.card, 'advanced-camera-card-live')).toBeNull();
  });
});
