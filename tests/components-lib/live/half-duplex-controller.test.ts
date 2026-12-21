import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManagerReadOnlyConfigStore } from '../../../src/camera-manager/store';
import type { CallSession } from '../../../src/card-controller/call/types';
import {
  getHalfDuplexStatusText,
  HalfDuplexController,
  type HalfDuplexPhase,
} from '../../../src/components-lib/live/half-duplex-controller';
import { MediaActionsController } from '../../../src/components-lib/media-actions-controller';
import type { MicrophoneHalfDuplexConfig } from '../../../src/config/schema/live';
import type { MediaPlayerController, MediaPlayerElement } from '../../../src/types';
import { createGeneralAction } from '../../../src/utils/action';
import { createConfig } from '../../config/test-utils';
import {
  createLitElement,
  createParent,
  flushPromises,
  IntersectionObserverMock,
  MutationObserverMock,
} from '../../test-utils';
import { createView } from '../../view/test-utils';

const CONFIG: MicrophoneHalfDuplexConfig = {
  listen_delay_seconds: 1.5,
  talk_limit_seconds: 60,
  type: 'momentary',
};

const createPlayer = (muted = false): MediaPlayerController => {
  const player = mock<MediaPlayerController>();
  let isMuted = muted;
  player.isMuted.mockImplementation(() => isMuted);
  player.mute.mockImplementation(async () => {
    isMuted = true;
  });
  player.unmute.mockImplementation(async () => {
    isMuted = false;
  });
  return player;
};

const createMicrophoneConfig = (options?: {
  mode?: 'full_duplex' | 'half_duplex';
  config?: Partial<MicrophoneHalfDuplexConfig>;
}) =>
  createConfig({
    live: {
      microphone: {
        mode: options?.mode ?? 'half_duplex',
        half_duplex: { ...CONFIG, ...options?.config },
      },
    },
  }).live.microphone;

const setup = (options?: {
  player?: MediaPlayerController | null;
  config?: Partial<MicrophoneHalfDuplexConfig>;
  mediaActionsController?: MediaActionsController;
}) => {
  const host = createLitElement();
  const actionHandler = vi.fn();
  host.addEventListener('advanced-camera-card:action:execution-request', actionHandler);
  const mediaActionsController =
    options?.mediaActionsController ?? mock<MediaActionsController>();
  const controller = new HalfDuplexController(host, mediaActionsController);
  controller.setConfig(createMicrophoneConfig({ config: options?.config }));
  const player = options?.player === undefined ? createPlayer() : options.player;
  controller.setMediaPlayerController(player);
  return { host, controller, player, actionHandler, mediaActionsController };
};

const microphoneMuteRequest = expect.objectContaining({
  detail: { actions: createGeneralAction('microphone_mute') },
});

