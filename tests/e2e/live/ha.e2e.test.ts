import {
  CAMERA_ENTITY_STAIRWELL,
  CAMERA_ENTITY_TEST_SIGNAL_HLS,
  VIDEO_SIZE_STAIRWELL,
} from '../../../sandbox/setup/const';
import { test } from '../fixtures';
import type { PlaybackWatch } from '../test-utils';
import {
  expectCameraEntityToPlay,
  SHORT_WATCH,
  VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
} from './test-utils';

// Home Assistant sends a HLS stream only once it has recorded a whole segment
// (6s by default), so the first frame takes longer.
const HLS_WATCH: PlaybackWatch = { ...SHORT_WATCH, firstFrameTimeoutSeconds: 15 };

test.describe(() => {
  // Home Assistant's go2rtc provider drops the browser's WebRTC candidates on a
  // camera's first connection (home-assistant/core#197236), and Home
  // Assistant's player gives up on a stream that never played. Playwright's
  // retry makes a second connection, which go2rtc then answers in time.
  //
  // This can be removed when this PR has merged and been released:
  // https://github.com/home-assistant/core/pull/197236
  //
  test.describe.configure({ retries: 1 });

  test('should play with WebRTC', async ({ page }) => {
    await expectCameraEntityToPlay(
      page,
      'ha',
      VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
      SHORT_WATCH,
    );
  });
});

// The Frigate integration answers this camera's WebRTC offers itself (see
// `../../../sandbox/setup/setup.ts`).
test('should play a Frigate camera with WebRTC', async ({ page }) => {
  await expectCameraEntityToPlay(
    page,
    'ha',
    VIDEO_SURFACE_HA_PROVIDER_WEBRTC,
    SHORT_WATCH,
    CAMERA_ENTITY_STAIRWELL,
    VIDEO_SIZE_STAIRWELL,
  );
});

test('should play with HLS', async ({ page }) => {
  await expectCameraEntityToPlay(
    page,
    'ha',
    'advanced-camera-card-ha-hls-player video',
    HLS_WATCH,
    CAMERA_ENTITY_TEST_SIGNAL_HLS,
  );
});
