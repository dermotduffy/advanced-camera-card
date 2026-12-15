import { expect, it, vi } from 'vitest';

import { dispatchLiveStreamChangeEvent } from '../../../../src/components-lib/live/utils/dispatch-stream-change';

// @vitest-environment jsdom
it('should dispatch live stream change event', () => {
  const element = document.createElement('div');
  const handler = vi.fn();
  element.addEventListener('advanced-camera-card:live:stream-change', handler);

  dispatchLiveStreamChangeEvent(element, { muted: false });

  expect(handler).toHaveBeenCalledWith(
    expect.objectContaining({ detail: { muted: false } }),
  );
});
