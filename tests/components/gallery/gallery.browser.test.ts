import { addMinutes, format, getUnixTime, startOfDay, subDays } from 'date-fns';
import { isEqual } from 'lodash-es';
import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { FrigateEvent } from '../../../src/camera-manager/frigate/types';
import type {
  AdvancedCameraCardSelect,
  SelectValues,
} from '../../../src/components/select';
import type { AdvancedCameraCardThumbnail } from '../../../src/components/thumbnail/thumbnail';
import type { HAFolderPathComponent } from '../../../src/config/schema/folders';
import type { PartialAdvancedCameraCardConfig } from '../../../src/config/types';
import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../../src/const';
import {
  BROWSE_MEDIA_CACHE_SECONDS,
  type BrowseMedia,
} from '../../../src/ha/browse-media/types';
import { View } from '../../../src/view/view';
import {
  createFrontDoorFolderMedia,
  FRONT_DOOR_FOLDER_CONTENT_ID,
  registerFrontDoorFolder,
} from '../../browser/browse-media';
import {
  deepQuery,
  deepQueryAll,
  hoverElement,
  pressKey,
  waitForFrame,
} from '../../browser/dom';
import {
  createFrigateCameraDescription,
  createTestFrigateEvent,
  createTestFrigateReview,
  EVENT_TIME_NEWER,
  EVENT_TIME_OLDER,
  FakeFrigate,
  getTestFrigateCameraName,
  mountCardWithFrigate,
  mountCardWithUnreachableCamera,
  UNREACHABLE_CAMERA_TITLE,
  type CardWithFrigate,
} from '../../browser/fake-frigate';
import type { FakeHASS, WSCommandHandler } from '../../browser/fake-hass';
import {
  CLIP_FIXTURE_FILENAME,
  createFixtureURL,
  SNAPSHOT_FIXTURE_FILENAME,
} from '../../browser/fixtures';
import {
  MountedCardFactory,
  type MountedCard,
  type MountOptions,
} from '../../browser/mounted-card';
import {
  CAMERA_ENTITY,
  CAMERA_NAME,
  clickThumbnail,
  createCameraHASS,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  getBlockNotificationText,
  getMediaViewerMediaURLs,
  getStatusBarItem,
  getStatusBarStrings,
  getThumbnails,
  holdThumbnail,
  reconnectCard,
  setMediaFilter,
  waitForThumbnailIDs,
  waitForThumbnails,
} from '../../browser/test-utils';
import { createBrowseMedia, createBrowseMediaFolder } from '../../test-utils';
import { createPromiseWithResolvers } from '../../utils/test-utils';

const NO_MEDIA_TEXT = 'No media to display';
const CHUNK_SIZE = MEDIA_CHUNK_SIZE_DEFAULT;

const getGalleryCore = (card: MountedCard): HTMLElement => {
  const core = deepQuery<HTMLElement>(card.card, 'advanced-camera-card-gallery-core');
  assert(core);
  return core;
};

const scrollToBottom = (card: MountedCard): void => {
  const core = getGalleryCore(card);
  core.scrollTop = core.scrollHeight;
};

const scrollUpFromTop = (card: MountedCard): void => {
  const core = getGalleryCore(card);
  core.scrollTop = 0;
  core.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
};

const getSelectedThumbnailID = (card: MountedCard): string | null =>
  deepQueryAll<AdvancedCameraCardThumbnail>(card.card, 'advanced-camera-card-thumbnail')
    .find((thumbnail) => thumbnail.hasAttribute('selected'))
    ?.item?.getID() ?? null;

const mountCard = async (
  events: FrigateEvent[],
  config?: PartialAdvancedCameraCardConfig,
): Promise<MountedCard> =>
  (await mountCardWithFrigate(events, { view: { default: 'clips' }, ...config })).card;

