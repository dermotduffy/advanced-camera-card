import { test } from '../fixtures';
import type { PlaybackWatch } from '../test-utils';
import { expectCameraEntityToPlay, SHORT_WATCH } from './test-utils';

// Home Assistant sends a HLS stream only once it has recorded a whole segment
// (6s by default), so the first frame takes longer.
const HLS_WATCH: PlaybackWatch = { ...SHORT_WATCH, firstFrameTimeoutSeconds: 15 };

// Home Assistant's `ffmpeg` camera that offers only HLS (see
// `../stack/home-assistant/configuration.yaml`).
const HLS_CAMERA_ENTITY = 'camera.test_hls';

// Home Assistant's go2rtc provider drops the browser's early WebRTC candidates
// (home-assistant/core#197236), so this stream sometimes never connects.
// Disable the test until the fix is merged.
test.fixme('should play with WebRTC', async ({ page }) => {
  await expectCameraEntityToPlay(
    page,
    'ha',
    'advanced-camera-card-ha-web-rtc-player:not(.hidden) video',
    SHORT_WATCH,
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
