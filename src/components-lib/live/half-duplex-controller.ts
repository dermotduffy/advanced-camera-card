import type { ReactiveController, ReactiveControllerHost } from 'lit';

import type { MicrophoneHalfDuplexConfig } from '../../config/schema/live.js';
import type { MediaPlayerController } from '../../types.js';
import { Timer } from '../../utils/timer.js';
import type { MediaActionsController } from '../media-actions-controller.js';

const TALK_LIMIT_COUNTDOWN_SECONDS = 10;

// `listening`: the camera is heard and the user is not talking.
// `talking`: the user is talking, so the camera audio is muted.
// `switching`: the user stopped talking but the camera may not have switched
// back to listening yet, so its audio stays muted a little longer.
export type HalfDuplexPhase = 'listening' | 'talking' | 'switching';

export interface HalfDuplexStatus {
  phase: HalfDuplexPhase;

  // Whole seconds of talk time left, only during the countdown to the limit.
  remainingSeconds: number | null;
}

/**
 * Drives the audio of a half-duplex camera from the microphone mute state.
 *
 * Such a camera silences its own microphone while it plays the user's voice,
 * so while talking there is nothing to hear but the tail of the user's own
 * words as the camera switches back. Its audio is therefore muted while
 * talking, and restored a configurable delay after the user stops. The media
 * actions controller is held meanwhile, so that none of its automatic unmutes
 * plays the camera: a call answered as the user talks is unmuted (per
 * `live.auto_unmute`) once they listen. Talking is also limited in time, with a
 * countdown before the limit.
 */
export class HalfDuplexController implements ReactiveController {
  private _host: ReactiveControllerHost;
  private _mediaActionsController: MediaActionsController;
  private _talkLimitCallback: () => void;

  private _config: MicrophoneHalfDuplexConfig | null = null;
  private _mediaPlayerController: MediaPlayerController | null = null;

  private _phase: HalfDuplexPhase = 'listening';
  private _talkStart: Date | null = null;

  // A camera the user had muted before talking stays muted afterwards.
  private _restoreAudio = false;

  private _listenTimer = new Timer();
  private _talkLimitTimer = new Timer();
  private _countdownTimer = new Timer();

  constructor(
    host: ReactiveControllerHost,
    mediaActionsController: MediaActionsController,
    talkLimitCallback: () => void,
  ) {
    this._host = host;
    this._mediaActionsController = mediaActionsController;
    this._talkLimitCallback = talkLimitCallback;
    host.addController(this);
  }

  public setConfig(config: MicrophoneHalfDuplexConfig): void {
    this._config = config;
  }

  public setMediaPlayerController(controller: MediaPlayerController | null): void {
    this._mediaPlayerController = controller;
  }

  public getStatus(): HalfDuplexStatus {
    return { phase: this._phase, remainingSeconds: this._getCountdownSeconds() };
  }

  public async setMicrophoneMuted(muted: boolean): Promise<void> {
    if (!muted && this._phase !== 'talking') {
      await this._startTalking();
    } else if (muted && this._phase === 'talking') {
      this._stopTalking();
    }
  }

  public hostDisconnected(): void {
    this._listenTimer.stop();
    this._talkLimitTimer.stop();
    this._countdownTimer.stop();
    this._phase = 'listening';
    this._talkStart = null;
    this._restoreAudio = false;
    this._mediaActionsController.setAudioHeld(false);
  }

  private async _startTalking(): Promise<void> {
    // Talking again while switching: the audio is still muted from the previous
    // talk, so what to restore was decided then.
    const switching = this._phase === 'switching';
    this._listenTimer.stop();

    this._phase = 'talking';
    this._mediaActionsController.setAudioHeld(true);
    this._talkStart = new Date();
    this._startTalkLimit();
    this._host.requestUpdate();

    const player = this._mediaPlayerController;
    if (!switching && player) {
      this._restoreAudio = !player.isMuted();
    }
    await player?.mute();
  }

  private _stopTalking(): void {
    this._talkLimitTimer.stop();
    this._countdownTimer.stop();
    this._talkStart = null;

    const delay = this._config?.listen_delay_seconds ?? 0;
    if (delay > 0) {
      this._phase = 'switching';
      this._listenTimer.start(delay, () => void this._startListening());
    } else {
      void this._startListening();
    }
    this._host.requestUpdate();
  }

  private async _startListening(): Promise<void> {
    this._phase = 'listening';
    this._mediaActionsController.setAudioHeld(false);
    this._host.requestUpdate();

    const restoreAudio = this._restoreAudio;
    this._restoreAudio = false;
    if (restoreAudio) {
      await this._mediaPlayerController?.unmute();
    }
  }

  private _startTalkLimit(): void {
    const limit = this._config?.talk_limit_seconds ?? 0;
    if (limit <= 0) {
      return;
    }
    this._talkLimitTimer.start(limit, () => this._talkLimitCallback());

    // Re-renders so that the countdown moves.
    this._countdownTimer.startRepeated(1, () => this._host.requestUpdate());
  }

  private _getCountdownSeconds(): number | null {
    const limit = this._config?.talk_limit_seconds ?? 0;
    if (!this._talkStart || limit <= 0) {
      return null;
    }
    const elapsedSeconds = (new Date().getTime() - this._talkStart.getTime()) / 1000;
    const remaining = Math.max(0, Math.ceil(limit - elapsedSeconds));
    return remaining <= TALK_LIMIT_COUNTDOWN_SECONDS ? remaining : null;
  }
}
