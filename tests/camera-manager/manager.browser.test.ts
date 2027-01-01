import { describe, expect, it, vi } from 'vitest';

import type { RawAdvancedCameraCardConfig } from '../../src/config/types';
import {
  createFrigateCameraDescription,
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  FakeFrigate,
  FRIGATE_CLIENT_ID,
  holdFrigateCameraInitialization,
} from '../browser/fake-frigate';
import { MountedCardFactory, type MountedCard } from '../browser/mounted-card';
import {
  createCameraHASS,
  createGenericCameraHASS,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  flushPromises,
  getBlockNotificationText,
  waitForThumbnails,
} from '../browser/test-utils';
import { createPromiseWithResolvers } from '../utils/test-utils';

const ENTITY_REGISTRY_COMMAND = 'config/entity_registry/get';

const INIT_FAILED_ISSUE_HEADING = 'Initialization failed';

const TRIGGERING_CAMERA_ENTITY = 'camera.triggering';
const OTHER_TRIGGERING_CAMERA_ENTITY = 'camera.triggering_too';

/**
 * A camera that subscribes to a Home Assistant event once initialized, so that
 * whether it was cleaned up is externally observable.
 */
const createSubscribingCameraConfig = (
  cameraEntity: string,
  cameraID?: string,
): RawAdvancedCameraCardConfig => ({
  ...createStillImageCameraConfig(cameraEntity),
  ...(cameraID && { id: cameraID }),
  triggers: {
    events: [{ event_type: 'acc_test_event' }],
  },
});

describe('CameraManager', () => {
  it('should never open a subscription when initialization fails', async () => {
    // Duplicate identifiers fail the camera build while every camera is still
    // uninitialized, so no subscription is ever registered for either camera.
    const DUPLICATE_ID = 'duplicate';

    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          createSubscribingCameraConfig(TRIGGERING_CAMERA_ENTITY, DUPLICATE_ID),
          createSubscribingCameraConfig(OTHER_TRIGGERING_CAMERA_ENTITY, DUPLICATE_ID),
        ],
        view: { issues: { retry_seconds: 0 } },
      }),
      createGenericCameraHASS({
        cameras: [TRIGGERING_CAMERA_ENTITY, OTHER_TRIGGERING_CAMERA_ENTITY],
      }),
    );

    await vi.waitFor(() =>
      expect(getBlockNotificationText(card.card)).toContain(INIT_FAILED_ISSUE_HEADING),
    );

    expect(card.getOpenEventSubscriptionCount()).toBe(0);

    card.destroy();
  });

  it('should release camera subscriptions when the card is taken off the page', async () => {
    const card: MountedCard = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [createSubscribingCameraConfig(TRIGGERING_CAMERA_ENTITY)],
      }),
      createGenericCameraHASS({ cameras: [TRIGGERING_CAMERA_ENTITY] }),
    );

    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(1));

    card.detach();

    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(0));

    card.destroy();
  });

  it('should finish initializing a camera when the user left the dashboard tab partway through', async () => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);
    const frigate = new FakeFrigate(hass);
    frigate.setEvents([createTestFrigateEvent('event', EVENT_TIME_NEWER)]);
    const releaseInitialization = holdFrigateCameraInitialization(
      hass,
      FRIGATE_CLIENT_ID,
    );
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({ view: { default: 'clips' } }),
      hass,
    );
    await vi.waitFor(() =>
      expect(hass.getCommandLog().map(({ type }) => type)).toContain('frigate/ptz/info'),
    );

    card.detach();
    releaseInitialization();
    card.attach();

    await waitForThumbnails(card, 1);
  });

  it('should initialize a camera that was not yet created when the user left the dashboard tab', async () => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);
    const frigate = new FakeFrigate(hass);
    frigate.setEvents([createTestFrigateEvent('event', EVENT_TIME_NEWER)]);

    // Hold the reply to the card's entity registry lookup, so that the card cannot
    // create the camera yet.
    const answer = hass.getCommandHandler(ENTITY_REGISTRY_COMMAND);
    const held = createPromiseWithResolvers();
    hass.registerCommand(ENTITY_REGISTRY_COMMAND, async (message) => {
      await held.promise;
      return await answer?.(message);
    });
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({ view: { default: 'clips' } }),
      hass,
    );
    await vi.waitFor(() =>
      expect(hass.getCommandLog().map(({ type }) => type)).toContain(
        ENTITY_REGISTRY_COMMAND,
      ),
    );

    card.detach();
    held.resolve();

    // Let the card create the camera while the user is on another dashboard tab.
    await flushPromises();
    card.attach();

    await waitForThumbnails(card, 1);
  });

  it('should subscribe a camera again when the user returns to the dashboard tab', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [createSubscribingCameraConfig(TRIGGERING_CAMERA_ENTITY)],
      }),
      createGenericCameraHASS({ cameras: [TRIGGERING_CAMERA_ENTITY] }),
    );
    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(1));
    card.detach();
    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(0));

    card.attach();

    await vi.waitFor(() => expect(card.getOpenEventSubscriptionCount()).toBe(1));

    card.destroy();
  });
});
