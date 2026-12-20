import { describe, expect, it, vi } from 'vitest';

import type { Camera } from '../../../src/camera-manager/camera';
import {
  LiveSubstreamTransitionController,
  type LiveSubstreamTransitionControllerOptions,
} from '../../../src/components-lib/live/substream-transition-controller';
import { triggerMediaUnavailableIssue } from '../../../src/components-lib/media-unavailable-issue';
import type { MediaPlayerController } from '../../../src/types';
import { createCameraFromConfig } from '../../camera-manager/test-utils';
import {
  createLitElement,
  createMediaLoadedInfo,
  createMediaLoadedInfoEvent,
  flushPromises,
} from '../../test-utils';
import { createMediaPlayerController } from './test-utils';

const createTestCamera = (cameraID: string): Camera =>
  createCameraFromConfig(undefined, { cameraID });

const createHarness = (initialOptions?: LiveSubstreamTransitionControllerOptions) => {
  const host = createLitElement();
  const options: LiveSubstreamTransitionControllerOptions = {
    targetID: 'sd',
    camera: createTestCamera('sd'),
    ...initialOptions,
  };
  const controller = new LiveSubstreamTransitionController(host, () => options);
  controller.hostConnected();

  return {
    host,
    options,
    controller,

    // Returns the AbortController that a test aborts to unload the stream.
    loadStream: (mediaPlayerController?: MediaPlayerController): AbortController => {
      const abort = new AbortController();
      host.dispatchEvent(
        createMediaLoadedInfoEvent({
          info: createMediaLoadedInfo({ mediaPlayerController }),
          signal: abort.signal,
        }),
      );
      return abort;
    },
  };
};

// @vitest-environment jsdom
describe('LiveSubstreamTransitionController', () => {
  it('should register itself with the host', () => {
    const { host, controller } = createHarness();
    expect(host.addController).toHaveBeenCalledWith(controller);
  });

  it('should keep the current stream until the next stream loads', () => {
    const { host, options, controller, loadStream } = createHarness();
    const currentCamera = options.camera;
    loadStream();
    options.camera = createTestCamera('hd');
    expect(controller.getCameraBeingReplaced()).toBe(currentCamera);
    vi.mocked(host.requestUpdate).mockClear();

    loadStream();

    expect(controller.getCameraBeingReplaced()).toBeNull();
    expect(host.requestUpdate).toHaveBeenCalled();
  });

  it('should keep the current stream when the next stream changes again', () => {
    const { options, controller, loadStream } = createHarness();
    loadStream();
    options.camera = createTestCamera('hd');
    options.camera = createTestCamera('uhd');
    expect(controller.getCameraBeingReplaced()?.getID()).toBe('sd');
  });

  it('should keep the current stream when an earlier stream goes away later', () => {
    const { options, controller, loadStream } = createHarness();
    const abort = loadStream();
    options.camera = createTestCamera('hd');
    loadStream();

    abort.abort();

    options.camera = createTestCamera('sd');
    expect(controller.getCameraBeingReplaced()?.getID()).toBe('hd');
  });

  it('should not keep a stream when none has loaded', () => {
    const { options, controller } = createHarness();
    options.camera = createTestCamera('hd');
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it('should not keep a stream when the stream has not changed', () => {
    const { controller, loadStream } = createHarness();
    loadStream();
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it('should not keep a stream after switching back before the next stream loads', () => {
    const { options, controller, loadStream } = createHarness();
    loadStream();
    options.camera = createTestCamera('hd');
    options.camera = createTestCamera('sd');
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it('should not keep a stream once the current stream goes away', () => {
    const { host, options, controller, loadStream } = createHarness();
    const abort = loadStream();
    options.camera = createTestCamera('hd');
    vi.mocked(host.requestUpdate).mockClear();

    abort.abort();

    expect(controller.getCameraBeingReplaced()).toBeNull();
    expect(host.requestUpdate).toHaveBeenCalled();
  });

  it('should not keep a stream once the host triggers an issue', () => {
    const { host, options, controller, loadStream } = createHarness();
    loadStream();
    options.camera = createTestCamera('hd');

    triggerMediaUnavailableIssue(host, { targetID: 'sd', reason: 'not_loading' });

    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it('should not keep a stream when the target changes', () => {
    const { options, controller, loadStream } = createHarness();
    loadStream();
    options.targetID = 'other';
    options.camera = createTestCamera('other');
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it('should not keep a stream once the host disconnects', () => {
    const { options, controller, loadStream } = createHarness();
    loadStream();
    controller.hostDisconnected();
    loadStream();
    options.camera = createTestCamera('hd');
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it.each<[string, boolean]>([
    ['should unmute the next stream when the current stream is unmuted', false],
    ['should mute the next stream when the current stream is muted', true],
  ])('%s', (_name, muted) => {
    const { options, loadStream } = createHarness();
    loadStream(createMediaPlayerController(muted));
    options.camera = createTestCamera('hd');
    const next = createMediaPlayerController(!muted);

    loadStream(next);

    expect(next.unmute).toHaveBeenCalledTimes(muted ? 0 : 1);
    expect(next.mute).toHaveBeenCalledTimes(muted ? 1 : 0);
  });

  it('should ignore a failure to unmute the next stream', async () => {
    const { options, loadStream, controller } = createHarness();
    loadStream(createMediaPlayerController(false));
    options.camera = createTestCamera('hd');
    const next = createMediaPlayerController();
    vi.mocked(next.unmute).mockRejectedValue(new Error());

    loadStream(next);

    await flushPromises();

    expect(next.unmute).toHaveBeenCalled();
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });

  it('should not change the mute state of the next stream when the current stream has no media player', () => {
    const { options, loadStream } = createHarness();
    loadStream();
    options.camera = createTestCamera('hd');
    const next = createMediaPlayerController();

    loadStream(next);

    expect(next.mute).not.toHaveBeenCalled();
    expect(next.unmute).not.toHaveBeenCalled();
  });

  it('should not change the mute state of a stream that loads again', () => {
    const { loadStream } = createHarness();
    loadStream(createMediaPlayerController(false));
    const reloaded = createMediaPlayerController();

    loadStream(reloaded);

    expect(reloaded.mute).not.toHaveBeenCalled();
    expect(reloaded.unmute).not.toHaveBeenCalled();
  });

  it.each<[string, LiveSubstreamTransitionControllerOptions]>([
    ['target', { targetID: undefined }],
    ['camera', { camera: undefined }],
  ])('should not keep a stream that loaded without a %s', (_name, initialOptions) => {
    const { options, controller, loadStream } = createHarness(initialOptions);
    loadStream();
    options.targetID = 'sd';
    options.camera = createTestCamera('hd');
    expect(controller.getCameraBeingReplaced()).toBeNull();
  });
});
