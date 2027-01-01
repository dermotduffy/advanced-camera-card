import { defineConfig } from 'playwright/test';

// Home Assistant shows a portrait camera's card about 900px tall at this width.
const VIEWPORT = { width: 1280, height: 960 };

// These tests only run inside their sandbox, which `yarn test:e2e` starts:
// a real Home Assistant serving the built card, and a browser sharing the
// network with Home Assistant.
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.test.ts',

  // Each worker shows its cards on its own dashboard (see `tests/e2e/test-utils.ts`).
  // GitHub's free runners have 4 CPUs, where 2 workers finish faster than 4,
  // because each worker's browser shares the CPUs with the sandbox (Playwright's
  // default is also half the CPUs). A fixed 2 also stops a bigger machine from
  // running more browsers than its memory allows.
  workers: 2,

  // Raise Playwright's default limits (30s for a test, 5s for an `expect`) to
  // avoid failures on a slow machine.
  timeout: 90_000,
  expect: { timeout: 20_000 },

  outputDir: '.playwright/results',

  reporter: [
    ['list'],
    [
      'allure-playwright',
      {
        // Allure never deletes old results, so keep them inside `outputDir`,
        // which Playwright empties at the start of each run.
        resultsDir: '.playwright/results/allure-results',

        // Allure otherwise lists every Playwright call, hook and fixture as a
        // step, which buries the test's own steps.
        detail: false,

        // The report groups tests by this.
        globalLabels: { layer: 'e2e' },
      },
    ],
  ],

  use: {
    // Home Assistant reloads the page once its service worker finishes
    // installing, which in a fresh browser happens seconds into each test.
    serviceWorkers: 'block',

    browserName: 'chromium',
    baseURL: 'http://localhost:8123',
    viewport: VIEWPORT,

    launchOptions: {
      args: [
        // Fullscreen fills Chromium's window, which is otherwise 800x600 when
        // headless.
        `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,

        // Chromium gives a call a generated microphone.
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',

    // `E2E_RECORD` keeps every test's video (see `tests/e2e/fixtures.ts`).
    // Playwright otherwise scales the video down to fit 800x800.
    video: {
      mode: process.env.E2E_RECORD ? 'on' : 'retain-on-failure',
      size: VIEWPORT,
      show: {
        actions: {
          cursor: 'pointer',

          // Playwright moves its cursor for the first 400ms of this pause,
          // leaving 300ms before each click.
          duration: 700,
          style: {
            // Playwright draws a red dot at the click; its `pw-fade-out`
            // animation, reversed, fades the dot in as the cursor arrives.
            point:
              'width: 20px; height: 20px; border-radius: 50%; background: rgba(255, 0, 0, 0.7);' +
              'animation: pw-fade-out 150ms ease-in 400ms reverse both',

            // By default Playwright prints each step's title on the page.
            title: process.env.E2E_RECORD ? 'display: none' : undefined,
          },
        },
      },
    },
  },
});
