import { test } from '../fixtures';
import { expectGo2RTCToPlay } from './test-utils';

test('should play with MJPEG', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc', 'mjpeg', 'video', 'test_signal_mjpeg');
});

test('should play with MP4', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc', 'mp4', 'video');
});

test('should play with MSE', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc', 'mse', 'video');
});

test('should play with WebRTC', async ({ page }) => {
  await expectGo2RTCToPlay(page, 'go2rtc', 'webrtc', 'video');
});