describe('AdvancedCameraCardGallery', () => {
  it('should show a thumbnail for every event the camera detected', async () => {
    const card = await mountCard([
      createTestFrigateEvent('older', EVENT_TIME_OLDER),
      createTestFrigateEvent('newer', EVENT_TIME_NEWER),
    ]);

    await waitForThumbnails(card, 2);

    expect(getThumbnails(card.card)).toHaveLength(2);
  });

  it('should show the picture Frigate has of each event', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);

    await waitForThumbnails(card, 1);
    const thumbnail = getThumbnails(card.card)[0];

    // A thumbnail that never arrives is drawn as an icon and nothing else says
    // so, so counting thumbnails says nothing about whether there is a picture
    // in them. The card fetches one with the user's credentials and embeds what
    // comes back, which is why the result is a data URL rather than the path
    // asked for.
    const image = await card.waitForRender(
      () => deepQuery<HTMLImageElement>(thumbnail, 'img'),
      'the thumbnail picture',
    );

    expect(image.src).toMatch(/^data:image\/png/);
  });

  it('should fill the thumbnail with a square frame when the picture cannot be fetched', async () => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);
    const frigate = new FakeFrigate(hass);
    frigate.setEvents([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);
    frigate.failThumbnails();

    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({ view: { default: 'clips' } }),
      hass,
    );

    await waitForThumbnails(card, 1);
    const thumbnail = getThumbnails(card.card)[0];

    const frame = await card.waitForRender(
      () => deepQuery<HTMLElement>(thumbnail, '.icon-container'),
      'the fallback icon frame',
    );
    const box = deepQuery<HTMLElement>(
      thumbnail,
      'advanced-camera-card-thumbnail-feature-thumbnail',
    );
    assert(box);

    const icon = deepQuery<HTMLElement>(frame, 'advanced-camera-card-icon');
    assert(icon);

    const boxRect = box.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    const iconRect = icon.getBoundingClientRect();

    expect(boxRect.width).toBeGreaterThan(0);

    const expectClose = (actual: number, expected: number): void =>
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
        Math.max(
          4, // Allow at least 4 pixels of tolerance.
          expected * 0.05,
        ),
      );

    // The frame spans the whole thumbnail box and is square.
    expectClose(frameRect.width, boxRect.width);
    expectClose(frameRect.height, boxRect.height);
    expectClose(frameRect.width, frameRect.height);

    // The icon sits centered in the frame at half its size.
    expectClose(iconRect.width, frameRect.width / 2);
    expectClose(iconRect.height, frameRect.height / 2);
    expectClose(iconRect.left - frameRect.left, (frameRect.width - iconRect.width) / 2);
    expectClose(iconRect.top - frameRect.top, (frameRect.height - iconRect.height) / 2);
  });

  it('should keep a thumbnail square', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
      media_gallery: { controls: { thumbnails: { size: 200 } } },
    });
    await waitForThumbnails(card, 1);

    const rect = getThumbnails(card.card)[0].getBoundingClientRect();

    expect(rect.width).toBeGreaterThan(0);
    expect(Math.abs(rect.width - rect.height)).toBeLessThanOrEqual(1);
  });

  it('should draw a thumbnail at the configured aspect ratio', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
      media_gallery: { controls: { thumbnails: { size: 200, aspect_ratio: [16, 9] } } },
    });
    await waitForThumbnails(card, 1);

    const thumbnail = getThumbnails(card.card)[0];
    const feature = deepQuery(thumbnail, 'advanced-camera-card-thumbnail-feature');
    assert(feature);

    for (const rect of [
      thumbnail.getBoundingClientRect(),
      feature.getBoundingClientRect(),
    ]) {
      expect(rect.width).toBeGreaterThan(0);
      expect(Math.abs(rect.width - (rect.height * 16) / 9)).toBeLessThanOrEqual(1);
    }
  });

  it('should size the details overlay to the shorter side of a wide thumbnail', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
      media_gallery: {
        controls: { thumbnails: { size: 300, aspect_ratio: [16, 9], style: 'overlay' } },
      },
    });
    await waitForThumbnails(card, 1);

    const overlay = deepQuery(
      getThumbnails(card.card)[0],
      'advanced-camera-card-thumbnail-details-overlay',
    );
    assert(overlay);

    // A 300px wide 16:9 thumbnail is 169px tall, too short for the poster tier.
    expect(overlay.getAttribute('tier')).toBe('standard');
  });

  it('should say there is nothing to view when the camera has no events', async () => {
    const card = await mountCard([]);

    // The element renders before its text, so waiting for the element alone can
    // read it while it is still empty.
    await card.waitForRender(
      () => getBlockNotificationText(card.card).includes(NO_MEDIA_TEXT) || null,
      `the "${NO_MEDIA_TEXT}" notification`,
    );

    expect(getThumbnails(card.card)).toHaveLength(0);
  });

  it('should name every camera that the gallery waits on', async () => {
    const eventsAnswered = createPromiseWithResolvers();
    onTestFinished(() => eventsAnswered.resolve());
    const { card } = await mountCardWithUnreachableCamera(
      { view: { default: 'clips' } },
      undefined,
      undefined,
      // Hold every events request, so that the gallery keeps waiting.
      (hass) =>
        hass.registerCommand('frigate/events/get', async () => {
          await eventsAnswered.promise;
          return JSON.stringify([]);
        }),
    );

    const text = `Waiting for media to load: ${CAMERA_NAME}, ${UNREACHABLE_CAMERA_TITLE}`;
    await card.waitForRender(
      () => getBlockNotificationText(card.card).includes(text) || null,
      `the "${text}" notification`,
    );
  });

  it('should open the clips gallery from the live view', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
      view: { default: 'live' },

      // The clips button is hidden by default.
      menu: { style: 'outside', buttons: { clips: { enabled: true } } },
    });

    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    await card.clickControl('Clips gallery');
    await card.waitForSelector('advanced-camera-card-gallery');

    await waitForThumbnails(card, 1);
    expect(getThumbnails(card.card)).toHaveLength(1);
  });

  it('should open the viewer on the media that was clicked', async () => {
    const card = await mountCard([
      createTestFrigateEvent('older', EVENT_TIME_OLDER),
      createTestFrigateEvent('newer', EVENT_TIME_NEWER),
    ]);

    await waitForThumbnails(card, 2);

    // The newest event is shown first, so index 1 is the older of the two.
    await clickThumbnail(card, 1);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    await card.waitForSelector('advanced-camera-card-viewer-carousel');

    expect(getMediaViewerMediaURLs(card.card)).toEqual([
      expect.stringContaining('clip.webm?event=older'),
    ]);
  });

  it('should show the media information for a held thumbnail', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);
    await waitForThumbnails(card, 1);

    await holdThumbnail(card.card, 0);

    await card.waitForSelector('advanced-camera-card-notification');

    expect(deepQuery(card.card, 'advanced-camera-card-viewer-carousel')).toBeNull();
  });

  it('should have tab stopped thumbnails', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);
    await waitForThumbnails(card, 1);

    const thumbnail = getThumbnails(card.card)[0];
    expect(thumbnail.getAttribute('tabindex')).toBe('0');
    expect(thumbnail.getAttribute('role')).toBe('button');
    expect(thumbnail.getAttribute('aria-label')).not.toBe('');
  });

  it.each([
    { name: 'Enter', key: 'Enter' },
    { name: 'Space', key: ' ' },
  ])('should open the media with keypress: $name', async ({ key }) => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);
    await waitForThumbnails(card, 1);

    getThumbnails(card.card)[0].focus();
    getThumbnails(card.card)[0].focus();
    await pressKey(key);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    await card.waitForSelector('advanced-camera-card-viewer-carousel');

    expect(getMediaViewerMediaURLs(card.card)).toEqual([
      expect.stringContaining('clip.webm?event=newer'),
    ]);
  });

  it('should open the media with a key press made after a hold begins', async () => {
    const card = await mountCard([
      createTestFrigateEvent('older', EVENT_TIME_OLDER),
      createTestFrigateEvent('newer', EVENT_TIME_NEWER),
    ]);
    await waitForThumbnails(card, 2);

    // The directive's `held` flag persists until a mousedown clears it, and a
    // key press never sends mousedown.
    await holdThumbnail(card.card, 0);
    await card.waitForSelector('advanced-camera-card-notification');

    // The newest event is shown first, so index 1 is the older of the two.
    getThumbnails(card.card)[1].focus();
    await pressKey('Enter');
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    expect(getMediaViewerMediaURLs(card.card)).toEqual([
      expect.stringContaining('clip.webm?event=older'),
    ]);
  });

  it('should brighten the media on hover without moving the thumbnail', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);
    await waitForThumbnails(card, 1);

    const thumbnail = getThumbnails(card.card)[0];
    await hoverElement(thumbnail);

    const media = deepQuery(thumbnail, '.media');
    assert(media);

    expect(getComputedStyle(media).filter).toContain('brightness');
  });

  it('should draw the selection ring over the image', async () => {
    const card = await mountCard(
      [
        createTestFrigateEvent('older', EVENT_TIME_OLDER),
        createTestFrigateEvent('newer', EVENT_TIME_NEWER),
      ],
      {
        view: { default: 'clips' },
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
      },
    );
    await waitForThumbnails(card, 2);

    await clickThumbnail(card, 0);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');
    await card.clickControl('Clips gallery');
    await waitForThumbnails(card, 2);

    const thumbnail = await card.waitForRender(
      () => getThumbnails(card.card).find((one) => one.hasAttribute('selected')) ?? null,
      'the selected thumbnail',
    );
    const unselected = getThumbnails(card.card).find(
      (one) => !one.hasAttribute('selected'),
    );
    assert(unselected);

    const ring = deepQuery(thumbnail, '.ring');
    assert(ring);

    expect(getComputedStyle(ring).borderWidth).toBe('2px');

    const unselectedRing = deepQuery(unselected, '.ring');
    assert(unselectedRing);
    expect(getComputedStyle(unselectedRing).borderColor).toBe('rgba(0, 0, 0, 0)');

    const ringBox = ring.getBoundingClientRect();
    const thumbnailBox = thumbnail.getBoundingClientRect();
    expect(ringBox.width).toBeCloseTo(thumbnailBox.width, 0);
    expect(ringBox.height).toBeCloseTo(thumbnailBox.height, 0);
  });

  it('should show the media filter', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)]);

    await card.waitForSelector('advanced-camera-card-media-filter');

    expect(deepQuery(card.card, 'advanced-camera-card-media-filter')).not.toBeNull();
  });

  it('should not show the media filter when its mode is none', async () => {
    const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
      media_gallery: { controls: { filter: { mode: 'none' } } },
    });

    await waitForThumbnails(card, 1);

    // The gallery still renders, so a missing filter is not a missing gallery.
    expect(deepQuery(card.card, 'advanced-camera-card-gallery')).not.toBeNull();
    expect(deepQuery(card.card, 'advanced-camera-card-media-filter')).toBeNull();
  });

  describe('media filter', () => {
    const getFilterValue = (card: MountedCard, label: string): SelectValues | null =>
      deepQuery<AdvancedCameraCardSelect>(
        card.card,
        `advanced-camera-card-select[label="${label}"]`,
      )?.value ?? null;

    const waitForFilterValue = async (
      card: MountedCard,
      label: string,
      value: SelectValues,
    ): Promise<void> => {
      await card.waitForRender(
        () => (isEqual(getFilterValue(card, label), value) ? true : null),
        `the ${label} filter showing ${JSON.stringify(value)}`,
      );
    };

    const waitForEmptyFilter = async (
      card: MountedCard,
      label: string,
    ): Promise<void> => {
      await card.waitForRender(() => {
        const value = getFilterValue(card, label);
        return !value || (Array.isArray(value) && !value.length) ? true : null;
      }, `the ${label} filter showing no selection`);
    };

    it('should show the media type of the gallery the user switches to', async () => {
      const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
        view: { default: 'snapshots' },
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
      });
      await waitForFilterValue(card, 'Media Type', ['snapshots']);

      await card.clickControl('Clips gallery');

      await waitForFilterValue(card, 'Media Type', ['clips']);
    });

    it('should not build a query of its own when the user switches view', async () => {
      const card = await mountCard([createTestFrigateEvent('newer', EVENT_TIME_NEWER)], {
        view: { default: 'snapshots' },
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
        debug: { logging: true },
      });
      await waitForFilterValue(card, 'Media Type', ['snapshots']);

      await card.clickControl('Clips gallery');
      await waitForFilterValue(card, 'Media Type', ['clips']);
      await waitForThumbnails(card, 1);

      // The card logs every view it sets, and only the filter builds queries
      // that are not a view's default.
      const queries = card.console
        .getEntries('debug')
        .map(({ args }) => args[1])
        .filter((view): view is View => view instanceof View)
        .map((view) => view.query)
        .filter((query) => !!query);
      expect(
        queries.some((query) =>
          query.isDefaultFor({ view: 'clips', camera: CAMERA_ENTITY }),
        ),
      ).toBe(true);
      expect(queries.every((query) => !!query.getDefaultFor())).toBe(true);
    });

    it('should clear its fields when the user reopens the same view', async () => {
      const card = await mountCard(
        [
          createTestFrigateEvent('favorite', EVENT_TIME_NEWER, {
            retain_indefinitely: true,
          }),
          createTestFrigateEvent('plain', EVENT_TIME_OLDER),
        ],
        { menu: { style: 'outside', buttons: { clips: { enabled: true } } } },
      );
      await waitForThumbnails(card, 2);
      await setMediaFilter(card, 'Favorite', 'favorite');
      await waitForThumbnails(card, 1);

      await card.clickControl('Clips gallery');

      await waitForThumbnails(card, 2);
      await waitForEmptyFilter(card, 'Favorite');
    });

    it('should persist filter and allow change when the user returns to the dashboard tab', async () => {
      const { card } = await mountCardWithFrigate(
        [
          createTestFrigateEvent('car', EVENT_TIME_NEWER, { label: 'car' }),
          createTestFrigateEvent('person', EVENT_TIME_OLDER, { label: 'person' }),
        ],
        { view: { default: 'clips' }, automations: [createInitializedAutomation()] },
      );
      await waitForThumbnailIDs(card, ['car', 'person']);
      await setMediaFilter(card, 'What', ['car']);
      await waitForThumbnailIDs(card, ['car']);

      await reconnectCard(card);

      await waitForThumbnailIDs(card, ['car']);
      await setMediaFilter(card, 'What', ['person']);
      await waitForThumbnailIDs(card, ['person']);
    });
  });

  describe('paging', () => {
    const ISSUE_TITLE = 'Media query failed';
    const PROGRESS_INDICATOR = 'advanced-camera-card-progress-indicator';
    const EVENTS_COMMAND = 'frigate/events/get';

    // More events than one chunk holds, and fewer than two.
    const EVENT_COUNT = CHUNK_SIZE + 10;

    // Events a minute apart, oldest first.
    const createEvents = (count: number): FrigateEvent[] =>
      Array.from({ length: count }, (_, index) =>
        createTestFrigateEvent(`event-${index}`, EVENT_TIME_OLDER + index * 60),
      );

    const mountGallery = async (
      events: FrigateEvent[],
      config?: PartialAdvancedCameraCardConfig,
    ): Promise<CardWithFrigate> =>
      await mountCardWithFrigate(events, { view: { default: 'clips' }, ...config });

    type RestoreCallback = () => void;

    const replaceEventQueryHandler = (
      hass: FakeHASS,
      createHandler: (answer: WSCommandHandler) => WSCommandHandler,
    ): RestoreCallback => {
      const answer = hass.getCommandHandler(EVENTS_COMMAND);
      assert(answer);
      hass.registerCommand(EVENTS_COMMAND, createHandler(answer));
      return () => hass.registerCommand(EVENTS_COMMAND, answer);
    };

    // Refuse queries for events.
    const refuseEventQueries = (hass: FakeHASS): RestoreCallback =>
      replaceEventQueryHandler(hass, () => async () => {
        throw new Error('Frigate refused the query');
      });

    // Leave queries for events unanswered.
    const holdEventQueries = (hass: FakeHASS): RestoreCallback => {
      const held = createPromiseWithResolvers();
      const restore = replaceEventQueryHandler(hass, (answer) => async (message) => {
        await held.promise;
        return await answer(message);
      });
      return () => {
        restore();
        held.resolve();
      };
    };

    const waitForProgressIndicator = async (card: MountedCard): Promise<HTMLElement> =>
      await card.waitForRender(
        () => deepQuery<HTMLElement>(getGalleryCore(card), PROGRESS_INDICATOR),
        'the progress indicator',
      );

    const waitForNoProgressIndicator = async (card: MountedCard): Promise<void> => {
      await card.waitForRender(
        () => (deepQuery(getGalleryCore(card), PROGRESS_INDICATOR) ? null : true),
        'the progress indicator to go',
      );
    };

    const expectStripAcrossGallery = (
      card: MountedCard,
      indicator: HTMLElement,
    ): void => {
      const core = getGalleryCore(card).getBoundingClientRect();
      const strip = indicator.getBoundingClientRect();
      const thumbnail = getThumbnails(card.card)[0].getBoundingClientRect();

      expect(strip.left).toBeCloseTo(core.left, 0);
      expect(strip.right).toBeCloseTo(core.right, 0);
      expect(strip.height).toBeGreaterThan(0);
      expect(strip.height).toBeLessThan(thumbnail.height);
    };

    it('should show every event of a busy camera paged beside a quiet one', async () => {
      const busyCamera = 'camera.busy';
      const quietCamera = 'camera.quiet';

      const hass = createCameraHASS([
        createFrigateCameraDescription(busyCamera),
        createFrigateCameraDescription(quietCamera),
      ]);

      // The busy camera has an event every minute. The quiet camera's events
      // are a day apart and older than all of them. Different labels result in
      // each camera having its own request.
      const busyEvents = createEvents(CHUNK_SIZE * 2 + 10).map((event) => ({
        ...event,
        camera: getTestFrigateCameraName(busyCamera),
        label: 'person',
      }));
      const quietEvents = [1, 2, 3].map((days) =>
        createTestFrigateEvent(`quiet-${days}`, EVENT_TIME_OLDER - days * 86400, {
          camera: getTestFrigateCameraName(quietCamera),
          label: 'car',
        }),
      );
      new FakeFrigate(hass).setEvents([...busyEvents, ...quietEvents]);

      const card = await MountedCardFactory.createFromSource(
        createStillImageCardConfig({
          cameras: [
            {
              ...createStillImageCameraConfig(busyCamera),
              frigate: { labels: ['person'] },
              dependencies: { all_cameras: true },
            },
            {
              ...createStillImageCameraConfig(quietCamera),
              frigate: { labels: ['car'] },
            },
          ],
          view: { default: 'clips' },
        }),
        hass,
      );

      // Each chunk holds the nearest events across both cameras.
      await waitForThumbnails(card, CHUNK_SIZE);
      scrollToBottom(card);
      await waitForThumbnails(card, CHUNK_SIZE * 2);
      scrollToBottom(card);
      await waitForThumbnails(card, busyEvents.length + quietEvents.length);

      expect(getThumbnails(card.card)).toHaveLength(
        busyEvents.length + quietEvents.length,
      );
    });

    it('should show every event when a camera has events that start in the same second', async () => {
      const busyCamera = 'camera.busy';
      const quietCamera = 'camera.quiet';

      const hass = createCameraHASS([
        createFrigateCameraDescription(busyCamera),
        createFrigateCameraDescription(quietCamera),
      ]);

      // The busy camera has two events in the same second every minute, and the
      // quiet camera's events are older than all of them. Different labels result
      // in each camera having its own request.
      const busyEvents = Array.from({ length: CHUNK_SIZE + 5 }, (_, minute) =>
        [0, 0.5].map((seconds) =>
          createTestFrigateEvent(
            `busy-${minute}-${seconds}`,
            EVENT_TIME_OLDER + minute * 60 + seconds,
            { camera: getTestFrigateCameraName(busyCamera), label: 'person' },
          ),
        ),
      ).flat();
      const quietEvents = [1, 2, 3].map((days) =>
        createTestFrigateEvent(`quiet-${days}`, EVENT_TIME_OLDER - days * 86400, {
          camera: getTestFrigateCameraName(quietCamera),
          label: 'car',
        }),
      );
      new FakeFrigate(hass).setEvents([...busyEvents, ...quietEvents]);

      const card = await MountedCardFactory.createFromSource(
        createStillImageCardConfig({
          cameras: [
            {
              ...createStillImageCameraConfig(busyCamera),
              frigate: { labels: ['person'] },
              dependencies: { all_cameras: true },
            },
            {
              ...createStillImageCameraConfig(quietCamera),
              frigate: { labels: ['car'] },
            },
          ],
          view: { default: 'clips' },
        }),
        hass,
      );

      await waitForThumbnails(card, CHUNK_SIZE);
      scrollToBottom(card);
      await card.waitForRender(
        () => getThumbnails(card.card).length > CHUNK_SIZE || null,
        'the second chunk',
      );
      scrollToBottom(card);
      await waitForThumbnails(card, busyEvents.length + quietEvents.length);

      expect(getThumbnails(card.card)).toHaveLength(
        busyEvents.length + quietEvents.length,
      );
    });

    it('should load older media when scrolled to the bottom', async () => {
      const { card } = await mountGallery(createEvents(EVENT_COUNT));

      await waitForThumbnails(card, CHUNK_SIZE);
      scrollToBottom(card);
      await waitForThumbnails(card, EVENT_COUNT);

      expect(getThumbnails(card.card)).toHaveLength(EVENT_COUNT);
    });

    it('should load older media while the end of the thumbnails is in view', async () => {
      const { card } = await mountGallery(createEvents(5), {
        performance: { features: { media_chunk_size: 2 } },
      });

      // The card fetches two media at a time, and five thumbnails end above the
      // bottom of the gallery, so the test never scrolls.
      await waitForThumbnails(card, 5);

      expect(getThumbnails(card.card)).toHaveLength(5);
    });

    it('should load newer media when scrolled up from the top', async () => {
      const events = createEvents(3);
      const { card, frigate } = await mountGallery(events.slice(0, 2));

      await waitForThumbnails(card, 2);
      frigate.setEvents(events);
      scrollUpFromTop(card);
      await waitForThumbnails(card, 3);

      expect(getThumbnails(card.card)).toHaveLength(3);
    });

    it('should load every newer event when more than a chunk arrives', async () => {
      const events = createEvents(CHUNK_SIZE + 22);
      const { card, frigate } = await mountGallery(events.slice(0, 2));

      await waitForThumbnails(card, 2);
      frigate.setEvents(events);
      scrollUpFromTop(card);
      await waitForThumbnails(card, CHUNK_SIZE + 2);
      await waitForNoProgressIndicator(card);
      scrollUpFromTop(card);
      await waitForThumbnails(card, events.length);

      expect(getThumbnails(card.card)).toHaveLength(events.length);
    });

    it('should keep the first thumbnail at the same height when newer media loads above it', async () => {
      // The gallery starts with a full chunk of thumbnails, such that when newer
      // media loads above them, the original top thumbnail can be verified as
      // staying in the same position.
      const events = createEvents(CHUNK_SIZE * 2);
      const { card, frigate, hass } = await mountGallery(events.slice(0, CHUNK_SIZE), {
        // Unlike other styles, which keep a fixed aspect ratio, panel thumbnails
        // take their height from what they draw, so the gallery can measure
        // them only once they have drawn.
        media_gallery: { controls: { thumbnails: { style: 'panel' } } },
      });
      await waitForThumbnails(card, CHUNK_SIZE);

      const core = getGalleryCore(card);
      const top = getThumbnails(card.card)[0];
      const getOffset = (): number =>
        top.getBoundingClientRect().top - core.getBoundingClientRect().top;

      frigate.setEvents(events);
      const answerEventQueries = holdEventQueries(hass);
      scrollUpFromTop(card);
      await waitForProgressIndicator(card);
      const offset = getOffset();

      answerEventQueries();
      await waitForThumbnails(card, events.length);

      await waitForFrame();

      // Browsers scroll by whole pixels, so the test allows +/- 1px.
      expect(Math.abs(getOffset() - offset)).toBeLessThan(1);

      await waitForNoProgressIndicator(card);
      expect(Math.abs(getOffset() - offset)).toBeLessThan(1);
    });

    it('should keep every thumbnail in the same column when newer media loads above it', async () => {
      // Three newer events fill only part of a row, so without the spacer every
      // thumbnail would move to another column.
      const events = createEvents(CHUNK_SIZE + 3);
      const { card, frigate } = await mountGallery(events.slice(0, CHUNK_SIZE));
      await waitForThumbnails(card, CHUNK_SIZE);

      const thumbnails = getThumbnails(card.card);
      const getLefts = (): number[] =>
        thumbnails.map((thumbnail) => thumbnail.getBoundingClientRect().left);
      const lefts = getLefts();

      frigate.setEvents(events);

      scrollUpFromTop(card);
      await waitForThumbnails(card, events.length);

      expect(getLefts()).toEqual(lefts);
    });

    it('should show a progress indicator below the media while older media loads', async () => {
      const { card, hass } = await mountGallery(createEvents(EVENT_COUNT));
      await waitForThumbnails(card, CHUNK_SIZE);

      const answerEventQueries = holdEventQueries(hass);
      scrollToBottom(card);
      const indicator = await waitForProgressIndicator(card);

      expectStripAcrossGallery(card, indicator);
      const lastThumbnail = getThumbnails(card.card)[CHUNK_SIZE - 1];
      expect(indicator.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        lastThumbnail.getBoundingClientRect().bottom,
      );

      answerEventQueries();
      await waitForThumbnails(card, EVENT_COUNT);
      await waitForNoProgressIndicator(card);
    });

    it('should show a progress indicator above the media while newer media loads', async () => {
      const events = createEvents(3);
      const { card, frigate, hass } = await mountGallery(events.slice(0, 2));
      await waitForThumbnails(card, 2);

      frigate.setEvents(events);
      const answerEventQueries = holdEventQueries(hass);
      scrollUpFromTop(card);
      const indicator = await waitForProgressIndicator(card);

      expectStripAcrossGallery(card, indicator);
      const firstThumbnail = getThumbnails(card.card)[0];
      expect(indicator.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        firstThumbnail.getBoundingClientRect().top,
      );

      answerEventQueries();
      await waitForThumbnails(card, 3);
      await waitForNoProgressIndicator(card);
    });

    it('should load older and newer media that are requested at the same time', async () => {
      const events = createEvents(EVENT_COUNT + 1);
      const { card, frigate, hass } = await mountGallery(events.slice(0, EVENT_COUNT));
      await waitForThumbnails(card, CHUNK_SIZE);

      frigate.setEvents(events);
      const answerEventQueries = holdEventQueries(hass);
      scrollToBottom(card);
      await waitForProgressIndicator(card);

      scrollUpFromTop(card);
      await card.waitForRender(
        () =>
          deepQueryAll(getGalleryCore(card), PROGRESS_INDICATOR).length === 2
            ? true
            : null,
        'both progress indicators',
      );

      answerEventQueries();
      await waitForNoProgressIndicator(card);

      expect(getThumbnails(card.card)).toHaveLength(events.length);
    });

    it('should show the heading of a failed extension in the status bar', async () => {
      const { card, hass } = await mountGallery(createEvents(EVENT_COUNT));
      await waitForThumbnails(card, CHUNK_SIZE);

      refuseEventQueries(hass);
      scrollToBottom(card);

      await card.waitForRender(
        () =>
          getStatusBarStrings(card.card).includes(`Error: ${ISSUE_TITLE}`) ? true : null,
        'the issue heading in the status bar',
      );
    });

    it('should report a failed extension and load it on retry', async () => {
      const { card, hass } = await mountGallery(createEvents(EVENT_COUNT), {
        // Without automatic retries, only the user's retry can load the media.
        view: { default: 'clips', issues: { retry_seconds: 0 } },
      });
      await waitForThumbnails(card, CHUNK_SIZE);

      const answerEventQueries = refuseEventQueries(hass);
      scrollToBottom(card);

      // The issue is an icon in the status bar, which opens a notification.
      await card.clickControl(ISSUE_TITLE);
      expect(getThumbnails(card.card)).toHaveLength(CHUNK_SIZE);

      answerEventQueries();
      await card.clickControl('Retry');

      await waitForThumbnails(card, EVENT_COUNT);
      await card.waitForRender(
        () => (getStatusBarItem(card.card, ISSUE_TITLE) ? null : true),
        'the issue to clear',
      );
    });

    it('should persist scroll position and allow loading older media when the user returns to the dashboard tab', async () => {
      const { card } = await mountCardWithFrigate(
        createEvents(CHUNK_SIZE + 1),
        { view: { default: 'clips' }, automations: [createInitializedAutomation()] },
        [],
        { height: '400px' },
      );
      await waitForThumbnails(card, CHUNK_SIZE);
      const gallery = await card.waitForSelector('advanced-camera-card-gallery-core');
      const scrolled = new Promise((resolve) =>
        gallery.addEventListener('scroll', resolve, { once: true }),
      );
      gallery.scrollTop = gallery.scrollHeight / 2;
      await scrolled;
      const scrollTop = gallery.scrollTop;
      expect(scrollTop).toBeGreaterThan(0);

      await reconnectCard(card);

      expect(gallery.scrollTop).toBe(scrollTop);
      gallery.scrollTop = gallery.scrollHeight;
      await waitForThumbnails(card, CHUNK_SIZE + 1);
    });
  });

  describe('opened from the viewer', () => {
    // Three chunks of events a minute apart, oldest first.
    const EVENT_COUNT = CHUNK_SIZE * 3;
    const events = Array.from({ length: EVENT_COUNT }, (_, index) =>
      createTestFrigateEvent(`event-${index}`, EVENT_TIME_OLDER + index * 60),
    );

    // The IDs from `newest` down to `oldest`, as the gallery shows them.
    const getIDs = (prefix: string, newest: number, oldest: number): string[] =>
      Array.from(
        { length: newest - oldest + 1 },
        (_, index) => `${prefix}-${newest - index}`,
      );

    const getThumbnailIDs = (card: MountedCard): (string | null)[] =>
      deepQueryAll<AdvancedCameraCardThumbnail>(
        card.card,
        'advanced-camera-card-thumbnail',
      ).map((thumbnail) => thumbnail.item?.getID() ?? null);

    // Open the viewer on an event from the gallery's first two chunks, then
    // press the clips gallery button.
    const openGalleryFromViewer = async (eventIndex: number): Promise<MountedCard> => {
      const card = await mountCard(events, {
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
      });
      await waitForThumbnails(card, CHUNK_SIZE);
      scrollToBottom(card);
      await waitForThumbnails(card, CHUNK_SIZE * 2);

      await clickThumbnail(card, EVENT_COUNT - 1 - eventIndex);
      await card.events.waitForFirst('advanced-camera-card:media:loaded');

      await card.clickControl('Clips gallery');
      await card.waitForRender(
        () => (getSelectedThumbnailID(card) === `event-${eventIndex}` ? true : null),
        'the gallery to select the event shown in the viewer',
      );
      return card;
    };

    it('should show a chunk either side of the media shown in the viewer', async () => {
      const card = await openGalleryFromViewer(79);

      expect(getThumbnailIDs(card)).toEqual(
        getIDs('event', 79 + CHUNK_SIZE - 1, 79 - CHUNK_SIZE),
      );
    });

    it('should show a chunk either side of a review with many newer reviews', async () => {
      const reviews = Array.from({ length: EVENT_COUNT }, (_, index) =>
        createTestFrigateReview(`review-${index}`, EVENT_TIME_OLDER + index * 60),
      );
      const { card } = await mountCardWithFrigate(
        [],
        {
          view: { default: 'reviews' },
          menu: { style: 'outside', buttons: { reviews: { enabled: true } } },
        },
        reviews,
      );
      await waitForThumbnails(card, CHUNK_SIZE);
      scrollToBottom(card);
      await waitForThumbnails(card, CHUNK_SIZE * 2);

      // Open the viewer on a review with more newer reviews than one request to
      // Frigate asks for: the gallery must still show the reviews just newer
      // than it, even though released Frigate versions return the newest first.
      //
      // See: https://github.com/dermotduffy/advanced-camera-card/issues/2971
      await clickThumbnail(card, EVENT_COUNT - 1 - 59);
      await card.waitForSelector('advanced-camera-card-viewer');

      await card.clickControl('Reviews gallery');
      await card.waitForRender(
        () => (getSelectedThumbnailID(card) === 'review-59' ? true : null),
        'the gallery to select the review shown in the viewer',
      );

      expect(getThumbnailIDs(card)).toEqual(
        getIDs('review', 59 + CHUNK_SIZE - 1, 59 - CHUNK_SIZE),
      );
    });

    it('should scroll to the media shown in the viewer', async () => {
      const card = await openGalleryFromViewer(79);

      const thumbnail = getThumbnails(card.card)[CHUNK_SIZE - 1];
      await card.waitForRender(() => {
        const core = getGalleryCore(card).getBoundingClientRect();
        const rect = thumbnail.getBoundingClientRect();
        return rect.top >= core.top && rect.bottom <= core.bottom ? true : null;
      }, 'the media shown in the viewer to scroll into view');
    });

    it('should show the newest media when the clips gallery button is pressed again', async () => {
      const card = await openGalleryFromViewer(79);

      await card.clickControl('Clips gallery');
      await waitForThumbnails(card, CHUNK_SIZE);

      expect(getThumbnailIDs(card)).toEqual(
        getIDs('event', EVENT_COUNT - 1, EVENT_COUNT - CHUNK_SIZE),
      );
      expect(getSelectedThumbnailID(card)).toBe(`event-${EVENT_COUNT - 1}`);
    });
  });
});

