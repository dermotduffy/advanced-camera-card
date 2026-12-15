import { assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { dispatchActionExecutionRequest } from '../../src/card-controller/actions/utils/execution-request';
import type { ZoomSettingsObserved } from '../../src/components-lib/zoom/types';
import type { AdvancedCameraCardLiveProvider } from '../../src/components/live/provider';
import type { MediaLayoutConfig } from '../../src/config/schema/camera/media-layout';
import type { PartialAdvancedCameraCardConfig } from '../../src/config/types';
import type { DataURL } from '../../src/types';
import {
  createCallEndAction,
  createCameraAction,
  createPTZDigitalAction,
} from '../../src/utils/action';
import { arefloatsApproximatelyEqual, isHoverableDevice } from '../../src/utils/basic';
import { isDataURL } from '../../src/utils/data-url';
import {
  sharedPreservedFrameStore,
  type PreservedFrame,
} from '../../src/utils/preserved-frame-store';
// The built card defines the zoomer element as the card starts, before any
// media can load. These tests run the card from source, where the media
// viewer's own import of the zoomer can finish after its media has loaded.
import '../../src/components/zoomer';

import { deepQuery, deepQueryAll } from '../browser/dom';
import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../browser/fake-frigate';
import { createFixtureURL, SNAPSHOT_FIXTURE_FILENAME } from '../browser/fixtures';
import {
  MountedCardFactory,
  type MountedCard,
  type MountOptions,
} from '../browser/mounted-card';
import { createTemporarilyFailingMediaURL, useTestMedia } from '../browser/test-media';
import {
  CAMERA_ENTITY,
  clickThumbnail,
  createGenericCameraHASS,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  isZoomSettingsObserved,
  RESIZE_LOOP_CONSOLE_ERROR,
  waitForThumbnails,
} from '../browser/test-utils';
import { appendToBody } from '../test-utils';

const ZOOM_CHANGE_EVENT = 'advanced-camera-card:zoom:change';
const ZOOM_HOME_EVENT = 'advanced-camera-card:zoom:home';

const MEDIA_ISSUE_TITLE = 'Media unavailable';

// Holding this control opens the diagnostics view, which removes the live view
// and its zoomer.
const IRIS_CONTROL = 'Iris / Default View / Unhide menu';

const OUTSIDE_MENU: PartialAdvancedCameraCardConfig = {
  menu: { style: 'outside' },
};

useTestMedia();

// A zoom with a pan well away from center so that a pan applied at the wrong
// magnitude is unmistakable.
// See: https://github.com/dermotduffy/advanced-camera-card/issues/2223
const CONFIGURED_LAYOUT = { zoom: 2.6, pan: { x: 0, y: 45 } };

const mount = async (
  layout?: MediaLayoutConfig,
  overrides?: PartialAdvancedCameraCardConfig,
  options?: MountOptions,
): Promise<MountedCard> =>
  await MountedCardFactory.createFromSource(
    createStillImageCardConfig({
      ...(layout && {
        cameras: [{ ...createStillImageCameraConfig(), dimensions: { layout } }],
      }),
      ...overrides,
    }),
    createGenericCameraHASS(),
    { ledgerEvents: [ZOOM_HOME_EVENT], ...options },
  );

// The card's zoom reports, without the first `after` of them.
const getZoomReports = (card: MountedCard, after: number): ZoomSettingsObserved[] =>
  card.events
    .getEntries(ZOOM_CHANGE_EVENT)
    .slice(after)
    .map((entry) => entry.detail)
    .filter(isZoomSettingsObserved);

const waitForZoomReport = async (
  card: MountedCard,
  after: number,
  matches: (report: ZoomSettingsObserved) => boolean,
  description: string,
): Promise<void> => {
  await card.waitForRender(
    () => getZoomReports(card, after).find(matches) ?? null,
    description,
  );
};

const isConfiguredZoomAndPan = (report: ZoomSettingsObserved): boolean =>
  arefloatsApproximatelyEqual(report.zoom, CONFIGURED_LAYOUT.zoom, 1) &&
  arefloatsApproximatelyEqual(report.pan.x, CONFIGURED_LAYOUT.pan.x, 1) &&
  arefloatsApproximatelyEqual(report.pan.y, CONFIGURED_LAYOUT.pan.y, 1);

const isZoom =
  (zoom: number) =>
  (report: ZoomSettingsObserved): boolean =>
    arefloatsApproximatelyEqual(report.zoom, zoom, 1);

// How far the zoomer is panned, as a fraction of its width (x) and of its
// height (y). A pan that follows a resize has the same fractions at every size.
interface PanFraction {
  x: number;
  y: number;
}

const getPanFraction = (zoomer: HTMLElement): PanFraction | null => {
  // The computed transform is the one the browser draws. During a transition
  // it differs from the transform in the zoomer's `style`.
  const transform = getComputedStyle(zoomer).transform;
  if (transform === 'none' || !zoomer.offsetWidth || !zoomer.offsetHeight) {
    return null;
  }
  const matrix = new DOMMatrix(transform);
  return {
    x: matrix.e / matrix.a / zoomer.offsetWidth,
    y: matrix.f / matrix.a / zoomer.offsetHeight,
  };
};

describe('AdvancedCameraCardZoomer', () => {
  it('should respect the configured pan even when activated during an animation frame', async () => {
    const card = await mount(CONFIGURED_LAYOUT);
    await waitForZoomReport(
      card,
      0,
      isConfiguredZoomAndPan,
      'the configured zoom and pan',
    );
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    const reportsBefore = card.events.getEntries(ZOOM_CHANGE_EVENT).length;

    // Re-attaching inside an animation frame runs the new zoomer's first
    // ResizeObserver callback in that same frame, before Panzoom writes its
    // transform on the next one.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        card.detach();
        card.attach();
        resolve();
      });
    });

    await waitForZoomReport(
      card,
      reportsBefore,
      isConfiguredZoomAndPan,
      'the configured zoom and pan',
    );

    const reattached = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    expect(reattached).not.toBe(zoomer);
  });
});

