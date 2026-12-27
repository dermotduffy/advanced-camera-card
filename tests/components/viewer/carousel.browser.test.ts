import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { dispatchActionExecutionRequest } from '../../../src/card-controller/actions/utils/execution-request';
import { MEDIA_LOADING_TIMEOUT_SECONDS } from '../../../src/components-lib/media-load-watchdog-controller';
import type { PartialAdvancedCameraCardConfig } from '../../../src/config/types';
import { createSetReviewAction } from '../../../src/utils/action';
import { clickElement, deepQuery, deepQueryAll } from '../../browser/dom';
import {
  createFrigateCameraDescription,
  createTestFrigateEvent,
  createTestFrigateReview,
  EVENT_TIME_NEWER,
  EVENT_TIME_OLDER,
  FakeFrigate,
  FRIGATE_CLIENT_ID,
  getTestFrigateCameraName,
  mountCardWithFrigate,
  mountCardWithUnreachableCamera,
  UNREACHABLE_CAMERA_ENTITY,
  UNREACHABLE_CAMERA_TITLE,
} from '../../browser/fake-frigate';
import { CLIP_FIXTURE_FILENAME, createFixtureURL } from '../../browser/fixtures';
import { MountedCardFactory, type MountedCard } from '../../browser/mounted-card';
import { createFailingMediaURL, useTestMedia } from '../../browser/test-media';
import {
  CAMERA_NAME,
  clickNextPreviousMedia,
  clickThumbnail,
  createCameraHASS,
  createInitializedAutomation,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  getBlockNotificationText,
  getMediaViewerMediaURLs,
  getSelectedThumbnail,
  getStatusBarItem,
  getStatusBarStrings,
  getThumbnails,
  reconnectCard,
  RESIZE_LOOP_CONSOLE_ERROR,
  waitForMediaViewerMedia,
  waitForThumbnailIDs,
  waitForThumbnails,
  wheelNextPreviousMedia,
} from '../../browser/test-utils';
import { createPromiseWithResolvers } from '../../utils/test-utils';

const EVENTS = [
  createTestFrigateEvent('older', EVENT_TIME_OLDER),
  createTestFrigateEvent('newer', EVENT_TIME_NEWER),
];

// What the status bar calls a media failure, which is where the viewer shows
// the issue: the media it cannot show is still on screen behind the carousel.
const MEDIA_ISSUE_TITLE = 'Media unavailable';

// The URLs Home Assistant hands out the first and second time it resolves the
// same clip.
const RESOLVED_CLIP_URL_1 = `${createFixtureURL(CLIP_FIXTURE_FILENAME)}?resolution=1`;
const RESOLVED_CLIP_URL_2 = `${createFixtureURL(CLIP_FIXTURE_FILENAME)}?resolution=2`;

// The thumbnail carousel sits in a drawer by default, which is harder to click.
const CONFIG_THUMBNAILS_BELOW: PartialAdvancedCameraCardConfig = {
  media_viewer: { controls: { thumbnails: { mode: 'below' } } },
};

interface ViewerOptions {
  config?: PartialAdvancedCameraCardConfig;

  // Which gallery thumbnail to open the viewer on. The newest event is first.
  thumbnail?: number;
}

const mountViewer = async (
  events = EVENTS,
  options?: ViewerOptions,
): Promise<MountedCard> => {
  const { card } = await mountCardWithFrigate(events, {
    view: { default: 'clips' },
    ...options?.config,
  });

  await waitForThumbnails(card, events.length);
  await clickThumbnail(card, options?.thumbnail ?? 0);
  await card.events.waitForFirst('advanced-camera-card:media:loaded');

  return card;
};

// One test here has a clip that never loads, which is served from within the
// page rather than by the dev server.
useTestMedia();

