import { describe, expect, it, vi } from 'vitest';

import type { CardController } from '../../../../src/card-controller/controller';
import { MediaQueryIssue } from '../../../../src/card-controller/issues/issues/media-query';
import type { InternalCallbackActionConfig } from '../../../../src/config/schema/actions/custom/internal';
import { QuerySource } from '../../../../src/query-source';
import { AdvancedCameraCardError } from '../../../../src/types';
import { createCardAPI, createFolder, flushPromises } from '../../../test-utils';
import { createQueryFailure } from '../../../view/test-utils';

const createIssue = (): {
  issue: MediaQueryIssue;
  api: CardController;
} => {
  const api = createCardAPI();
  const issue = new MediaQueryIssue(api);
  return { issue, api };
};

describe('MediaQueryIssue', () => {
  const failures = [createQueryFailure('camera.office')];

  it('should have correct key', () => {
    const { issue } = createIssue();
    expect(issue.key).toBe('media_query');
  });

  it('should report no issue when untriggered', () => {
    const { issue } = createIssue();
    expect(issue.hasIssue()).toBe(false);
    expect(issue.getIssue()).toBeNull();
  });

  it('should report an issue when triggered with failures', () => {
    const { issue } = createIssue();
    issue.trigger({ failures });

    expect(issue.hasIssue()).toBe(true);
  });

  it('should report no issue when triggered without failures', () => {
    const { issue } = createIssue();
    issue.trigger({ failures: [] });

    expect(issue.hasIssue()).toBe(false);
    expect(issue.getIssue()).toBeNull();
    expect(issue.needsRetry()).toBe(false);
  });

  it('should show a heading and a line for each failed camera', () => {
    const { issue } = createIssue();
    issue.trigger({
      failures: [
        createQueryFailure('camera.office', { error: new Error('timeout') }),
        createQueryFailure('camera.kitchen', { error: new Error('rcv failed') }),
      ],
    });

    const result = issue.getIssue();
    expect(result).toMatchObject({
      icon: 'mdi:alert',
      severity: 'high',
      notification: {
        heading: { icon: 'mdi:alert', severity: 'high', text: 'Media query failed' },
        metadata: [
          { icon: 'mdi:cctv-off', text: 'camera.office: timeout' },
          { icon: 'mdi:cctv-off', text: 'camera.kitchen: rcv failed' },
        ],
      },
    });
    expect(result?.notification?.body).toBeUndefined();
  });

  describe('getNotification', () => {
    it('should return null when untriggered', () => {
      const { issue } = createIssue();

      expect(issue.getNotification()).toBeNull();
    });

    it('should return notification with retry control when triggered', () => {
      const { issue } = createIssue();
      issue.trigger({ failures });

      const notification = issue.getNotification();
      expect(notification?.controls).toHaveLength(1);
      expect(notification?.controls?.[0]).toMatchObject({
        icon: 'mdi:refresh',
        dismiss: true,
      });
    });

    it('should show a line for each failed camera and folder', () => {
      const { issue, api } = createIssue();
      vi.mocked(api.getCameraManager().getCameraMetadata).mockImplementation((id) =>
        id === 'camera.office' ? { title: 'Office', icon: { icon: 'mdi:cctv' } } : null,
      );
      vi.mocked(api.getFoldersManager().getFolder).mockImplementation((id) =>
        id === 'clips' ? createFolder({ id, title: 'Clips' }) : null,
      );
      const error = new Error('query failed');

      issue.trigger({
        failures: [
          {
            error,
            source: QuerySource.Camera,
            ids: new Set(['camera.office', 'camera.kitchen']),
          },
          createQueryFailure('camera.office'),
          createQueryFailure('clips', { source: QuerySource.Folder }),
          createQueryFailure('clips', { source: QuerySource.Folder }),
          createQueryFailure('untitled', { source: QuerySource.Folder }),
        ],
      });

      expect(issue.getNotification()?.metadata).toEqual([
        { icon: 'mdi:cctv-off', text: 'Office: query failed' },
        { icon: 'mdi:cctv-off', text: 'camera.kitchen: query failed' },
        { icon: 'mdi:folder-alert', text: 'Clips: query failed' },
        { icon: 'mdi:folder-alert', text: 'untitled: query failed' },
      ]);
    });

    it('should show a line for each error of a camera', () => {
      const { issue } = createIssue();
      issue.trigger({
        failures: [
          createQueryFailure('camera.office', { error: new Error('timeout') }),
          createQueryFailure('camera.office', { error: new Error('rcv failed') }),
        ],
      });

      expect(issue.getNotification()?.metadata).toEqual([
        { icon: 'mdi:cctv-off', text: 'camera.office: timeout' },
        { icon: 'mdi:cctv-off', text: 'camera.office: rcv failed' },
      ]);
    });

    it('should name the camera of a failure without an error', () => {
      const { issue } = createIssue();
      issue.trigger({
        failures: [
          {
            error: undefined,
            source: QuerySource.Camera,
            ids: new Set(['camera.office']),
          },
        ],
      });

      expect(issue.getNotification()?.metadata).toEqual([
        { icon: 'mdi:cctv-off', text: 'camera.office' },
      ]);
    });

    it('should show the context of each error once', () => {
      const { issue } = createIssue();
      const first = new AdvancedCameraCardError('first', { request: 1 });
      const second = new AdvancedCameraCardError('second', { request: 2 });
      issue.trigger({
        failures: [
          createQueryFailure('camera.office', { error: first }),
          createQueryFailure('camera.kitchen', { error: first }),
          createQueryFailure('camera.hall', { error: second }),
          createQueryFailure('camera.garden'),
        ],
      });

      expect(issue.getNotification()?.context).toEqual([{ request: 1 }, { request: 2 }]);
    });

    it('should show no context when no error has one', () => {
      const { issue } = createIssue();
      issue.trigger({ failures });

      expect(issue.getNotification()?.context).toBeUndefined();
    });

    it('should call manager.retry with the issue key from retry control callback', async () => {
      const { issue, api } = createIssue();
      issue.trigger({ failures });

      const control = issue.getNotification()?.controls?.[0];
      const tapAction = control?.actions?.tap_action as InternalCallbackActionConfig;
      await tapAction.callback(api);

      expect(api.getIssueManager().retry).toHaveBeenCalledWith('media_query', true);
    });
  });

  describe('needsRetry', () => {
    it('should return true when triggered with failures', () => {
      const { issue } = createIssue();
      issue.trigger({ failures });

      expect(issue.needsRetry()).toBe(true);
    });

    it('should return false when not triggered', () => {
      const { issue } = createIssue();

      expect(issue.needsRetry()).toBe(false);
    });
  });

  describe('canRetryNow', () => {
    it('should return false when not triggered', () => {
      const { issue } = createIssue();

      expect(issue.canRetryNow()).toBe(false);
    });

    it('should return true when triggered but false while a retry is in flight', () => {
      const { issue } = createIssue();
      issue.trigger({ failures });

      expect(issue.canRetryNow()).toBe(true);

      issue.retry();

      expect(issue.canRetryNow()).toBe(false);
    });
  });

  describe('retry', () => {
    it('should re-run the failed query and keep the issue present', () => {
      const { issue, api } = createIssue();
      issue.trigger({ failures });

      const result = issue.retry();

      expect(result).toEqual(true);
      expect(api.getViewManager().setViewWithRetriedQuery).toHaveBeenCalledTimes(1);

      // The failures persist across the retry so the issue stays visible and the
      // problem stays unresolved, but no further retry can be dispatched until
      // this in-flight attempt resolves.
      expect(issue.hasIssue()).toBe(true);
      expect(issue.needsRetry()).toBe(true);
      expect(issue.canRetryNow()).toBe(false);
    });

    it('should retry with the result selection of the latest failed query', () => {
      const { issue, api } = createIssue();
      issue.trigger({ failures, selectResult: { id: 'earlier' } });
      issue.trigger({ failures, selectResult: { id: 'latest' } });

      issue.retry();

      expect(api.getViewManager().setViewWithRetriedQuery).toHaveBeenCalledWith({
        id: 'latest',
      });
    });

    it('should not re-run a query after a reset', () => {
      const { issue, api } = createIssue();
      issue.trigger({ failures });
      issue.reset();

      expect(issue.retry()).toBe(false);
      expect(api.getViewManager().setViewWithRetriedQuery).not.toHaveBeenCalled();
    });

    it('should allow a retry again once a fresh failure is reported via trigger', () => {
      const { issue } = createIssue();
      issue.trigger({ failures });
      issue.retry();
      expect(issue.canRetryNow()).toBe(false);

      // The failure is reported out-of-band via trigger (the normal path), which
      // ends the in-flight attempt.
      issue.trigger({ failures });

      expect(issue.canRetryNow()).toBe(true);
    });

    it('should fully resolve when the in-flight attempt succeeds', () => {
      const { issue } = createIssue();
      issue.trigger({ failures });
      issue.retry();

      // A success clears the issue via reset.
      issue.reset();

      expect(issue.hasIssue()).toBe(false);
      expect(issue.needsRetry()).toBe(false);
      expect(issue.canRetryNow()).toBe(false);
    });

    it('should return false when there are no failures to retry', () => {
      const { issue } = createIssue();

      const result = issue.retry();

      expect(result).toBe(false);
    });

    it('should not dispatch a second query when a retry is already in flight', () => {
      const { issue, api } = createIssue();
      issue.trigger({ failures });

      issue.retry();
      // A forced retry (e.g. the user tapping retry) while the first is in
      // flight must not start a competing query.
      const result = issue.retry();

      expect(result).toBe(true);
      expect(api.getViewManager().setViewWithRetriedQuery).toHaveBeenCalledTimes(1);
    });

    it('should stop treating the retry as in flight once the query settles without an outcome', async () => {
      const { issue, api } = createIssue();
      vi.mocked(api.getViewManager().setViewWithRetriedQuery).mockResolvedValue();
      issue.trigger({ failures });

      issue.retry();
      expect(issue.canRetryNow()).toBe(false);

      // The query resolved without reporting a trigger/reset outcome; the
      // in-flight flag must still clear so a further retry can be dispatched.
      await flushPromises();

      expect(issue.canRetryNow()).toBe(true);
    });

    it('should stop treating the retry as in flight when the query rejects', async () => {
      const { issue, api } = createIssue();
      vi.mocked(api.getViewManager().setViewWithRetriedQuery).mockRejectedValue(
        new Error('boom'),
      );
      issue.trigger({ failures });

      issue.retry();

      await flushPromises();

      expect(issue.canRetryNow()).toBe(true);
    });
  });

  it('should clear the issue after reset', () => {
    const { issue } = createIssue();
    issue.trigger({ failures });
    expect(issue.hasIssue()).toBe(true);

    issue.reset();

    expect(issue.hasIssue()).toBe(false);
    expect(issue.getIssue()).toBeNull();
  });

  it('should clear needsRetry after reset', () => {
    const { issue } = createIssue();
    issue.trigger({ failures });
    expect(issue.needsRetry()).toBe(true);

    issue.reset();

    expect(issue.needsRetry()).toBe(false);
  });
});