// One tap in the middle of the element, with the events this device's zoom
// controller listens to (pointer events where the device can hover, else
// touch events).
const tap = (element: HTMLElement): void => {
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;

  if (isHoverableDevice()) {
    const init = {
      bubbles: true,
      clientX: x,
      clientY: y,
      pointerId: 1,
      isPrimary: true,
    };
    element.dispatchEvent(new PointerEvent('pointerdown', init));
    element.dispatchEvent(new PointerEvent('pointerup', init));
    return;
  }

  const touch = new Touch({ identifier: 1, target: element, clientX: x, clientY: y });
  element.dispatchEvent(
    new TouchEvent('touchstart', {
      bubbles: true,
      touches: [touch],
      changedTouches: [touch],
    }),
  );
  element.dispatchEvent(
    new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch] }),
  );
};

describe('AdvancedCameraCardZoomer double tap', () => {
  it('should return to the default zoom on a double tap but not a single tap', async () => {
    const card = await mount();
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    await waitForZoomReport(card, 0, isZoom(1), 'zoom 1');

    // Zoom in the way a user's `ptz_digital` button with `absolute` does.
    const beforeZoom = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
    dispatchActionExecutionRequest(zoomer, {
      actions: createPTZDigitalAction({ absolute: { zoom: 3, pan: { x: 20, y: 20 } } }),
    });
    await waitForZoomReport(card, beforeZoom, isZoom(3), 'zoom 3');

    const beforeTap = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
    tap(zoomer);
    expect(card.events.getEntries(ZOOM_HOME_EVENT)).toHaveLength(0);

    tap(zoomer);
    expect(card.events.getEntries(ZOOM_HOME_EVENT)).toHaveLength(1);
    await waitForZoomReport(card, beforeTap, isZoom(1), 'zoom 1');
  });
});

describe('AdvancedCameraCardZoomer default zoom', () => {
  const PTZ_HOME = 'PTZ Home';

  const PTZ_HOME_MENU: PartialAdvancedCameraCardConfig = {
    menu: { style: 'outside', buttons: { ptz_home: { enabled: true } } },
  };

  // `findControl` waits for a control to appear, so absence is checked directly.
  const hasPTZHomeButton = (card: MountedCard): boolean =>
    !!deepQuery(card.card, `[title="${PTZ_HOME}"]`);

  const waitForNoPTZHomeButton = async (card: MountedCard): Promise<void> => {
    await card.waitForRender(
      () => (hasPTZHomeButton(card) ? null : true),
      `no ${PTZ_HOME} button`,
    );
  };

  const zoomTo = async (card: MountedCard, zoom: number): Promise<void> => {
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    const before = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
    dispatchActionExecutionRequest(zoomer, {
      actions: createPTZDigitalAction({ absolute: { zoom, pan: { x: 50, y: 50 } } }),
    });
    await waitForZoomReport(card, before, isZoom(zoom), `zoom ${zoom}`);
  };

  it('should offer PTZ Home while zoomed in with a layout that sets no zoom', async () => {
    const card = await mount({ fit: 'cover' }, PTZ_HOME_MENU);
    await waitForZoomReport(
      card,
      0,
      (report) => isZoom(1)(report) && report.isDefault,
      'a default zoom 1',
    );
    expect(hasPTZHomeButton(card)).toBe(false);

    await zoomTo(card, 3);
    expect(getZoomReports(card, 0).at(-1)?.isDefault).toBe(false);

    const beforeHome = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
    await card.clickControl(PTZ_HOME);
    await waitForZoomReport(
      card,
      beforeHome,
      (report) => isZoom(1)(report) && report.isDefault,
      'a default zoom 1',
    );
    await waitForNoPTZHomeButton(card);
  });

  it('should only offer PTZ Home away from the zoom a layout sets', async () => {
    const card = await mount(CONFIGURED_LAYOUT, PTZ_HOME_MENU);
    await waitForZoomReport(
      card,
      0,
      (report) => isConfiguredZoomAndPan(report) && report.isDefault,
      'the configured zoom and pan as default',
    );
    expect(hasPTZHomeButton(card)).toBe(false);

    await zoomTo(card, 4);
    expect(await card.findControl(PTZ_HOME)).not.toBeNull();
  });
});

