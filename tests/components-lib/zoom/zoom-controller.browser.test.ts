import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ZoomSettingsObserved } from '../../../src/components-lib/zoom/types';
import { ZoomController } from '../../../src/components-lib/zoom/zoom-controller';
import { waitForFrame } from '../../browser/dom';
import { flushPromises } from '../../browser/test-utils';
import { appendToBody } from '../../test-utils';

const PANZOOM_CHANGE_EVENT = 'panzoomchange';

// The scale the browser draws the element at, part way through a transition
// included.
const getDrawnScale = (element: HTMLElement): number => {
  const transform = getComputedStyle(element).transform;
  return transform === 'none' ? 1 : new DOMMatrix(transform).a;
};

const createElement = (width: number, height: number): HTMLElement => {
  const element = document.createElement('div');
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  return appendToBody(element);
};

const activate = (controller: ZoomController): void => {
  controller.activate();
  onTestFinished(() => controller.deactivate());
};

// Resizes the element, and reads its transform in the frame that reports the
// resize: after the controller's own observer, which was created first, and
// before the browser paints the new size.
const resizeAndGetTransform = async (
  element: HTMLElement,
  width: number,
  height: number,
): Promise<string> =>
  await new Promise<string>((resolve) => {
    const observer = new ResizeObserver(() => {
      if (element.offsetWidth === width && element.offsetHeight === height) {
        observer.disconnect();
        resolve(element.style.transform);
      }
    });
    observer.observe(element);
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
  });

// The top left of a picture at twice its size: the pan is a quarter of each
// side, in the element's unscaled pixels.
const TOP_LEFT_AT_TWICE_SIZE = { zoom: 2, pan: { x: 0, y: 0 } };

const recordReports = (element: HTMLElement): ZoomSettingsObserved[] => {
  const reports: ZoomSettingsObserved[] = [];
  element.addEventListener('advanced-camera-card:zoom:change', (ev) => {
    reports.push((ev as CustomEvent<ZoomSettingsObserved>).detail);
  });
  return reports;
};

// The controller passes on at most one report each 50 ms. Waiting past that
// makes it pass on the next report at once.
const waitForThrottleToEnd = async (): Promise<void> =>
  await new Promise((resolve) => setTimeout(resolve, 100));

