import { test } from '../fixtures';
import {
  FRIGATE_CAMERA_ENTITY,
  FRIGATE_CAMERA_SIZE,
  type PlaybackWatch,
} from '../test-utils';
import { expectCameraEntityToPlay, SHORT_WATCH } from './test-utils';

// Home Assistant sends a HLS stream only once it has recorded a whole segment
// (6s by default), so the first frame takes longer.
const HLS_WATCH: PlaybackWatch = { ...SHORT_WATCH, firstFrameTimeoutSeconds: 15 };

const WEBRTC_SURFACE = 'advanced-camera-card-ha-web-rtc-player:not(.hidden) video';

// Home Assistant's `ffmpeg` camera that offers only HLS (see
// `../../../sandbox/home-assistant/configuration.yaml`).
const HLS_CAMERA_ENTITY = 'camera.test_hls';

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
    FRIGATE_CAMERA_ENTITY,
    FRIGATE_CAMERA_SIZE,
  );
});

test('should play with HLS', async ({ page }) => {
  await expectCameraEntityToPlay(
    page,
    'ha',
    'advanced-camera-card-ha-hls-player video',
    HLS_WATCH,
    HLS_CAMERA_ENTITY,
  );
});