// @vitest-environment jsdom
describe('HalfDuplexController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should register with its host and start listening', () => {
    const { host, controller } = setup();

    expect(host.addController).toHaveBeenCalledWith(controller);
    expect(controller.getStatus()).toEqual({
      phase: 'listening',
      remainingSeconds: null,
    });
  });

  describe('talking', () => {
    it('should mute the camera while the microphone is unmuted', async () => {
      const { controller, player, host } = setup();

      await controller.setMicrophoneMuted(false);

      expect(controller.getStatus().phase).toBe('talking');
      expect(player?.mute).toHaveBeenCalled();
      expect(host.requestUpdate).toHaveBeenCalled();
    });

    it('should do nothing while the microphone stays muted', async () => {
      const { controller, player } = setup();

      await controller.setMicrophoneMuted(true);

      expect(controller.getStatus().phase).toBe('listening');
      expect(player?.mute).not.toHaveBeenCalled();
    });

    it('should not act again on a repeated unmute', async () => {
      const { controller, player } = setup();

      await controller.setMicrophoneMuted(false);
      await controller.setMicrophoneMuted(false);

      expect(player?.mute).toHaveBeenCalledTimes(1);
    });

    it('should track the phase without a media player', async () => {
      const { controller } = setup({ player: null });

      await controller.setMicrophoneMuted(false);
      expect(controller.getStatus().phase).toBe('talking');

      await controller.setMicrophoneMuted(true);
      vi.advanceTimersByTime(1500);
      expect(controller.getStatus().phase).toBe('listening');
    });
  });

  describe('releasing', () => {
    it('should switch, then restore the camera audio after the delay', async () => {
      const { controller, player } = setup();
      await controller.setMicrophoneMuted(false);

      await controller.setMicrophoneMuted(true);
      expect(controller.getStatus().phase).toBe('switching');
      expect(player?.unmute).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1499);
      expect(player?.unmute).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(controller.getStatus().phase).toBe('listening');
      expect(player?.unmute).toHaveBeenCalledTimes(1);
    });

    it('should hold the camera audio from the media actions until listening', async () => {
      const { controller, mediaActionsController } = setup();

      await controller.setMicrophoneMuted(false);
      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(1499);
      expect(mediaActionsController.setAudioHeld).toHaveBeenLastCalledWith(true);

      await vi.advanceTimersByTimeAsync(1);
      expect(mediaActionsController.setAudioHeld).toHaveBeenLastCalledWith(false);
    });

    it('should restore the camera audio immediately without a delay', async () => {
      const { controller, player } = setup({ config: { listen_delay_seconds: 0 } });
      await controller.setMicrophoneMuted(false);

      await controller.setMicrophoneMuted(true);

      expect(controller.getStatus().phase).toBe('listening');
      expect(player?.unmute).toHaveBeenCalled();
    });

    it('should leave deliberately muted camera audio muted', async () => {
      const { controller, player } = setup({ player: createPlayer(true) });
      await controller.setMicrophoneMuted(false);

      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(1500);

      expect(controller.getStatus().phase).toBe('listening');
      expect(player?.unmute).not.toHaveBeenCalled();
    });

    it('should talk again while switching without restoring in between', async () => {
      const { controller, player } = setup();
      await controller.setMicrophoneMuted(false);
      await controller.setMicrophoneMuted(true);

      await vi.advanceTimersByTimeAsync(500);
      await controller.setMicrophoneMuted(false);
      expect(controller.getStatus().phase).toBe('talking');

      // The switch timer from the first release must not fire mid-talk.
      await vi.advanceTimersByTimeAsync(5000);
      expect(player?.unmute).not.toHaveBeenCalled();

      // The audio audible before the first talk is still restored at the end.
      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(1500);
      expect(player?.unmute).toHaveBeenCalledTimes(1);
    });
  });

  describe('talk limit', () => {
    it('should count down only near the limit', async () => {
      const { controller, host } = setup();
      await controller.setMicrophoneMuted(false);
      vi.mocked(host.requestUpdate).mockClear();

      await vi.advanceTimersByTimeAsync(49_000);
      expect(controller.getStatus()).toEqual({
        phase: 'talking',
        remainingSeconds: null,
      });

      await vi.advanceTimersByTimeAsync(1_000);
      expect(controller.getStatus().remainingSeconds).toBe(10);

      await vi.advanceTimersByTimeAsync(7_500);
      expect(controller.getStatus().remainingSeconds).toBe(3);

      // Re-rendered every second so the countdown moves.
      expect(host.requestUpdate).toHaveBeenCalledTimes(57);
    });

    it('should mute the microphone once the limit is reached', async () => {
      const { controller, actionHandler } = setup();
      await controller.setMicrophoneMuted(false);

      await vi.advanceTimersByTimeAsync(59_999);
      expect(actionHandler).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(actionHandler).toHaveBeenCalledTimes(1);
      expect(actionHandler).toHaveBeenCalledWith(microphoneMuteRequest);
      expect(controller.getStatus().remainingSeconds).toBe(0);
    });

    it('should stop counting once the user stops talking', async () => {
      const { controller, actionHandler } = setup();
      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(55_000);

      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(actionHandler).not.toHaveBeenCalled();
      expect(controller.getStatus().remainingSeconds).toBeNull();
    });

    it('should restart the allowance on each talk', async () => {
      const { controller, actionHandler } = setup();
      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(50_000);
      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(2_000);

      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(50_000);

      expect(actionHandler).not.toHaveBeenCalled();
      expect(controller.getStatus().remainingSeconds).toBe(10);
    });

    it('should never limit talking when the limit is zero', async () => {
      const { controller, actionHandler } = setup({
        config: { talk_limit_seconds: 0 },
      });
      await controller.setMicrophoneMuted(false);

      await vi.advanceTimersByTimeAsync(600_000);

      expect(actionHandler).not.toHaveBeenCalled();
      expect(controller.getStatus().remainingSeconds).toBeNull();
    });

    it('should behave without config as unlimited with no delay', async () => {
      const host = createLitElement();
      const actionHandler = vi.fn();
      host.addEventListener(
        'advanced-camera-card:action:execution-request',
        actionHandler,
      );
      const controller = new HalfDuplexController(host, mock<MediaActionsController>());
      const player = createPlayer();
      controller.setMediaPlayerController(player);

      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(actionHandler).not.toHaveBeenCalled();

      await controller.setMicrophoneMuted(true);
      expect(controller.getStatus().phase).toBe('listening');
      expect(player.unmute).toHaveBeenCalled();
    });
  });

  it('should drop all timers and state when the host disconnects', async () => {
    const { controller, player, actionHandler, mediaActionsController } = setup();
    await controller.setMicrophoneMuted(false);
    await controller.setMicrophoneMuted(true);

    controller.hostDisconnected();
    await vi.advanceTimersByTimeAsync(600_000);

    expect(controller.getStatus().phase).toBe('listening');
    expect(player?.unmute).not.toHaveBeenCalled();
    expect(actionHandler).not.toHaveBeenCalled();
    expect(mediaActionsController.setAudioHeld).toHaveBeenLastCalledWith(false);
  });

  describe('per camera', () => {
    const CAMERA_ID = 'camera';
    const OTHER_CAMERA_ID = 'other-camera';

    const createCall = (cameraID: string): CallSession => ({
      cameraID,
      previousView: createView(),
      inbound: false,
      answered: true,
    });

    const createStore = (twoWayAudioCameras: number) => {
      const store = mock<CameraManagerReadOnlyConfigStore>();
      store.getAllDependentCameras.mockImplementation(
        (cameraID, capability) =>
          new Set(
            cameraID === CAMERA_ID && capability === '2-way-audio' && twoWayAudioCameras
              ? [CAMERA_ID]
              : [],
          ),
      );
      return store;
    };

    const createController = (mode: 'full_duplex' | 'half_duplex' = 'half_duplex') => {
      const controller = new HalfDuplexController(
        createLitElement(),
        mock<MediaActionsController>(),
      );
      controller.setConfig(createMicrophoneConfig({ mode }));
      return controller;
    };

    it.each([
      // [mode, call, selected camera, two-way audio cameras, talk available,
      //  microphone muted]
      ['full_duplex', 'none', 'this', 0, false, null],
      ['full_duplex', 'none', 'this', 1, false, null],
      ['full_duplex', 'none', 'other', 0, false, null],
      ['full_duplex', 'none', 'other', 1, false, null],
      ['full_duplex', 'this', 'this', 0, false, null],
      ['full_duplex', 'this', 'this', 1, false, null],
      ['full_duplex', 'this', 'other', 0, false, null],
      ['full_duplex', 'this', 'other', 1, false, null],
      ['full_duplex', 'another', 'this', 0, false, null],
      ['full_duplex', 'another', 'this', 1, false, null],
      ['full_duplex', 'another', 'other', 0, false, null],
      ['full_duplex', 'another', 'other', 1, false, null],
      ['half_duplex', 'none', 'this', 0, false, true],
      ['half_duplex', 'none', 'this', 1, true, true],
      ['half_duplex', 'none', 'other', 0, false, true],
      ['half_duplex', 'none', 'other', 1, false, true],
      ['half_duplex', 'this', 'this', 0, false, false],
      ['half_duplex', 'this', 'this', 1, false, false],
      ['half_duplex', 'this', 'other', 0, false, false],
      ['half_duplex', 'this', 'other', 1, false, false],
      ['half_duplex', 'another', 'this', 0, false, true],
      ['half_duplex', 'another', 'this', 1, false, true],
      ['half_duplex', 'another', 'other', 0, false, true],
      ['half_duplex', 'another', 'other', 1, false, true],
    ] as const)(
      'should offer talk only before a call on the selected two-way audio camera, and silence only the call camera while talking (%s, call: %s, selected: %s, two-way audio cameras: %i)',
      (mode, call, selected, twoWayAudioCameras, talkAvailable, microphoneMuted) => {
        const controller = createController(mode);
        const callSession =
          call === 'none'
            ? null
            : createCall(call === 'this' ? CAMERA_ID : OTHER_CAMERA_ID);

        expect(
          controller.isTalkAvailable({
            cameraID: CAMERA_ID,
            selectedCameraID: selected === 'this' ? CAMERA_ID : OTHER_CAMERA_ID,
            call: callSession,
            store: createStore(twoWayAudioCameras),
          }),
        ).toBe(talkAvailable);

        // While the user talks.
        expect(
          controller.getMicrophoneMuted({
            cameraID: CAMERA_ID,
            call: callSession,
            microphoneState: {
              connected: true,
              muted: false,
              forbidden: false,
            },
          }),
        ).toBe(microphoneMuted);
      },
    );

    it('should offer no talk button without a camera', () => {
      // A store that would offer two-way audio for any camera.
      const store = mock<CameraManagerReadOnlyConfigStore>();
      store.getAllDependentCameras.mockReturnValue(new Set([CAMERA_ID]));

      expect(
        createController().isTalkAvailable({
          cameraID: null,
          selectedCameraID: null,
          call: null,
          store,
        }),
      ).toBe(false);
    });

    it('should keep the call camera audio while the microphone is muted', () => {
      const controller = createController();
      const call = createCall(CAMERA_ID);

      expect(
        controller.getMicrophoneMuted({
          cameraID: CAMERA_ID,
          call,
          microphoneState: { connected: true, muted: true, forbidden: false },
        }),
      ).toBe(true);
      expect(
        controller.getMicrophoneMuted({
          cameraID: CAMERA_ID,
          call,
          microphoneState: null,
        }),
      ).toBe(true);
    });

    it('should not drive the camera audio without config', () => {
      expect(
        new HalfDuplexController(
          createLitElement(),
          mock<MediaActionsController>(),
        ).getMicrophoneMuted({
          cameraID: CAMERA_ID,
          call: createCall(CAMERA_ID),
          microphoneState: null,
        }),
      ).toBeNull();
    });
  });

  // The live carousel drives the same camera audio from both controllers, in
  // this order, with the default `live.auto_unmute: ['microphone', 'call']`.
  describe('alongside the media actions controller', () => {
    beforeAll(() => {
      vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
      vi.stubGlobal('MutationObserver', MutationObserverMock);
    });

    afterAll(() => {
      vi.unstubAllGlobals();
    });

    const createElement = (
      player: MediaPlayerController | null,
    ): MediaPlayerElement<HTMLVideoElement> =>
      Object.assign(document.createElement('video'), {
        getMediaPlayerController: vi.fn().mockResolvedValue(player),
      });

    const createMediaActionsController = async (
      element: MediaPlayerElement,
    ): Promise<MediaActionsController> => {
      const mediaActionsController = new MediaActionsController();
      onTestFinished(() => mediaActionsController.destroy());
      mediaActionsController.setOptions({
        playerSelector: 'video',
        autoUnmuteConditions: ['microphone', 'call'],
      });
      mediaActionsController.setRoot(createParent({ children: [element] }));
      await mediaActionsController.setTarget(0, true);
      return mediaActionsController;
    };

    it('should unmute a call answered as the user talks only once they listen', async () => {
      const player = createPlayer(true);
      const mediaActionsController = await createMediaActionsController(
        createElement(player),
      );
      const { controller } = setup({ player, mediaActionsController });

      // The first press installs the call before it unmutes the microphone, so
      // the carousel sees the call answered first, then the microphone unmuted
      // while the call-answer unmute still waits for the player.
      mediaActionsController.setCallAnswered(true);
      void controller.setMicrophoneMuted(false);
      await flushPromises();
      expect(player.isMuted()).toBe(true);

      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(1499);
      expect(player.isMuted()).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      expect(player.isMuted()).toBe(false);
    });

    it('should keep the call camera muted when its sub-stream loads as the user talks', async () => {
      // The call opened on a sub-stream, whose player is still loading.
      const element = createElement(null);
      const mediaActionsController = await createMediaActionsController(element);
      const { controller } = setup({ player: null, mediaActionsController });

      void controller.setMicrophoneMuted(false);
      mediaActionsController.setCallAnswered(true);
      await flushPromises();

      // A new player starts muted.
      const player = createPlayer(true);
      vi.mocked(element.getMediaPlayerController).mockResolvedValue(player);
      element.dispatchEvent(new Event('advanced-camera-card:media:loaded'));
      await flushPromises();
      expect(player.isMuted()).toBe(true);

      // The carousel passes the new player on at its next update.
      controller.setMediaPlayerController(player);
      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(1500);
      expect(player.isMuted()).toBe(false);
    });
  });
});

describe('getHalfDuplexStatusText', () => {
  it.each([
    // [connecting, remaining seconds, call active, phase, text]
    [true, 5, true, 'talking', 'Connecting…'],
    [true, null, false, 'listening', 'Connecting…'],
    [false, 5, true, 'talking', 'Talking (5s left)'],
    [false, 0, false, 'listening', 'Talking (0s left)'],
    [false, null, false, 'listening', 'Hold to talk'],
    [false, null, false, 'switching', 'Switching…'],
    [false, null, true, 'listening', 'Listening'],
    [false, null, true, 'talking', 'Talking'],
    [false, null, true, 'switching', 'Switching…'],
  ] as const)(
    'connecting %s, %s seconds left, call active %s, %s: %s',
    (
      connecting: boolean,
      remainingSeconds: number | null,
      callActive: boolean,
      phase: HalfDuplexPhase,
      text: string,
    ) => {
      expect(
        getHalfDuplexStatusText({
          status: { phase, remainingSeconds },
          connecting,
          callActive,
          talkLabel: 'Hold to talk',
        }),
      ).toBe(text);
    },
  );
});