describe('AdvancedCameraCardZoomer picture limits', () => {
  // A portrait card around a 16:9 picture, so the picture has bars above and
  // below it, as a camera does in fullscreen on a phone held upright.
  const createPortraitConfig = (
    layout: MediaLayoutConfig,
  ): PartialAdvancedCameraCardConfig => ({
    cameras: [{ ...createStillImageCameraConfig(), dimensions: { layout } }],
    dimensions: { aspect_ratio_mode: 'static', aspect_ratio: [9, 16] },
  });

  const mountLiveView = async (layout: MediaLayoutConfig): Promise<MountedCard> =>
    await MountedCardFactory.createFromSource(
      createStillImageCardConfig(createPortraitConfig(layout)),
      createGenericCameraHASS(),
    );

  // The `ha` provider's player never loads in the harness, so the loading image
  // stays in its place.
  const mountLiveViewWhileStreamLoads = async (
    layout: MediaLayoutConfig,
  ): Promise<MountedCard> =>
    await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        ...createPortraitConfig(layout),
        cameras: [
          {
            ...createStillImageCameraConfig(),
            live_provider: 'ha',
            dimensions: { layout },
          },
        ],
        live: { show_image_during_load: true },
      }),
      createGenericCameraHASS(),
    );

  const mountImageView = async (layout: MediaLayoutConfig): Promise<MountedCard> =>
    await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        ...createPortraitConfig(layout),
        view: { default: 'image' },
        image: { mode: 'camera' },
      }),
      createGenericCameraHASS({
        entities: {
          [CAMERA_ENTITY]: {
            state: 'idle',
            attributes: { entity_picture: createFixtureURL(SNAPSHOT_FIXTURE_FILENAME) },
          },
        },
      }),
    );

  // The still snapshot is 16:9 and the clip 4:3: both have bars above and below
  // in the portrait card.
  const createMediaViewerMount =
    (gallery: 'clips' | 'snapshots') =>
    async (layout: MediaLayoutConfig): Promise<MountedCard> => {
      const { card } = await mountCardWithFrigate(
        [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
        { ...createPortraitConfig(layout), view: { default: gallery } },
      );
      await waitForThumbnails(card, 1);
      await clickThumbnail(card, 0);
      return card;
    };

  const VIEWS = [
    ['live view', mountLiveView],
    ['live view while its stream loads', mountLiveViewWhileStreamLoads],
    ['image view', mountImageView],
    ['media viewer showing a snapshot', createMediaViewerMount('snapshots')],
    ['media viewer playing a clip', createMediaViewerMount('clips')],
  ] satisfies [string, (layout: MediaLayoutConfig) => Promise<MountedCard>][];

  const isZoomAndPan =
    (zoom: number, x: number, y: number) =>
    (report: ZoomSettingsObserved): boolean =>
      arefloatsApproximatelyEqual(report.zoom, zoom, 1) &&
      arefloatsApproximatelyEqual(report.pan.x, x, 1) &&
      arefloatsApproximatelyEqual(report.pan.y, y, 1);

  // The vertical translation Panzoom applied to the zoomer, in its unscaled
  // pixels (its transform is `scale(s) translate(x, y)`).
  const getTranslateY = (zoomer: HTMLElement): number | null => {
    if (!zoomer.style.transform) {
      return null;
    }
    const matrix = new DOMMatrix(zoomer.style.transform);
    return matrix.f / matrix.a;
  };

  const waitForTranslateY = async (
    card: MountedCard,
    zoomer: HTMLElement,
    y: number,
  ): Promise<void> => {
    await card.waitForRender(() => {
      const translateY = getTranslateY(zoomer);
      return translateY !== null && Math.abs(translateY - y) < 0.5 ? true : null;
    }, `a zoomer translated by ${y}px vertically`);
  };

  it.each(VIEWS)(
    'should keep the picture centered on an axis it does not fill in the %s',
    async (_view, mountView) => {
      const card = await mountView({ zoom: 2, pan: { x: 0, y: 0 } });
      const zoomer = await card.waitForSelector<HTMLElement>(
        'advanced-camera-card-zoomer',
      );

      // The zoomer reports the centered pan only once the picture's shape is
      // known. Until then the element limits the pan, and the zoomer reports
      // the configured top.
      await waitForZoomReport(
        card,
        0,
        isZoomAndPan(2, 0, 50),
        'zoom 2 centered vertically',
      );
      await waitForTranslateY(card, zoomer, 0);
    },
  );

  it.each(VIEWS)(
    'should keep the element limits when the picture covers it in the %s',
    async (_view, mountView) => {
      const card = await mountView({ fit: 'cover', zoom: 2, pan: { x: 0, y: 0 } });
      const zoomer = await card.waitForSelector<HTMLElement>(
        'advanced-camera-card-zoomer',
      );

      await waitForZoomReport(card, 0, isZoomAndPan(2, 0, 0), 'zoom 2 at the top left');

      // At the element's top edge: a quarter of its height, in unscaled pixels.
      await waitForTranslateY(card, zoomer, zoomer.offsetHeight / 4);
    },
  );
});

