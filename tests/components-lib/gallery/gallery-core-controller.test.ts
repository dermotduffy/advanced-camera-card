import type { LitElement } from 'lit';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

import {
  GalleryCoreController,
  type GalleryColumnCountRoundMethod,
} from '../../../src/components-lib/gallery/gallery-core-controller';
import type { GalleryExtendEvent } from '../../../src/components/gallery/types';
import { scrollIntoView } from '../../../src/utils/scroll';
import { sleep } from '../../../src/utils/sleep';
import {
  callIntersectionHandler,
  callResizeHandler,
  createLitElement,
  createSlot,
  createSlotHost,
  createTouch,
  createTouchEvent,
  flushPromises,
  IntersectionObserverMock,
  ResizeObserverMock,
} from '../../test-utils';
import { setLayoutSize } from '../test-utils';

vi.mock('../../../src/utils/sleep');
vi.mock('../../../src/utils/scroll');

// @vitest-environment jsdom
describe('GalleryCoreController', () => {
  const createController = (options?: {
    host?: LitElement;
    getSlot?: () => HTMLSlotElement | null;
    getSentinelBottom?: () => HTMLElement | null;
    getSpacer?: () => HTMLElement | null;
    showLoaderTopCallback?: (show: boolean) => void;
    showLoaderBottomCallback?: (show: boolean) => void;
  }) => {
    return new GalleryCoreController(
      options?.host ?? createLitElement(),
      options?.getSlot ?? (() => null),
      options?.getSentinelBottom ?? (() => null),
      options?.getSpacer ?? (() => null),
      options?.showLoaderTopCallback ?? (() => null),
      options?.showLoaderBottomCallback ?? (() => null),
    );
  };

  beforeAll(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('should add controller', () => {
    const host = createLitElement();
    const controller = createController({ host });
    expect(controller).toBeInstanceOf(GalleryCoreController);
    expect(host.addController).toHaveBeenCalledWith(controller);
  });

  it('should remove controller', () => {
    const host = createLitElement();
    const controller = createController({ host });
    expect(controller).toBeInstanceOf(GalleryCoreController);
    controller.removeController();
    expect(host.removeController).toHaveBeenCalledWith(controller);
  });

  describe('should observe sentintel when host updated', () => {
    it('should disconnect and observe sentinel when valid sentinel exists', () => {
      const sentinel = document.createElement('div');
      const getSentinelBottom = vi.fn(() => sentinel);
      const host = createLitElement();

      const controller = createController({
        host,
        getSentinelBottom,
      });

      controller.hostUpdated();

      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.disconnect,
      ).toHaveBeenCalled();
      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.observe,
      ).toHaveBeenCalledWith(sentinel);
    });

    it('should disconnect when sentinel changes to null', () => {
      const sentinel = document.createElement('div');
      let currentSentinel: HTMLElement | null = sentinel;
      const getSentinelBottom = vi.fn(() => currentSentinel);
      const host = createLitElement();

      const controller = createController({
        host,
        getSentinelBottom,
      });

      // First call with a real sentinel.
      controller.hostUpdated();

      currentSentinel = null;
      controller.hostUpdated();

      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.disconnect,
      ).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.observe,
      ).toHaveBeenCalledTimes(1);
    });

    it('should skip disconnect/observe when sentinel is unchanged', () => {
      const sentinel = document.createElement('div');
      const getSentinelBottom = vi.fn(() => sentinel);
      const host = createLitElement();

      const controller = createController({
        host,
        getSentinelBottom,
      });

      controller.hostUpdated();
      controller.hostUpdated();

      // Only called once despite two hostUpdated() calls.
      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.disconnect,
      ).toHaveBeenCalledTimes(1);
      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.observe,
      ).toHaveBeenCalledTimes(1);
    });

    it('should not observe when sentinel is null from the start', () => {
      const getSentinelBottom = vi.fn(() => null);
      const host = createLitElement();

      const controller = createController({
        host,
        getSentinelBottom,
      });

      controller.hostUpdated();

      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.disconnect,
      ).not.toHaveBeenCalled();
      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.observe,
      ).not.toHaveBeenCalled();
    });
  });

  it('should attach listeners on connect', () => {
    const host = createLitElement();
    host.addEventListener = vi.fn();
    const controller = createController({ host });

    controller.hostConnected();

    expect(vi.mocked(ResizeObserver).mock.results[0].value.observe).toHaveBeenCalledWith(
      host,
    );
    expect(host.addEventListener).toHaveBeenCalledWith('scroll', expect.anything(), {
      passive: true,
    });
    expect(host.addEventListener).toHaveBeenCalledWith('wheel', expect.anything(), {
      passive: true,
    });
    expect(host.addEventListener).toHaveBeenCalledWith('touchstart', expect.anything(), {
      passive: true,
    });
    expect(host.addEventListener).toHaveBeenCalledWith('touchend', expect.anything());
    expect(host.requestUpdate).toHaveBeenCalled();
  });

  it('should detach listeners on disconnect', () => {
    const host = createLitElement();
    host.removeEventListener = vi.fn();
    const controller = createController({ host });

    controller.hostDisconnected();

    expect(
      vi.mocked(ResizeObserver).mock.results[0].value.disconnect,
    ).toHaveBeenCalled();
    expect(
      vi.mocked(IntersectionObserver).mock.results[0].value.disconnect,
    ).toHaveBeenCalled();
    expect(host.removeEventListener).toHaveBeenCalledWith('scroll', expect.anything());
    expect(host.removeEventListener).toHaveBeenCalledWith('wheel', expect.anything());
    expect(host.removeEventListener).toHaveBeenCalledWith(
      'touchstart',
      expect.anything(),
    );
    expect(host.removeEventListener).toHaveBeenCalledWith('touchend', expect.anything());
  });

  it('should restore the scroll position when the host is reconnected', () => {
    const host = createLitElement();
    const controller = createController({ host });
    controller.hostConnected();
    expect(host.scrollTop).toBe(0);

    host.scrollTop = 100;
    host.dispatchEvent(new Event('scroll'));
    controller.hostDisconnected();

    // Clear the scroll position (as a browser does) when an element is removed
    // from the DOM.
    host.scrollTop = 0;

    controller.hostConnected();
    expect(host.scrollTop).toBe(100);
  });

  describe('should set the number of columns', () => {
    it('should update columns based on columnWidth and host width', () => {
      const host = createLitElement();
      Object.defineProperty(host, 'clientWidth', { value: 492 });

      const controller = createController({ host });

      controller.setOptions({ columnWidth: 250 });

      expect(host.style.getPropertyValue('--advanced-camera-card-gallery-columns')).toBe(
        '1',
      );
    });

    it('should calculate at least 1 column', () => {
      const host = createLitElement();
      Object.defineProperty(host, 'clientWidth', { value: 100 });

      const controller = createController({ host });

      controller.setOptions({ columnWidth: 200 });

      expect(host.style.getPropertyValue('--advanced-camera-card-gallery-columns')).toBe(
        '1',
      );
    });

    describe('should respect column count round method', () => {
      it.each([
        ['ceil' as const, 2],
        ['floor' as const, 1],
      ])(
        '%s',
        async (
          columnCountRoundMethod: GalleryColumnCountRoundMethod,
          expectedColumns: number,
        ) => {
          const host = createLitElement();
          Object.defineProperty(host, 'clientWidth', { value: 100 });

          const controller = createController({ host });

          controller.setOptions({ columnWidth: 51, columnCountRoundMethod });

          expect(
            host.style.getPropertyValue('--advanced-camera-card-gallery-columns'),
          ).toBe(String(expectedColumns));
        },
      );
    });

    it('should not update columns when columnWidth is not set', () => {
      const host = createLitElement();
      Object.defineProperty(host, 'clientWidth', { value: 500 });

      const controller = createController({ host });

      controller.setOptions({});

      expect(host.style.getPropertyValue('--advanced-camera-card-gallery-columns')).toBe(
        '',
      );
    });

    it('should update columns on resize', () => {
      const host = createLitElement();
      const controller = createController({ host });
      controller.setOptions({ columnWidth: 250 });

      const width = 1000;
      Object.defineProperty(host, 'clientWidth', { value: width });
      callResizeHandler([{ target: host, width, height: 200 }]);

      expect(host.style.getPropertyValue('--advanced-camera-card-gallery-columns')).toBe(
        '4',
      );
    });
  });

  describe('should keep items in their original columns as newer items load above them', () => {
    const createItems = (count: number): HTMLElement[] =>
      Array.from({ length: count }, () => document.createElement('div'));

    // A gallery 5 columns wide, holding two items.
    const createColumnHost = (): {
      host: LitElement;
      spacer: HTMLElement;
      controller: GalleryCoreController;
    } => {
      const slot = createSlot();
      const host = createSlotHost({ slot, children: createItems(2) });
      Object.defineProperty(host, 'clientWidth', { value: 500, configurable: true });
      const spacer = document.createElement('div');

      const controller = createController({
        host,
        getSlot: () => slot,
        getSpacer: () => spacer,
      });
      controller.setOptions({ columnWidth: 100 });
      controller.updateContents();
      return { host, spacer, controller };
    };

    it('should span the spacer over the empty cells when newer items fill part of a row', () => {
      const { host, spacer, controller } = createColumnHost();

      host.prepend(...createItems(3));
      controller.updateContents();

      expect(spacer.hidden).toBe(false);
      expect(spacer.style.gridColumn).toBe('span 2');
    });

    it('should hide the spacer when newer items fill whole rows', () => {
      const { host, spacer, controller } = createColumnHost();

      host.prepend(...createItems(3));
      controller.updateContents();
      host.prepend(...createItems(2));
      controller.updateContents();

      expect(spacer.hidden).toBe(true);
    });

    it('should resize the spacer when the number of columns changes', () => {
      const { host, spacer, controller } = createColumnHost();

      host.prepend(...createItems(3));
      controller.updateContents();
      Object.defineProperty(host, 'clientWidth', { value: 400 });
      callResizeHandler([{ target: host, width: 400, height: 200 }]);

      expect(spacer.style.gridColumn).toBe('span 1');
    });

    it('should keep the new first item in the first column once the old one is removed', () => {
      const { host, spacer, controller } = createColumnHost();

      host.replaceChildren(...createItems(2));
      controller.updateContents();
      expect(spacer.hidden).toBe(true);

      host.prepend(...createItems(1));
      controller.updateContents();
      expect(spacer.style.gridColumn).toBe('span 4');
    });
  });

  describe('should extend gallery', () => {
    describe('should extend gallery up', () => {
      describe('should extend gallery up with wheel events', () => {
        it('should extend up with wheel event upwards', async () => {
          const host = createLitElement();
          host.scrollTop = 0;
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();

          const extendUpCallback = vi
            .fn()
            .mockImplementation((ev: CustomEvent<GalleryExtendEvent>) => {
              expect(showLoaderTop).toHaveBeenLastCalledWith(true);

              ev.detail.resolve();
            });
          host.addEventListener(
            'advanced-camera-card:gallery:extend:up',
            extendUpCallback,
          );

          host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));

          await flushPromises();
          expect(showLoaderTop).toHaveBeenLastCalledWith(false);
        });

        it('should not extend up with wheel event when not at top of component', async () => {
          const host = createLitElement();
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();
          host.scrollTop = 100;

          host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));

          expect(showLoaderTop).not.toHaveBeenCalled();
        });

        it('should not extend up with wheel event downwards', async () => {
          const host = createLitElement();
          host.scrollTop = 0;
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();

          host.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));

          expect(showLoaderTop).not.toHaveBeenCalled();
        });
      });

      describe('should extend gallery up with touch events', () => {
        it('should extend up with touch event upwards', async () => {
          const host = createLitElement();
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();

          const extendUpCallback = vi
            .fn()
            .mockImplementation((ev: CustomEvent<GalleryExtendEvent>) => {
              expect(showLoaderTop).toHaveBeenLastCalledWith(true);

              ev.detail.resolve();
            });

          host.addEventListener(
            'advanced-camera-card:gallery:extend:up',
            extendUpCallback,
          );

          host.dispatchEvent(
            createTouchEvent('touchstart', { touches: [createTouch({ screenY: 0 })] }),
          );
          host.dispatchEvent(
            createTouchEvent('touchend', {
              changedTouches: [createTouch({ screenY: 100 })],
            }),
          );

          await flushPromises();
          expect(showLoaderTop).toHaveBeenLastCalledWith(false);
        });

        it('should not extend up with multiple touches', async () => {
          const host = createLitElement();
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();

          host.dispatchEvent(
            createTouchEvent('touchstart', {
              touches: [createTouch({ screenY: 0 }), createTouch({ screenY: 0 })],
            }),
          );
          host.dispatchEvent(
            createTouchEvent('touchend', {
              changedTouches: [createTouch({ screenY: 100 })],
            }),
          );

          await flushPromises();
          expect(showLoaderTop).not.toHaveBeenCalled();
        });

        it('should not extend up with touch when when not at top of component', async () => {
          const host = createLitElement();
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();
          host.scrollTop = 100;

          host.dispatchEvent(
            createTouchEvent('touchstart', {
              touches: [createTouch({ screenY: 0 }), createTouch({ screenY: 0 })],
            }),
          );
          host.dispatchEvent(
            createTouchEvent('touchend', {
              changedTouches: [createTouch({ screenY: 100 })],
            }),
          );

          await flushPromises();
          expect(showLoaderTop).not.toHaveBeenCalled();
        });

        it('should not extend up with touch when touches moved downwards', async () => {
          const host = createLitElement();
          const showLoaderTop = vi.fn();
          const controller = createController({
            host,
            showLoaderTopCallback: showLoaderTop,
          });

          controller.setOptions({ extendUp: true });
          controller.hostConnected();

          host.dispatchEvent(
            createTouchEvent('touchstart', {
              touches: [createTouch({ screenY: 100 })],
            }),
          );
          host.dispatchEvent(
            createTouchEvent('touchend', {
              changedTouches: [createTouch({ screenY: 0 })],
            }),
          );

          await flushPromises();
          expect(showLoaderTop).not.toHaveBeenCalled();
        });
      });

      it('should not extend when extending up is disabled', async () => {
        const host = createLitElement();
        const showLoaderTop = vi.fn();
        const controller = createController({
          host,
          showLoaderTopCallback: showLoaderTop,
        });

        controller.setOptions({ extendUp: false });
        controller.hostConnected();

        host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));

        expect(showLoaderTop).not.toHaveBeenCalled();
      });

      it('should pause after an extension up that finishes quickly', async () => {
        const host = createLitElement();
        host.scrollTop = 0;
        const controller = createController({ host });

        controller.setOptions({ extendUp: true });
        controller.hostConnected();

        host.addEventListener('advanced-camera-card:gallery:extend:up', (ev: Event) =>
          (ev as CustomEvent<GalleryExtendEvent>).detail.resolve(),
        );

        host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));

        await flushPromises();
        expect(sleep).toHaveBeenCalled();
      });

      it('should not start a second extension up while one is in flight', async () => {
        vi.useFakeTimers();

        const host = createLitElement();
        host.scrollTop = 0;
        const controller = createController({ host });

        controller.setOptions({ extendUp: true });
        controller.hostConnected();

        const extendUpCallback = vi.fn();
        host.addEventListener(
          'advanced-camera-card:gallery:extend:up',
          extendUpCallback,
        );

        host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));

        // Wait out the throttle on upward gestures, so that only the extension
        // in flight can stop the second gesture.
        vi.advanceTimersByTime(10000);
        host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
        await flushPromises();

        expect(extendUpCallback).toHaveBeenCalledTimes(1);

        vi.useRealTimers();
      });

      it('should not artifically sleep if extend up call takes too long', async () => {
        vi.useFakeTimers();

        const host = createLitElement();
        host.scrollTop = 0;
        const showLoaderTop = vi.fn();
        const controller = createController({
          host,
          showLoaderTopCallback: showLoaderTop,
        });

        controller.setOptions({ extendUp: true });
        controller.hostConnected();

        const extendUpCallback = vi
          .fn()
          .mockImplementation((ev: CustomEvent<GalleryExtendEvent>) => {
            vi.advanceTimersByTime(10000);
            ev.detail.resolve();
          });

        host.addEventListener(
          'advanced-camera-card:gallery:extend:up',
          extendUpCallback,
        );

        host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));

        await flushPromises();
        expect(sleep).not.toHaveBeenCalled();
      });

      describe('should keep the first item in place while newer items load', () => {
        // A gallery whose first item sits `top` pixels into the gallery's
        // contents, wherever the gallery is scrolled.
        const createAnchorHost = (): {
          host: LitElement;
          slot: HTMLSlotElement;
          first: HTMLElement;
          setTop: (top: number) => void;
        } => {
          const first = document.createElement('div');
          const slot = createSlot();
          const host = createSlotHost({
            slot,
            children: [first, document.createElement('div')],
          });
          document.body.append(host);
          host.scrollTop = 0;

          // The first item starts below a progress indicator 10 pixels tall.
          let top = 10;

          // jsdom does no layout, so the first item reports where it would be:
          // `top` pixels into the contents (moved by `setTop`), less how far the
          // gallery has scrolled.
          first.getBoundingClientRect = vi
            .fn()
            .mockImplementation(() => ({ top: top - host.scrollTop }));
          return { host, slot, first, setTop: (value) => (top = value) };
        };

        const extendUp = async (
          host: LitElement,
          controller: GalleryCoreController,
          whileExtending: () => void,
        ): Promise<void> => {
          controller.setOptions({ extendUp: true });
          controller.hostConnected();

          host.addEventListener(
            'advanced-camera-card:gallery:extend:up',
            (ev: Event) => {
              whileExtending();
              (ev as CustomEvent<GalleryExtendEvent>).detail.resolve();
            },
          );

          host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
          await flushPromises();
        };

        it('should scroll by the height of the items added above it', async () => {
          const frames: FrameRequestCallback[] = [];
          const requestAnimationFrame = vi
            .spyOn(window, 'requestAnimationFrame')
            .mockImplementation((callback) => frames.push(callback));
          onTestFinished(() => requestAnimationFrame.mockRestore());

          const { host, slot, setTop } = createAnchorHost();
          const controller = createController({ host, getSlot: () => slot });

          let scrollTop: number | null = null;
          await extendUp(host, controller, () => {
            // The added items change height when they draw (moving the first item
            // from 1000 pixels to 210), so the controller must measure them in
            // the next frame.
            setTop(1000);
            controller.updateContents();
            setTop(210);

            frames.forEach((callback) => callback(0));
            scrollTop = host.scrollTop;
          });

          expect(scrollTop).toBe(200);
          expect(host.scrollTop).toBe(200);
        });

        it('should scroll back by the height of the progress indicator once it is hidden', async () => {
          const { host, slot, setTop } = createAnchorHost();
          const controller = createController({
            host,
            getSlot: () => slot,
            showLoaderTopCallback: (show) => {
              if (!show) {
                setTop(200);
              }
            },
          });

          await extendUp(host, controller, () => {
            setTop(210);
            controller.updateContents();
          });

          expect(host.scrollTop).toBe(190);
        });

        it('should not scroll once the first item is removed', async () => {
          const { host, slot, first, setTop } = createAnchorHost();
          const controller = createController({ host, getSlot: () => slot });

          await extendUp(host, controller, () => {
            setTop(210);
            first.remove();
            controller.updateContents();
          });

          expect(host.scrollTop).toBe(0);
        });

        it('should not scroll without items', async () => {
          const slot = createSlot();
          const host = createSlotHost({ slot });
          host.scrollTop = 0;
          const controller = createController({ host, getSlot: () => slot });

          await extendUp(host, controller, () => controller.updateContents());

          expect(host.scrollTop).toBe(0);
        });

        it('should not scroll without a slot', async () => {
          const host = createLitElement();
          host.scrollTop = 0;
          const controller = createController({ host });

          await extendUp(host, controller, () => controller.updateContents());

          expect(host.scrollTop).toBe(0);
        });
      });
    });

    describe('should extend gallery down', () => {
      it('should extend down when the sentinel comes into view', async () => {
        const host = createLitElement();
        const showLoaderBottom = vi.fn();
        const controller = createController({
          host,
          showLoaderBottomCallback: showLoaderBottom,
        });

        controller.setOptions({ extendDown: true });
        controller.hostConnected();

        const extendDownCallback = vi
          .fn()
          .mockImplementation((ev: CustomEvent<GalleryExtendEvent>) => {
            expect(showLoaderBottom).toHaveBeenLastCalledWith(true);

            ev.detail.resolve();
          });
        host.addEventListener(
          'advanced-camera-card:gallery:extend:down',
          extendDownCallback,
        );

        await callIntersectionHandler(true);

        expect(extendDownCallback).toHaveBeenCalledTimes(1);
        expect(showLoaderBottom).toHaveBeenLastCalledWith(false);
      });

      it('should not pause after an extension down', async () => {
        const host = createLitElement();
        const controller = createController({ host });

        controller.setOptions({ extendDown: true });
        controller.hostConnected();

        host.addEventListener('advanced-camera-card:gallery:extend:down', (ev: Event) =>
          (ev as CustomEvent<GalleryExtendEvent>).detail.resolve(),
        );

        await callIntersectionHandler(true);

        expect(sleep).not.toHaveBeenCalled();
      });

      it('should not start a second extension down while one is in flight', async () => {
        const host = createLitElement();
        const controller = createController({ host });

        controller.setOptions({ extendDown: true });
        controller.hostConnected();

        const events: CustomEvent<GalleryExtendEvent>[] = [];
        host.addEventListener('advanced-camera-card:gallery:extend:down', (ev: Event) =>
          events.push(ev as CustomEvent<GalleryExtendEvent>),
        );

        const firstExtension = callIntersectionHandler(true);
        await callIntersectionHandler(true);

        expect(events).toHaveLength(1);

        // Once the extension in flight finishes, the sentinel coming into view
        // extends again.
        events[0].detail.resolve();
        await firstExtension;

        const secondExtension = callIntersectionHandler(true);
        expect(events).toHaveLength(2);

        events[1].detail.resolve();
        await secondExtension;
      });

      it('should not extend down when the sentinel is not in view', async () => {
        const host = createLitElement();
        const showLoaderBottom = vi.fn();
        const controller = createController({
          host,
          showLoaderBottomCallback: showLoaderBottom,
        });

        controller.setOptions({ extendDown: true });
        controller.hostConnected();

        await callIntersectionHandler(false);

        expect(showLoaderBottom).not.toHaveBeenCalled();
      });

      it('should not extend when extending down is disabled', async () => {
        const host = createLitElement();
        const showLoaderBottom = vi.fn();
        const controller = createController({
          host,
          showLoaderBottomCallback: showLoaderBottom,
        });

        controller.setOptions({ extendDown: false });
        controller.hostConnected();

        await callIntersectionHandler(true);

        expect(showLoaderBottom).not.toHaveBeenCalled();
      });

      it('should not extend down without options', async () => {
        const host = createLitElement();
        const showLoaderBottom = vi.fn();
        const controller = createController({
          host,
          showLoaderBottomCallback: showLoaderBottom,
        });
        controller.hostConnected();

        await callIntersectionHandler(true);

        expect(showLoaderBottom).not.toHaveBeenCalled();
      });
    });
  });

  describe('should handle content change', () => {
    describe('should scroll the scroll target into view', () => {
      const createScrollHost = (
        scrollTarget: HTMLElement,
        options: { thumbnailHeight: number; galleryHeight: number },
      ): { host: LitElement; slot: HTMLSlotElement } => {
        setLayoutSize(scrollTarget, { height: options.thumbnailHeight });

        const slot = createSlot();
        const host = createSlotHost({
          slot,
          children: [
            document.createElement('div'),
            document.createElement('div'),
            scrollTarget,
          ],
        });
        Object.defineProperty(host, 'clientHeight', { value: options.galleryHeight });

        return { host, slot };
      };

      it('should scroll to the center of the scroll target on first load', async () => {
        const scrollTarget = document.createElement('div');
        scrollTarget.setAttribute('data-scroll-target', '');

        const { host, slot } = createScrollHost(scrollTarget, {
          thumbnailHeight: 100,
          galleryHeight: 235,
        });

        const controller = createController({
          host,
          getSlot: () => slot,
        });
        controller.updateContents();

        expect(scrollIntoView).toHaveBeenCalledWith(scrollTarget, {
          boundary: host,
          block: 'center',
        });
      });

      it('should scroll to the top of the scroll target when it is taller than the gallery', async () => {
        const scrollTarget = document.createElement('div');
        scrollTarget.setAttribute('data-scroll-target', '');

        const { host, slot } = createScrollHost(scrollTarget, {
          thumbnailHeight: 248,
          galleryHeight: 235,
        });

        const controller = createController({
          host,
          getSlot: () => slot,
        });
        controller.updateContents();

        expect(scrollIntoView).toHaveBeenCalledWith(scrollTarget, {
          boundary: host,
          block: 'start',
        });
      });

      it('should do nothing on subsequent contents changes', async () => {
        const scrollTarget = document.createElement('div');
        scrollTarget.setAttribute('data-scroll-target', '');

        const slot = createSlot();
        const host = createSlotHost({
          slot,
          children: [
            document.createElement('div'),
            document.createElement('div'),
            scrollTarget,
          ],
        });

        const controller = createController({
          host,
          getSlot: () => slot,
        });
        controller.updateContents();
        controller.updateContents();
        controller.updateContents();

        expect(scrollIntoView).toHaveBeenCalledTimes(1);
      });

      it('should do nothing without a scroll target, even with a selected element', async () => {
        const selectedChild = document.createElement('div');
        selectedChild.setAttribute('selected', '');

        const slot = createSlot();
        const host = createSlotHost({
          slot,
          children: [
            document.createElement('div'),
            document.createElement('div'),
            selectedChild,
          ],
        });

        const controller = createController({
          host,
          getSlot: () => slot,
        });
        controller.updateContents();

        expect(scrollIntoView).not.toHaveBeenCalled();
      });
    });

    it('should observe the bottom sentinel afresh when the contents change', async () => {
      const slot = createSlot();
      const host = createSlotHost({
        slot,
      });
      const sentinel = document.createElement('div');

      const controller = createController({
        host,
        getSlot: () => slot,
        getSentinelBottom: () => sentinel,
      });

      controller.updateContents();

      const observer = vi.mocked(IntersectionObserver).mock.results[0].value;
      expect(observer.unobserve).toHaveBeenCalledWith(sentinel);
      expect(observer.observe).toHaveBeenCalledWith(sentinel);
      expect(observer.unobserve.mock.invocationCallOrder[0]).toBeLessThan(
        observer.observe.mock.invocationCallOrder[0],
      );
    });

    it('should not observe without a bottom sentinel when the contents change', async () => {
      const slot = createSlot();
      const host = createSlotHost({
        slot,
      });

      const controller = createController({
        host,
        getSlot: () => slot,
      });

      controller.updateContents();

      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.observe,
      ).not.toHaveBeenCalled();
    });

    it('should do nothing without slot', async () => {
      const slot = createSlot();
      const host = createSlotHost({
        slot,
      });
      const sentinel = document.createElement('div');

      const controller = createController({
        host,
        getSentinelBottom: () => sentinel,
      });

      controller.updateContents();

      expect(
        vi.mocked(IntersectionObserver).mock.results[0].value.observe,
      ).not.toHaveBeenCalled();
      expect(scrollIntoView).not.toHaveBeenCalled();
    });
  });
});
