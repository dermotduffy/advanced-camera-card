import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { descriptionHtml } from 'allure-js-commons';
import { dump } from 'js-yaml';
import { escape } from 'lodash-es';
import { test as base } from 'playwright/test';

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

/**
 * Playwright's `test`, which describes each failed test in the report with the
 * card's video and diagnostics, and saves the video to
 * `.playwright/results/recordings/`. With `E2E_RECORD` set, it does the same for
 * every test.
 *
 * Playwright records a failure at the level of the whole page, from before
 * Home Assistant loads. This fixture provides: a video of only the card, from
 * when the moment it appeared, and the card's full diagnostics.
 */
export const test = base.extend<{ cardDescription: void }>({
  cardDescription: [
    async ({ page }, use, testInfo) => {
      // Playwright's video starts with the whole page which is created just
      // before this fixture.
      const start = new Date();

      // Note when the card first becomes visible.
      const card = page.locator('advanced-camera-card');
      const dateShownPromise = card
        .waitFor({ timeout: 0 })
        .then(() => new Date())
        .catch(() => null);

      // If recording, change the border radius to 0 in order to avoid carrying
      // background color into the corners.
      if (RECORD) {
        await page.addInitScript(() =>
          document.addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style');
            style.textContent = 'html { --ha-card-border-radius: 0px; }';
            document.head.append(style);
          }),
        );
      }

      await use();

      const video = page.video();
      if (!video || (testInfo.status === testInfo.expectedStatus && !RECORD)) {
        return;
      }

      const box = await card.boundingBox({ timeout: 1000 }).catch(() => null);
      const diagnostics = await page
        .evaluate(() => window.advancedCameraCards?.[0]?.getDiagnostics() ?? null)
        .catch(() => null);

      // Playwright finishes the video when the page closes, which also ends the
      // wait for a card that never appeared.
      await page.close();
      const dateShown = await dateShownPromise;

      const description: string[] = [];
      if (box && dateShown) {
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
          ...['-ss', String((dateShown.getTime() - start.getTime()) / 1000)],
          ...['-i', await video.path()],

          // Trim video to the card's box.
          ...[
            '-vf',
            `crop=${Math.round(box.width)}:${Math.round(box.height)}:` +
              `${Math.round(box.x)}:${Math.round(box.y)}`,
          ],

          // Encode VP8 (motivation: more widely supported, incl. vscode itself)
          ...['-c:v', 'libvpx'],

          // Raise libvpx's bitrate cap from its 256 kbit/s default, which would
          // override the `-crf` quality and lose detail from Playwright's video.
          ...['-crf', '10', '-b:v', '4M'],
          path,
        ]);

        // Re-encode WebM into WebP to allow the recordings to show in simple
        // <img> elements.
        if (RECORD) {
          await promisify(execFile)('ffmpeg', [
            ...FFMPEG_OPTIONS,
            ...['-i', path],

            // libwebp shows flickering blocks in moving areas below quality 90.
            ...['-c:v', 'libwebp_anim', '-quality', '90', '-loop', '0'],
            path.replace(/\.webm$/, '.webp'),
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
});
