import type { ReactiveController } from 'lit';
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { Camera } from '../../../src/camera-manager/camera';
import { CameraLifecycleStatus } from '../../../src/camera-manager/lifecycle';
import type { StateWatcherSubscriptionInterface } from '../../../src/card-controller/hass/state-watcher';
import type { IssueTriggerEventData } from '../../../src/card-controller/issues/types';
import type { PreservedFrameManager } from '../../../src/card-controller/preserved-frame-manager';
import {
  LiveProviderController,
  type LiveProviderControllerOptions,
} from '../../../src/components-lib/live/provider-controller';
import { dispatchLiveErrorEvent } from '../../../src/components-lib/live/utils/dispatch-live-error';
import { MEDIA_LOADING_TIMEOUT_SECONDS } from '../../../src/components-lib/media-load-watchdog-controller';
import { createMediaNotification } from '../../../src/components-lib/notification/media';
import type { ZoomSettingsObserved } from '../../../src/components-lib/zoom/types';
import type { LiveConfig } from '../../../src/config/schema/live';
import { localize } from '../../../src/localize/localize';
import type { MediaPlayerController } from '../../../src/types';
import { createCameraConfig, createConfig } from '../../config/test-utils';
import {
  callIntersectionHandler,
  createHASS,
  createLitElement,
  createMediaLoadedInfo,
  createMediaLoadedInfoEvent,
  createStateEntity,
  IntersectionObserverMock,
  setVisibilityState,
  setVisibilityStateAndDispatch,
} from '../../test-utils';
import { createMediaPlayerController } from './test-utils';

const TARGET_ID = 'office';
const CAMERA_ENTITY = 'camera.office';

const ZOOM: ZoomSettingsObserved = {
  zoom: 3,
  pan: { x: 20, y: 30 },
  isDefault: false,
  unzoomed: false,
};

const createLiveConfig = (live?: Record<string, unknown>): LiveConfig =>
  createConfig({ live: { lazy_load: false, ...live } }).live;

const createTestCamera = (
  config?: Record<string, unknown>,
  isInitialized = true,
): Camera => {
  const camera = mock<Camera>();
  camera.getConfig.mockReturnValue(
    createCameraConfig({ live_provider: 'go2rtc', ...config }),
  );
  camera.getID.mockReturnValue(String(config?.id ?? TARGET_ID));
  camera.isInitialized.mockReturnValue(isInitialized);
  return camera;
};

const createStateWatcher = (): StateWatcherSubscriptionInterface => {
  const stateWatcher = mock<StateWatcherSubscriptionInterface>();
  stateWatcher.subscribe.mockReturnValue(true);
  return stateWatcher;
};

const createHarness = (initialOptions?: Partial<LiveProviderControllerOptions>) => {
  const host = createLitElement();
  const options: LiveProviderControllerOptions = {
    hass: createHASS({ [CAMERA_ENTITY]: createStateEntity() }),
    camera: createTestCamera(),
    targetID: TARGET_ID,
    liveConfig: createLiveConfig(),
    cameraTitle: 'Office',
    zoomEnabled: true,
    forceSelected: false,
    mediaFailed: false,
    ...initialOptions,
  };
  const controller = new LiveProviderController(host, () => options);

  const getControllers = (): ReactiveController[] =>
    vi.mocked(host.addController).mock.calls.map(([added]) => added);

  const issueTriggers: IssueTriggerEventData[] = [];
  host.addEventListener('advanced-camera-card:issue:trigger', (ev: Event) => {
    issueTriggers.push((ev as CustomEvent<IssueTriggerEventData>).detail);
  });

  // Run a host update, as Lit would, on every controller added to the host.
  const update = (): void => {
    getControllers().forEach((added) => added.hostUpdate?.());
    getControllers().forEach((added) => added.hostUpdated?.());
  };

  getControllers().forEach((added) => added.hostConnected?.());
  update();

  // The controllers subscribe to document visibility, so disconnect them once
  // each test finishes.
  onTestFinished(() => getControllers().forEach((added) => added.hostDisconnected?.()));

  return {
    host,
    options,
    controller,
    issueTriggers,
    update,

    // Returns the AbortController that a test aborts to unload the media.
    loadMedia: (
      player: MediaPlayerController = createMediaPlayerController(),
    ): AbortController => {
      const abort = new AbortController();
      host.dispatchEvent(
        createMediaLoadedInfoEvent({
          info: createMediaLoadedInfo({
            targetID: TARGET_ID,
            mediaPlayerController: player,
          }),
          signal: abort.signal,
        }),
      );
      return abort;
    },
  };
};

