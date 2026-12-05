import { test, type Page } from 'playwright/test';

import type { Go2RTCMode, LiveProvider } from '../../../src/config/schema/cameras';
import { expectToPlay, showCard, type PlaybackWatch } from '../test-utils';

// @ 25fps, 1 second without a frame is considered a stall.
const STALL_SECONDS = 1;

// For MJPEG/WebRTC no player deletes buffered video mid-stream, so watching for
// 2s is sufficient.
const SHORT_WATCH: PlaybackWatch = {
  watchSeconds: 2,
  frameTimeoutSeconds: STALL_SECONDS,
};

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
  stream = 'office',
): Promise<void> => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: [
      {
        live_provider: provider,
        go2rtc: { url: 'http://acc-e2e-test-go2rtc:1984', stream, modes: [mode] },
      },
    ],

    // The loading screen fades out over the playing video, so turn it off to
    // keep it out of the screenshot.
    performance: { features: { card_loading_indicator: false } },
  });

  await expectToPlay(
    card.locator(`advanced-camera-card-live-${provider} ${surface}`),
    GO2RTC_WATCHES[mode],
  );

  await test.info().attach('card', {
    body: await card.screenshot(),
    contentType: 'image/png',
  });
};
