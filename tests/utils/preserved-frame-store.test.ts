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

  it('should take the newer zoom but keep the date when the same frame is stored again', () => {
    const store = new PreservedFrameStore();
    const callback = vi.fn();
    store.set({ cameraID: 'camera-1' }, createPreservedFrame());
    store.subscribe({ cameraID: 'camera-1' }, callback);

    store.set(
      { cameraID: 'camera-1' },
      createPreservedFrame({ date: new Date(date.getTime() + 30 * 1000), zoom: ZOOM }),
    );

    expect(store.get({ cameraID: 'camera-1' }, 60)).toEqual(
      createPreservedFrame({ date, zoom: ZOOM }),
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

  describe('should report the most recently preserved zoom', () => {
    const key = { cameraID: 'camera-1' };

    it('should report no zoom without a frame', () => {
      expect(new PreservedFrameStore().getZoom(key, 60)).toBeNull();
    });

    it('should report no zoom for a frame without one', () => {
      const store = new PreservedFrameStore();

      store.set(key, createPreservedFrame());

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should report the zoom of a stored frame', () => {
      const store = new PreservedFrameStore();

      store.set(key, createPreservedFrame({ zoom: ZOOM }));

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
    });

    it('should report the zoom of a pending frame when no frame is stored', () => {
      const store = new PreservedFrameStore();

      store.setPendingFrame(key, { date, zoom: ZOOM });

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
      expect(store.get(key, 60)).toBeNull();
    });

    it('should report the zoom of a pending frame rather than a stored frame', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ zoom: OTHER_ZOOM }));

      store.setPendingFrame(key, { date, zoom: ZOOM });

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
      expect(store.get(key, 60)?.zoom).toEqual(OTHER_ZOOM);
    });

    it('should report the zoom of the stored frame once the pending frame is cleared', () => {
      const store = new PreservedFrameStore();
      const pending = { date, zoom: ZOOM };
      store.set(key, createPreservedFrame({ zoom: OTHER_ZOOM }));
      store.setPendingFrame(key, pending);

      store.clearPendingFrame(key, pending);

      expect(store.getZoom(key, 60)).toEqual(OTHER_ZOOM);
    });

    it('should keep a later pending frame when an earlier one is cleared', () => {
      const store = new PreservedFrameStore();
      const earlier = { date, zoom: OTHER_ZOOM };
      store.setPendingFrame(key, earlier);
      store.setPendingFrame(key, { date, zoom: ZOOM });

      store.clearPendingFrame(key, earlier);

      expect(store.getZoom(key, 60)).toEqual(ZOOM);
    });

    it('should not report the zoom of an expired frame', () => {
      const store = new PreservedFrameStore();
      store.set(key, createPreservedFrame({ zoom: ZOOM }));

      vi.advanceTimersByTime(60 * 1000);

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should not report the zoom of an expired pending frame', () => {
      const store = new PreservedFrameStore();
      store.setPendingFrame(key, { date, zoom: ZOOM });

      vi.advanceTimersByTime(60 * 1000);

      expect(store.getZoom(key, 60)).toBeNull();
    });

    it('should not report the zoom of another key', () => {
      const store = new PreservedFrameStore();

      store.setPendingFrame({ cameraID: 'camera-2' }, { date, zoom: ZOOM });
      store.set({ cameraID: 'camera-2' }, createPreservedFrame({ zoom: ZOOM }));

      expect(store.getZoom(key, 60)).toBeNull();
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
