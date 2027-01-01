import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  FULLSCREEN_MAX_HEIGHT_PROPERTY,
  MediaHeightController,
  SET_HEIGHT_DEBOUNCE_SECONDS,
} from '../../src/components-lib/media-height-controller';

describe('MediaHeightController', () => {
  it('should cap the host at the unscaled media height when an ancestor scales it', () => {
    const scaler = document.createElement('div');
    scaler.style.transform = 'scale(0.5)';

    const host = document.createElement('div');
    const media = document.createElement('div');
    media.style.height = '300px';
    host.append(media);
    scaler.append(host);
    document.body.append(scaler);
    onTestFinished(() => scaler.remove());

    // The height is set from a debounce timer, which a busy browser can run
    // several hundred milliseconds late. Faking the timers holds it until the
    // test runs it. `Date` is faked too, as lodash's debounce also reads
    // `Date.now`.
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });

    const controller = new MediaHeightController(host, 'div');
    onTestFinished(() => controller.destroy());
    controller.setRoot(host);
    controller.setSelected(0);

    vi.advanceTimersByTime(SET_HEIGHT_DEBOUNCE_SECONDS * 1000);
    expect(host.style.maxHeight).toBe(`var(${FULLSCREEN_MAX_HEIGHT_PROPERTY}, 300px)`);
  });
});
