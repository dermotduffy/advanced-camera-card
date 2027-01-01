import { onTestFinished, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import type { SubscriptionHealthInterface } from '../../src/ha/connection/subscription-health-monitor';

// A benign mocked event-subscription health surface: no failures, listeners
// return a no-op unsubscribe. Tests configure `getFailures`/`retry` as needed.
export const createSubscriptionHealth = (): MockProxy<
  SubscriptionHealthInterface<string>
> => {
  const health = mock<SubscriptionHealthInterface<string>>();
  health.getFailures.mockReturnValue([]);
  health.addListener.mockReturnValue(vi.fn());
  return health;
};

/**
 * Create a function that counts the current listeners for changes to a media
 * query (e.g. of a `screen` condition). It only counts listeners that are added
 * after this call.
 */
export const createMediaQueryListenerCounter = (query: string): (() => number) => {
  const added = vi.spyOn(MediaQueryList.prototype, 'addEventListener');
  const removed = vi.spyOn(MediaQueryList.prototype, 'removeEventListener');
  onTestFinished(() => {
    added.mockRestore();
    removed.mockRestore();
  });
  return () =>
    added.mock.contexts.filter(
      (mediaQuery, i) =>
        mediaQuery instanceof MediaQueryList &&
        mediaQuery.media === query &&
        !removed.mock.contexts.some(
          (other, j) =>
            other === mediaQuery && removed.mock.calls[j][1] === added.mock.calls[i][1],
        ),
    ).length;
};