describe('ZoomController', () => {
  it('should apply a configured pan for a new size in the frame of the resize', async () => {
    const element = createElement(400, 300);
    const controller = new ZoomController(element, { config: TOP_LEFT_AT_TWICE_SIZE });
    activate(controller);
    await expect
      .poll(() => element.style.transform)
      .toBe('scale(2) translate(100px, 75px)');

    expect(await resizeAndGetTransform(element, 800, 600)).toBe(
      'scale(2) translate(200px, 150px)',
    );

    // A second resize right after the first one is not delayed.
    expect(await resizeAndGetTransform(element, 400, 300)).toBe(
      'scale(2) translate(100px, 75px)',
    );
  });

  it('should report only the configured pan after a resize while zoomed', async () => {
    const element = createElement(500, 250);
    const settings = { zoom: 3, pan: { x: 20, y: 20 } };
    const controller = new ZoomController(element, { config: settings });

    const reports = recordReports(element);
    activate(controller);
    await expect.poll(() => reports.at(-1)?.pan).toEqual(settings.pan);

    await waitForThrottleToEnd();
    reports.length = 0;

    // A clip's metadata gives its picture a new shape like this: the element
    // grows while the scale stays the same.
    element.style.height = '375px';
    await expect.poll(() => reports.length).toBeGreaterThan(0);

    // A viewer left before the next report would keep the first one.
    expect(reports[0]).toMatchObject(settings);
  });

  it('should apply a configured zoom close to the current one', async () => {
    const element = createElement(500, 250);
    const controller = new ZoomController(element, { config: { zoom: 2 } });
    activate(controller);
    await expect.poll(() => getDrawnScale(element)).toBeCloseTo(2);

    controller.setSettings({ zoom: 2.2 });
    await expect.poll(() => getDrawnScale(element)).toBeCloseTo(2.2);
  });

  it('should report only the new pan for a zoom within the precision of the current one', async () => {
    const element = createElement(500, 250);
    const controller = new ZoomController(element, { config: { zoom: 3.00001 } });

    const reports = recordReports(element);
    activate(controller);
    await expect.poll(() => reports.at(-1)?.zoom).toBe(3.00001);

    await waitForThrottleToEnd();
    reports.length = 0;

    // The zoom counts as unchanged, so only the pan is applied.
    controller.setSettings({ zoom: 3, pan: { x: 20, y: 20 } });
    await expect.poll(() => reports.length).toBeGreaterThan(0);

    expect(reports[0].pan.x).toBeCloseTo(20);
    expect(reports[0].pan.y).toBeCloseTo(20);
  });

  it('should apply a configured zoom and pan in the frame an element gets a size', async () => {
    const element = createElement(0, 0);
    const controller = new ZoomController(element, { config: TOP_LEFT_AT_TWICE_SIZE });
    activate(controller);

    expect(await resizeAndGetTransform(element, 400, 300)).toBe(
      'scale(2) translate(100px, 75px)',
    );
  });

  it('should apply a configured pan for a resize that comes right after activation', async () => {
    const element = createElement(400, 300);
    const controller = new ZoomController(element, { config: TOP_LEFT_AT_TWICE_SIZE });

    // Activating inside an animation frame and resizing at once makes the
    // browser report the resize before Panzoom's timer applies its start pan,
    // which is the pan for 400x300. That late start pan must not replace the
    // pan for 800x600.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        activate(controller);
        element.style.width = '800px';
        element.style.height = '600px';
        resolve();
      });
    });

    // Panzoom set its timer during activation, so the timer `flushPromises`
    // waits on runs after it, and Panzoom writes what its timer panned on the
    // frame after that.
    await flushPromises();
    await waitForFrame();
    expect(element.style.transform).toBe('scale(2) translate(200px, 150px)');
  });

  describe('when Panzoom applies its start pan late', () => {
    // Panzoom applies its start pan from a timer, which a busy browser can run
    // several animation frames late. Faking `setTimeout` holds that timer until
    // the test runs it.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const applyStartPan = async (): Promise<void> => {
      vi.runOnlyPendingTimers();

      // Panzoom writes a pan on the next animation frame.
      await waitForFrame();
    };

    it('should keep the pan of new settings', async () => {
      const element = createElement(400, 300);
      const controller = new ZoomController(element);
      activate(controller);
      await waitForFrame();

      // The controller zooms on the first frame and pans on the second.
      controller.setSettings(TOP_LEFT_AT_TWICE_SIZE);
      await waitForFrame();
      await waitForFrame();
      expect(element.style.transform).toBe('scale(2) translate(100px, 75px)');

      await applyStartPan();
      expect(element.style.transform).toBe('scale(2) translate(100px, 75px)');
    });

    it('should keep the pan of a wheel zoom', async () => {
      const element = createElement(400, 300);
      activate(new ZoomController(element));

      // The browser reports the element's first size after the first frame's
      // callbacks, so the wheel zoom waits for the second frame.
      await waitForFrame();
      await waitForFrame();

      // Zooming in on a point away from the center also pans.
      const { left, top } = element.getBoundingClientRect();
      element.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          ctrlKey: true,
          deltaY: -100,
          clientX: left + 50,
          clientY: top + 50,
        }),
      );
      await waitForFrame();
      const transform = element.style.transform;
      const { e: panX, f: panY } = new DOMMatrix(transform);
      expect(panX).toBeGreaterThan(1);
      expect(panY).toBeGreaterThan(1);

      await applyStartPan();
      expect(element.style.transform).toBe(transform);
    });
  });

  it('should not animate a configured zoom applied right after a wheel zoom', async () => {
    const element = createElement(400, 300);

    const controller = new ZoomController(element);
    activate(controller);

    // Panzoom writes its start zoom on the first animation frame after it is
    // created. The test waits for that frame so the wheel zoom below is not
    // written in the same frame.
    await waitForFrame();

    const wheel = new WheelEvent('wheel', {
      bubbles: true,
      ctrlKey: true,
      deltaY: -100,
      clientX: 200,
      clientY: 150,
    });

    // The configuration arrives in the same task as Panzoom's report of the
    // wheel zoom.
    const wheelScale = await new Promise<number>((resolve) => {
      const onReport = (ev: Event): void => {
        if (ev instanceof CustomEvent && ev.detail.originalEvent === wheel) {
          element.removeEventListener(PANZOOM_CHANGE_EVENT, onReport);
          controller.setSettings({ zoom: 3, pan: { x: 0, y: 0 } });
          resolve(new DOMMatrix(element.style.transform).a);
        }
      };
      element.addEventListener(PANZOOM_CHANGE_EVENT, onReport);
      element.dispatchEvent(wheel);
    });

    const drawnScales: number[] = [];
    for (let frame = 0; frame < 10; frame++) {
      await waitForFrame();
      drawnScales.push(getDrawnScale(element));
    }

    expect(wheelScale).toBeGreaterThan(1);

    // An animated zoom would be drawn at scales between the wheel zoom's and
    // the configured zoom's.
    expect(
      drawnScales.filter((scale) => scale > wheelScale + 0.01 && scale < 3 - 0.01),
    ).toEqual([]);
    expect(drawnScales.at(-1)).toBeCloseTo(3);
  });
});
