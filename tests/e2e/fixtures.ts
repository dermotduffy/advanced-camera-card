import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { descriptionHtml } from 'allure-js-commons';
import { dump } from 'js-yaml';
import { escape } from 'lodash-es';
import { test as base, type Locator } from 'playwright/test';

import type { Point, Size } from '../../src/utils/basic';
import { turnOffEntities } from './test-utils';

// Force recording regardless of pass/fail.
const RECORD = !!process.env.E2E_RECORD;

const FFMPEG_OPTIONS = [
  // Skip ffmpeg's version and build details.
  '-hide_banner',

  // Print only errors.
  ...['-loglevel', 'error'],

  // Overwrite a retried test's earlier recording instead of asking forever.
  '-y',
];

type Rectangle = Point & Size;

interface Recording {
  /**
   * Add the area `locator` covers now (e.g. a menu that opens beyond the card)
   * to the recording. The recording will show the card, and any added areas for
   * the duration of the recording.
   */
  include(locator: Locator): Promise<void>;
}

const getCropFilter = (boxes: Rectangle[]): string => {
  const left = Math.max(0, Math.floor(Math.min(...boxes.map((box) => box.x))));
  const top = Math.max(0, Math.floor(Math.min(...boxes.map((box) => box.y))));
  const right = Math.ceil(Math.max(...boxes.map((box) => box.x + box.width)));
  const bottom = Math.ceil(Math.max(...boxes.map((box) => box.y + box.height)));

  // ffmpeg trims the crop to the video's edges (`iw` and `ih`), since a box can
  // reach past the page, e.g. a card taller than the viewport.
  return (
    `crop=w='min(${right - left},iw-${left})':h='min(${bottom - top},ih-${top})'` +
    `:x=${left}:y=${top}`
  );
};

// Home Assistant's entity ID format, e.g. `light.office`.
const ENTITY_ID_PATTERN = /^[a-z0-9_]+\.[a-z0-9_]+$/;

/**
 * Playwright's `test`, which describes each failed test in the report with the
 * card's video and diagnostics, and saves the video to
 * `.playwright/results/recordings/`. With `E2E_RECORD` set, it does the same for
 * every test.
 *
 * Playwright records a failure at the level of the whole page, from before
 * Home Assistant loads. This fixture provides: a video of only the card and
 * anything the test includes, from the moment the card appeared, and the
 * card's full diagnostics.
 *
 * A test that changes Home Assistant entities declares each entity ID as a
 * Playwright lock: Playwright never runs multiple tests with the same lock at
 * once, and this fixture turns the entities off before the test.
 */