describe('AdvancedCameraCardGallery with a folder', () => {
  // What Home Assistant's local media source resolves an image to.
  const IMAGE_PATH = '/media/local/front-door/clip.jpg';

  // A folder holding a clip and the image a user generated for it, which is
  // what the `thumbnail` parser exists to pair up.
  const mountFolderCard = async (): Promise<MountedCard> => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);

    registerFrontDoorFolder(hass, [
      createFrontDoorFolderMedia('clip.mp4', 'video'),
      createFrontDoorFolderMedia('clip.jpg', 'image'),
    ]);

    hass.registerMediaSource(/clip\.jpg$/, async () => ({
      url: IMAGE_PATH,
      mime_type: 'image/png',
    }));
    hass.registerMediaSource(/clip\.mp4$/, async () => ({
      url: createFixtureURL(CLIP_FIXTURE_FILENAME),
      mime_type: 'video/webm',
    }));
    hass.registerPath(
      new RegExp(`^${IMAGE_PATH}$`),
      async () => await fetch(createFixtureURL(SNAPSHOT_FIXTURE_FILENAME)),
    );

    return await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        view: { default: 'folders' },
        folders: [
          {
            type: 'ha',
            ha: {
              path: [
                { id: FRONT_DOOR_FOLDER_CONTENT_ID },
                { parsers: [{ type: 'thumbnail' }] },
              ],
            },
          },
        ],
      }),
      hass,
    );
  };

  const mountCardThumbnailedWithItsOwnClip = async (): Promise<MountedCard> => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);

    registerFrontDoorFolder(hass, [createFrontDoorFolderMedia('clip.mp4', 'video')]);

    hass.registerMediaSource(/clip\.mp4$/, async () => ({
      url: createFixtureURL(CLIP_FIXTURE_FILENAME),
      mime_type: 'video/webm',
    }));

    return await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        view: { default: 'folders' },
        folders: [
          {
            type: 'ha',
            ha: {
              path: [
                { id: FRONT_DOOR_FOLDER_CONTENT_ID },
                {
                  parsers: [
                    {
                      type: 'thumbnail',

                      // A template that renders the media's own ID (this is
                      // equivalent to a `replace` that matches nothing, so is a
                      // likely common failure mode).
                      value_template: '{{ acc.media.id }}',
                    },
                  ],
                },
              ],
            },
          },
        ],
      }),
      hass,
    );
  };

  it('should show folder media on a card without cameras', async () => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);
    registerFrontDoorFolder(hass, [createFrontDoorFolderMedia('clip.mp4', 'video')]);

    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [],
        view: { default: 'gallery' },
        folders: [{ type: 'ha', ha: { path: [{ id: FRONT_DOOR_FOLDER_CONTENT_ID }] } }],
      }),
      hass,
    );

    await waitForThumbnails(card, 1);
  });

  it('should not use media that is not an image as a thumbnail', async () => {
    const card = await mountCardThumbnailedWithItsOwnClip();

    await waitForThumbnails(card, 1);
    await card.console.waitForMessage(/Thumbnail is not an image/, { level: 'warn' });

    expect(deepQuery<HTMLImageElement>(card.card, 'img')).toBeNull();
  });

  const mountCardWithAThumbnailedFolder = async (
    config?: PartialAdvancedCameraCardConfig,
  ): Promise<MountedCard> => {
    const hass = createCameraHASS([createFrigateCameraDescription()]);

    const dateFolder = {
      ...createFrontDoorFolderMedia('2026-08-28', 'directory'),
      can_play: false,
      can_expand: true,
    };

    registerFrontDoorFolder(hass, [
      dateFolder,
      createFrontDoorFolderMedia('2026-08-28.jpg', 'image'),
    ]);
    hass.registerBrowsableMedia({
      ...dateFolder,
      children: [
        {
          ...createFrontDoorFolderMedia('one.mp4', 'video'),
          media_content_id: `${FRONT_DOOR_FOLDER_CONTENT_ID}/2026-08-28/one.mp4`,
        },
      ],
    });

    hass.registerMediaSource(/\.jpg$/, async () => ({
      url: IMAGE_PATH,
      mime_type: 'image/png',
    }));
    hass.registerMediaSource(/\.mp4$/, async () => ({
      url: createFixtureURL(CLIP_FIXTURE_FILENAME),
      mime_type: 'video/webm',
    }));
    hass.registerPath(
      new RegExp(`^${IMAGE_PATH}$`),
      async () => await fetch(createFixtureURL(SNAPSHOT_FIXTURE_FILENAME)),
    );

    return await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        view: { default: 'folders' },
        folders: [
          {
            type: 'ha',
            ha: {
              path: [
                { id: FRONT_DOOR_FOLDER_CONTENT_ID },
                { parsers: [{ type: 'thumbnail' }] },
              ],
            },
          },
        ],
        ...config,
      }),
      hass,
    );
  };

  it('should crop a folder picture to fill the thumbnail', async () => {
    const card = await mountCardWithAThumbnailedFolder();

    await waitForThumbnails(card, 1);
    const picture = await card.waitForRender(
      () =>
        getThumbnails(card.card)
          .map((tile) => deepQuery<HTMLImageElement>(tile, 'img'))
          .find((image) => !!image) ?? null,
      'the folder picture',
    );

    expect(getComputedStyle(picture).objectFit).toBe('cover');
  });

  const getUpThumbnails = (root: ParentNode): HTMLElement[] =>
    deepQueryAll<HTMLElement>(root, 'advanced-camera-card-thumbnail[aria-label="Up"]');

  it('should restore the configured listing after going into a folder and back up', async () => {
    const card = await mountCardWithAThumbnailedFolder();

    // The date folder alone, no up navigation allowed.
    await waitForThumbnails(card, 1);
    expect(getUpThumbnails(card.card)).toHaveLength(0);

    await clickThumbnail(card, 0);

    // The clip, and "Up".
    await waitForThumbnails(card, 2);
    expect(getUpThumbnails(card.card)).toHaveLength(1);

    await clickThumbnail(card, 0);

    // A second thumbnail would mean the thumbnail parser was not applied.
    await waitForThumbnails(card, 1);
    expect(getUpThumbnails(card.card)).toHaveLength(0);

    const image = await card.waitForRender(
      () => deepQuery<HTMLImageElement>(card.card, 'img'),
      'the thumbnail picture',
    );
    expect(image.src).toMatch(/^data:image\/png;base64,/);
  });

  it('should return to the subfolder after viewing its media', async () => {
    const card = await mountCardWithAThumbnailedFolder({ menu: { style: 'outside' } });

    await waitForThumbnails(card, 1);
    await clickThumbnail(card, 0);

    // "Up", then the clip.
    await waitForThumbnails(card, 2);
    await clickThumbnail(card, 1);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    await card.clickControl('Folder 0');

    await card.waitForSelector('advanced-camera-card-gallery');
    await waitForThumbnails(card, 2);
    expect(getUpThumbnails(card.card)).toHaveLength(1);
  });

  it('should show folder media with a matching image as its thumbnail', async () => {
    const card = await mountFolderCard();

    // A second tile would mean the thumbnail image was shown in its own right
    // rather than being used as the clip's thumbnail.
    await waitForThumbnails(card, 1);
    expect(getThumbnails(card.card)).toHaveLength(1);

    // A thumbnail that never arrives is drawn as an icon. The expected
    // thumbnail would be a data URL.
    const image = await card.waitForRender(
      () => deepQuery<HTMLImageElement>(card.card, 'img'),
      'the thumbnail picture',
    );
    expect(image.src).toMatch(/^data:image\/png;base64,/);
  });

  describe('paging', () => {
    const BROWSE_COMMAND = 'media_source/browse_media';
    const CLIPS_PER_DAY = 30;
    const OLD_CLIP_COUNT = 60;
    const UNDATED_ID = `${FRONT_DOOR_FOLDER_CONTENT_ID}/Undated`;
    const UNDATED_CLIP_ID = `${UNDATED_ID}/clip.mp4`;
    const UNDATED_SUBFOLDER_ID = `${UNDATED_ID}/Subfolder`;

    // The folder tree built by `registerDayFolderTree`, where day N is N days
    // ago:
    //
    //   <front door folder>
    //   |-- Undated/
    //   |   |-- <day 35> 00:00:00.mp4     60 clips a minute apart, to 00:59:00
    //   |   |-- ...
    //   |   |-- clip.mp4                  no date
    //   |   `-- Subfolder/                no date
    //   |-- <day 1>/
    //   |   |-- <day 1> 00:00:00.mp4      30 clips ten minutes apart, to 04:50:00
    //   |   `-- ...
    //   `-- <day 2>/ ... <day 5>/         the same as <day 1>
    //
    // Day folder titles are dates (`yyyy-MM-dd`), and clip titles start with one
    // (`yyyy-MM-dd HH:mm:ss`).

    // Five day folders, newest first, ending yesterday.
    const DAYS = [1, 2, 3, 4, 5].map((days) => startOfDay(subDays(new Date(), days)));

    const getDayTitle = (day: Date): string => format(day, 'yyyy-MM-dd');
    const getDayFolderID = (day: Date): string =>
      `${FRONT_DOOR_FOLDER_CONTENT_ID}/${getDayTitle(day)}`;
    const getClipID = (folderID: string, time: Date): string =>
      `${folderID}/${format(time, 'yyyy-MM-dd HH:mm:ss')}.mp4`;

    const createClip = (contentID: string): BrowseMedia =>
      createBrowseMedia({
        title: contentID.split('/').pop(),
        media_class: 'video',
        media_content_type: 'video',
        media_content_id: contentID,
      });

    const createFolder = (contentID: string): BrowseMedia =>
      createBrowseMediaFolder({
        title: contentID.split('/').pop(),
        media_class: 'directory',
        media_content_type: 'directory',
        media_content_id: contentID,
      });

    // A clip every ten minutes from the start of the day, newest first.
    const getDayClipIDs = (day: Date): string[] =>
      Array.from({ length: CLIPS_PER_DAY }, (_, index) =>
        getClipID(getDayFolderID(day), addMinutes(day, index * 10)),
      ).reverse();

    // Clips a minute apart, a month before the oldest day folder, newest first.
    const OLD_CLIP_IDS = Array.from({ length: OLD_CLIP_COUNT }, (_, index) =>
      getClipID(UNDATED_ID, addMinutes(subDays(DAYS[DAYS.length - 1], 30), index)),
    ).reverse();

    // Day folders of clips, and a folder without a date that holds clips older
    // than every day folder, a clip without a date and a subfolder.
    const registerDayFolderTree = (hass: FakeHASS, days: Date[]): void => {
      const register = (contentID: string, children: BrowseMedia[]): BrowseMedia => {
        const folder = createFolder(contentID);
        hass.registerBrowsableMedia({ ...folder, children });
        return folder;
      };

      registerFrontDoorFolder(hass, [
        register(UNDATED_ID, [
          ...OLD_CLIP_IDS.map(createClip),
          createClip(UNDATED_CLIP_ID),
          createFolder(UNDATED_SUBFOLDER_ID),
        ]),
        ...days.map((day) =>
          register(getDayFolderID(day), getDayClipIDs(day).map(createClip)),
        ),
      ]);
    };

    // Every item in the day folder tree, in the order the gallery shows them.
    const ALL_IDS = [
      ...DAYS.flatMap(getDayClipIDs),
      ...OLD_CLIP_IDS,
      UNDATED_CLIP_ID,
      UNDATED_SUBFOLDER_ID,
    ];

    const mountFolderCard = async (
      hass: FakeHASS,
      levels: HAFolderPathComponent[],
      config?: PartialAdvancedCameraCardConfig,
      options?: MountOptions,
    ): Promise<MountedCard> =>
      await MountedCardFactory.createFromSource(
        createStillImageCardConfig({
          view: { default: 'folders' },
          folders: [
            {
              type: 'ha',
              ha: { path: [{ id: FRONT_DOOR_FOLDER_CONTENT_ID }, ...levels] },
            },
          ],
          ...config,
        }),
        hass,
        options,
      );

    const DAY_FOLDER_LEVELS: HAFolderPathComponent[] = [
      { parsers: [{ type: 'date', format: 'yyyy-MM-dd' }] },
      {
        parsers: [
          {
            type: 'startdate',
            regexp: '^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}',
            format: 'yyyy-MM-dd HH:mm:ss',
          },
        ],
      },
    ];

    const mountDayFolderCard = async (
      options?: MountOptions,
    ): Promise<{
      card: MountedCard;
      hass: FakeHASS;
    }> => {
      const hass = createCameraHASS([createFrigateCameraDescription()]);
      registerDayFolderTree(hass, DAYS);

      return {
        card: await mountFolderCard(hass, DAY_FOLDER_LEVELS, undefined, options),
        hass,
      };
    };

    // Media only: in a folder with levels, "Up" is a thumbnail too.
    const getThumbnailIDs = (card: MountedCard): (string | null)[] =>
      deepQueryAll<AdvancedCameraCardThumbnail>(
        card.card,
        'advanced-camera-card-thumbnail:not([slot="up"])',
      ).map((thumbnail) => thumbnail.item?.getID() ?? null);

    const waitForMedia = async (card: MountedCard, count: number): Promise<void> => {
      await card.waitForRender(
        () => (getThumbnailIDs(card).length === count ? true : null),
        `${count} media thumbnail(s)`,
      );
    };

    // The day folders browsed by the card after the first `since` commands.
    const getBrowsedDayFolderIDs = (hass: FakeHASS, since = 0, days = DAYS): string[] =>
      days.map(getDayFolderID).filter((id) =>
        hass
          .getCommandLog()
          .slice(since)
          .some(
            (message) =>
              message.type === BROWSE_COMMAND && message['media_content_id'] === id,
          ),
      );

    const scrollThroughAll = async (card: MountedCard, total: number): Promise<void> => {
      for (let shown = CHUNK_SIZE; shown < total; shown += CHUNK_SIZE) {
        await waitForMedia(card, shown);
        scrollToBottom(card);
      }
      await waitForMedia(card, total);
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should open only the day folders that each chunk needs', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { card, hass } = await mountDayFolderCard({
        // `ha-nunjucks` logs this when it gives up waiting for Home Assistant
        // which is caused by the tests fake clock.
        toleratedConsoleErrors: [/handleWhenReady/],
      });

      // Each day folder holds 30 clips, so the first chunk (50) needs two.
      await waitForMedia(card, CHUNK_SIZE);
      expect(getBrowsedDayFolderIDs(hass)).toEqual(DAYS.slice(0, 2).map(getDayFolderID));

      // With the cache expired, the card browses the second day again for the
      // second chunk, then the next two days.
      await card.advanceSeconds(BROWSE_MEDIA_CACHE_SECONDS + 1);

      const firstPageCommandCount = hass.getCommandLog().length;
      scrollToBottom(card);
      await waitForMedia(card, CHUNK_SIZE * 2);

      expect(getBrowsedDayFolderIDs(hass, firstPageCommandCount)).toEqual(
        DAYS.slice(1, 4).map(getDayFolderID),
      );
    });

    it('should show the newest day folders before older clips in a folder without a date', async () => {
      const { card } = await mountDayFolderCard();

      await waitForMedia(card, CHUNK_SIZE);

      expect(getThumbnailIDs(card)).toEqual(ALL_IDS.slice(0, CHUNK_SIZE));
      expect(getUpThumbnails(card.card)).toHaveLength(1);
    });

    it('should show every item in order, with items without a date sorted last', async () => {
      const { card } = await mountDayFolderCard();

      await scrollThroughAll(card, ALL_IDS.length);

      expect(getThumbnailIDs(card)).toEqual(ALL_IDS);
    });

    it('should load newer clips from only the newest day folders when scrolled up', async () => {
      const { card, hass } = await mountDayFolderCard();
      await waitForMedia(card, CHUNK_SIZE);

      // Today's folder appears after the card has loaded.
      const today = startOfDay(new Date());
      const days = [today, ...DAYS];
      registerDayFolderTree(hass, days);
      const firstPageCommandCount = hass.getCommandLog().length;
      scrollUpFromTop(card);
      await waitForMedia(card, CHUNK_SIZE + CLIPS_PER_DAY);

      expect(getThumbnailIDs(card).slice(0, CLIPS_PER_DAY)).toEqual(
        getDayClipIDs(today),
      );
      expect(getBrowsedDayFolderIDs(hass, firstPageCommandCount, days)).toEqual(
        days.slice(0, 2).map(getDayFolderID),
      );
    });

    it('should page through camera events and folder clips together', async () => {
      const folderCamera = 'camera.front_door';
      const hass = createCameraHASS([
        createFrigateCameraDescription(),
        createFrigateCameraDescription(folderCamera),
      ]);
      registerDayFolderTree(hass, DAYS);

      // An event five minutes after each of the day's first four clips.
      const events = DAYS.flatMap((day, dayIndex) =>
        [0, 1, 2, 3].map((index) =>
          createTestFrigateEvent(
            `event-${dayIndex}-${index}`,
            getUnixTime(addMinutes(day, index * 10 + 5)),
          ),
        ),
      );
      new FakeFrigate(hass).setEvents(events);

      const card = await mountFolderCard(hass, DAY_FOLDER_LEVELS, {
        cameras: [
          {
            ...createStillImageCameraConfig(folderCamera),
            media: { type: 'folder' },
            dependencies: { cameras: [CAMERA_ENTITY] },
          },
          { ...createStillImageCameraConfig(), media: { type: 'events' } },
        ],
        view: { default: 'gallery' },
      });

      const total = ALL_IDS.length + events.length;
      await scrollThroughAll(card, total);

      expect(new Set(getThumbnailIDs(card)).size).toBe(total);
      expect(getUpThumbnails(card.card)).toHaveLength(0);
    });

    it('should page through a large folder without dates', async () => {
      const hass = createCameraHASS([createFrigateCameraDescription()]);
      const clipIDs = Array.from(
        { length: CHUNK_SIZE * 2 + 20 },
        (_, index) =>
          `${FRONT_DOOR_FOLDER_CONTENT_ID}/clip-${String(index).padStart(3, '0')}.mp4`,
      );
      registerFrontDoorFolder(hass, clipIDs.map(createClip));
      const card = await mountFolderCard(hass, []);

      await scrollThroughAll(card, clipIDs.length);

      expect(new Set(getThumbnailIDs(card))).toEqual(new Set(clipIDs));
    });

    it('should keep the first thumbnail after "Up" at the same height when newer media loads above it', async () => {
      const hass = createCameraHASS([createFrigateCameraDescription()]);
      const subfolderID = `${FRONT_DOOR_FOLDER_CONTENT_ID}/Subfolder`;
      const getClipIDs = (from: number, count: number): string[] =>
        Array.from(
          { length: count },
          (_, index) =>
            `${subfolderID}/clip-${String(from + index).padStart(3, '0')}.mp4`,
        );
      const registerSubfolder = (clipIDs: string[]): void =>
        hass.registerBrowsableMedia({
          ...createFolder(subfolderID),
          children: clipIDs.map(createClip),
        });

      registerFrontDoorFolder(hass, [createFolder(subfolderID)]);
      registerSubfolder(getClipIDs(0, CHUNK_SIZE));
      const card = await mountFolderCard(hass, []);

      await waitForThumbnails(card, 1);
      await clickThumbnail(card, 0);

      // "Up", then the clips.
      await waitForThumbnails(card, CHUNK_SIZE + 1);
      const core = getGalleryCore(card);
      const first = getThumbnails(card.card)[1];
      const getOffset = (): number =>
        first.getBoundingClientRect().top - core.getBoundingClientRect().top;
      const getProgressIndicator = (): Element | null =>
        deepQuery(core, 'advanced-camera-card-progress-indicator');

      registerSubfolder(getClipIDs(0, CHUNK_SIZE * 2));
      scrollUpFromTop(card);
      await card.waitForRender(getProgressIndicator, 'the progress indicator');
      const offset = getOffset();

      await waitForThumbnails(card, CHUNK_SIZE * 2 + 1);
      await card.waitForRender(
        () => (getProgressIndicator() ? null : true),
        'the progress indicator to go',
      );

      expect(getOffset()).toBeCloseTo(offset, 0);
    });

    it('should select the viewed clip in a gallery of clips without a date', async () => {
      const hass = createCameraHASS([createFrigateCameraDescription()]);
      const clipIDs = Array.from(
        { length: CHUNK_SIZE * 2 + 20 },
        (_, index) =>
          `${FRONT_DOOR_FOLDER_CONTENT_ID}/clip-${String(index).padStart(3, '0')}.mp4`,
      );
      registerFrontDoorFolder(hass, clipIDs.map(createClip));
      hass.registerMediaSource(/\.mp4$/, async () => ({
        url: createFixtureURL(CLIP_FIXTURE_FILENAME),
        mime_type: 'video/webm',
      }));
      const card = await mountFolderCard(hass, [], { menu: { style: 'outside' } });
      await waitForThumbnails(card, CHUNK_SIZE);

      // Clips without a date sort by ID, and the gallery shows the last first.
      const viewed = clipIDs.length - 1 - 25;
      await clickThumbnail(card, 25);
      await card.events.waitForFirst('advanced-camera-card:media:loaded');

      await card.clickControl('Folder 0');
      await card.waitForRender(
        () => (getSelectedThumbnailID(card) === clipIDs[viewed] ? true : null),
        'the gallery to select the clip shown in the viewer',
      );

      expect(getThumbnailIDs(card)).toEqual(
        clipIDs.slice(viewed - CHUNK_SIZE).reverse(),
      );
    });
  });

  it('should persist folder and allow going up when the user returns to the dashboard tab', async () => {
    const waitForTitles = async (card: MountedCard, titles: string[]): Promise<void> => {
      await card.waitForRender(
        () =>
          isEqual(
            getThumbnails(card.card).map((thumbnail) => thumbnail.ariaLabel),
            titles,
          ) || null,
        `the thumbnails ${titles.join(', ')}`,
      );
    };

    const hass = createGenericCameraHASS();
    const folder = {
      ...createFrontDoorFolderMedia('Folder', 'directory'),
      can_play: false,
      can_expand: true,
    };
    registerFrontDoorFolder(hass, [folder]);
    hass.registerBrowsableMedia({
      ...folder,
      children: [createFrontDoorFolderMedia('clip.mp4', 'video')],
    });
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        automations: [createInitializedAutomation()],
        view: { default: 'folders' },
        folders: [{ type: 'ha', ha: { path: [{ id: FRONT_DOOR_FOLDER_CONTENT_ID }] } }],
      }),
      hass,
    );
    await waitForTitles(card, ['Folder']);
    await clickThumbnail(card, 0);
    await waitForTitles(card, ['Up', 'clip.mp4']);

    await reconnectCard(card);

    await waitForTitles(card, ['Up', 'clip.mp4']);
    await clickThumbnail(card, 0);
    await waitForTitles(card, ['Folder']);
  });
});
