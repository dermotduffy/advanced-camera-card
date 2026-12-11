import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { HalfDuplexController } from '../../../src/components-lib/live/half-duplex-controller';
import type { MicrophoneHalfDuplexConfig } from '../../../src/config/schema/live';
import type { MediaPlayerController } from '../../../src/types';
import { createLitElement } from '../../test-utils';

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

const setup = (options?: {
  player?: MediaPlayerController | null;
  config?: Partial<MicrophoneHalfDuplexConfig>;
}) => {
  const host = createLitElement();
  const talkLimitCallback = vi.fn();
  const controller = new HalfDuplexController(host, talkLimitCallback);
  controller.setConfig({ ...CONFIG, ...options?.config });
  const player = options?.player === undefined ? createPlayer() : options.player;
  controller.setMediaPlayerController(player);
  return { host, controller, player, talkLimitCallback };
};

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

    it('should report the limit once it is reached', async () => {
      const { controller, talkLimitCallback } = setup();
      await controller.setMicrophoneMuted(false);

      await vi.advanceTimersByTimeAsync(59_999);
      expect(talkLimitCallback).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(talkLimitCallback).toHaveBeenCalledTimes(1);
      expect(controller.getStatus().remainingSeconds).toBe(0);
    });

    it('should stop counting once the user stops talking', async () => {
      const { controller, talkLimitCallback } = setup();
      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(55_000);

      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(talkLimitCallback).not.toHaveBeenCalled();
      expect(controller.getStatus().remainingSeconds).toBeNull();
    });

    it('should restart the allowance on each talk', async () => {
      const { controller, talkLimitCallback } = setup();
      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(50_000);
      await controller.setMicrophoneMuted(true);
      await vi.advanceTimersByTimeAsync(2_000);

      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(50_000);

      expect(talkLimitCallback).not.toHaveBeenCalled();
      expect(controller.getStatus().remainingSeconds).toBe(10);
    });

    it('should never limit talking when the limit is zero', async () => {
      const { controller, talkLimitCallback } = setup({
        config: { talk_limit_seconds: 0 },
      });
      await controller.setMicrophoneMuted(false);

      await vi.advanceTimersByTimeAsync(600_000);

      expect(talkLimitCallback).not.toHaveBeenCalled();
      expect(controller.getStatus().remainingSeconds).toBeNull();
    });

    it('should behave without config as unlimited with no delay', async () => {
      const host = createLitElement();
      const talkLimitCallback = vi.fn();
      const controller = new HalfDuplexController(host, talkLimitCallback);
      const player = createPlayer();
      controller.setMediaPlayerController(player);

      await controller.setMicrophoneMuted(false);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(talkLimitCallback).not.toHaveBeenCalled();

      await controller.setMicrophoneMuted(true);
      expect(controller.getStatus().phase).toBe('listening');
      expect(player.unmute).toHaveBeenCalled();
    });
  });

  it('should drop all timers and state when the host disconnects', async () => {
    const { controller, player, talkLimitCallback } = setup();
    await controller.setMicrophoneMuted(false);
    await controller.setMicrophoneMuted(true);

    controller.hostDisconnected();
    await vi.advanceTimersByTimeAsync(600_000);

    expect(controller.getStatus().phase).toBe('listening');
    expect(player?.unmute).not.toHaveBeenCalled();
    expect(talkLimitCallback).not.toHaveBeenCalled();
  });
});