export const test = base.extend<{
  lockedEntityReset: void;
  recording: Recording;
}>({
  // Keep this fixture first: Playwright sets up auto fixtures in the order they
  // are declared, and this one must start straight after the page is created in
  // order to ensure the recording starts when the card is first shown.
  recording: [
    async ({ page }, use, testInfo) => {
      // Playwright's video starts with the whole page which is created just
      // before this fixture.
      const dateVideoStarted = new Date();

      // Note when the card first becomes visible.
      const card = page.locator('advanced-camera-card');
      const dateShownPromise = card
        .waitFor({ timeout: 0 })
        .then(() => new Date())
        .catch(() => null);

      if (RECORD) {
        await page.addInitScript(() => {
          // Hide Home Assistant's sidebar.
          localStorage.setItem('dockedSidebar', JSON.stringify('always_hidden'));

          // Change the border radius to 0 to avoid background color showing
          // through to the card's corners.
          document.addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style');
            style.textContent = 'html { --ha-card-border-radius: 0px; }';
            document.head.append(style);
          });
        });
      }

      const included: Rectangle[] = [];
      await use({
        include: async (locator) => {
          const box = await locator.boundingBox();
          if (!box) {
            throw new Error(`Cannot record ${locator}, as it is not visible`);
          }
          included.push(box);
        },
      });

      const video = page.video();
      if (!video || (testInfo.status === testInfo.expectedStatus && !RECORD)) {
        return;
      }

      const cardBox = await card.boundingBox({ timeout: 1000 }).catch(() => null);
      const diagnostics = await page
        .evaluate(() => window.advancedCameraCards?.[0]?.getDiagnostics() ?? null)
        .catch(() => null);

      // Playwright finishes the video when the page closes, which also ends the
      // wait for a card that never appeared.
      await page.close();
      const dateShown = await dateShownPromise;

      const description: string[] = [];
      if (!dateShown || !cardBox) {
        const reason = dateShown
          ? 'was not visible when the test ended'
          : 'never appeared';
        description.push(
          `<p>No card video, as the card ${reason}: Playwright's video of the ` +
            'whole page is in the attachments.</p>',
        );
      } else {
        // Each test file's recordings get their own folder, since test titles
        // may be shared.
        const [file, ...titles] = testInfo.titlePath;
        const folder = join(
          testInfo.project.outputDir,
          'recordings',
          file.replace('.e2e.test.ts', ''),
        );

        await mkdir(folder, { recursive: true });
        const name = titles
          .join(' ')
          .toLowerCase()
          .replaceAll(/[^a-z0-9]+/g, '-');
        const path = join(folder, `${name}.webm`);

        // Cut Playwright's video down to the card from when it first appeared.
        await promisify(execFile)('ffmpeg', [
          ...FFMPEG_OPTIONS,

          // ffmpeg seeks in the input when `-ss` comes before `-i`.
          ...['-ss', String((dateShown.getTime() - dateVideoStarted.getTime()) / 1000)],
          ...['-i', await video.path()],

          // Trim the video to the smallest box holding the card and every
          // included element.
          ...['-vf', getCropFilter([cardBox, ...included])],

          // Encode VP8 (motivation: more widely supported, incl. vscode itself)
          ...['-c:v', 'libvpx'],

          // Raise libvpx's bitrate cap from its 256 kbit/s default, which would
          // override the `-crf` quality and lose detail from Playwright's video.
          ...['-crf', '10', '-b:v', '4M'],
          path,
        ]);

        // Re-encode WebM into animated AVIF, which a browser shows in a plain
        // <img> element: lazy-loaded, autoplaying and looping, with no controls.
        if (RECORD) {
          await promisify(execFile)('ffmpeg', [
            ...FFMPEG_OPTIONS,
            ...['-i', path],

            // AV1 keeps flat areas clean, where libwebp's animation encoder left
            // blocky patches.
            ...['-c:v', 'libsvtav1', '-preset', '6', '-crf', '35'],

            // SVT-AV1 otherwise uses up to 1.7 GiB on a fullscreen recording,
            // which with the browsers exceeds the runner's memory limit (see
            // `tests/e2e/compose.yml`). This lower level of parallelism (by
            // default it grows with the CPU's cores) keeps it to about 650 MiB.
            ...['-svtav1-params', 'lp=2'],
            ...['-pix_fmt', 'yuv420p', '-loop', '0'],
            path.replace(/\.webm$/, '.avif'),
          ]);
        }

        const data = (await readFile(path)).toString('base64');
        description.push(
          `<video src="data:video/webm;base64,${data}" autoplay loop muted controls></video>`,
        );
      }

      if (diagnostics) {
        description.push(`<pre>${escape(dump(diagnostics))}</pre>`);
      }

      // Put the video and diagnostics in the test's description, not its
      // attachments, as we want the card video / diagnostics as the leading
      // (not trailing) items in the report.
      if (description.length) {
        await descriptionHtml(description.join('\n'));
      }
    },

    // Automatically run for every test using this fixture.
    { auto: true },
  ],

  lockedEntityReset: [
    async ({ page }, use, testInfo) => {
      const entities = testInfo.locks.filter((lock) => ENTITY_ID_PATTERN.test(lock));
      if (entities.length) {
        await turnOffEntities(page, entities);
      }
      await use();
    },

    { auto: true },
  ],
});
