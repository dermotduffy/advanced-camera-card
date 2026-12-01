import { assert, describe, expect, it } from 'vitest';

import type { FrigateEvent } from '../../../src/camera-manager/frigate/types';
import type { PartialAdvancedCameraCardConfig } from '../../../src/config/types';
import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../../src/const';
import {
  createFrontDoorFolderMedia,
  FRONT_DOOR_FOLDER_CONTENT_ID,
  registerFrontDoorFolder,
} from '../../browser/browse-media';
import { deepQuery, deepQueryAll, hoverElement, pressKey } from '../../browser/dom';
import {
  createFrigateCameraDescription,
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  EVENT_TIME_OLDER,
  FakeFrigate,
  getTestFrigateCameraName,
  mountCardWithFrigate,
  type CardWithFrigate,
} from '../../browser/fake-frigate';
import type { FakeHASS, WSCommandHandler } from '../../browser/fake-hass';
import {
  CLIP_FIXTURE_FILENAME,
  createFixtureURL,
  SNAPSHOT_FIXTURE_FILENAME,
} from '../../browser/fixtures';
import { MountedCardFactory, type MountedCard } from '../../browser/mounted-card';
import {
  clickThumbnail,
  createCameraHASS,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  getBlockNotificationText,
  getMediaViewerMediaURLs,
  getStatusBarItem,
  getThumbnails,
  holdThumbnail,
  waitForThumbnails,
} from '../../browser/test-utils';

const NO_MEDIA_TEXT = 'No media to display';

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
    await clickThumbnail(card.card, 1);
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

    await clickThumbnail(card.card, 0);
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

  describe('paging', () => {
    const PAGE_SIZE = MEDIA_CHUNK_SIZE_DEFAULT;
    const ISSUE_TITLE = 'Media query failed';
    const PROGRESS_INDICATOR = 'advanced-camera-card-progress-indicator';
    const EVENTS_COMMAND = 'frigate/events/get';

    // More events than one page holds, and fewer than two.
    const EVENT_COUNT = PAGE_SIZE + 10;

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
      let release = (): void => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const restore = replaceEventQueryHandler(hass, (answer) => async (message) => {
        await held;
        return await answer(message);
      });
      return () => {
        restore();
        release();
      };
    };

    const getGalleryCore = (card: MountedCard): HTMLElement => {
      const core = deepQuery<HTMLElement>(
        card.card,
        'advanced-camera-card-gallery-core',
      );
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
      const busyEvents = createEvents(PAGE_SIZE * 2 + 10).map((event) => ({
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
      await waitForThumbnails(card, PAGE_SIZE);
      scrollToBottom(card);
      await waitForThumbnails(card, PAGE_SIZE * 2);
      scrollToBottom(card);
      await waitForThumbnails(card, busyEvents.length + quietEvents.length);

      expect(getThumbnails(card.card)).toHaveLength(
        busyEvents.length + quietEvents.length,
      );
    });

    it('should load older media when scrolled to the bottom', async () => {
      const { card } = await mountGallery(createEvents(EVENT_COUNT));

      await waitForThumbnails(card, PAGE_SIZE);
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
      const events = createEvents(PAGE_SIZE + 22);
      const { card, frigate } = await mountGallery(events.slice(0, 2));

      await waitForThumbnails(card, 2);
      frigate.setEvents(events);
      scrollUpFromTop(card);
      await waitForThumbnails(card, PAGE_SIZE + 2);
      await waitForNoProgressIndicator(card);
      scrollUpFromTop(card);
      await waitForThumbnails(card, events.length);

      expect(getThumbnails(card.card)).toHaveLength(events.length);
    });

    it('should show a progress indicator below the media while older media loads', async () => {
      const { card, hass } = await mountGallery(createEvents(EVENT_COUNT));
      await waitForThumbnails(card, PAGE_SIZE);

      const answerEventQueries = holdEventQueries(hass);
      scrollToBottom(card);
      const indicator = await waitForProgressIndicator(card);

      expectStripAcrossGallery(card, indicator);
      const lastThumbnail = getThumbnails(card.card)[PAGE_SIZE - 1];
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

    it('should report a failed extension and load it on retry', async () => {
      const { card, hass } = await mountGallery(createEvents(EVENT_COUNT), {
        // Without automatic retries, only the user's retry can load the media.
        view: { default: 'clips', issues: { retry_seconds: 0 } },
      });
      await waitForThumbnails(card, PAGE_SIZE);

      const answerEventQueries = refuseEventQueries(hass);
      scrollToBottom(card);

      // The issue is an icon in the status bar, which opens a notification.
      await card.clickControl(ISSUE_TITLE);
      expect(getThumbnails(card.card)).toHaveLength(PAGE_SIZE);

      answerEventQueries();
      await card.clickControl('Retry');

      await waitForThumbnails(card, EVENT_COUNT);
      await card.waitForRender(
        () => (getStatusBarItem(card.card, ISSUE_TITLE) ? null : true),
        'the issue to clear',
      );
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

  const mountCardWithAThumbnailedFolder = async (): Promise<MountedCard> => {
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

    await clickThumbnail(card.card, 0);

    // The clip, and "Up".
    await waitForThumbnails(card, 2);
    expect(getUpThumbnails(card.card)).toHaveLength(1);

    await clickThumbnail(card.card, 0);

    // A second thumbnail would mean the thumbnail parser was not applied.
    await waitForThumbnails(card, 1);
    expect(getUpThumbnails(card.card)).toHaveLength(0);

    const image = await card.waitForRender(
      () => deepQuery<HTMLImageElement>(card.card, 'img'),
      'the thumbnail picture',
    );
    expect(image.src).toMatch(/^data:image\/png;base64,/);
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
});
