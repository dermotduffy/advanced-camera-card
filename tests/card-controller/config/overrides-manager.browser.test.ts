import { describe, expect, it, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';

import { deepQuery } from '../../browser/dom';
import { MountedCardFactory, type MountedCard } from '../../browser/mounted-card';
import {
  CAMERA_ENTITY,
  CARD_INITIALIZED_MESSAGE,
  createGenericCameraHASS,
  createInitializedAutomation,
  createPictureCameraConfigs,
  createStillImageCardConfig,
  waitForCameraPicture,
} from '../../browser/test-utils';
import { createMediaQueryListenerCounter } from '../test-utils';

const OTHER_CAMERA_ENTITY = 'camera.garden';
const NARROW_SCREEN_QUERY = '(max-width: 600px)';
const NARROW_SCREEN_WIDTH = 500;
const WIDE_SCREEN_WIDTH = 1280;
const SCREEN_HEIGHT = 800;

// Wait until the card has initialized `count` times and loaded its media. Both
// also make the card evaluate its overrides, so a test that changes the screen
// before then cannot tell which of them applied the override.
const waitForIdle = async (card: MountedCard, count: number): Promise<void> => {
  await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE, { count });
  await card.events.waitForCount('advanced-camera-card:media:loaded', count);
};

const mountCardWithoutMenuOnNarrowScreen = async (): Promise<MountedCard> => {
  onTestFinished(() => page.viewport(WIDE_SCREEN_WIDTH, SCREEN_HEIGHT));
  await page.viewport(WIDE_SCREEN_WIDTH, SCREEN_HEIGHT);

  const card = await MountedCardFactory.createFromSource(
    createStillImageCardConfig({
      automations: [createInitializedAutomation()],
      menu: { style: 'outside' },
      overrides: [
        {
          conditions: [{ condition: 'screen', media_query: NARROW_SCREEN_QUERY }],
          merge: { menu: { style: 'none' } },
        },
      ],
    }),
    createGenericCameraHASS(),
  );
  await waitForIdle(card, 1);
  return card;
};

const waitForNoMenu = async (card: MountedCard): Promise<void> => {
  await card.waitForRender(
    () => !deepQuery(card.card, 'advanced-camera-card-menu') || null,
    'the card without its menu',
  );
};

describe('OverridesManager', () => {
  it('should unsubscribe from screen changes while the user is on another dashboard tab', async () => {
    const countListeners = createMediaQueryListenerCounter(NARROW_SCREEN_QUERY);
    const card = await mountCardWithoutMenuOnNarrowScreen();
    expect(countListeners()).toBe(1);

    card.detach();
    expect(countListeners()).toBe(0);

    card.attach();
    expect(countListeners()).toBe(1);
  });

  it('should apply an override when the screen changed while the user was on another dashboard tab', async () => {
    const card = await mountCardWithoutMenuOnNarrowScreen();
    await card.waitForSelector('advanced-camera-card-menu');

    card.detach();
    await page.viewport(NARROW_SCREEN_WIDTH, SCREEN_HEIGHT);
    card.attach();
    await waitForNoMenu(card);
    await waitForIdle(card, 2);

    await page.viewport(WIDE_SCREEN_WIDTH, SCREEN_HEIGHT);
    await card.waitForSelector('advanced-camera-card-menu');
  });

  it('should show the camera of an override when the screen changed while the user was on another dashboard tab', async () => {
    onTestFinished(() => page.viewport(WIDE_SCREEN_WIDTH, SCREEN_HEIGHT));
    await page.viewport(WIDE_SCREEN_WIDTH, SCREEN_HEIGHT);
    const [camera, narrowScreenCamera] = createPictureCameraConfigs([
      CAMERA_ENTITY,
      OTHER_CAMERA_ENTITY,
    ]);
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [camera],
        overrides: [
          {
            conditions: [{ condition: 'screen', media_query: NARROW_SCREEN_QUERY }],
            set: { cameras: [narrowScreenCamera] },
          },
        ],
      }),
      createGenericCameraHASS({ cameras: [OTHER_CAMERA_ENTITY] }),
    );
    await waitForCameraPicture(card, CAMERA_ENTITY);

    card.detach();
    await page.viewport(NARROW_SCREEN_WIDTH, SCREEN_HEIGHT);
    card.attach();

    await waitForCameraPicture(card, OTHER_CAMERA_ENTITY);
  });
});
