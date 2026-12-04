import { assert, describe, expect, it, onTestFinished } from 'vitest';

import { dispatchActionExecutionRequest } from '../../src/card-controller/actions/utils/execution-request';
import type { ZoomSettingsObserved } from '../../src/components-lib/zoom/types';
import type { MediaLayoutConfig } from '../../src/config/schema/camera/media-layout';
import type { PartialAdvancedCameraCardConfig } from '../../src/config/types';
import { createPTZDigitalAction } from '../../src/utils/action';
import { arefloatsApproximatelyEqual, isHoverableDevice } from '../../src/utils/basic';
// The built card defines the zoomer element as the card starts, before any
// media can load. These tests run the card from source, where the media
// viewer's own import of the zoomer can finish after its media has loaded.
import '../../src/components/zoomer';

import { deepQuery } from '../browser/dom';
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
      await clickThumbnail(card.card, 0);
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
    await clickThumbnail(card.card, 0);
    const zoomer = await zoomIn(card);

    await card.clickControl('Live view');
    await card.waitForSelector('advanced-camera-card-live');
    await card.clickControl('Clips gallery');
    await waitForThumbnails(card, 1);
    await clickThumbnail(card.card, 0);

    await waitForRebuiltZoomer(card, zoomer);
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
