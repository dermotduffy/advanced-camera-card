import { describe, expect, it, onTestFinished } from 'vitest';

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