describe('AdvancedCameraCardZoomer after a rebuild', () => {
  const ZOOMED = { zoom: 3, pan: { x: 20, y: 20 } };

  const isZoomed = (report: ZoomSettingsObserved): boolean =>
    arefloatsApproximatelyEqual(report.zoom, ZOOMED.zoom, 1) &&
    arefloatsApproximatelyEqual(report.pan.x, ZOOMED.pan.x, 1) &&
    arefloatsApproximatelyEqual(report.pan.y, ZOOMED.pan.y, 1);

  // The zoom and pan the browser draws a zoomer at.
  interface DrawnZoom {
    zoom: number;
    pan: PanFraction;
  }

  // `ZOOMED` as `getPanFraction` measures it. At zoom 3 a pan of 0% measures
  // 1/3 and the center (50%) measures 0, so a pan of 20% measures 3/5 of 1/3.
  const DRAWN_ZOOMED: DrawnZoom = { zoom: ZOOMED.zoom, pan: { x: 0.2, y: 0.2 } };

  // Whether the browser actually draws the zoomer at `ZOOMED` (ignoring what
  // the zoomer itself reports).
  const isDrawnZoomed = (zoomer: HTMLElement): boolean => {
    const pan = getPanFraction(zoomer);
    return (
      !!pan &&
      arefloatsApproximatelyEqual(
        new DOMMatrix(getComputedStyle(zoomer).transform).a,
        DRAWN_ZOOMED.zoom,
        2,
      ) &&
      arefloatsApproximatelyEqual(pan.x, DRAWN_ZOOMED.pan.x, 2) &&
      arefloatsApproximatelyEqual(pan.y, DRAWN_ZOOMED.pan.y, 2)
    );
  };

  const getZoomer = (card: MountedCard): HTMLElement | null =>
    deepQuery<HTMLElement>(card.card, 'advanced-camera-card-zoomer');

  const zoomIn = async (card: MountedCard): Promise<HTMLElement> => {
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    const before = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
    dispatchActionExecutionRequest(zoomer, {
      actions: createPTZDigitalAction({ absolute: ZOOMED }),
    });

    await waitForZoomReport(card, before, isZoomed, 'the zoom in');
    await card.waitForRender(
      () => (isDrawnZoomed(zoomer) ? true : null),
      'the zoomer drawn at the zoom',
    );
    return zoomer;
  };

  // Waits for a zoomer other than `previous` that is drawn at `ZOOMED`.
  const waitForRebuiltZoomer = async (
    card: MountedCard,
    previous: HTMLElement,
  ): Promise<void> => {
    await card.waitForRender(() => {
      const zoomer = getZoomer(card);
      return zoomer && zoomer !== previous && isDrawnZoomed(zoomer) ? true : null;
    }, 'a new zoomer drawn at the same zoom and pan');
  };

  it('should keep the zoom and pan when the stream is retried', async () => {
    const card = await mount(undefined, {
      cameras: [
        createStillImageCameraConfig(CAMERA_ENTITY, createTemporarilyFailingMediaURL(1)),
      ],
      // Automatic retries switched off, so that the test controls the retry.
      view: { issues: { retry_seconds: 0 } },
    });
    await card.events.waitForFirst('advanced-camera-card:issue:trigger');
    const zoomer = await zoomIn(card);

    await card.clickControl(MEDIA_ISSUE_TITLE);
    await card.clickControl('Retry');

    await waitForRebuiltZoomer(card, zoomer);
  });

  it('should keep the zoom and pan when the card returns to the page twice while hidden', async () => {
    const card = await mount();
    const zoomer = await zoomIn(card);

    // Each return to the page builds a new zoomer, which starts from the zoom
    // that the zoomer before it last reported. A hidden zoomer has no size, so
    // it cannot apply that zoom. If it reported the zoom it is left at, the
    // zoomer built by the second return would start from *that* zoom and not
    // from `ZOOMED`.
    card.card.style.display = 'none';
    for (let returns = 0; returns < 2; returns++) {
      card.detach();
      card.attach();
      // The media loads after the card has built the hidden zoomer, so a report
      // from that zoomer would have been made by then.
      await card.events.waitForNext('advanced-camera-card:media:loaded');
    }
    card.card.style.display = '';

    await waitForRebuiltZoomer(card, zoomer);
  });

  it('should keep the zoom and pan when the card returns to the page', async () => {
    const card = await mount();
    const zoomer = await zoomIn(card);

    card.detach();
    card.attach();

    await waitForRebuiltZoomer(card, zoomer);
  });

  it('should keep the zoom and pan on a return from another view', async () => {
    const card = await mount(undefined, OUTSIDE_MENU);
    const zoomer = await zoomIn(card);

    await card.holdControl(IRIS_CONTROL);
    await card.waitForSelector('advanced-camera-card-diagnostics');
    await card.clickControl('Live view');

    await waitForRebuiltZoomer(card, zoomer);
  });

  it('should keep the zoom and pan of a camera that was unloaded', async () => {
    const otherCamera = 'camera.other';
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          createStillImageCameraConfig(),
          createStillImageCameraConfig(otherCamera),
        ],
        live: { lazy_unload: ['unselected'] },
      }),
      createGenericCameraHASS({ cameras: [otherCamera] }),
    );
    const zoomer = await zoomIn(card);

    await card.clickNextPreviousControl('right');
    await card.waitForRender(
      () => (zoomer.isConnected ? null : true),
      'the first camera being unloaded',
    );
    await card.clickNextPreviousControl('left');

    await waitForRebuiltZoomer(card, zoomer);
  });

  it('should keep the zoom and pan of the image view on a return from another view', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        menu: { style: 'outside', buttons: { image: { enabled: true } } },
        view: { default: 'image' },
        image: { mode: 'camera' },
      }),
      createGenericCameraHASS({
        entities: {
          [CAMERA_ENTITY]: {
            state: 'idle',
            attributes: { entity_picture: createFixtureURL(SNAPSHOT_FIXTURE_FILENAME) },
          },
        },
      }),
    );
    const zoomer = await zoomIn(card);

    await card.clickControl('Live view');
    await card.waitForSelector('advanced-camera-card-live');
    await card.clickControl('Static image');

    await waitForRebuiltZoomer(card, zoomer);
  });

  it('should keep the zoom and pan of a clip on a return from another view', async () => {
    const { card } = await mountCardWithFrigate(
      [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
      {
        menu: { style: 'outside', buttons: { clips: { enabled: true } } },
        view: { default: 'clips' },
      },
    );
    await waitForThumbnails(card, 1);
    await clickThumbnail(card, 0);
    const zoomer = await zoomIn(card);

    await card.clickControl('Live view');
    await card.waitForSelector('advanced-camera-card-live');
    await card.clickControl('Clips gallery');
    await waitForThumbnails(card, 1);
    await clickThumbnail(card, 0);

    await waitForRebuiltZoomer(card, zoomer);
  });

  describe('should start a new card from the zoom and pan preserved with the frame', () => {
    const PRESERVE_FRAME_SECONDS = 60;

    // A card for one camera that preserves its frames, once its media has loaded
    // (only loaded media has a frame to preserve). Each test uses its own
    // camera, since the preserved frames are shared by every card on the page.
    const createCameraConfig = (cameraID: string) => ({
      ...createStillImageCameraConfig(),
      id: cameraID,
      image: {
        mode: 'url' as const,
        url: createFixtureURL(SNAPSHOT_FIXTURE_FILENAME),
        refresh_seconds: 0,
        preserve_frame_seconds: PRESERVE_FRAME_SECONDS,
      },
    });
    const mountWithPreservedFrames = async (
      cameraID: string,
      overrides?: PartialAdvancedCameraCardConfig,
    ): Promise<MountedCard> => {
      const card = await mount(undefined, {
        cameras: [createCameraConfig(cameraID)],
        ...overrides,
      });
      await card.events.waitForFirst('advanced-camera-card:media:loaded');
      return card;
    };

    // Waits for the camera's preserved frame to have a zoom that `matches`. The
    // store is not drawn, so only a poll (not `waitForRender`) can see it; tests
    // use a fake clock only after this.
    const waitForFrame = async (
      cameraID: string,
      matches: (zoom: number) => boolean,
    ): Promise<PreservedFrame> =>
      await vi.waitFor(() => {
        const frame = sharedPreservedFrameStore.get(
          { cameraID },
          PRESERVE_FRAME_SECONDS,
        );
        assert(frame?.zoom && matches(frame.zoom.zoom));
        return frame;
      });

    const isAbout = (expected: number) => (zoom: number) =>
      arefloatsApproximatelyEqual(zoom, expected, 1);

    // Takes the card off the page, as Home Assistant does before it builds a
    // new card, and waits for its frame to be preserved at `zoom`.
    const replaceCard = async (
      card: MountedCard,
      cameraID: string,
      zoom: number,
    ): Promise<MountedCard> => {
      card.detach();
      await waitForFrame(cameraID, isAbout(zoom));
      return await mountWithPreservedFrames(cameraID);
    };

    // Waits for the card's view to hold `zoom`, which is what the card preserves
    // with the frame.
    const waitForZoomInView = async (card: MountedCard, zoom: number): Promise<void> => {
      await card.waitForRender(() => {
        const provider = deepQuery<AdvancedCameraCardLiveProvider>(
          card.card,
          'advanced-camera-card-live-provider',
        );
        const observed = provider?.zoomStartSettings;
        return observed && isZoom(zoom)(observed) ? true : null;
      }, `the view holding zoom ${zoom}`);
    };

    // Waits for the zoomer of a new card to report the zoom it started from, and
    // checks that this is the default zoom, as drawn.
    const waitForDrawnDefault = async (card: MountedCard): Promise<void> => {
      await waitForZoomReport(card, 0, () => true, 'the first zoom report');
      expect(getZoomReports(card, 0)[0].isDefault).toBe(true);
      const zoomer = getZoomer(card);
      assert(zoomer);
      const transform = getComputedStyle(zoomer).transform;
      if (transform !== 'none') {
        const matrix = new DOMMatrix(transform);
        expect([matrix.a, matrix.e, matrix.f]).toEqual([1, 0, 0]);
      }
    };

    // Returns the URL of a blank picture, unlike any picture of a camera.
    const createBlankFrameURL = (): DataURL => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 100;
      const url = canvas.toDataURL();
      assert(isDataURL(url));
      return url;
    };

    // Hides every card until the returned style is removed (at the latest when
    // the test finishes). A hidden zoomer has no size, so it neither applies
    // nor reports the zoom.
    const hideCards = (): HTMLStyleElement => {
      const hide = document.createElement('style');
      hide.textContent = 'advanced-camera-card { display: none; }';
      document.head.append(hide);
      onTestFinished(() => hide.remove());
      return hide;
    };

    // Stores a frame of another picture at `ZOOMED` for the camera, as a card
    // that has left the page would, and returns its URL.
    const storeZoomedBlankFrame = (cameraID: string): string => {
      const blankURL = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID },
        {
          url: blankURL,
          date: new Date(),
          zoom: { ...ZOOMED, isDefault: false, unzoomed: false },
        },
      );
      return blankURL;
    };

    // Waits for a frame of the camera other than the one at `previousURL`.
    const waitForNewerFrame = async (
      cameraID: string,
      previousURL: string,
    ): Promise<PreservedFrame> =>
      await vi.waitFor(() => {
        const frame = sharedPreservedFrameStore.get(
          { cameraID },
          PRESERVE_FRAME_SECONDS,
        );
        assert(frame && frame.url !== previousURL);
        return frame;
      });

    it('should start a new card from the zoom and pan of the frame', async () => {
      const card = await mountWithPreservedFrames('new-card');
      const zoomer = await zoomIn(card);

      const newCard = await replaceCard(card, 'new-card', ZOOMED.zoom);

      await waitForRebuiltZoomer(newCard, zoomer);
    });

    it('should start a new card from the zoom and pan of a frame still being encoded', async () => {
      const card = await mountWithPreservedFrames('encoding');
      const zoomer = await zoomIn(card);

      // Holds the encoding of every frame until released: a card that Home
      // Assistant builds when the old one leaves the page can start before the
      // old card's frame is encoded.
      const encodings: (() => void)[] = [];
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      const release = (): void => {
        vi.mocked(HTMLCanvasElement.prototype.toBlob).mockRestore?.();
        encodings.splice(0).forEach((encode) => encode());
      };
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
        this: HTMLCanvasElement,
        ...args: Parameters<HTMLCanvasElement['toBlob']>
      ) {
        encodings.push(() => toBlob.apply(this, args));
      });
      onTestFinished(release);

      card.detach();
      await vi.waitFor(() => assert(encodings.length));
      const newCard = await mountWithPreservedFrames('encoding');

      expect(
        sharedPreservedFrameStore.get({ cameraID: 'encoding' }, PRESERVE_FRAME_SECONDS),
      ).toBeNull();
      await waitForRebuiltZoomer(newCard, zoomer);
      release();
    });

    it('should preserve the zoom and pan of the frame for a card that leaves before showing it', async () => {
      const card = await mountWithPreservedFrames('hidden-card');
      const zoomer = await zoomIn(card);
      card.detach();
      const frame = await waitForFrame('hidden-card', isAbout(ZOOMED.zoom));

      // The same frame with another picture, so that the frame the next card
      // preserves (of the camera's picture) is told apart from it.
      const blankURL = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID: 'hidden-card' },
        { ...frame, url: blankURL },
      );

      const hide = hideCards();
      const hiddenCard = await mountWithPreservedFrames('hidden-card');
      expect(getZoomReports(hiddenCard, 0)).toEqual([]);

      hiddenCard.detach();
      await vi.waitFor(() => {
        const newer = sharedPreservedFrameStore.get(
          { cameraID: 'hidden-card' },
          PRESERVE_FRAME_SECONDS,
        );
        assert(newer && newer.url !== blankURL);
      });
      hide.remove();

      await waitForRebuiltZoomer(await mountWithPreservedFrames('hidden-card'), zoomer);
    });

    it('should preserve the zoom and pan it started from after the frame was replaced', async () => {
      const card = await mountWithPreservedFrames('replaced-frame');
      const zoomer = await zoomIn(card);
      card.detach();
      await waitForFrame('replaced-frame', isAbout(ZOOMED.zoom));

      const hide = hideCards();
      const hiddenCard = await mountWithPreservedFrames('replaced-frame');
      expect(getZoomReports(hiddenCard, 0)).toEqual([]);

      // A newer frame without a zoom (e.g. from another card without a
      // `card_id`) replaces the one the hidden card started from.
      const blankURL = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID: 'replaced-frame' },
        { url: blankURL, date: new Date(), zoom: null },
      );

      hiddenCard.detach();
      await vi.waitFor(() => {
        const newer = sharedPreservedFrameStore.get(
          { cameraID: 'replaced-frame' },
          PRESERVE_FRAME_SECONDS,
        );
        assert(newer && newer.url !== blankURL);
      });
      hide.remove();

      await waitForRebuiltZoomer(
        await mountWithPreservedFrames('replaced-frame'),
        zoomer,
      );
    });

    it('should not preserve the zoom of the frame for a card that leaves with a zoom request pending', async () => {
      const blankURL = storeZoomedBlankFrame('pending-request');
      hideCards();

      // The second camera's live view loads only once it is selected, so the
      // zoom requested for it beforehand is pending when it starts.
      const card = await mountWithPreservedFrames('pending-other', {
        cameras: [
          createCameraConfig('pending-other'),
          createCameraConfig('pending-request'),
        ],
      });
      const zoomer = getZoomer(card);
      assert(zoomer);
      dispatchActionExecutionRequest(zoomer, {
        actions: createPTZDigitalAction({
          absolute: { zoom: 2, pan: ZOOMED.pan },
          targetID: 'pending-request',
        }),
      });
      dispatchActionExecutionRequest(zoomer, {
        actions: createCameraAction('pending-request'),
      });
      await vi.waitFor(() =>
        assert(card.events.getEntries('advanced-camera-card:media:loaded').length >= 2),
      );

      card.detach();

      expect((await waitForNewerFrame('pending-request', blankURL)).zoom).toBeNull();
    });

    it('should not preserve the zoom of the frame for a card that cannot zoom', async () => {
      const blankURL = storeZoomedBlankFrame('not-zoomable');
      const card = await mountWithPreservedFrames('not-zoomable', {
        live: { zoomable: false },
      });

      card.detach();

      expect((await waitForNewerFrame('not-zoomable', blankURL)).zoom).toBeNull();
    });

    it('should preserve the zoom and pan shown after a call ends', async () => {
      const DOORBELL_ENTITY = 'binary_sensor.doorbell';
      const OTHER_ENTITY = 'camera.other';
      const card = await MountedCardFactory.createFromSource(
        createStillImageCardConfig({
          cameras: [
            createCameraConfig('call-other'),
            {
              ...createCameraConfig('call'),
              camera_entity: OTHER_ENTITY,
              capabilities: { force: ['2-way-audio' as const] },
              triggers: { entities: [DOORBELL_ENTITY] },
            },
          ],
          view: {
            triggers: {
              filter_selected_camera: false,
              actions: { trigger: 'call', interaction_mode: 'all' },
            },
          },
        }),
        createGenericCameraHASS({ cameras: [OTHER_ENTITY] }),
        { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
      );
      await card.events.waitForFirst('advanced-camera-card:media:loaded');
      const getCallZoomer = (): HTMLElement | null => {
        const provider = deepQueryAll<AdvancedCameraCardLiveProvider>(
          card.card,
          'advanced-camera-card-live-provider',
        ).find((candidate) => candidate.targetID === 'call');
        return provider
          ? deepQuery<HTMLElement>(provider, 'advanced-camera-card-zoomer')
          : null;
      };

      // The doorbell rings: the card calls its camera, from another camera.
      card.setEntityState(DOORBELL_ENTITY, 'on');
      const zoomer = await card.waitForRender(getCallZoomer, 'the called camera');
      const before = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
      dispatchActionExecutionRequest(zoomer, {
        actions: createPTZDigitalAction({ absolute: ZOOMED, targetID: 'call' }),
      });
      await waitForZoomReport(card, before, isZoomed, 'the zoom in');

      // The end of the call brings back the view from before it, without the
      // zoom, while the camera's zoomer stays and still shows it.
      dispatchActionExecutionRequest(card.card, { actions: createCallEndAction() });
      await card.waitForRender(
        () =>
          !deepQueryAll<AdvancedCameraCardLiveProvider>(
            card.card,
            'advanced-camera-card-live-provider',
          ).find((provider) => provider.targetID === 'call')?.zoomStartSettings
            ? true
            : null,
        'the view without the zoom',
      );
      expect(getCallZoomer()).toBe(zoomer);
      await card.waitForRender(
        () => (isDrawnZoomed(zoomer) ? true : null),
        'the zoomer drawn at the zoom',
      );

      card.detach();

      await waitForFrame('call', isAbout(ZOOMED.zoom));
    });

    it('should keep the zoom and pan through several new cards', async () => {
      const card = await mountWithPreservedFrames('new-cards');
      const zoomer = await zoomIn(card);

      const secondCard = await replaceCard(card, 'new-cards', ZOOMED.zoom);
      await waitForRebuiltZoomer(secondCard, zoomer);
      // A new zoomer reports its pan a little after it draws it (until then it
      // reports the center), and a card preserves the zoom and pan its view
      // holds, which follows the reports.
      await secondCard.waitForRender(() => {
        const provider = deepQuery<AdvancedCameraCardLiveProvider>(
          secondCard.card,
          'advanced-camera-card-live-provider',
        );
        const observed = provider?.zoomStartSettings;
        return observed && isZoomed(observed) ? true : null;
      }, 'the view holding the zoom and pan');
      const thirdCard = await replaceCard(secondCard, 'new-cards', ZOOMED.zoom);

      await waitForRebuiltZoomer(thirdCard, zoomer);
    });

    it('should start from the zoom of its own card over that of the frame', async () => {
      const card = await mountWithPreservedFrames('own-zoom');
      const zoomer = await zoomIn(card);

      // A frame at another zoom, newer than the one this card preserves as it
      // leaves the page (e.g. from another card without a `card_id`).
      const url = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID: 'own-zoom' },
        {
          url,
          date: new Date(new Date().getTime() + 60 * 1000),
          zoom: { zoom: 1.5, pan: { x: 50, y: 50 }, isDefault: false, unzoomed: false },
        },
      );
      card.detach();
      card.attach();

      await waitForRebuiltZoomer(card, zoomer);
    });

    it('should preserve a zoom change of a picture that has not changed', async () => {
      const card = await mountWithPreservedFrames('same-picture');
      const zoomer = await zoomIn(card);
      dispatchActionExecutionRequest(zoomer, {
        actions: createPTZDigitalAction({ absolute: { zoom: 2, pan: ZOOMED.pan } }),
      });
      await waitForZoomInView(card, 2);
      card.setPageVisible(false);
      const hiddenFrame = await waitForFrame('same-picture', isAbout(2));
      card.setPageVisible(true);
      await zoomIn(card);

      const newCard = await replaceCard(card, 'same-picture', ZOOMED.zoom);

      // The same picture, preserved again at another zoom.
      const frame = sharedPreservedFrameStore.get(
        { cameraID: 'same-picture' },
        PRESERVE_FRAME_SECONDS,
      );
      expect(frame?.url).toBe(hiddenFrame.url);
      expect(frame?.date).toEqual(hiddenFrame.date);
      await waitForRebuiltZoomer(newCard, zoomer);
    });

    it('should start a new card at the default zoom after a return to the default', async () => {
      const card = await mountWithPreservedFrames('back-to-default');
      const zoomer = await zoomIn(card);
      const newCard = await replaceCard(card, 'back-to-default', ZOOMED.zoom);
      await waitForRebuiltZoomer(newCard, zoomer);

      const newZoomer = getZoomer(newCard);
      assert(newZoomer);
      dispatchActionExecutionRequest(newZoomer, {
        actions: createPTZDigitalAction({
          absolute: { zoom: 1, pan: { x: 50, y: 50 } },
        }),
      });
      await waitForZoomInView(newCard, 1);

      await waitForDrawnDefault(await replaceCard(newCard, 'back-to-default', 1));
    });

    it('should start a new card at the default zoom once the frame expired', async () => {
      const card = await mountWithPreservedFrames('expired');
      await zoomIn(card);
      card.detach();
      await waitForFrame('expired', isAbout(ZOOMED.zoom));

      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTestFinished(() => {
        vi.useRealTimers();
      });

      await card.advanceSeconds(PRESERVE_FRAME_SECONDS);

      await waitForDrawnDefault(await mountWithPreservedFrames('expired'));
    });
  });

  it('should start a new zoomer at the default zoom when a request for the default zoom is pending', async () => {
    const container = document.createElement('div');
    container.style.width = '400px';
    container.style.height = '300px';
    appendToBody(container);

    const zoomer = document.createElement('advanced-camera-card-zoomer');

    // An empty request asks for the default zoom and pan, as a double tap does.
    zoomer.settings = {};
    zoomer.startSettings = { ...ZOOMED, isDefault: false, unzoomed: false };

    const firstReport = new Promise<unknown>((resolve) => {
      zoomer.addEventListener(
        ZOOM_CHANGE_EVENT,
        (ev) => resolve(ev instanceof CustomEvent ? ev.detail : null),
        { once: true },
      );
    });
    container.append(zoomer);

    const report = await firstReport;
    assert(isZoomSettingsObserved(report));
    expect(report.zoom).toBe(1);
    expect(new DOMMatrix(getComputedStyle(zoomer).transform).a).toBe(1);
  });
});

