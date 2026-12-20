import type { ReactiveController, ReactiveControllerHost } from 'lit';

import type { Camera } from '../../camera-manager/camera';
import type { MediaLoadedInfoEventDetail, MediaPlayerController } from '../../types';
import { onAbort } from '../../utils/abort-signal';

const MEDIA_LOADED_EVENT = 'advanced-camera-card:media:loaded';
const ISSUE_TRIGGER_EVENT = 'advanced-camera-card:issue:trigger';

export interface LiveSubstreamTransitionControllerOptions {
  camera?: Camera;
  targetID?: string;
}

interface Stream {
  camera: Camera;
  targetID: string;

  mediaPlayerController?: MediaPlayerController;
}

/**
 * Decides whether a live provider keeps playing its current stream until the
 * next one loads.
 *
 * A live provider switches streams when the card turns a substream of its camera
 * on or off:
 * - The user selects a substream (e.g. from the menu).
 * - An automation selects a substream (e.g. a high resolution one in fullscreen).
 * - A call starts or ends that uses a stream other than the one playing (e.g.
 *   switching to a substream with 2-way audio, when the initial stream for a
 *   camera does not support it).
 * - The URL of the dashboard selects a substream.
 *
 * Out of scope: This controller is not involved with these similar sounding
 * changes that do not involve substreams:
 * - The user changes to another camera, as each camera has its own live provider.
 * - A player changes how it receives the same stream (e.g. to WebRTC), as the live
 *   provider keeps the same player.
 */
export class LiveSubstreamTransitionController implements ReactiveController {
  private _host: ReactiveControllerHost & HTMLElement;
  private _getOptions: () => LiveSubstreamTransitionControllerOptions;

  // The current stream, which the host keeps playing while the next stream loads.
  // Null when no stream has loaded, or the current one has gone away or failed.
  private _currentStream: Stream | null = null;

  constructor(
    host: ReactiveControllerHost & HTMLElement,
    getOptions: () => LiveSubstreamTransitionControllerOptions,
  ) {
    this._host = host;
    this._getOptions = getOptions;
    host.addController(this);
  }

  public hostConnected(): void {
    this._host.addEventListener(MEDIA_LOADED_EVENT, this._handleMediaLoaded);
    this._host.addEventListener(ISSUE_TRIGGER_EVENT, this._handleIssueTrigger);
  }

  public hostDisconnected(): void {
    this._host.removeEventListener(MEDIA_LOADED_EVENT, this._handleMediaLoaded);
    this._host.removeEventListener(ISSUE_TRIGGER_EVENT, this._handleIssueTrigger);
    this._currentStream = null;
  }

  /**
   * Get the camera of the stream that the next stream is replacing, or null when
   * there is no next stream.
   */
  public getCameraBeingReplaced(): Camera | null {
    return this._getStreamBeingReplaced()?.camera ?? null;
  }

  // Get the stream that the next stream is replacing, or null when there is no
  // next stream.
  private _getStreamBeingReplaced(): Stream | null {
    const { camera: nextCamera, targetID } = this._getOptions();
    return this._currentStream &&
      nextCamera &&
      this._currentStream.targetID === targetID &&
      this._currentStream.camera.getID() !== nextCamera.getID()
      ? this._currentStream
      : null;
  }

  private _handleMediaLoaded = (ev: CustomEvent<MediaLoadedInfoEventDetail>): void => {
    const { camera, targetID } = this._getOptions();
    if (!camera || !targetID) {
      return;
    }

    // Copy mute state from current to next stream.
    const currentMediaPlayerController =
      this._getStreamBeingReplaced()?.mediaPlayerController;
    const nextMediaPlayerController = ev.detail.info.mediaPlayerController;
    if (currentMediaPlayerController && nextMediaPlayerController) {
      (currentMediaPlayerController.isMuted()
        ? nextMediaPlayerController.mute()
        : nextMediaPlayerController.unmute()
      ).catch(() => {});
    }

    // The stream that just loaded is the current stream from now on.
    const stream = {
      camera,
      targetID,
      mediaPlayerController: nextMediaPlayerController,
    };
    this._setCurrentStream(stream);

    onAbort(ev.detail.signal, () => {
      // The host may have loaded another stream before this one went away.
      if (this._currentStream === stream) {
        this._setCurrentStream(null);
      }
    });
  };

  // When an issue is triggered (e.g. the next stream does not load in time),
  // forget the current stream so that the host shows the failure instead.
  private _handleIssueTrigger = (): void => this._setCurrentStream(null);

  private _setCurrentStream(currentStream: Stream | null): void {
    this._currentStream = currentStream;
    this._host.requestUpdate();
  }
}
