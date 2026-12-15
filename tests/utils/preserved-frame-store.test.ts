import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ZoomSettingsObserved } from '../../src/components-lib/zoom/types';
import {
  PreservedFrameStore,
  sharedPreservedFrameStore,
} from '../../src/utils/preserved-frame-store';
import { createPreservedFrame } from './test-utils';

const date = new Date('2026-11-17T12:00:00');

const ZOOM: ZoomSettingsObserved = {
  zoom: 3,
  pan: { x: 20, y: 30 },
  isDefault: false,
  unzoomed: false,
};
const OTHER_ZOOM: ZoomSettingsObserved = {
  zoom: 2,
  pan: { x: 50, y: 50 },
  isDefault: false,
  unzoomed: false,
};

describe('PreservedFrameStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(date);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return no frame for a camera that has none', () => {
    const store = new PreservedFrameStore();

    expect(store.get({ cameraID: 'camera-1' }, 60)).toBeNull();
  });

  it('should return a stored frame', () => {
    const store = new PreservedFrameStore();
    const frame = createPreservedFrame();

    store.set({ cameraID: 'camera-1' }, frame);

    expect(store.get({ cameraID: 'camera-1' }, 60)).toBe(frame);
  });

  it('should not return the frame of another camera', () => {
    const store = new PreservedFrameStore();
    const frame = createPreservedFrame();

    store.set({ cameraID: 'camera-1' }, frame);

    expect(store.get({ cameraID: 'camera-2' }, 60)).toBeNull();
  });

  it('should not return the frame of another card', () => {
    const store = new PreservedFrameStore();
    const frame = createPreservedFrame();

    store.set({ cardID: 'card-1', cameraID: 'camera-1' }, frame);

    expect(store.get({ cardID: 'card-1', cameraID: 'camera-1' }, 60)).toBe(frame);
    expect(store.get({ cardID: 'card-2', cameraID: 'camera-1' }, 60)).toBeNull();
    expect(store.get({ cameraID: 'camera-1' }, 60)).toBeNull();
  });

  it('should replace the frame of a camera when a different frame is stored', () => {
    const store = new PreservedFrameStore();
    const replacement = createPreservedFrame({
      url: 'data:image/jpeg;base64,replacement',
    });

    store.set({ cameraID: 'camera-1' }, createPreservedFrame());
    store.set({ cameraID: 'camera-1' }, replacement);

    expect(store.get({ cameraID: 'camera-1' }, 60)).toBe(replacement);
  });

  it('should keep the original date when the same frame is stored again', () => {
    const store = new PreservedFrameStore();
    const frame = createPreservedFrame();

    store.set({ cameraID: 'camera-1' }, frame);
    store.set(
      { cameraID: 'camera-1' },
      createPreservedFrame({ date: new Date(date.getTime() + 30 * 1000) }),
    );

    expect(store.get({ cameraID: 'camera-1' }, 60)).toBe(frame);
  });

  it('should keep the date but take the zoom of the same frame stored at another zoom', () => {
    const store = new PreservedFrameStore();
    const callback = vi.fn();
    const zoom = { zoom: 2, pan: { x: 10, y: 20 }, isDefault: false, unzoomed: false };
    store.set({ cameraID: 'camera-1' }, createPreservedFrame());
    store.subscribe({ cameraID: 'camera-1' }, callback);

    store.set(
      { cameraID: 'camera-1' },
      createPreservedFrame({ date: new Date(date.getTime() + 30 * 1000), zoom }),
    );

    expect(store.get({ cameraID: 'camera-1' }, 60)).toEqual(
      createPreservedFrame({ date, zoom }),
    );
    expect(callback).not.toHaveBeenCalled();
  });

  it('should not replace a frame with an older one', () => {
    const store = new PreservedFrameStore();
    const frame = createPreservedFrame();

    store.set({ cameraID: 'camera-1' }, frame);
    store.set(
      { cameraID: 'camera-1' },
      createPreservedFrame({
        url: 'data:image/jpeg;base64,older',
        date: new Date(date.getTime() - 1000),
      }),
    );

    expect(store.get({ cameraID: 'camera-1' }, 60)).toBe(frame);
  });

  it('should replace a frame with another of the same date', () => {
    const store = new PreservedFrameStore();
    const replacement = createPreservedFrame({
      url: 'data:image/jpeg;base64,replacement',
      date,
    });

    store.set({ cameraID: 'camera-1' }, createPreservedFrame({ date }));
    store.set({ cameraID: 'camera-1' }, replacement);

    expect(store.get({ cameraID: 'camera-1' }, 60)).toBe(replacement);
  });

  describe('should expire a frame', () => {
    it('should return a frame that is younger than the maximum age', () => {
      const store = new PreservedFrameStore();
      const frame = createPreservedFrame();
      store.set({ cameraID: 'camera-1' }, frame);

      vi.advanceTimersByTime(59 * 1000);

      expect(store.get({ cameraID: 'camera-1' }, 60)).toBe(frame);
    });

    it('should not return a frame at the moment it expires', () => {
      const store = new PreservedFrameStore();
      store.set({ cameraID: 'camera-1' }, createPreservedFrame());

      vi.advanceTimersByTime(60 * 1000);

      expect(store.get({ cameraID: 'camera-1' }, 60)).toBeNull();
    });

    it('should not return any frame for a maximum age of zero', () => {
      const store = new PreservedFrameStore();
      store.set({ cameraID: 'camera-1' }, createPreservedFrame());

      expect(store.get({ cameraID: 'camera-1' }, 0)).toBeNull();
    });

    it('should return the seconds until a frame expires', () => {
      const store = new PreservedFrameStore();
      const frame = createPreservedFrame();

      vi.advanceTimersByTime(20 * 1000);

      expect(store.getSecondsUntilExpired(frame, 60)).toBe(40);
    });

    it('should return zero or fewer seconds for an expired frame', () => {
      const store = new PreservedFrameStore();
      const frame = createPreservedFrame();

      vi.advanceTimersByTime(90 * 1000);

      expect(store.getSecondsUntilExpired(frame, 60)).toBe(-30);
    });
  });

  it('should drop the least recently used frames once full', () => {
    const store = new PreservedFrameStore();
    for (let i = 0; i < 20; i++) {
      store.set(
        { cameraID: `camera-${i}` },
        createPreservedFrame({ url: `data:image/jpeg;base64,${i}` }),
      );
    }

    expect(store.get({ cameraID: 'camera-0' }, 60)).toBeNull();
    expect(store.get({ cameraID: 'camera-19' }, 60)).not.toBeNull();
  });

  describe('should report the zoom of the newest capture', () => {
    const key = { cameraID: 'camera-1' };
    const earlier = new Date(date.getTime() - 1000);
    const later = new Date(date.getTime() + 1000);
    const url = 'data:image/jpeg;base64,frame';
    const otherURL = 'data:image/jpeg;base64,other-frame';

    it('should report no zoom without a frame', () => {
      expect(new PreservedFrameStore().getZoom(key, 60)).toBeNull();
    });

    it('should report the zoom of a stored frame', () => {
      const store = new PreservedFrameStore();

      store.set(key, createPreservedFrame({ zoom: ZOOM }));

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
    });

    it('should report the zoom of a frame still being encoded over an older frame', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ date: earlier, zoom: OTHER_ZOOM }));

      store.startCapture(key, ZOOM, date);

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
      expect(store.get(key, 60)?.zoom).toEqual(OTHER_ZOOM);
    });

    it('should report no zoom for a frame being encoded without one, over an older zoomed frame', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ date: earlier, zoom: ZOOM }));

      store.startCapture(key, null, date);

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should report the zoom of a frame being encoded when no frame is stored', () => {
      const store = new PreservedFrameStore();

      store.startCapture(key, ZOOM, date);

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
      expect(store.get(key, 60)).toBeNull();
    });

    it('should report the zoom of the capture that started last', () => {
      const store = new PreservedFrameStore();

      store.startCapture(key, ZOOM, date);
      store.startCapture(key, OTHER_ZOOM, date);

      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should keep the zoom of a capture being encoded when a later one ends without a frame', () => {
      const store = new PreservedFrameStore();
      store.startCapture(key, ZOOM, date);
      const failed = store.startCapture(key, OTHER_ZOOM, later);

      store.endCapture(key, failed);

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
    });

    it('should keep the zoom of a later capture when an earlier one of the same millisecond ends', () => {
      const store = new PreservedFrameStore();
      const first = store.startCapture(key, ZOOM, date);
      store.startCapture(key, OTHER_ZOOM, date);

      store.set(key, createPreservedFrame({ date, zoom: ZOOM }), first);
      store.endCapture(key, first);

      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should report the zoom of a capture still being encoded over a stored frame of an earlier one', () => {
      const store = new PreservedFrameStore();
      const first = store.startCapture(key, ZOOM, date);
      store.startCapture(key, OTHER_ZOOM, date);

      store.set(key, createPreservedFrame({ date, zoom: ZOOM }), first);

      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should not replace the frame of a later capture with that of an earlier one', () => {
      const store = new PreservedFrameStore();
      const first = store.startCapture(key, ZOOM, date);
      const second = store.startCapture(key, OTHER_ZOOM, date);

      store.set(
        key,
        createPreservedFrame({ url: otherURL, date, zoom: OTHER_ZOOM }),
        second,
      );
      store.set(key, createPreservedFrame({ url, date, zoom: ZOOM }), first);

      expect(store.get(key, 60)?.url).toBe(otherURL);
      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should not replace the zoom of a later capture of the same picture with that of an earlier one', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ url, date: earlier, zoom: null }));
      const first = store.startCapture(key, ZOOM, date);
      const second = store.startCapture(key, OTHER_ZOOM, later);

      store.set(
        key,
        createPreservedFrame({ url, date: later, zoom: OTHER_ZOOM }),
        second,
      );
      store.set(key, createPreservedFrame({ url, date, zoom: ZOOM }), first);
      store.endCapture(key, first);
      store.endCapture(key, second);

      expect(store.get(key, 60)).toEqual(
        createPreservedFrame({ url, date: earlier, zoom: OTHER_ZOOM }),
      );
      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should count a later capture of the same picture at the same zoom as the newest', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ url, date: earlier, zoom: ZOOM }));
      const first = store.startCapture(key, OTHER_ZOOM, date);
      const second = store.startCapture(key, ZOOM, later);

      store.set(key, createPreservedFrame({ url, date: later, zoom: ZOOM }), second);
      store.endCapture(key, second);

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
      store.endCapture(key, first);
    });

    it('should count a frame stored without a capture as the newest', () => {
      const store = new PreservedFrameStore();
      store.startCapture(key, ZOOM, date);

      store.set(key, createPreservedFrame({ date, zoom: OTHER_ZOOM }));

      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should not report the zoom of an expired frame', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ zoom: ZOOM }));

      vi.advanceTimersByTime(60 * 1000);

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should not report the zoom of a capture older than an expired stored one', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ url, date }));
      vi.advanceTimersByTime(40 * 1000);
      store.startCapture(key, OTHER_ZOOM, new Date());
      vi.advanceTimersByTime(10 * 1000);

      // The same picture again, so the stored frame keeps its first date.
      const capture = store.startCapture(key, ZOOM, new Date());
      store.set(
        key,
        createPreservedFrame({ url, date: new Date(), zoom: ZOOM }),
        capture,
      );
      store.endCapture(key, capture);
      vi.advanceTimersByTime(15 * 1000);

      expect(store.get(key, 60)).toBeNull();
      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should keep the zooms of captures in flight for many cameras at once', () => {
      const store = new PreservedFrameStore();
      const keys = Array.from({ length: 20 }, (_, i) => ({ cameraID: `camera-${i}` }));

      keys.forEach((cameraKey) => store.startCapture(cameraKey, ZOOM, date));

      keys.forEach((cameraKey) => expect(store.getZoom(cameraKey, 60)).toEqual(ZOOM));
    });

    it('should not report the zoom of another key', () => {
      const store = new PreservedFrameStore();

      store.startCapture({ cameraID: 'camera-2' }, ZOOM, date);
      store.set({ cameraID: 'camera-2' }, createPreservedFrame({ zoom: ZOOM }));

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should expire the zoom of a frame being encoded like a frame', () => {
      const store = new PreservedFrameStore();
      store.startCapture(key, ZOOM, date);

      vi.advanceTimersByTime(60 * 1000);

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should report the zoom of a frame being encoded after an older frame expired', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ date: earlier, zoom: OTHER_ZOOM }));
      store.startCapture(key, ZOOM, date);

      vi.advanceTimersByTime(59.5 * 1000);

      expect(store.get(key, 60)).toBeNull();
      expect(store.getZoom(key, 60)).toEqual(ZOOM);
    });

    it('should fall back to the stored frame once a capture ends without a frame', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ date: earlier, zoom: OTHER_ZOOM }));
      const capture = store.startCapture(key, ZOOM, date);

      store.endCapture(key, capture);

      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should ignore the end of a capture it does not know', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ zoom: ZOOM }));

      store.endCapture(key, 1000);

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
    });
  });

  describe('should tell subscribers of stored frames', () => {
    it('should call back when a frame is stored for the key', () => {
      const store = new PreservedFrameStore();
      const callback = vi.fn();
      store.subscribe({ cardID: 'card-1', cameraID: 'camera-1' }, callback);

      store.set({ cardID: 'card-1', cameraID: 'camera-1' }, createPreservedFrame());

      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('should not call back when a frame is stored for another key', () => {
      const store = new PreservedFrameStore();
      const callback = vi.fn();
      store.subscribe({ cardID: 'card-1', cameraID: 'camera-1' }, callback);

      store.set({ cardID: 'card-1', cameraID: 'camera-2' }, createPreservedFrame());
      store.set({ cardID: 'card-2', cameraID: 'camera-1' }, createPreservedFrame());

      expect(callback).not.toHaveBeenCalled();
    });

    it('should not call back when the same frame is stored again', () => {
      const store = new PreservedFrameStore();
      const callback = vi.fn();
      store.set({ cameraID: 'camera-1' }, createPreservedFrame());
      store.subscribe({ cameraID: 'camera-1' }, callback);

      store.set({ cameraID: 'camera-1' }, createPreservedFrame());

      expect(callback).not.toHaveBeenCalled();
    });

    it('should not call back when an older frame is ignored', () => {
      const store = new PreservedFrameStore();
      const callback = vi.fn();
      store.set({ cameraID: 'camera-1' }, createPreservedFrame());
      store.subscribe({ cameraID: 'camera-1' }, callback);

      store.set(
        { cameraID: 'camera-1' },
        createPreservedFrame({
          url: 'data:image/jpeg;base64,older',
          date: new Date(date.getTime() - 1000),
        }),
      );

      expect(callback).not.toHaveBeenCalled();
    });

    it('should not call back once unsubscribed', () => {
      const store = new PreservedFrameStore();
      const callback = vi.fn();
      const unsubscribe = store.subscribe({ cameraID: 'camera-1' }, callback);

      unsubscribe();
      store.set({ cameraID: 'camera-1' }, createPreservedFrame());

      expect(callback).not.toHaveBeenCalled();
    });
  });

  it('should share one store across the page', () => {
    expect(sharedPreservedFrameStore).toBeInstanceOf(PreservedFrameStore);
  });
});
