import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CardController } from '../../../../src/card-controller/controller';
import {
  MEDIA_UNAVAILABLE_REASONS,
  MediaUnavailableIssue,
  type MediaRetryState,
} from '../../../../src/card-controller/issues/issues/media-unavailable';
import type { InternalCallbackActionConfig } from '../../../../src/config/schema/actions/custom/internal';
import { IMAGE_VIEW_TARGET_ID_SENTINEL } from '../../../../src/view/target-id';
import type { View } from '../../../../src/view/view';
import {
  createCameraManager,
  createCapabilities,
  createStore,
} from '../../../camera-manager/test-utils';
import { createCardAPI } from '../../../test-utils';
import { createView } from '../../../view/test-utils';

// Read from the policy itself rather than restated here.
const LOADING_GRACE_SECONDS = MEDIA_UNAVAILABLE_REASONS.not_loading.rebuildGraceSeconds;

const createAPIWithView = (view: View | null): CardController => {
  const api = createCardAPI();
  vi.mocked(api.getViewManager().getView).mockReturnValue(view);
  return api;
};

const createAPIDisplaying = (...cameraIDs: string[]): CardController => {
  const api = createAPIWithView(
    createView({ view: 'live', camera: cameraIDs[0], displayMode: 'grid' }),
  );

  vi.mocked(api.getCameraManager).mockReturnValue(
    createCameraManager(
      createStore(
        cameraIDs.map((cameraID) => ({
          cameraID,
          capabilities: createCapabilities({ live: true }),
        })),
      ),
    ),
  );

  return api;
};

