import { test } from '../fixtures';
import {
  CAMERA_ENTITY_STAIRWELL,
  STAIRWELL_VIDEO_SIZE,
  type PlaybackWatch,
} from '../test-utils';
import { expectCameraEntityToPlay, SHORT_WATCH } from './test-utils';

// Home Assistant sends a HLS stream only once it has recorded a whole segment
// (6s by default), so the first frame takes longer.
const HLS_WATCH: PlaybackWatch = { ...SHORT_WATCH, firstFrameTimeoutSeconds: 15 };

const WEBRTC_SURFACE = 'advanced-camera-card-ha-web-rtc-player:not(.hidden) video';

// Home Assistant's `ffmpeg` camera that offers only HLS (see
// `../../../sandbox/home-assistant/configuration.yaml`).
const CAMERA_ENTITY_TEST_SIGNAL_HLS = 'camera.test_signal_hls';

// Home Assistant's go2rtc provider drops the browser's early WebRTC candidates
// (home-assistant/core#197236), so this stream sometimes never connects.
// Disable the test until the fix is merged.
test.fixme('should play with WebRTC', async ({ page }) => {
  await expectCameraEntityToPlay(page, 'ha', WEBRTC_SURFACE, SHORT_WATCH);
});

// The Frigate integration answers this camera's WebRTC offers itself (see
// `../../../sandbox/setup/setup.ts`).
test('should play a Frigate camera with WebRTC', async ({ page }) => {
  await expectCameraEntityToPlay(
    page,
    'ha',
    WEBRTC_SURFACE,
    SHORT_WATCH,
    CAMERA_ENTITY_STAIRWELL,
    STAIRWELL_VIDEO_SIZE,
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
