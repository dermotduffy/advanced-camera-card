import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createLogAction } from '../../src/utils/action';
import { MountedCardFactory, type MountedCard } from '../browser/mounted-card';
import {
  CAMERA_ENTITY,
  CARD_INITIALIZED_MESSAGE,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  reconnectCard,
} from '../browser/test-utils';

const TRIGGER_ENTITY = 'input_boolean.zoom';
const MOTION_ENTITY = 'binary_sensor.motion';
const OTHER_CAMERA_ENTITY = 'camera.garden';
const CHANGED_MESSAGE = /changed/;
const HELD_MESSAGE = /held/;
const SCREEN_QUERY = '(min-width: 123px)';

const mount = async (): Promise<MountedCard> => {
  const hass = createGenericCameraHASS({ entities: { [TRIGGER_ENTITY]: 'off' } });
  return await MountedCardFactory.createFromSource(
    createStillImageCardConfig({
      automations: [
        {
          triggers: [{ trigger: 'state', entity: TRIGGER_ENTITY, to: 'on' }],
          actions: [
            {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'ptz_digital',
              absolute: { zoom: 2 },
            },
          ],
        },
      ],
    }),
    hass,
  );
};

describe('AutomationsManager', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should run an automation only when a watched entity changes', async () => {
    const card = await mount();

    const zoomer = await card.waitForSelector('advanced-camera-card-zoomer');
    expect(zoomer.hasAttribute('zoomed')).toBe(false);

    // A new `hass` carrying no change at all. A card that acted on this would
    // be reacting to the object rather than to what is in it.
    card.renewHASS();
    await card.card.updateComplete;

    expect(zoomer.hasAttribute('zoomed')).toBe(false);

    // The zoom is the far end of a chain that starts at the configuration: an
    // entity the card was told to watch changed, the trigger matched, and the
    // action it named actually ran. It also proves the assertion above was
    // reporting a card that did nothing rather than a probe that never moves.
    card.setEntityState(TRIGGER_ENTITY, 'on');
    await card.events.waitForFirst('advanced-camera-card:zoom:zoomed');

    expect(zoomer.hasAttribute('zoomed')).toBe(true);
  });

  it('should not run an automation while the user is on another dashboard tab', async () => {
    const hass = createGenericCameraHASS();
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [
          createInitializedAutomation(),
          ...['away', 'returned'].map((eventType) => ({
            triggers: [{ trigger: 'event' as const, event_type: eventType }],
            actions: [createLogAction(`received ${eventType}`)],
          })),
        ],
      }),
      hass,
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    card.detach();
    hass.fireEvent('away');

    card.attach();
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE, { count: 2 });
    hass.fireEvent('returned');

    // Wait for the automation of the later event, as the card runs automations
    // in the order that they trigger: one that ran while the user was on
    // another dashboard tab has logged its message by then.
    await card.console.waitForMessage(/received returned/);
    expect(card.console.countMessages(/received away/)).toBe(0);
  });

  it('should unsubscribe from Home Assistant events while the user is on another dashboard tab', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [
          createInitializedAutomation(),
          {
            triggers: [{ trigger: 'event' as const, event_type: 'doorbell' }],
            actions: [createLogAction('received doorbell')],
          },
        ],
      }),
      createGenericCameraHASS(),
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(1));

    card.detach();
    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(0));

    card.attach();
    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(1));
  });

  it('should run an automation once for each event after the user returns to the dashboard tab', async () => {
    const hass = createGenericCameraHASS();
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [
          createInitializedAutomation(),
          ...['doorbell', 'last'].map((eventType) => ({
            triggers: [{ trigger: 'event' as const, event_type: eventType }],
            actions: [createLogAction(`received ${eventType}`)],
          })),
        ],
      }),
      hass,
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    card.detach();
    card.attach();
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE, { count: 2 });
    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(2));
    hass.fireEvent('doorbell');
    hass.fireEvent('last');

    // Wait for the automation of the later event, as the card runs automations in
    // the order that they trigger: every one for the doorbell has logged its
    // message by then.
    await card.console.waitForMessage(/received last/);
    expect(card.console.countMessages(/received doorbell/)).toBe(1);
  });

  it('should unsubscribe from screen changes while the user is on another dashboard tab', async () => {
    const added = vi.spyOn(MediaQueryList.prototype, 'addEventListener');
    const removed = vi.spyOn(MediaQueryList.prototype, 'removeEventListener');
    onTestFinished(() => {
      added.mockRestore();
      removed.mockRestore();
    });
    const countScreenQueries = (queries: unknown[]): number =>
      queries.filter(
        (query) => query instanceof MediaQueryList && query.media === SCREEN_QUERY,
      ).length;
    const countListeners = (): number =>
      countScreenQueries(added.mock.contexts) -
      countScreenQueries(removed.mock.contexts);

    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [
          createInitializedAutomation(),
          {
            triggers: [{ trigger: 'screen' as const, media_query: SCREEN_QUERY }],
            actions: [createLogAction('screen matched')],
          },
        ],
      }),
      createGenericCameraHASS(),
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
    expect(countListeners()).toBe(1);

    card.detach();
    expect(countListeners()).toBe(0);

    card.attach();
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE, { count: 2 });
    expect(countListeners()).toBe(1);
  });

  describe('should run a state automation only for changes after the user returns to the dashboard tab', () => {
    const mountWithStateAutomations = async (): Promise<MountedCard> => {
      const trigger = { trigger: 'state' as const, entity: TRIGGER_ENTITY, to: 'on' };
      const card = await MountedCardFactory.createFromSource(
        createStillImageCardConfig({
          automations: [
            createInitializedAutomation(),
            { triggers: [trigger], actions: [createLogAction(CHANGED_MESSAGE.source)] },
            {
              triggers: [{ ...trigger, for: '00:00:05' }],
              actions: [createLogAction(HELD_MESSAGE.source)],
            },
          ],
        }),
        createGenericCameraHASS({ entities: { [TRIGGER_ENTITY]: 'off' } }),
      );
      await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
      vi.useFakeTimers();
      return card;
    };

    it('should lose a `for` duration that started before the user left', async () => {
      const card = await mountWithStateAutomations();
      card.setEntityState(TRIGGER_ENTITY, 'on');
      await card.advanceSeconds(1);
      expect(card.console.countMessages(CHANGED_MESSAGE)).toBe(1);

      card.detach();
      card.attach();
      card.renewHASS();
      await card.advanceSeconds(10);

      expect(card.console.countMessages(CARD_INITIALIZED_MESSAGE)).toBe(2);
      expect(card.console.countMessages(HELD_MESSAGE)).toBe(0);
    });

    it('should ignore a change while the user was away and run for the next change', async () => {
      const card = await mountWithStateAutomations();

      card.detach();
      card.attach();
      card.setEntityState(TRIGGER_ENTITY, 'on');
      await card.advanceSeconds(10);

      expect(card.console.countMessages(CARD_INITIALIZED_MESSAGE)).toBe(2);
      expect(card.console.countMessages(CHANGED_MESSAGE)).toBe(0);
      expect(card.console.countMessages(HELD_MESSAGE)).toBe(0);

      card.setEntityState(TRIGGER_ENTITY, 'off');
      card.setEntityState(TRIGGER_ENTITY, 'on');
      await card.advanceSeconds(10);

      expect(card.console.countMessages(CHANGED_MESSAGE)).toBe(1);
      expect(card.console.countMessages(HELD_MESSAGE)).toBe(1);
    });
  });

  it('should run an automation for a camera selected by the URL when the user returns to the dashboard tab', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          createStillImageCameraConfig(),
          createStillImageCameraConfig(OTHER_CAMERA_ENTITY),
        ],
        automations: [
          createInitializedAutomation(),
          {
            triggers: [{ trigger: 'camera', cameras: [OTHER_CAMERA_ENTITY] }],
            actions: [createLogAction('camera selected')],
          },
        ],
      }),
      createGenericCameraHASS({ cameras: [OTHER_CAMERA_ENTITY] }),
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    card.detach();
    const url = window.location.href;
    onTestFinished(() => history.replaceState(null, '', url));
    history.replaceState(
      null,
      '',
      `?advanced-camera-card-action.camera_select=${OTHER_CAMERA_ENTITY}`,
    );
    card.attach();

    await card.console.waitForMessage(/camera selected/);
  });

  it('should not run an automation for the end of motion when the user returns to the dashboard tab while there is still motion', async () => {
    const motionEndedMessage = /motion ended/;
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          {
            ...createStillImageCameraConfig(),
            triggers: { entities: [MOTION_ENTITY] },
          },
        ],
        automations: [
          createInitializedAutomation(),
          {
            triggers: [{ trigger: 'triggered', triggered: [CAMERA_ENTITY] }],
            actions: [createLogAction('motion started')],
          },
          {
            triggers: [{ trigger: 'triggered', triggered: [] }],
            actions: [createLogAction(motionEndedMessage.source)],
          },
        ],
      }),
      createGenericCameraHASS({ entities: { [MOTION_ENTITY]: 'off' } }),
    );
    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
    card.setEntityState(MOTION_ENTITY, 'on');
    await card.console.waitForMessage(/motion started/);

    await reconnectCard(card);

    await card.console.waitForMessage(/motion started/, { count: 2 });
    expect(card.console.countMessages(motionEndedMessage)).toBe(0);
    card.setEntityState(MOTION_ENTITY, 'off');
    await card.console.waitForMessage(motionEndedMessage);
  });

  it('should run an automation when an override changes the configuration after the user returns to the dashboard tab', async () => {
    const menuStyleMessage = /menu style changed/;
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        overrides: [
          {
            conditions: [{ condition: 'initialized' }],
            set: { 'menu.style': 'overlay' },
          },
        ],
        automations: [
          createInitializedAutomation(),
          {
            triggers: [{ trigger: 'config', paths: ['menu.style'] }],
            actions: [createLogAction(menuStyleMessage.source)],
          },
        ],
      }),
      createGenericCameraHASS(),
    );

    // The style changes twice each time the card starts: to the configured
    // style, and then to the style of the override.
    await card.console.waitForMessage(menuStyleMessage, { count: 2 });

    await reconnectCard(card);

    await card.console.waitForMessage(menuStyleMessage, { count: 4 });
  });
});