describe('AdvancedCameraCardViewerCarousel', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should play the clip that was opened', async () => {
    const card = await mountViewer();

    expect(getMediaViewerMediaURLs(card.card)).toEqual([
      expect.stringContaining('clip.webm?event=newer'),
    ]);
    expect(deepQuery(card.card, 'advanced-camera-card-video-player')).not.toBeNull();
  });

  it('should show a snapshot as a still image', async () => {
    const card = await mountViewer(EVENTS, {
      config: { view: { default: 'snapshots' } },
    });

    expect(getMediaViewerMediaURLs(card.card)).toEqual([
      expect.stringContaining('still-red.png?event=newer'),
    ]);
    expect(deepQuery(card.card, 'advanced-camera-card-image-player')).not.toBeNull();
    expect(deepQuery(card.card, 'advanced-camera-card-video-player')).toBeNull();
  });

  it('should show the next media when the next control is used', async () => {
    // Opened on the older event, so there is a newer one to move on to.
    const card = await mountViewer(EVENTS, { thumbnail: 1 });

    await clickNextPreviousMedia(card, 'right');

    await waitForMediaViewerMedia(card, 'clip.webm?event=newer');
    expect(getSelectedThumbnail(card.card)).toBe(getThumbnails(card.card)[1]);
  });

  it('should move between media with the mouse wheel', async () => {
    // Opened on the older event, so there is a newer one to move on to. The
    // status bar names the selected media by its label.
    const card = await mountViewer(
      [
        createTestFrigateEvent('older', EVENT_TIME_OLDER, { label: 'car' }),
        createTestFrigateEvent('newer', EVENT_TIME_NEWER, { label: 'person' }),
      ],
      { thumbnail: 1, config: { status_bar: { style: 'outside' } } },
    );
    const waitForStatusBar = async (label: string): Promise<void> => {
      await card.waitForRender(
        () => getStatusBarStrings(card.card).join(' ').includes(label) || null,
        `the status bar naming ${label}`,
      );
    };
    await waitForStatusBar('Car');

    wheelNextPreviousMedia(card.card, 'next');
    await waitForStatusBar('Person');

    wheelNextPreviousMedia(card.card, 'previous');
    await waitForStatusBar('Car');
  });

  it('should resolve each media item only once', async () => {
    const { card, hass } = await mountCardWithFrigate(EVENTS, {
      view: { default: 'clips' },
    });

    const resolvedContentIDs = (): string[] =>
      hass
        .getCommandLog()
        .filter((message) => message.type === 'media_source/resolve_media')
        .map((message) => String(message['media_content_id']));

    await waitForThumbnails(card, EVENTS.length);
    await clickThumbnail(card, 1);
    await waitForMediaViewerMedia(card, 'clip.webm?event=older');

    expect(resolvedContentIDs()).toEqual([
      'media-source://frigate/frigate/event/clips/office/older',
    ]);

    // Go the next, then previous: should have only asked for 'older' once.
    await clickNextPreviousMedia(card, 'right');
    await waitForMediaViewerMedia(card, 'clip.webm?event=newer');
    await clickNextPreviousMedia(card, 'left');
    await waitForMediaViewerMedia(card, 'clip.webm?event=older');

    expect(resolvedContentIDs()).toEqual([
      'media-source://frigate/frigate/event/clips/office/older',
      'media-source://frigate/frigate/event/clips/office/newer',
    ]);
  });

  it('should resolve media afresh when it is re-opened', async () => {
    const { card, frigate } = await mountCardWithFrigate(EVENTS, {
      view: { default: 'clips' },
      // The clips button is hidden by default.
      menu: { style: 'outside', buttons: { clips: { enabled: true } } },
    });

    frigate.setMediaURL('newer', 'clips', RESOLVED_CLIP_URL_1);

    await waitForThumbnails(card, EVENTS.length);
    await clickThumbnail(card, 0);
    await waitForMediaViewerMedia(card, RESOLVED_CLIP_URL_1);
    await card.clickControl('Clips gallery');
    await waitForThumbnails(card, EVENTS.length);

    // Home Assistant may revoke a URL it handed out before, so media opened
    // again must resolve a fresh URL.
    frigate.setMediaURL('newer', 'clips', RESOLVED_CLIP_URL_2);
    await clickThumbnail(card, 0);

    await waitForMediaViewerMedia(card, RESOLVED_CLIP_URL_2);
  });

  it('should show the media selected in the thumbnail carousel', async () => {
    const card = await mountViewer(EVENTS, { config: CONFIG_THUMBNAILS_BELOW });

    // The viewer runs oldest first (gallery is the opposite). This is the oldest.
    await clickThumbnail(card, 0);

    await waitForMediaViewerMedia(card, 'clip.webm?event=older');
    expect(getSelectedThumbnail(card.card)).toBe(getThumbnails(card.card)[0]);
  });

  it('should show the newest media first in the thumbnail carousel', async () => {
    // Opened on the newest event, which is selected.
    const card = await mountViewer(EVENTS, {
      config: {
        media_viewer: {
          controls: { thumbnails: { mode: 'below', order: 'newest-first' } },
        },
      },
    });

    await waitForMediaViewerMedia(card, 'clip.webm?event=newer');
    expect(getSelectedThumbnail(card.card)).toBe(getThumbnails(card.card)[0]);
  });

  it('should draw the carousel thumbnails at the configured aspect ratio', async () => {
    const card = await mountViewer(EVENTS, {
      config: {
        media_viewer: {
          controls: {
            thumbnails: {
              mode: 'below',
              size: 160,
              aspect_ratio: [16, 9],
              style: 'plain',
            },
          },
        },
      },
    });

    const rect = getThumbnails(card.card)[0].getBoundingClientRect();

    expect(Math.abs(rect.width - 160)).toBeLessThanOrEqual(1);
    expect(Math.abs(rect.height - 90)).toBeLessThanOrEqual(1);
  });

  it('should show a full size details panel beside a wide thumbnail', async () => {
    const card = await mountViewer(EVENTS, {
      config: {
        media_viewer: {
          controls: {
            thumbnails: {
              mode: 'right',
              size: 100,
              aspect_ratio: [16, 9],
              style: 'panel',
            },
          },
        },
      },
    });

    const thumbnail = getThumbnails(card.card)[0];
    const feature = deepQuery(thumbnail, 'advanced-camera-card-thumbnail-feature');
    const panel = deepQuery(thumbnail, 'advanced-camera-card-thumbnail-details-panel');
    const controls = deepQuery(thumbnail, 'advanced-camera-card-thumbnail-controls');
    assert(feature);
    assert(panel);
    assert(controls);

    // The row is as tall as `size` and the panel fills it, whereas the
    // controls sit on a 56px tall image.
    const featureRect = feature.getBoundingClientRect();
    const controlsRect = controls.getBoundingClientRect();
    expect(Math.abs(thumbnail.getBoundingClientRect().height - 100)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(featureRect.height - 56.25)).toBeLessThanOrEqual(1);
    expect(panel.getBoundingClientRect().height).toBeGreaterThan(featureRect.height);
    expect(Math.abs(controlsRect.top - featureRect.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(controlsRect.height - featureRect.height)).toBeLessThanOrEqual(1);
    expect(panel.getAttribute('tier')).toBe('standard');
    expect(controls.getAttribute('tier')).toBe('compact');
  });

  it('should narrow the details panel row to fit a tall thumbnail', async () => {
    const card = await mountViewer(EVENTS, {
      config: {
        media_viewer: {
          controls: {
            thumbnails: {
              mode: 'right',
              size: 100,
              aspect_ratio: [9, 16],
              style: 'panel',
            },
          },
        },
      },
    });

    const thumbnail = getThumbnails(card.card)[0];
    const feature = deepQuery(thumbnail, 'advanced-camera-card-thumbnail-feature');
    assert(feature);

    // The image is 56.25px wide, and the panel beside it keeps its 150px.
    const featureRect = feature.getBoundingClientRect();
    expect(Math.abs(featureRect.width - 56.25)).toBeLessThanOrEqual(1);
    expect(Math.abs(featureRect.height - 100)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(thumbnail.getBoundingClientRect().width - 206.25),
    ).toBeLessThanOrEqual(1);
  });

  it('should name the media being viewed in the status bar', async () => {
    const card = await mountViewer(
      [
        createTestFrigateEvent('older', EVENT_TIME_OLDER, { label: 'car' }),
        createTestFrigateEvent('newer', EVENT_TIME_NEWER, { label: 'person' }),
      ],
      { config: { status_bar: { style: 'outside' }, ...CONFIG_THUMBNAILS_BELOW } },
    );

    expect(getStatusBarStrings(card.card).join(' ')).toContain('Person');

    await clickThumbnail(card, 0);
    await waitForMediaViewerMedia(card, 'clip.webm?event=older');

    expect(getStatusBarStrings(card.card).join(' ')).toContain('Car');
  });

  it('should play the clip when a snapshot is clicked', async () => {
    const card = await mountViewer(EVENTS, {
      config: { view: { default: 'snapshots' } },
    });

    const snapshot = deepQuery(card.card, 'advanced-camera-card-image-player');
    assert(snapshot);

    await clickElement(snapshot);

    await waitForMediaViewerMedia(card, 'clip.webm?event=newer');
  });

  it("should not play the clip of another camera when the query for a snapshot's clip fails", async () => {
    const eventsCommand = 'frigate/events/get';
    const { card, hass } = await mountCardWithUnreachableCamera(
      {
        ...CONFIG_THUMBNAILS_BELOW,

        // Disable automatic retries, so that only the test retries the query.
        view: { default: 'snapshots', issues: { retry_seconds: 0 } },
        status_bar: { style: 'outside' },
      },
      { events: EVENTS },
    );
    await waitForThumbnails(card, EVENTS.length);
    await clickThumbnail(card, 0);
    const snapshot = await card.waitForSelector('advanced-camera-card-image-player');

    // Fail queries for the snapshot's camera, and return a clip for the other camera.
    const answer = hass.getCommandHandler(eventsCommand);
    assert(answer);

    hass.registerCommand(eventsCommand, async (message) => {
      if (message['instance_id'] === FRIGATE_CLIENT_ID) {
        throw new Error('Frigate refused the query');
      }
      return JSON.stringify([
        createTestFrigateEvent('cabin', EVENT_TIME_NEWER + 60, {
          camera: getTestFrigateCameraName(UNREACHABLE_CAMERA_ENTITY),
        }),
      ]);
    });

    await clickElement(snapshot);
    await card.waitForRender(
      () => (deepQuery(card.card, 'advanced-camera-card-viewer[empty]') ? true : null),
      'the viewer without media',
    );
    await card.clickControl('Media query failed');
    expect(getMediaViewerMediaURLs(card.card)).toEqual([]);

    hass.registerCommand(eventsCommand, answer);
    await card.clickControl('Retry');
    await waitForMediaViewerMedia(card, 'clip.webm?event=newer');
  });

  it('should name every camera that the viewer waits on', async () => {
    const eventsAnswered = createPromiseWithResolvers();
    onTestFinished(() => eventsAnswered.resolve());
    const { card } = await mountCardWithUnreachableCamera(
      { view: { default: 'clip' } },
      undefined,
      undefined,
      // Hold every events request, so that the viewer keeps waiting.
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

  it('should name only its own camera in a grid cell left without media', async () => {
    const hallway = 'camera.hallway';
    const hass = createCameraHASS([
      createFrigateCameraDescription(),
      createFrigateCameraDescription(hallway),
    ]);
    new FakeFrigate(hass).setReviews([
      createTestFrigateReview('office', EVENT_TIME_NEWER),
      createTestFrigateReview('hallway', EVENT_TIME_OLDER, {
        camera: getTestFrigateCameraName(hallway),
      }),
    ]);
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          {
            ...createStillImageCameraConfig(),
            title: CAMERA_NAME,
            dependencies: { all_cameras: true },
            media: { type: 'reviews' },
          },
          {
            ...createStillImageCameraConfig(hallway),
            title: 'Hallway',
            media: { type: 'reviews' },
          },
        ],
        view: { default: 'media' },
        media_viewer: { display: { mode: 'grid' } },
      }),
      hass,

      // The grid observes both its own size and its cells', so a cell resize
      // can resize the grid and vice versa.
      { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
    );
    await card.waitForRender(
      () =>
        deepQueryAll(card.card, 'advanced-camera-card-viewer-carousel').length === 2 ||
        null,
      'a grid cell for each camera',
    );

    // The viewer shows unreviewed reviews only, so marking the selected review
    // as reviewed removes the only media of its camera.
    dispatchActionExecutionRequest(card.card, { actions: createSetReviewAction(true) });

    const text = `No media to display: ${CAMERA_NAME}`;
    await card.waitForRender(
      () => getBlockNotificationText(card.card).includes(text) || null,
      `the "${text}" notification`,
    );
    expect(getBlockNotificationText(card.card)).not.toContain('Hallway');
  });

  it('should pause the media that is moved away from', async () => {
    // Opened on the older event, so there is a newer one to move on to.
    const card = await mountViewer(EVENTS, { thumbnail: 1 });

    // `auto_play` covers the selected media, so the clip starts on its own.
    await card.events.waitForFirst('advanced-camera-card:media:play');

    await clickNextPreviousMedia(card, 'right');

    // Leaving a clip playing behind the one on screen would have two videos
    // running at once, and the user hearing the one they cannot see.
    await card.events.waitForFirst('advanced-camera-card:media:pause');
  });

  it('should report media that cannot be loaded', async () => {
    vi.useFakeTimers();

    const { card, frigate } = await mountCardWithFrigate(EVENTS, {
      view: { default: 'clips' },
      status_bar: { style: 'outside' },
    });
    frigate.setMediaURL('newer', 'clips', createFailingMediaURL());

    await waitForThumbnails(card, EVENTS.length);
    await clickThumbnail(card, 0);

    // The card starts its load timer when the player is rendered, so waiting for
    // the player means the timer is running and the clock can be jumped.
    await card.waitForSelector('video');

    // A clip that refuses to load says nothing of its own, so the card has only
    // silence to go on and triggers an issue once it has waited long enough.
    await card.advanceSeconds(MEDIA_LOADING_TIMEOUT_SECONDS);

    await card.waitForRender(
      () => getStatusBarItem(card.card, MEDIA_ISSUE_TITLE),
      `the ${MEDIA_ISSUE_TITLE} issue being reported`,
    );
  });

  it('should build a new player for a failed clip when the retry control is used', async () => {
    vi.useFakeTimers();

    const { card, frigate } = await mountCardWithFrigate(EVENTS, {
      // Automatic retries switched off, so the control below is the only one.
      view: { default: 'clips', issues: { retry_seconds: 0 } },
      status_bar: { style: 'outside' },
    });
    frigate.setMediaURL('newer', 'clips', createFailingMediaURL());

    await waitForThumbnails(card, EVENTS.length);
    await clickThumbnail(card, 0);
    const failedPlayer = await card.waitForSelector('video');
    await card.advanceSeconds(MEDIA_LOADING_TIMEOUT_SECONDS);
    await card.waitForRender(
      () => getStatusBarItem(card.card, MEDIA_ISSUE_TITLE),
      `the ${MEDIA_ISSUE_TITLE} issue being reported`,
    );

    await card.clickControl(MEDIA_ISSUE_TITLE);
    await card.clickControl('Retry');

    // A second player, not the one that failed: the retry throws the old one
    // away, and the replacement has to render and ask for the clip again rather
    // than sit there empty.
    await card.waitForRender(() => {
      const player = deepQuery(card.card, 'video');
      return player && player !== failedPlayer ? player : null;
    }, 'the clip player being rebuilt');
  });

  it('should resolve a failed clip afresh when the retry control is used', async () => {
    vi.useFakeTimers();

    const { card, frigate } = await mountCardWithFrigate(EVENTS, {
      // Automatic retries switched off, so the control below is the only one.
      view: { default: 'clips', issues: { retry_seconds: 0 } },
      status_bar: { style: 'outside' },
    });
    frigate.setMediaURL('newer', 'clips', createFailingMediaURL());

    await waitForThumbnails(card, EVENTS.length);
    await clickThumbnail(card, 0);
    await card.waitForSelector('video');
    await card.advanceSeconds(MEDIA_LOADING_TIMEOUT_SECONDS);
    await card.waitForRender(
      () => getStatusBarItem(card.card, MEDIA_ISSUE_TITLE),
      `the ${MEDIA_ISSUE_TITLE} issue being reported`,
    );

    // Home Assistant may revoke a URL it handed out before, so media opened
    // again must resolve a fresh URL.
    frigate.setMediaURL('newer', 'clips', RESOLVED_CLIP_URL_2);
    await card.clickControl(MEDIA_ISSUE_TITLE);
    await card.clickControl('Retry');

    await waitForMediaViewerMedia(card, RESOLVED_CLIP_URL_2);
  });

  it('should return to the gallery from the viewer', async () => {
    const card = await mountViewer(EVENTS, {
      config: {
        // The clips button is hidden by default.
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
      },
    });

    await card.clickControl('Clips gallery');

    await card.waitForSelector('advanced-camera-card-gallery');
    expect(deepQuery(card.card, 'advanced-camera-card-viewer-carousel')).toBeNull();
  });

  it('should persist clip and allow navigation when the user returns to the dashboard tab', async () => {
    const { card } = await mountCardWithFrigate(
      ['event-0', 'event-1', 'event-2'].map((id, index) =>
        createTestFrigateEvent(id, EVENT_TIME_NEWER - index * 60),
      ),
      {
        automations: [createInitializedAutomation()],
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
        view: { default: 'clips' },
      },
      [],
      { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
    );
    await waitForThumbnails(card, 3);
    await clickThumbnail(card, 1);
    await waitForMediaViewerMedia(card, 'event=event-1');

    await reconnectCard(card);

    await waitForMediaViewerMedia(card, 'event=event-1');
    await clickNextPreviousMedia(card, 'right');
    await waitForMediaViewerMedia(card, 'event=event-0');
    await card.clickControl('Clips gallery');
    await waitForThumbnailIDs(card, ['event-0', 'event-1', 'event-2']);
  });

  it('should cap its own height to fit the media it shows', async () => {
    const card = await mountViewer();

    const carousel = deepQuery<HTMLElement>(
      card.card,
      'advanced-camera-card-viewer-carousel',
    );
    assert(carousel);

    await card.waitForRender(
      () => carousel.style.maxHeight || null,
      'the carousel capping its own height',
    );

    // Outside a grid the carousel fills the card, so the cap is what gives the
    // card the height of its media rather than of whatever contains it.
    // Computed: the inline cap is a var() with the pixel height as fallback.
    expect(parseFloat(getComputedStyle(carousel).maxHeight)).toBe(
      carousel.getBoundingClientRect().height,
    );
  });
});
