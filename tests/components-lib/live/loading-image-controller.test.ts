import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { Camera } from '../../../src/camera-manager/camera';
import type { CameraManagerEngine } from '../../../src/camera-manager/engine';
import type { PreservedFrameManager } from '../../../src/card-controller/preserved-frame-manager';
import {
  LiveLoadingImageController,
  type LiveLoadingImageControllerOptions,
} from '../../../src/components-lib/live/loading-image-controller';
import { createCameraConfig, createConfig } from '../../config/test-utils';
import { createLitElement, createMediaLoadedInfoEvent } from '../../test-utils';

const createTestCamera = (config?: Record<string, unknown>): Camera =>
  new Camera(createCameraConfig(config), mock<CameraManagerEngine>());

const createEntityCamera = (): Camera =>
  createTestCamera({ camera_entity: 'camera.office' });

interface HarnessState extends LiveLoadingImageControllerOptions {
  isMediaLoaded: boolean;
  isStreamLive: boolean;
}

const createHarness = (initialState?: Partial<HarnessState>) => {
  const host = createLitElement();
  const state: HarnessState = {
    targetID: 'office',
    camera: createEntityCamera(),
    liveConfig: createConfig().live,
    suppressLoadingImage: false,
    isMediaLoaded: false,
    isStreamLive: true,
    ...initialState,
  };

  const controller = new LiveLoadingImageController(host, {
    getOptions: () => state,
    isMediaLoaded: () => state.isMediaLoaded,
    isStreamLive: () => state.isStreamLive,
  });

  return {
    host,
    state,
    controller,

    // Returns the AbortController that a test aborts to unload the loading image.
    loadImage: (): AbortController => {
      const abort = new AbortController();
      controller.handleImageLoaded(createMediaLoadedInfoEvent({ signal: abort.signal }));
      return abort;
    },
  };
};

const createPreservedFrameManager = (hasFrame: boolean): PreservedFrameManager => {
  const manager = mock<PreservedFrameManager>();
  manager.has.mockReturnValue(hasFrame);
  return manager;
};

// @vitest-environment jsdom
describe('LiveLoadingImageController', () => {
  describe('should decide whether to show a loading image', () => {
    it('should show a loading image for a camera with an entity', () => {
      const { controller } = createHarness();
      expect(controller.shouldShowImage()).toBe(true);
    });

    it('should show a loading image for a camera with a preserved frame', () => {
      const preservedFrameManager = createPreservedFrameManager(true);
      const { controller } = createHarness({
        camera: createTestCamera(),
        preservedFrameManager,
      });
      expect(controller.shouldShowImage()).toBe(true);
      expect(preservedFrameManager.has).toHaveBeenCalledWith('office');
    });

    it.each<[string, Partial<HarnessState>]>([
      ['there is no live config', { liveConfig: undefined }],
      [
        'the config disables it',
        { liveConfig: createConfig({ live: { show_image_during_load: false } }).live },
      ],
      ['the host suppresses it', { suppressLoadingImage: true }],
      ['media has loaded', { isMediaLoaded: true }],
      ['the stream has failed', { isStreamLive: false }],
      [
        'the camera has no entity or preserved frame',
        {
          camera: createTestCamera(),
          preservedFrameManager: createPreservedFrameManager(false),
        },
      ],
      [
        'the host has no target or camera',
        {
          targetID: undefined,
          camera: undefined,
          preservedFrameManager: createPreservedFrameManager(true),
        },
      ],
    ])('should not show a loading image when %s', (_name, state) => {
      const { controller } = createHarness(state);
      expect(controller.shouldShowImage()).toBe(false);
    });
  });

  describe('should track whether the loading image has loaded', () => {
    it('should have no loaded image before one loads', () => {
      const { controller } = createHarness();
      expect(controller.isImageLoaded()).toBe(false);
    });

    it('should count an image as loaded until it goes away', () => {
      const { host, controller, loadImage } = createHarness();

      const abort = loadImage();
      expect(controller.isImageLoaded()).toBe(true);
      expect(host.requestUpdate).toHaveBeenCalledTimes(1);

      abort.abort();
      expect(controller.isImageLoaded()).toBe(false);
      expect(host.requestUpdate).toHaveBeenCalledTimes(2);
    });

    it('should not request an update when the image of the same camera loads again', () => {
      const { host, controller, loadImage } = createHarness();
      loadImage();
      vi.mocked(host.requestUpdate).mockClear();

      loadImage();

      expect(controller.isImageLoaded()).toBe(true);
      expect(host.requestUpdate).not.toHaveBeenCalled();
    });

    it('should stop counting an image as loaded when its latest load goes away', () => {
      const { controller, loadImage } = createHarness();
      loadImage();
      const abort = loadImage();

      abort.abort();

      expect(controller.isImageLoaded()).toBe(false);
    });

    it('should not count the image of another camera as loaded', () => {
      const { state, controller, loadImage } = createHarness();
      loadImage();
      state.camera = createEntityCamera();
      expect(controller.isImageLoaded()).toBe(false);
    });

    it('should keep the next image loaded when the previous image goes away later', () => {
      const { state, controller, loadImage } = createHarness();
      const abort = loadImage();
      state.camera = createEntityCamera();
      loadImage();

      abort.abort();

      expect(controller.isImageLoaded()).toBe(true);
    });
  });
});
