import { expect, type Locator, type Page } from 'playwright/test';

import {
  CAMERA_ENTITY_TEST_SIGNAL,
  GO2RTC_URL,
  VIDEO_SIZE_TEST_SIGNAL,
} from '../../../sandbox/setup/const';
import type { Go2RTCMode, LiveProvider } from '../../../src/config/schema/cameras';
import type { Size } from '../../../src/utils/basic';
import { expectToPlay, showCard, type PlaybackWatch } from '../test-utils';

// @ 25fps, 1 second without a frame is considered a stall.
const STALL_SECONDS = 1;

// For MJPEG, WebRTC and HLS no player deletes buffered video within a minute of
// starting, so watching for 2s is sufficient.
export const SHORT_WATCH: PlaybackWatch = {
  watchSeconds: 2,
  frameTimeoutSeconds: STALL_SECONDS,
};

// The `ha` provider shows a WebRTC stream on this element.
export const VIDEO_SURFACE_HA_PROVIDER_WEBRTC =
  'advanced-camera-card-ha-web-rtc-player:not(.hidden) video';

// The `go2rtc` provider shows a WebRTC or MSE stream on this element.
export const VIDEO_SURFACE_GO2RTC_PROVIDER = 'advanced-camera-card-live-go2rtc video';

const GO2RTC_WATCHES: Record<Go2RTCMode, PlaybackWatch> = {
  mjpeg: SHORT_WATCH,

  // go2rtc sends only the keyframes over MP4, one every 2s, so it needs longer
  // timeouts.
  mp4: { watchSeconds: 6, frameTimeoutSeconds: 3 },

  // MSE is watched longer to catch stalls from deleting buffered video, which
  // starts ~5s in for `go2rtc` and ~15s in for `go2rtc-experimental`.
  mse: { watchSeconds: 20, frameTimeoutSeconds: STALL_SECONDS },

  webrtc: SHORT_WATCH,
};

/**
 * Play a go2rtc stream in a card with the given provider and mode, and fail if
 * playback stalls. `surface` is the element the provider shows the stream on.
 */
export const expectGo2RTCToPlay = async (
  page: Page,
  provider: LiveProvider,
  mode: Go2RTCMode,
  surface: 'img' | 'video',
  stream = 'test_signal',
): Promise<void> => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: [
      {
        live_provider: provider,
        go2rtc: { url: GO2RTC_URL, stream, modes: [mode] },
      },
    ],
  });

  await expectToPlay(
    card.locator(`advanced-camera-card-live-${provider} ${surface}`),
    VIDEO_SIZE_TEST_SIGNAL,
    GO2RTC_WATCHES[mode],
  );
};

/**
 * Play a Home Assistant camera in a card with the given provider, and fail if
 * playback stalls. `surface` is the element the provider shows the camera on.
 */
export const expectCameraEntityToPlay = async (
  page: Page,
  provider: LiveProvider,
  surface: string,
  watch: PlaybackWatch,
  cameraEntity = CAMERA_ENTITY_TEST_SIGNAL,
  size = VIDEO_SIZE_TEST_SIGNAL,
): Promise<void> => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: [{ camera_entity: cameraEntity, live_provider: provider }],
  });

  await expectToPlay(
    card.locator(`advanced-camera-card-live-${provider} ${surface}`),
    size,
    watch,
  );
};

/**
 * Fail unless the card's live view shows the camera and plays it without
 * stalling. `cameraID` is the camera's `id`, or its entity when it has none, and
 * `surface` is the element the camera's provider shows the stream on.
 */
export const expectLiveToPlay = async (
  card: Locator,
  cameraID: string,
  size: Size,
  surface: string,
): Promise<void> => {
  const provider = card.locator(
    `advanced-camera-card-live-provider[target-id="${cameraID}"]`,
  );
  await expect(provider).toBeInViewport();
  await expectToPlay(provider.locator(surface), size, SHORT_WATCH);
};

export const getNextCameraButton = (card: Locator): Locator =>
  card.locator(
    'advanced-camera-card-next-previous-control[slot="right"] ha-icon-button',
  );
