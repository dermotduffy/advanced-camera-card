import { expect } from 'playwright/test';

import {
  CAMERA_ENTITY_DOORBELL,
  EVENT_ENTITY_DOORBELL,
  INPUT_BUTTON_ENTITY_DOORBELL,
  VIDEO_SIZE_DOORBELL,
} from '../../../../sandbox/setup/const';
import { test } from '../../fixtures';
import { expectLiveToPlay, VIDEO_SURFACE_GO2RTC_PROVIDER } from '../../live/test-utils';
import { pauseForViewer, pressInputButton, showCard } from '../../test-utils';

// The doorbell video shows the doorbell being physically pressed this many
// seconds into the video (see `sandbox/assets/README.md`).
const DOORBELL_PRESS_SECONDS = 5;

// The test answers the call this long after the card rings.
const ANSWER_DELAY_SECONDS = 2;

// The test unmutes the microphone this long after answering.
const UNMUTE_DELAY_SECONDS = 1;

// The test waits with the microphone unmuted this long before hanging up.
const UNMUTED_SECONDS = 3;

// The "Inbound call on doorbell press" example in `docs/examples.md`.
test('should ring when the doorbell is pressed, then answer, unmute and end the call', async ({
  page,
}) => {
  const card = await showCard(page, {
    type: 'custom:advanced-camera-card',
    cameras: [
      {
        camera_entity: CAMERA_ENTITY_DOORBELL,
        live_provider: 'go2rtc',
        go2rtc: { modes: ['webrtc'] },
        triggers: { entities: [EVENT_ENTITY_DOORBELL] },
      },
    ],
    profiles: ['doorbell'],
  });

  await expectLiveToPlay(
    card,
    CAMERA_ENTITY_DOORBELL,
    VIDEO_SIZE_DOORBELL,
    VIDEO_SURFACE_GO2RTC_PROVIDER,
  );

  // go2rtc starts the doorbell video when the card first asks for it. To
  // account for unknown loading time, or stalls, poll the video element itself
  // until enough playback time has elapsed to align with the person pressing
  // the doorbell on screen.
  const video = card.locator(VIDEO_SURFACE_GO2RTC_PROVIDER);
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), {
      intervals: [100],
    })
    .toBeGreaterThanOrEqual(DOORBELL_PRESS_SECONDS);
  await pressInputButton(page, INPUT_BUTTON_ENTITY_DOORBELL);

  const answerButton = card.getByRole('button', { name: 'Answer call' });
  await expect(answerButton).toBeVisible();
  await page.waitForTimeout(ANSWER_DELAY_SECONDS * 1000);

  await answerButton.click();
  const endButton = card.getByRole('button', { name: 'End 2-way audio call' });
  await expect(endButton).toBeVisible();
  await page.waitForTimeout(UNMUTE_DELAY_SECONDS * 1000);

  await card.getByRole('button', { name: 'Unmute microphone' }).click();
  await expect(card.getByRole('button', { name: 'Mute microphone' })).toBeVisible();
  await page.waitForTimeout(UNMUTED_SECONDS * 1000);

  await endButton.click();
  await expect(endButton).toBeHidden();
  await pauseForViewer(page);
});
