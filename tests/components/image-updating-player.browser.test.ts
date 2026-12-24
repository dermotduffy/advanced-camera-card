import type { LitElement } from 'lit';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deepQueryAll } from '../browser/dom';
import type { FakeEntityOptions } from '../browser/fake-hass';
import { createFixtureURL, SNAPSHOT_FIXTURE_FILENAME } from '../browser/fixtures';
import { MountedCardFactory, type MountedCard } from '../browser/mounted-card';
import {
  answerHeldTestMediaRequests,
  createSlowMediaURL,
  getTestMediaRequestCount,
  useTestMedia,
  waitForTestMediaRequestCount,
} from '../browser/test-media';
import {
  CAMERA_ENTITY,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCardConfig,
  getMediaLoadedDetails,
  reconnectCard,
} from '../browser/test-utils';

const UNRELATED_ENTITY = 'input_boolean.unrelated';

const IMAGE_ERROR_EVENT = 'advanced-camera-card:image-updating-player:error';

// The size of the static image fixture the player loads. Everything downstream
// sizes the card from what the player measured, so these are read from the
// media rather than declared anywhere in the configuration.
const FIXTURE_WIDTH = 320;
const FIXTURE_HEIGHT = 180;

const mount = async (): Promise<MountedCard> => {
  const hass = createGenericCameraHASS({ entities: { [UNRELATED_ENTITY]: 'off' } });
  return await MountedCardFactory.createFromSource(createStillImageCardConfig(), hass);
};

/**
 * Mount the image view, refreshing every second from a slow URL.
 */
const mountSlowImageView = async (url: string): Promise<MountedCard> => {
  const card = await MountedCardFactory.createFromSource(
    createStillImageCardConfig({
      view: { default: 'image' },
      image: { mode: 'url', url, refresh_seconds: 1 },
    }),
    createGenericCameraHASS(),
  );

  await waitForTestMediaRequestCount(url, 1);
  answerHeldTestMediaRequests(url);
  await card.events.waitForFirst('advanced-camera-card:media:loaded');
  return card;
};

// The test media worker serves a slow camera here.
useTestMedia();

afterEach(() => {
  vi.useRealTimers();
});

describe('AdvancedCameraCardImageUpdatingPlayer', () => {
  it('should report loaded media once even when the card re-renders', async () => {
    const card = await mount();

    const player = await card.waitForSelector<LitElement>(
      'advanced-camera-card-image-updating-player',
    );
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    // Something changes that the media knows nothing about. Reporting loaded
    // media here would mean the player had quietly reloaded, which is how
    // a stream that churns looks from the outside.
    card.setEntityState(UNRELATED_ENTITY, 'on');

    // The card renders, and then the player does: each level only asks the next
    // to render once it has rendered itself, so a second report would
    // arrive by the end of this.
    await card.updateComplete;
    await player.updateComplete;

    const loads = getMediaLoadedDetails(card.events);
    expect(loads).toHaveLength(1);
    expect(loads[0].info.targetID).toBe(CAMERA_ENTITY);
  });

  it('should ignore an image failure that arrives after the card leaves the page', async () => {
    const card = await mount();
    const player = await card.waitForSelector(
      'advanced-camera-card-image-updating-player',
    );
    const image = await card.waitForSelector('img');

    const failures: Event[] = [];
    player.addEventListener(IMAGE_ERROR_EVENT, (ev) => failures.push(ev));

    image.dispatchEvent(new Event('error'));
    expect(failures).toHaveLength(1);

    // The browser answers a request the player made before the card came off
    // the page. Nobody is looking at the media it was for, so the player must
    // say nothing about it.
    card.detach();
    image.dispatchEvent(new Event('error'));

    expect(failures).toHaveLength(1);
  });

  it('should report the size of the media itself', async () => {
    const card = await mount();

    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    const [load] = getMediaLoadedDetails(card.events);
    expect(load.info.width).toBe(FIXTURE_WIDTH);
    expect(load.info.height).toBe(FIXTURE_HEIGHT);
  });

  it('should show the next picture from a camera slower than its refresh interval', async () => {
    vi.useFakeTimers();

    const url = createSlowMediaURL();
    const card = await mountSlowImageView(url);
    const image = await card.waitForSelector<HTMLImageElement>('img');

    // After one second, the player asks for a second picture that the camera
    // does not send yet.
    await card.advanceSeconds(1);
    await waitForTestMediaRequestCount(url, 2);

    // Another second passes while the camera still has not sent it.
    await card.advanceSeconds(1);

    const loaded = new Promise<void>((resolve) =>
      image.addEventListener('load', () => resolve(), { once: true }),
    );
    answerHeldTestMediaRequests(url);
    await loaded;

    // The player has not asked for a third picture.
    expect(getTestMediaRequestCount(url)).toBe(2);
  });

  it('should ask again for a picture the camera has not sent within 10 seconds', async () => {
    vi.useFakeTimers();

    const url = createSlowMediaURL();
    const card = await mountSlowImageView(url);

    // After one second, the player asks for a second picture that the camera
    // does not send yet.
    await card.advanceSeconds(1);
    await waitForTestMediaRequestCount(url, 2);

    // The player still waits for that picture after 9 seconds.
    await card.advanceSeconds(9);
    expect(getTestMediaRequestCount(url)).toBe(2);

    await card.advanceSeconds(1);
    await waitForTestMediaRequestCount(url, 3);
  });

  it('should persist picture and allow update when the user returns to the dashboard tab', async () => {
    const createEntity = (picture: string): FakeEntityOptions => ({
      state: 'idle',
      attributes: { entity_picture: createPictureURL(picture) },
    });
    const createPictureURL = (picture: string): string =>
      `${createFixtureURL(SNAPSHOT_FIXTURE_FILENAME)}?picture=${picture}`;
    const waitForPicture = async (card: MountedCard, picture: string): Promise<void> => {
      await card.waitForRender(
        () =>
          deepQueryAll<HTMLImageElement>(card.card, 'img').some(
            (image) =>
              image.src.includes(`?picture=${picture}`) && image.naturalWidth > 0,
          ) || null,
        `picture ${picture}`,
      );
    };

    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        view: { default: 'image' },
        image: { mode: 'camera' },
        automations: [createInitializedAutomation()],
      }),
      createGenericCameraHASS({ entities: { [CAMERA_ENTITY]: createEntity('one') } }),
    );
    await waitForPicture(card, 'one');

    await reconnectCard(card);

    await waitForPicture(card, 'one');
    card.setEntityState(CAMERA_ENTITY, createEntity('two'));
    await waitForPicture(card, 'two');
  });
});