const AWAITING_NOTIFICATION = createMediaNotification({
  icon: null,
  title: localize('error.awaiting_live'),
  targetTitle: 'Office',
});

// @vitest-environment jsdom
describe('LiveProviderController', () => {
  beforeAll(() => {
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    setVisibilityState('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should register itself with the host before any other controller', () => {
    const { host, controller } = createHarness();
    expect(vi.mocked(host.addController).mock.calls[0][0]).toBe(controller);
  });

  it.each<[string, Partial<LiveProviderControllerOptions>]>([
    ['the host has not been lazily loaded', { liveConfig: createConfig().live }],
    [
      'there is no hass',
      {
        hass: undefined,
        stateWatcher: createStateWatcher(),
        camera: createTestCamera({ camera_entity: CAMERA_ENTITY }),
      },
    ],
    ['there is no live config', { liveConfig: undefined }],
    ['there is no camera', { camera: undefined }],
  ])('should render nothing when %s', (_name, options) => {
    const { controller } = createHarness(options);
    expect(controller.getBlockingNotification()).toBeNull();
    expect(controller.getPlayerDetails()).toBeNull();
  });

  describe('should render a notification in place of the player', () => {
    it.each([
      [CameraLifecycleStatus.Initializing, 'error.camera_initializing', null],
      [CameraLifecycleStatus.Failed, 'error.camera_initialization', 'mdi:camera-off'],
    ])(
      'should render a notification for a camera with the lifecycle status %s',
      (status, localizationKey, icon) => {
        const { controller } = createHarness({
          camera: createTestCamera({}, false),
          cameraLifecycleState: { status },
        });
        expect(controller.getBlockingNotification()).toEqual(
          createMediaNotification({
            icon,
            title: localize(localizationKey),
            targetTitle: 'Office',
          }),
        );
        expect(controller.getPlayerDetails()).toBeNull();
      },
    );

    it('should render a notification for a camera that is not initialized', () => {
      const { controller } = createHarness({ camera: createTestCamera({}, false) });
      expect(controller.getBlockingNotification()).toEqual(AWAITING_NOTIFICATION);
      expect(controller.getPlayerDetails()).toBeNull();
    });

    it.each([['ha'], ['image']])(
      'should render a notification for a camera with the %s provider and no entity',
      (provider) => {
        const { controller } = createHarness({
          camera: createTestCamera({ live_provider: provider }),
        });
        expect(controller.getBlockingNotification()).toEqual(
          createMediaNotification({
            icon: 'mdi:camera',
            title: localize('error.configuration_error'),
            detail: localize('error.no_live_camera'),
            targetTitle: 'Office',
          }),
        );
        expect(controller.getPlayerDetails()).toBeNull();
      },
    );

    it.each<[string, Record<string, unknown>]>([
      ['an ha camera', { live_provider: 'ha' }],
      ['a camera set to always error', { always_error_if_entity_unavailable: true }],
    ])(
      'should render a notification when the entity of %s is not found',
      (_name, config) => {
        const { controller } = createHarness({
          hass: createHASS(),
          camera: createTestCamera({ camera_entity: CAMERA_ENTITY, ...config }),
        });
        expect(controller.getBlockingNotification()).toEqual(
          createMediaNotification({
            icon: 'mdi:camera',
            title: localize('error.configuration_error'),
            detail: localize('error.live_camera_not_found'),
            targetTitle: 'Office',
          }),
        );
        expect(controller.getPlayerDetails()).toBeNull();
      },
    );

    it('should render a notification when the entity of a camera set to always error is unavailable', () => {
      const { controller } = createHarness({
        hass: createHASS({
          [CAMERA_ENTITY]: createStateEntity({ state: 'unavailable' }),
        }),
        stateWatcher: createStateWatcher(),
        camera: createTestCamera({
          camera_entity: CAMERA_ENTITY,
          always_error_if_entity_unavailable: true,
        }),
      });

      expect(controller.getBlockingNotification()).toEqual(
        createMediaNotification({
          icon: 'mdi:cctv-off',
          title: localize('issues.media_unavailable.reasons.entity_unavailable'),
          targetTitle: 'Office',
        }),
      );
      expect(controller.getPlayerDetails()).toBeNull();
    });
  });

  describe('should render a player', () => {
    it('should render the player of the camera with a loading notification', () => {
      const { controller, options } = createHarness();
      expect(controller.getBlockingNotification()).toBeNull();
      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: options.camera, provider: 'go2rtc' },
        loadingIndicator: {
          type: 'notification',
          notification: AWAITING_NOTIFICATION,
          isDelayed: true,
        },
        isSized: false,
      });
    });

    it('should render a loading image with a loading icon', () => {
      const { controller, options } = createHarness({
        camera: createTestCamera({ camera_entity: CAMERA_ENTITY }),
      });
      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: options.camera, provider: 'go2rtc' },
        loadingIndicator: { type: 'icon', hasLoadingImage: true },
        isSized: false,
      });
    });

    it('should render a loading image for a camera with a preserved frame', () => {
      const preservedFrameManager = mock<PreservedFrameManager>();
      preservedFrameManager.has.mockReturnValue(true);
      const { controller } = createHarness({ preservedFrameManager });
      expect(controller.getPlayerDetails()).toMatchObject({
        loadingIndicator: { type: 'icon', hasLoadingImage: true },
      });
    });

    it('should render the loading notification at once instead of a loading image when the media has failed', () => {
      const { controller } = createHarness({
        camera: createTestCamera({ camera_entity: CAMERA_ENTITY }),
        mediaFailed: true,
      });
      expect(controller.getPlayerDetails()).toMatchObject({
        loadingIndicator: { type: 'notification', isDelayed: false },
      });
    });

    it('should not render a loading image over an image player', () => {
      const { controller, options } = createHarness({
        camera: createTestCamera({
          live_provider: 'image',
          camera_entity: CAMERA_ENTITY,
        }),
      });
      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: options.camera, provider: 'image' },
        loadingIndicator: { type: 'icon', hasLoadingImage: false },
        isSized: false,
      });
    });

    it('should render neither a loading image nor an indicator once media loads', () => {
      const { controller, options, loadMedia } = createHarness({
        camera: createTestCamera({ camera_entity: CAMERA_ENTITY }),
      });

      loadMedia();

      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: options.camera, provider: 'go2rtc' },
        isSized: true,
      });
    });

    it('should render no loading indicator over a player that reports an error', () => {
      const { host, controller } = createHarness();

      dispatchLiveErrorEvent(host);

      const details = controller.getPlayerDetails();
      assert(details);
      expect(details.loadingIndicator).toBeUndefined();
    });

    it('should size the frame once the loading image loads', () => {
      const { controller } = createHarness({
        camera: createTestCamera({ camera_entity: CAMERA_ENTITY }),
      });

      controller.handleLoadingImageLoaded(createMediaLoadedInfoEvent());

      expect(controller.getPlayerDetails()).toMatchObject({
        loadingIndicator: { type: 'icon', hasLoadingImage: true },
        isSized: true,
      });
    });

    it('should size the frame with the aspect ratio of the camera', () => {
      const { controller } = createHarness({
        camera: createTestCamera({ dimensions: { aspect_ratio: '16:9' } }),
      });
      expect(controller.getPlayerDetails()).toMatchObject({ isSized: true });
    });
  });

  describe('should keep playing the current stream during a substream transition', () => {
    const SD = createTestCamera({
      id: 'sd',
      camera_entity: CAMERA_ENTITY,
      dimensions: { aspect_ratio: '9:16' },
    });
    const HD = createTestCamera({
      id: 'hd',
      live_provider: 'jsmpeg',
      camera_entity: CAMERA_ENTITY,
    });

    // Create a harness whose host has loaded the SD stream and is waiting for the
    // HD stream to load.
    const createTransitionHarness = () => {
      const harness = createHarness({ camera: SD });
      harness.loadMedia();
      harness.options.camera = HD;
      harness.update();
      return harness;
    };

    it('should render both players until the next stream loads', () => {
      const { controller, loadMedia } = createTransitionHarness();
      expect(controller.isInSubstreamTransition()).toBe(true);
      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: SD, provider: 'go2rtc' },
        nextCameraProvider: { camera: HD, provider: 'jsmpeg' },
        loadingIndicator: { type: 'icon', hasLoadingImage: false },
        isSized: true,
      });

      loadMedia();

      expect(controller.isInSubstreamTransition()).toBe(false);
      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: HD, provider: 'jsmpeg' },
        isSized: true,
      });
    });

    it('should stop rendering the current player once the next stream fails', () => {
      const { host, controller } = createTransitionHarness();

      dispatchLiveErrorEvent(host);

      const details = controller.getPlayerDetails();
      assert(details);
      expect(details.currentCameraProvider).toEqual({ camera: HD, provider: 'jsmpeg' });
      expect(details.nextCameraProvider).toBeUndefined();
      expect(details.loadingIndicator).toBeUndefined();
    });

    it('should trigger an issue when the next stream does not load in time', () => {
      vi.useFakeTimers();
      const { controller, issueTriggers } = createTransitionHarness();

      vi.advanceTimersByTime(MEDIA_LOADING_TIMEOUT_SECONDS * 1000);

      expect(issueTriggers).toEqual([
        { key: 'media_unavailable', targetID: TARGET_ID, reason: 'not_loading' },
      ]);
      expect(controller.isInSubstreamTransition()).toBe(false);
    });

    it('should not trigger an issue after switching back to the current stream', () => {
      vi.useFakeTimers();
      const { controller, options, issueTriggers, update } = createTransitionHarness();

      options.camera = SD;
      update();
      vi.advanceTimersByTime(MEDIA_LOADING_TIMEOUT_SECONDS * 1000);

      expect(issueTriggers).toEqual([]);
      expect(controller.getPlayerDetails()).toEqual({
        currentCameraProvider: { camera: SD, provider: 'go2rtc' },
        isSized: true,
      });
    });

    it('should trigger an issue when the current stream stalls after switching back to it', async () => {
      const player = mock<MediaPlayerController>();
      player.subscribeLiveness = vi.fn(() => vi.fn());
      const { options, issueTriggers, loadMedia, update } = createHarness({
        camera: SD,
      });

      // `MediaPlayerLivenessDetector` only watches a host that is on screen, so
      // report the host as on screen to the detector's own observer, which is
      // the last one created.
      await callIntersectionHandler(
        true,
        vi.mocked(IntersectionObserver).mock.calls.length - 1,
      );
      loadMedia(player);

      options.camera = HD;
      update();

      options.camera = SD;
      update();

      vi.mocked(player.subscribeLiveness).mock.lastCall?.[0](false);

      expect(player.subscribeLiveness).toHaveBeenCalledTimes(2);
      expect(issueTriggers).toEqual([
        { key: 'media_unavailable', targetID: TARGET_ID, reason: 'stalled' },
      ]);
    });
  });

  describe('should apply the options on a host update', () => {
    it('should load a lazy host once it is selected', () => {
      const { options, controller, update } = createHarness({
        liveConfig: createConfig().live,
      });
      expect(controller.getPlayerDetails()).toBeNull();

      options.forceSelected = true;
      update();

      expect(controller.getPlayerDetails()).not.toBeNull();
    });

    it('should load a host once its live config stops lazy loading', () => {
      const { options, controller, update } = createHarness({
        liveConfig: createConfig().live,
      });

      options.liveConfig = createLiveConfig();
      update();

      expect(controller.getPlayerDetails()).not.toBeNull();
    });

    it('should keep a host loaded when its options have not changed', () => {
      const { controller, update } = createHarness({
        liveConfig: createLiveConfig({ lazy_unload: ['unselected'] }),
      });

      update();

      expect(controller.getPlayerDetails()).not.toBeNull();
    });

    it('should render the loading notification for a new camera after a player error', () => {
      const { host, options, controller, issueTriggers, update } = createHarness();
      dispatchLiveErrorEvent(host);
      expect(issueTriggers).toHaveLength(1);

      update();
      const details = controller.getPlayerDetails();
      assert(details);
      expect(details.loadingIndicator).toBeUndefined();

      options.camera = createTestCamera();
      update();

      expect(controller.getPlayerDetails()).toMatchObject({
        loadingIndicator: { type: 'notification' },
      });
    });
  });

  describe('should choose where the zoomer starts', () => {
    it('should start from the zoom last reported for the camera', () => {
      const { controller } = createHarness({ zoomSettingsObserved: ZOOM });
      expect(controller.getZoomStartSettings()).toBe(ZOOM);
    });

    it('should start from the zoom preserved with the frame of the camera', () => {
      const preservedFrameManager = mock<PreservedFrameManager>();
      preservedFrameManager.getZoom.mockReturnValue(ZOOM);
      const { controller } = createHarness({ preservedFrameManager });

      expect(controller.getZoomStartSettings()).toBe(ZOOM);
      expect(preservedFrameManager.getZoom).toHaveBeenCalledWith(TARGET_ID);
    });

    it.each<[string, Partial<LiveProviderControllerOptions>]>([
      ['there is no preserved frame manager', {}],
      [
        'there is no target',
        { targetID: undefined, preservedFrameManager: mock<PreservedFrameManager>() },
      ],
    ])('should have no start zoom when %s', (_name, options) => {
      const { controller } = createHarness(options);
      expect(controller.getZoomStartSettings()).toBeNull();
    });
  });

  describe('should decide whether to show the native controls', () => {
    it('should show the native controls by default', () => {
      const { controller } = createHarness();
      expect(controller.shouldShowBuiltinControls()).toBe(true);
    });

    it.each<[string, Partial<LiveProviderControllerOptions>]>([
      ['there is no live config', { liveConfig: undefined }],
      [
        'the config disables them',
        { liveConfig: createLiveConfig({ controls: { builtin: false } }) },
      ],
      ['zoom is disabled', { zoomEnabled: false }],
      ['the card is locked', { locked: true }],
    ])('should not show the native controls when %s', (_name, options) => {
      const { controller } = createHarness(options);
      expect(controller.shouldShowBuiltinControls()).toBe(false);
    });

    it('should not show the native controls while zoomed', () => {
      const { host, controller } = createHarness();
      vi.mocked(host.requestUpdate).mockClear();

      controller.setZoomed(true);
      expect(controller.shouldShowBuiltinControls()).toBe(false);
      expect(host.requestUpdate).toHaveBeenCalled();

      controller.setZoomed(false);
      expect(controller.shouldShowBuiltinControls()).toBe(true);
    });

    it('should not request an update when the zoomed state has not changed', () => {
      const { host, controller } = createHarness();
      vi.mocked(host.requestUpdate).mockClear();

      controller.setZoomed(false);

      expect(host.requestUpdate).not.toHaveBeenCalled();
    });
  });

  describe('should decide whether to prefer a stream with audio', () => {
    it('should prefer audio for a selected host that unmutes on load', () => {
      const { controller } = createHarness({
        forceSelected: true,
        liveConfig: createLiveConfig({ auto_unmute: ['selected'] }),
      });
      expect(controller.shouldPreferAudioStream()).toBe(true);
    });

    it.each<[string, Partial<LiveProviderControllerOptions>]>([
      [
        'the host is not selected',
        { liveConfig: createLiveConfig({ auto_unmute: ['selected'] }) },
      ],
      ['the config does not unmute on load', { forceSelected: true }],
      ['there is no live config', { forceSelected: true, liveConfig: undefined }],
    ])('should not prefer audio when %s', (_name, options) => {
      const { controller } = createHarness(options);
      expect(controller.shouldPreferAudioStream()).toBe(false);
    });
  });

  describe('should trigger an issue for media that does not load', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it('should trigger an issue when no media loads in time', () => {
      const { issueTriggers } = createHarness();

      vi.advanceTimersByTime(MEDIA_LOADING_TIMEOUT_SECONDS * 1000);

      expect(issueTriggers).toEqual([
        { key: 'media_unavailable', targetID: TARGET_ID, reason: 'not_loading' },
      ]);
    });

    it.each<[string, Partial<LiveProviderControllerOptions>]>([
      ['the host has not been lazily loaded', { liveConfig: createConfig().live }],
      [
        'the camera has a configuration error',
        { camera: createTestCamera({ live_provider: 'ha' }) },
      ],
    ])('should not trigger an issue when %s', (_name, options) => {
      const { issueTriggers } = createHarness(options);

      vi.advanceTimersByTime(MEDIA_LOADING_TIMEOUT_SECONDS * 1000);

      expect(issueTriggers).toEqual([]);
    });

    it('should not trigger a second issue for a player that reported an error', () => {
      const { host, issueTriggers, update } = createHarness();
      dispatchLiveErrorEvent(host);
      update();

      vi.advanceTimersByTime(MEDIA_LOADING_TIMEOUT_SECONDS * 1000);

      expect(issueTriggers).toEqual([
        { key: 'media_unavailable', targetID: TARGET_ID, reason: 'playback_error' },
      ]);
    });
  });

  describe('should preserve the frame of the loaded media', () => {
    it('should preserve the frame with its zoom when the media goes away', () => {
      const preservedFrameManager = mock<PreservedFrameManager>();
      const player = mock<MediaPlayerController>();
      const { loadMedia } = createHarness({
        preservedFrameManager,
        zoomSettingsObserved: ZOOM,
      });

      const abort = loadMedia(player);

      expect(preservedFrameManager.captureOnAbort).toHaveBeenCalledWith(
        TARGET_ID,
        player,
        abort.signal,
        expect.any(Function),
      );
      expect(preservedFrameManager.captureOnAbort.mock.calls[0][3]?.()).toBe(ZOOM);
    });

    it('should preserve the frame without a zoom when the host has none', () => {
      const preservedFrameManager = mock<PreservedFrameManager>();
      const { loadMedia } = createHarness({ preservedFrameManager });

      loadMedia();

      expect(preservedFrameManager.captureOnAbort.mock.calls[0][3]?.()).toBeNull();
    });

    it('should preserve the frame when the document is hidden', () => {
      const preservedFrameManager = mock<PreservedFrameManager>();
      preservedFrameManager.capture.mockResolvedValue();
      const player = mock<MediaPlayerController>();
      const { loadMedia } = createHarness({ preservedFrameManager });
      loadMedia(player);

      setVisibilityStateAndDispatch('hidden');

      expect(preservedFrameManager.capture).toHaveBeenCalledWith(
        TARGET_ID,
        player,
        null,
      );
    });
  });
});
