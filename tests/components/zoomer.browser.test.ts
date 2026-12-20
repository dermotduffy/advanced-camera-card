import { assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { dispatchActionExecutionRequest } from '../../src/card-controller/actions/utils/execution-request';
import type { ZoomSettingsObserved } from '../../src/components-lib/zoom/types';
import type { AdvancedCameraCardLiveProvider } from '../../src/components/live/provider';
import type { MediaLayoutConfig } from '../../src/config/schema/camera/media-layout';
import type { PartialAdvancedCameraCardConfig } from '../../src/config/types';
import type { DataURL } from '../../src/types';
import { createCallEndAction, createPTZDigitalAction } from '../../src/utils/action';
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
  getMediaLoadedDetails,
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

describe('AdvancedCameraCardZoomer with PTZ controls', () => {
  it.each([
    ['should zoom with the wheel when the PTZ controls are buttons', 'buttons', true],
    [
      'should not zoom with the wheel when the PTZ controls are gestures',
      'gestures',
      false,
    ],
  ] as const)('%s', async (_name, type, zooms) => {
    const card = await mount(undefined, {
      cameras: [
        {
          ...createStillImageCameraConfig(),
          ptz: {
            actions_left: { action: 'perform-action', perform_action: 'script.left' },
          },
        },
      ],
      live: { controls: { ptz: { type } } },
    });
    const zoomer = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-zoomer',
    );
    await waitForZoomReport(card, 0, isZoom(1), 'zoom 1');

    const wheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -100,
    });
    zoomer.dispatchEvent(wheel);

    // Panzoom cancels the wheel events that it zooms with.
    expect(wheel.defaultPrevented).toBe(zooms);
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

  describe('should preserve the zoom and pan with the last frame', () => {
    const PRESERVE_FRAME_SECONDS = 60;

    // Every card on the page shares the preserved frames, so each test uses its
    // own camera ID.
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

    // Mounts a card and waits for its media to load, since only loaded media has a
    // frame to preserve.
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

    // Waits for the camera's preserved frame to have `zoom`. A frame can be stored
    // without the card rendering anything, so check the store repeatedly rather
    // than wait for a render.
    const waitForFrameToBeStored = async (
      cameraID: string,
      zoom: number,
    ): Promise<PreservedFrame> =>
      await vi.waitFor(() => {
        const frame = sharedPreservedFrameStore.get(
          { cameraID },
          PRESERVE_FRAME_SECONDS,
        );
        assert(frame?.zoom && isZoom(zoom)(frame.zoom));
        return frame;
      });

    // Mimics Home Assistant reconnecting: removes the card, waits for its frame to
    // be preserved with `zoom`, then mounts a new card.
    const replaceCard = async (
      card: MountedCard,
      cameraID: string,
      zoom: number,
    ): Promise<MountedCard> => {
      card.detach();
      await waitForFrameToBeStored(cameraID, zoom);
      return await mountWithPreservedFrames(cameraID);
    };

    // Waits for the card's view to have a zoom and pan for the camera that
    // `matches` accepts. The live provider preserves these with the camera's
    // frame.
    const waitForZoomInView = async (
      card: MountedCard,
      cameraID: string,
      matches: (observed: ZoomSettingsObserved) => boolean,
    ): Promise<void> => {
      await card.waitForRender(() => {
        const observed = deepQueryAll<AdvancedCameraCardLiveProvider>(
          card.card,
          'advanced-camera-card-live-provider',
        ).find((provider) => provider.targetID === cameraID)?.zoomSettingsObserved;
        return observed && matches(observed) ? true : null;
      }, `the view holding the zoom and pan of ${cameraID}`);
    };

    // Waits for the first zoom report of a new card, and checks that its zoomer
    // both reports and draws the default zoom.
    const waitForDefaultZoom = async (card: MountedCard): Promise<void> => {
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

    // Creates a blank picture for a test to store as the camera's frame. When the
    // stored picture is no longer blank, a card has replaced it with a real frame.
    const createBlankFrameURL = (): DataURL => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 100;
      const url = canvas.toDataURL();
      assert(isDataURL(url));
      return url;
    };

    // Hides every card until the returned style is removed or the test finishes.
    // A hidden zoomer has no size, so it neither applies nor reports a zoom.
    const hideCards = (): HTMLStyleElement => {
      const hide = document.createElement('style');
      hide.textContent = 'advanced-camera-card { display: none; }';
      document.head.append(hide);
      onTestFinished(() => hide.remove());
      return hide;
    };

    // Waits for the camera's preserved frame to have a picture other than
    // `previousURL`.
    const waitForNewerFrameToBeStored = async (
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

    it('should start a new card at the zoom and pan of the preserved frame', async () => {
      const card = await mountWithPreservedFrames('new-card');
      const zoomer = await zoomIn(card);

      const newCard = await replaceCard(card, 'new-card', ZOOMED.zoom);

      await waitForRebuiltZoomer(newCard, zoomer);
    });

    it('should show the preserved frame at its zoom and pan while the stream loads', async () => {
      const url = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID: 'stream-loading' },
        {
          url,
          date: new Date(),
          zoom: { ...ZOOMED, isDefault: false, unzoomed: false },
        },
      );

      // The `ha` provider's player never loads in the harness, so the preserved
      // frame stays instead.
      const card = await mount(undefined, {
        cameras: [{ ...createCameraConfig('stream-loading'), live_provider: 'ha' }],
      });

      await card.waitForRender(() => {
        const zoomer = getZoomer(card);
        return zoomer && isDrawnZoomed(zoomer) && deepQuery(zoomer, `img[src="${url}"]`)
          ? true
          : null;
      }, 'the preserved frame drawn at its zoom and pan');
    });

    it('should start a new card at the zoom and pan of a frame that is still being encoded', async () => {
      sharedPreservedFrameStore.setPendingFrame(
        { cameraID: 'encoding' },
        { date: new Date(), zoom: { ...ZOOMED, isDefault: false, unzoomed: false } },
      );

      const card = await mountWithPreservedFrames('encoding');

      await card.waitForRender(() => {
        const zoomer = getZoomer(card);
        return zoomer && isDrawnZoomed(zoomer) ? true : null;
      }, 'a zoomer drawn at the zoom and pan of the frame');
    });

    it('should keep the preserved zoom and pan when a hidden card is removed', async () => {
      const card = await mountWithPreservedFrames('hidden-card');
      const zoomer = await zoomIn(card);
      card.detach();
      const frame = await waitForFrameToBeStored('hidden-card', ZOOMED.zoom);

      // Give the preserved frame a blank picture, so that
      // `waitForNewerFrameToBeStored` can detect when the hidden card's frame
      // replaces it.
      const blankURL = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID: 'hidden-card' },
        { ...frame, url: blankURL },
      );

      const hide = hideCards();
      const hiddenCard = await mountWithPreservedFrames('hidden-card');
      expect(getZoomReports(hiddenCard, 0)).toEqual([]);

      hiddenCard.detach();
      await waitForNewerFrameToBeStored('hidden-card', blankURL);
      hide.remove();

      await waitForRebuiltZoomer(await mountWithPreservedFrames('hidden-card'), zoomer);
    });

    it('should keep the preserved zoom when a card that is not zoomable is removed', async () => {
      const blankURL = createBlankFrameURL();
      sharedPreservedFrameStore.set(
        { cameraID: 'not-zoomable' },
        {
          url: blankURL,
          date: new Date(),
          zoom: { ...ZOOMED, isDefault: false, unzoomed: false },
        },
      );
      const card = await mountWithPreservedFrames('not-zoomable', {
        live: { zoomable: false },
      });

      card.detach();

      const frame = await waitForNewerFrameToBeStored('not-zoomable', blankURL);
      expect(frame.zoom?.zoom).toBe(ZOOMED.zoom);
    });

    it('should keep the zoom of a called camera after the call ends', async () => {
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

      // Ring the doorbell, so that the card switches from the other camera to a
      // call with the doorbell's camera.
      card.setEntityState(DOORBELL_ENTITY, 'on');
      const zoomer = await card.waitForRender(() => {
        const provider = deepQueryAll<AdvancedCameraCardLiveProvider>(
          card.card,
          'advanced-camera-card-live-provider',
        ).find((candidate) => candidate.targetID === 'call');
        return provider
          ? deepQuery<HTMLElement>(provider, 'advanced-camera-card-zoomer')
          : null;
      }, 'the called camera');
      dispatchActionExecutionRequest(zoomer, {
        actions: createPTZDigitalAction({ absolute: ZOOMED, targetID: 'call' }),
      });
      await waitForZoomInView(card, 'call', isZoomed);

      dispatchActionExecutionRequest(card.card, { actions: createCallEndAction() });

      // `zoom_in` adds 0.1 to the zoom in the card's view, so it only reaches 0.1
      // more than `ZOOMED` if the view after the call still has that zoom.
      dispatchActionExecutionRequest(zoomer, {
        actions: createPTZDigitalAction({ ptzAction: 'zoom_in', targetID: 'call' }),
      });
      await waitForZoomInView(card, 'call', isZoom(ZOOMED.zoom + 0.1));

      // Only loaded media has a frame to preserve.
      await card.waitForRender(
        () =>
          getMediaLoadedDetails(card.events).some(
            ({ info, signal }) => info.targetID === 'call' && !signal.aborted,
          ) || null,
        'the loaded media of the called camera',
      );

      card.detach();

      await waitForFrameToBeStored('call', ZOOMED.zoom + 0.1);
    });

    it('should keep the zoom and pan when the card is replaced twice', async () => {
      const card = await mountWithPreservedFrames('new-cards');
      const zoomer = await zoomIn(card);

      const secondCard = await replaceCard(card, 'new-cards', ZOOMED.zoom);
      await waitForRebuiltZoomer(secondCard, zoomer);

      // Panzoom applies the starting pan of a new zoomer slightly after its zoom,
      // so the zoomer first reports a centered pan. To avoid preserving that, wait
      // for the actual pan before replacing the card.
      await waitForZoomInView(secondCard, 'new-cards', isZoomed);
      const thirdCard = await replaceCard(secondCard, 'new-cards', ZOOMED.zoom);

      await waitForRebuiltZoomer(thirdCard, zoomer);
    });

    it('should use the zoom and pan of the card rather than those of the preserved frame', async () => {
      const card = await mountWithPreservedFrames('own-zoom');
      const zoomer = await zoomIn(card);

      // Preserve a frame with another zoom, dated in the future so that the card's
      // own frame does not replace it.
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

    it('should preserve a new zoom when the picture is unchanged', async () => {
      const card = await mountWithPreservedFrames('same-picture');
      const zoomer = await zoomIn(card);
      dispatchActionExecutionRequest(zoomer, {
        actions: createPTZDigitalAction({ absolute: { zoom: 2, pan: ZOOMED.pan } }),
      });
      await waitForZoomInView(card, 'same-picture', isZoom(2));
      card.setPageVisible(false);
      const hiddenFrame = await waitForFrameToBeStored('same-picture', 2);
      card.setPageVisible(true);
      await zoomIn(card);

      const newCard = await replaceCard(card, 'same-picture', ZOOMED.zoom);

      // The preserved frame still has the picture and date from when the page was
      // hidden.
      const frame = sharedPreservedFrameStore.get(
        { cameraID: 'same-picture' },
        PRESERVE_FRAME_SECONDS,
      );
      expect(frame?.url).toBe(hiddenFrame.url);
      expect(frame?.date).toEqual(hiddenFrame.date);
      await waitForRebuiltZoomer(newCard, zoomer);
    });

    it('should start a new card at the default zoom after the user zooms out', async () => {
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
      await waitForZoomInView(newCard, 'back-to-default', isZoom(1));

      await waitForDefaultZoom(await replaceCard(newCard, 'back-to-default', 1));
    });

    it('should start a new card at the default zoom once the preserved frame expires', async () => {
      const card = await mountWithPreservedFrames('expired');
      await zoomIn(card);
      card.detach();
      await waitForFrameToBeStored('expired', ZOOMED.zoom);

      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTestFinished(() => {
        vi.useRealTimers();
      });

      await card.advanceSeconds(PRESERVE_FRAME_SECONDS);

      await waitForDefaultZoom(await mountWithPreservedFrames('expired'));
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
