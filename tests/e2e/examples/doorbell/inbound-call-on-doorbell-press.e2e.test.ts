import { expect } from 'playwright/test';

import {
  CAMERA_ENTITY_DOORBELL,
  INPUT_BUTTON_ENTITY_DOORBELL,
  VIDEO_SIZE_DOORBELL,
} from '../../../../sandbox/setup/const';
import { test } from '../../fixtures';
import { expectLiveToPlay, VIDEO_SURFACE_GO2RTC_PROVIDER } from '../../live/test-utils';
import { pauseForRecording, pressInputButton } from '../../test-utils';
import { showExample } from '../test-utils';

// The doorbell video shows the doorbell being physically pressed this many
// seconds into the video (see `sandbox/assets/README.md`).
const DOORBELL_PRESS_SECONDS = 5;

// When recording, the test answers the call this long after the card rings.
const ANSWER_DELAY_SECONDS = 2;

// When recording, the test unmutes the microphone this long after answering.
const UNMUTE_DELAY_SECONDS = 1;

// When recording, the test waits with the microphone unmuted this long before
// hanging up.
const UNMUTED_SECONDS = 3;

test('should ring when the doorbell is pressed, then answer, unmute and end the call', async ({
  page,
}) => {
  const card = await showExample(page);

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
  await pauseForRecording(page, ANSWER_DELAY_SECONDS);

  await answerButton.click();
  const endButton = card.getByRole('button', { name: 'End 2-way audio call' });
  await expect(endButton).toBeVisible();
  await pauseForRecording(page, UNMUTE_DELAY_SECONDS);

  await card.getByRole('button', { name: 'Unmute microphone' }).click();
  await expect(card.getByRole('button', { name: 'Mute microphone' })).toBeVisible();
  await pauseForRecording(page, UNMUTED_SECONDS);

  await endButton.click();
  await expect(endButton).toBeHidden();
  await pauseForRecording(page);
});