// @vitest-environment jsdom
describe('MediaUnavailableIssue', () => {
  it('should have correct key', () => {
    expect(new MediaUnavailableIssue(createCardAPI()).key).toBe('media_unavailable');
  });

  describe('activation', () => {
    it('should activate for a displayed target that has failed', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      expect(issue.hasIssue()).toBe(true);
    });

    it('should not activate without any failure', () => {
      expect(new MediaUnavailableIssue(createAPIDisplaying('camera-1')).hasIssue()).toBe(
        false,
      );
    });

    it('should activate for a failed target that is not the selected one', () => {
      const issue = new MediaUnavailableIssue(
        createAPIDisplaying('camera-1', 'camera-2'),
      );

      // Every camera of a grid is on screen, so a failure in any of them is
      // the user's to see and the card's to reload.
      // See: https://github.com/dermotduffy/advanced-camera-card/issues/2637
      issue.trigger({ targetID: 'camera-2', reason: 'server_error' });

      expect(issue.hasIssue()).toBe(true);
      expect(issue.needsRetry()).toBe(true);
    });

    it('should not activate for a failed target that is not displayed', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-2', reason: 'server_error' });

      expect(issue.hasIssue()).toBe(false);
    });

    it('should not activate in a view that shows no media', () => {
      const issue = new MediaUnavailableIssue(
        createAPIWithView(createView({ view: 'timeline' })),
      );

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      expect(issue.hasIssue()).toBe(false);
    });

    it('should not activate without a view', () => {
      const issue = new MediaUnavailableIssue(createAPIWithView(null));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      expect(issue.hasIssue()).toBe(false);
    });

    it('should deactivate once the view moves off the failed target', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      expect(issue.hasIssue()).toBe(true);

      vi.mocked(api.getViewManager().getView).mockReturnValue(
        createView({ view: 'live', camera: 'camera-2' }),
      );

      expect(issue.hasIssue()).toBe(false);
    });

    it('should activate for a camera that arrives after the failure', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-2', reason: 'stalled' });
      expect(issue.hasIssue()).toBe(false);

      // Which cameras a view lays out depends on the cameras that exist, so it
      // can change without the view itself changing.
      vi.mocked(api.getCameraManager).mockReturnValue(
        createCameraManager(
          createStore(
            ['camera-1', 'camera-2'].map((cameraID) => ({
              cameraID,
              capabilities: createCapabilities({ live: true }),
            })),
          ),
        ),
      );

      expect(issue.hasIssue()).toBe(true);
    });
  });

  describe('naming the failures', () => {
    it('should report every failed target that is on screen', () => {
      const issue = new MediaUnavailableIssue(
        createAPIDisplaying('camera-1', 'camera-2'),
      );

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.trigger({ targetID: 'camera-2', reason: 'playback_error' });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'camera-1: Stream stalled' }),
        expect.objectContaining({ text: 'camera-2: Playback error' }),
      ]);
    });

    it('should not name a failed target that has left the screen', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.trigger({ targetID: 'camera-2', reason: 'playback_error' });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'camera-1: Stream stalled' }),
      ]);
    });

    it('should not reload a failed target that has left the screen', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.trigger({ targetID: 'camera-2', reason: 'stalled' });

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });
  });

  describe('resolve', () => {
    it('should clear a failure when no reason is named', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.resolve({ targetID: 'camera-1' });

      expect(issue.hasIssue()).toBe(false);
      expect(issue.getNotification().metadata).toBeUndefined();
    });

    it('should clear a failure whose reason matches', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      issue.resolve({ targetID: 'camera-1', reason: 'not_loading' });

      expect(issue.hasIssue()).toBe(false);
    });

    it('should leave a failure of a different reason alone', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      // Media arriving refutes a load that never arrived, but says nothing
      // about a stall the same media developed since.
      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.resolve({ targetID: 'camera-1', reason: 'not_loading' });

      expect(issue.hasIssue()).toBe(true);
      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'camera-1: Stream stalled' }),
      ]);
    });

    it('should leave other targets alone', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.resolve({ targetID: 'camera-2' });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'camera-1: Stream stalled' }),
      ]);
    });

    it('should do nothing for a target that never failed', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.resolve({ targetID: 'camera-1' });

      expect(issue.hasIssue()).toBe(false);
    });

    it('should do nothing for a load on a target that never failed', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.resolve({ targetID: 'camera-1', cause: 'media-loaded' });

      expect(issue.hasIssue()).toBe(false);
    });

    describe('when the media loads', () => {
      it.each([
        ['entity_unavailable' as const, false],
        ['not_loading' as const, true],
        ['playback_error' as const, false],
        ['server_error' as const, true],
        ['stalled' as const, false],
        ['unsupported' as const, true],
      ])('should reset a %s failure: %s', (reason, cleared) => {
        const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

        issue.trigger({ targetID: 'camera-1', reason });
        issue.resolve({ targetID: 'camera-1', cause: 'media-loaded' });

        expect(issue.hasIssue()).toBe(!cleared);
      });
    });
  });

  describe('clearing a failure', () => {
    const createAPIWithRetry = (
      mediaRetry: Record<string, MediaRetryState>,
    ): CardController =>
      createAPIWithView(
        createView({ view: 'live', camera: 'camera-1', context: { mediaRetry } }),
      );

    it('should stop marking a target as failed once its failure is resolved', () => {
      const api = createAPIWithRetry({ 'camera-1': { epoch: 2, failed: true } });
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.resolve({ targetID: 'camera-1' });

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 2, failed: false } },
      });
    });

    it('should keep marking a target as failed while its failure remains', () => {
      const api = createAPIWithRetry({ 'camera-1': { epoch: 1, failed: true } });
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.resolve({ targetID: 'camera-1', reason: 'not_loading' });

      expect(api.getViewManager().setViewWithMergedContext).not.toHaveBeenCalled();
    });

    it('should not change the view for a resolved target that is not marked as failed', () => {
      const api = createAPIWithRetry({ 'camera-1': { epoch: 1, failed: false } });
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.resolve({ targetID: 'camera-1' });

      expect(api.getViewManager().setViewWithMergedContext).not.toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: false } },
      });
    });

    it('should stop marking every target as failed on reset', () => {
      const api = createAPIWithRetry({
        'camera-1': { epoch: 1, failed: true },
        'camera-2': { epoch: 1, failed: true },
      });
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.trigger({ targetID: 'camera-2', reason: 'stalled' });
      issue.reset();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: {
          'camera-1': { epoch: 1, failed: false },
          'camera-2': { epoch: 1, failed: false },
        },
      });
    });

    it('should not change the view on reset without a view', () => {
      const api = createAPIWithView(null);
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.reset();

      expect(api.getViewManager().setViewWithMergedContext).not.toHaveBeenCalled();
    });
  });

  describe('trigger', () => {
    it('should set the target as failed', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 0, failed: true } },
      });
    });

    it('should keep the retry epoch when setting the target as failed', () => {
      const api = createAPIWithView(
        createView({
          view: 'live',
          camera: 'camera-1',
          context: { mediaRetry: { 'camera-1': { epoch: 3, failed: false } } },
        }),
      );
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 3, failed: true } },
      });
    });

    it('should replace an earlier failure for the same target', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      // A later, more specific diagnosis supersedes an earlier one.
      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'camera-1: Stream stalled' }),
      ]);
    });
  });

  describe('getIssue', () => {
    it('should describe the issue when active', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      expect(issue.getIssue()).toEqual(
        expect.objectContaining({
          icon: 'mdi:cctv-off',
          severity: 'high',
          notification: expect.objectContaining({
            heading: expect.objectContaining({ text: expect.any(String) }),
          }),
        }),
      );
    });

    it('should return null when not active', () => {
      expect(
        new MediaUnavailableIssue(createAPIDisplaying('camera-1')).getIssue(),
      ).toBeNull();
    });
  });

  describe('getNotification', () => {
    it('should return a notification regardless of active state', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      expect(issue.getNotification()).toEqual(
        expect.objectContaining({
          heading: expect.objectContaining({ text: expect.any(String) }),
          link: expect.objectContaining({ url: expect.any(String) }),
        }),
      );
    });

    it('should use the camera title when available', () => {
      const api = createAPIDisplaying('camera.office');
      vi.mocked(api.getCameraManager().getCameraMetadata).mockReturnValue({
        title: 'Office',
        icon: { icon: 'mdi:cctv' },
      });
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera.office', reason: 'stalled' });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'Office: Stream stalled' }),
      ]);
    });

    it('should use a localized label and image icon for the image-view sentinel', () => {
      const issue = new MediaUnavailableIssue(
        createAPIWithView(createView({ view: 'image' })),
      );

      issue.trigger({ targetID: IMAGE_VIEW_TARGET_ID_SENTINEL, reason: 'stalled' });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: 'Image: Stream stalled', icon: 'mdi:image' }),
      ]);
    });

    it.each([
      ['entity_unavailable' as const, 'Camera entity unavailable', 'mdi:cctv-off'],
      ['not_loading' as const, 'Media not loading', 'mdi:progress-helper'],
      ['playback_error' as const, 'Playback error', 'mdi:alert-circle'],
      ['server_error' as const, 'Media server error', 'mdi:server-network-off'],
      ['stalled' as const, 'Stream stalled', 'mdi:motion-pause'],
      ['unsupported' as const, 'Stream not supported', 'mdi:video-off-outline'],
    ])('should give the %s cause its own text and icon', (reason, text, icon) => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera.office'));

      issue.trigger({ targetID: 'camera.office', reason });

      expect(issue.getNotification().metadata).toEqual([
        expect.objectContaining({ text: `camera.office: ${text}`, icon }),
      ]);
    });

    it('should render the free-text cause as context, keyed by camera title', () => {
      const api = createAPIDisplaying('camera.office');
      vi.mocked(api.getCameraManager().getCameraMetadata).mockReturnValue({
        title: 'Office',
        icon: { icon: 'mdi:cctv' },
      });
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({
        targetID: 'camera.office',
        reason: 'playback_error',
        description: 'Failed to start WebRTC stream: no candidates',
      });

      const notification = issue.getNotification();

      // The metadata line stays scannable; the long cause sits below it.
      expect(notification.metadata).toEqual([
        expect.objectContaining({ text: 'Office: Playback error' }),
      ]);
      expect(notification.context).toEqual([
        'Office: Failed to start WebRTC stream: no candidates',
      ]);
    });

    it('should omit context for targets without a free-text cause', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera.office'));

      issue.trigger({ targetID: 'camera.office', reason: 'stalled' });

      expect(issue.getNotification().context).toBeUndefined();
    });

    it('should include a retry control with a wired callback', async () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      const control = issue.getNotification().controls?.[0];
      expect(control).toMatchObject({ icon: 'mdi:refresh', dismiss: true });

      const tapAction = control?.actions?.tap_action as InternalCallbackActionConfig;
      await tapAction.callback(api);

      expect(api.getIssueManager().retry).toHaveBeenCalledWith(
        'media_unavailable',
        true,
      );
    });
  });

  describe('needsRetry', () => {
    it('should be true while active', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      expect(issue.needsRetry()).toBe(true);
    });

    it('should be false while not active', () => {
      expect(
        new MediaUnavailableIssue(createAPIDisplaying('camera-1')).needsRetry(),
      ).toBe(false);
    });
  });

  describe('retry', () => {
    it('should reload every failed target on screen', () => {
      const api = createAPIDisplaying('camera-1', 'camera-2');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      issue.trigger({ targetID: 'camera-2', reason: 'stalled' });

      expect(issue.retry()).toBe(false);
      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: {
          'camera-1': { epoch: 1, failed: true },
          'camera-2': { epoch: 1, failed: true },
        },
      });
    });

    it('should reload the image view', () => {
      const api = createAPIWithView(createView({ view: 'image' }));
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: IMAGE_VIEW_TARGET_ID_SENTINEL, reason: 'stalled' });

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { [IMAGE_VIEW_TARGET_ID_SENTINEL]: { epoch: 1, failed: true } },
      });
    });

    it('should increment the epochs already in the view context', () => {
      const api = createAPIWithView(
        createView({
          view: 'live',
          camera: 'camera-1',
          context: {
            mediaRetry: {
              'camera-1': { epoch: 5, failed: false },
              'camera-2': { epoch: 3, failed: false },
            },
          },
        }),
      );
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 6, failed: true } },
      });
    });

    it('should do nothing when nothing on screen has failed', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      expect(issue.retry()).toBe(false);
      expect(api.getViewManager().setViewWithMergedContext).not.toHaveBeenCalled();
    });

    it('should keep the failure visible while the reload is attempted', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      issue.retry();

      // Recovery clears it out of band, via a resolve from whatever observes
      // the media -- not by the retry itself.
      expect(issue.hasIssue()).toBe(true);
    });
  });

  describe('rebuilding a load that has not arrived', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should not rebuild media that is still loading', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 1000 - 1);

      expect(issue.retry()).toBe(false);
      expect(api.getViewManager().setViewWithMergedContext).not.toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });

    it('should rebuild media that has still not arrived once the grace period has passed', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 1000);

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });

    it('should rebuild media that has failed at once', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });

    it('should rebuild media that is still loading when the user asks', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      issue.retry(true);

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });

    it('should only rebuild media that is ready for a retry', () => {
      const api = createAPIDisplaying('camera-1', 'camera-2');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      issue.trigger({ targetID: 'camera-2', reason: 'stalled' });

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-2': { epoch: 1, failed: true } },
      });
    });

    it('should not let repeated reports of one failure postpone the rebuild', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 0.5 * 1000);
      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 0.5 * 1000);

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });

    it('should rebuild at once when media that was still loading is reported as failed', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });

      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });

    it('should not allow a retry while everything on screen is still loading', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });

      expect(issue.canRetryNow()).toBe(false);

      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 1000);

      expect(issue.canRetryNow()).toBe(true);
    });

    it('should allow a retry when any media has failed', () => {
      const api = createAPIDisplaying('camera-1', 'camera-2');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      issue.trigger({ targetID: 'camera-2', reason: 'stalled' });

      expect(issue.canRetryNow()).toBe(true);
    });

    it('should give a rebuilt load a fresh grace period', () => {
      const api = createAPIDisplaying('camera-1');
      const issue = new MediaUnavailableIssue(api);

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 1000);
      issue.retry();

      vi.mocked(api.getViewManager().setViewWithMergedContext).mockClear();

      issue.trigger({ targetID: 'camera-1', reason: 'not_loading' });
      vi.advanceTimersByTime(LOADING_GRACE_SECONDS * 1000 - 1);
      issue.retry();

      expect(api.getViewManager().setViewWithMergedContext).not.toHaveBeenCalledWith({
        mediaRetry: { 'camera-1': { epoch: 1, failed: true } },
      });
    });
  });

  describe('reset', () => {
    it('should forget every failure', () => {
      const issue = new MediaUnavailableIssue(createAPIDisplaying('camera-1'));

      issue.trigger({ targetID: 'camera-1', reason: 'stalled' });
      expect(issue.hasIssue()).toBe(true);

      issue.reset();

      expect(issue.hasIssue()).toBe(false);
      expect(issue.getNotification().metadata).toBeUndefined();
    });
  });
});
