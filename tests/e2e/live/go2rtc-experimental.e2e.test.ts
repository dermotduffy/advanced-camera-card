import { test } from '../fixtures';
import { expectGo2RTCToPlay } from './test-utils';

test('should play with MJPEG', async ({ page }) => {
  await expectGo2RTCToPlay(
    page,
    'go2rtc-experimental',
    'mjpeg',
    'img',
    'test_signal_mjpeg',
  );
});

test('should play with MP4', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc-experimental', 'mp4', 'img');
});

test('should play with MSE', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc-experimental', 'mse', 'video');
});

test('should play with WebRTC', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc-experimental', 'webrtc', 'video');
});
