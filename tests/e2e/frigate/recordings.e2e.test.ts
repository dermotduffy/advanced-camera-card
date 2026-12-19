import { expect, type Page } from 'playwright/test';

import {
  CAMERA_ENTITY_STAIRWELL,
  VIDEO_SIZE_STAIRWELL,
} from '../../../sandbox/setup/const';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import type { HomeAssistant } from '../../../src/ha/types';
import { test } from '../fixtures';
import { expectToPlay, showCard } from '../test-utils';

const CARD_CONFIG: RawAdvancedCameraCardConfig = {
  type: 'custom:advanced-camera-card',
  cameras: [{ camera_entity: CAMERA_ENTITY_STAIRWELL }],
};

// How far into the first recorded segment the URL asks for, so that the
// expected playback position does not depend on how Frigate split the hour.
const SECONDS_INTO_RECORDING = 20;

// Frigate deletes recordings older than 8 days (see
// `sandbox/frigate/config.yml`).
const RECORDINGS_DAYS = 8;

/**
 * Get the time (in seconds) the stairwell's oldest recording segment starts.
 */
const getFirstRecordingStart = async (page: Page): Promise<number> =>
  await page.evaluate(
    async ({ entity, days }: { entity: string; days: number }) => {
      const hasHASS = (
        element: Element | null,
      ): element is Element & { hass: HomeAssistant } => !!element && 'hass' in element;

      const element = document.querySelector('home-assistant');
      if (!hasHASS(element)) {
        throw new Error('Home Assistant is not connected');
      }
      const now = Date.now() / 1000;
      // The Frigate integration passes Frigate's own response through as JSON.
      const response = await element.hass.callWS<string>({
        type: 'frigate/recordings/get',
        instance_id: element.hass.states[entity].attributes.client_id,
        camera: 'stairwell',
        after: Math.floor(now - days * 24 * 60 * 60),
        before: Math.ceil(now),
      });
      const segments: { start_time: number }[] = JSON.parse(response);
      if (!segments.length) {
        throw new Error('Frigate has no stairwell recordings');
      }
      return Math.min(...segments.map((segment) => segment.start_time));
    },
    { entity: CAMERA_ENTITY_STAIRWELL, days: RECORDINGS_DAYS },
  );

test('should open a Frigate recording at the time in the URL', async ({ page }) => {
  await showCard(page, CARD_CONFIG);
  const start = await getFirstRecordingStart(page);
  const time = new Date((start + SECONDS_INTO_RECORDING) * 1000);

  const url = new URL(page.url());
  url.searchParams.set('advanced-camera-card-action.recording', time.toISOString());
  await page.goto(url.toString());

  const video = page
    .locator('advanced-camera-card')
    .locator('advanced-camera-card-viewer-provider video');
  await expectToPlay(video, VIDEO_SIZE_STAIRWELL, {
    watchSeconds: 2,
    frameTimeoutSeconds: 1,
  });

  // The hour's video starts with the first segment, so the time in the URL is
  // that many seconds into it (plus the seconds it has played since).
  const position = await video.evaluate(
    (element: HTMLVideoElement) => element.currentTime,
  );
  expect(position).toBeGreaterThanOrEqual(SECONDS_INTO_RECORDING - 1);
  expect(position).toBeLessThan(SECONDS_INTO_RECORDING + 15);
});