describe('AdvancedCameraCardZoomer fullscreen', () => {
  // Enters and leaves fullscreen. Returns the zoomer's pan at each resize the
  // browser reported, read before the browser painted the new size.
  const getPanFractionsThroughFullscreen = async (
    card: MountedCard,
    zoomer: HTMLElement,
  ): Promise<(PanFraction | null)[]> => {
    const width = zoomer.offsetWidth;
    const widths: number[] = [];
    const panFractions: (PanFraction | null)[] = [];

    // The browser calls ResizeObservers in the order they were created. The
    // zoomer's own observer already exists, so it handles each resize before
    // this one reads the pan.
    const observer = new ResizeObserver(() => {
      widths.push(zoomer.offsetWidth);
      panFractions.push(getPanFraction(zoomer));
    });
    observer.observe(zoomer);
    onTestFinished(async () => {
      observer.disconnect();
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    });

    await card.clickControl('Fullscreen');
    await card.waitForRender(
      () => widths.find((reported) => reported > width) ?? null,
      'a wider zoomer in fullscreen',
    );

    await document.exitFullscreen();
    await card.waitForRender(
      () => (widths.at(-1) === width ? true : null),
      'the zoomer back at its width',
    );

    return panFractions;
  };

  const expectPanFractions = (
    panFractions: (PanFraction | null)[],
    expected: PanFraction,
  ): void => {
    expect(panFractions.length).toBeGreaterThanOrEqual(2);
    for (const panFraction of panFractions) {
      expect(panFraction?.x).toBeCloseTo(expected.x, 2);
      expect(panFraction?.y).toBeCloseTo(expected.y, 2);
    }
  };

  it('should maintain a configured pan throughout changing to fullscreen', async () => {
    const card = await mount(
      { fit: 'cover', zoom: 2, pan: { x: 0, y: 0 } },
      OUTSIDE_MENU,
    );
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );

    // At zoom 2 the picture is twice the zoomer's size, so showing its top left
    // takes a pan of a quarter of the zoomer's width and height.
    const topLeft: PanFraction = { x: 0.25, y: 0.25 };
    await card.waitForRender(
      () =>
        Math.abs((getPanFraction(zoomer)?.x ?? 0) - topLeft.x) < 0.001 ? true : null,
      'the configured pan',
    );

    expectPanFractions(await getPanFractionsThroughFullscreen(card, zoomer), topLeft);
  });

  it("should maintain the user's pan throughout changing to fullscreen", async () => {
    const card = await mount({ fit: 'cover' }, OUTSIDE_MENU, {
      // In WebKit, the ResizeObserver this test adds to the zoomer makes the
      // browser log this error during fullscreen.
      toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR],
    });
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    await waitForZoomReport(card, 0, isZoom(1), 'zoom 1');
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    // The wheel zooms in on a point near the top left, which pans the picture.
    // A zoom on the center would leave a pan of 0, which is 0 at every size.
    const before = card.events.getEntries(ZOOM_CHANGE_EVENT).length;
    const rect = zoomer.getBoundingClientRect();
    zoomer.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        ctrlKey: true,
        deltaY: -100,
        clientX: rect.left + rect.width / 8,
        clientY: rect.top + rect.height / 8,
      }),
    );
    await waitForZoomReport(card, before, (report) => report.zoom > 1, 'a wheel zoom');

    const panFraction = getPanFraction(zoomer);
    assert(panFraction);
    expect(panFraction.x).toBeGreaterThan(0.01);
    expect(panFraction.y).toBeGreaterThan(0.01);

    expectPanFractions(
      await getPanFractionsThroughFullscreen(card, zoomer),
      panFraction,
    );
  });
});
