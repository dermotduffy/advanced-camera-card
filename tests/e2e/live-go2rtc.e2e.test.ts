import { expect, test } from 'playwright/test';

import { showCard } from './test-utils';

test('should play a go2rtc stream', async ({ page }, testInfo) => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: [
      {
        live_provider: 'go2rtc-experimental',
        go2rtc: {
          url: 'http://acc-e2e-test-go2rtc:1984',
          stream: 'office',
          modes: ['mse'],
        },
      },
    ],

    // The loading screen fades out over the playing video, so turn it off to
    // keep it out of the screenshot.
    performance: { features: { card_loading_indicator: false } },
  });

  const getFrameCount = async (): Promise<number> =>
    await card
      .locator('video')
      .evaluate(
        (video: HTMLVideoElement) => video.getVideoPlaybackQuality().totalVideoFrames,
      );

  // A rising frame count shows the video is playing, not frozen on its first
  // picture.
  await expect.poll(getFrameCount).toBeGreaterThan(0);
  const frameCount = await getFrameCount();
  await expect.poll(getFrameCount).toBeGreaterThan(frameCount);

  await testInfo.attach('card', {
    body: await card.screenshot(),
    contentType: 'image/png',
  });
});
