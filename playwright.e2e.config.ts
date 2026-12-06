import { defineConfig } from 'playwright/test';

// These tests only run inside their Docker stack, which `yarn test:e2e` starts:
// a real Home Assistant serving the built card, and a browser sharing the
// network with Home Assistant.
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.test.ts',

  globalSetup: './tests/e2e/global-setup.ts',

  // All tests share one stack and rewrite the same dashboard, so they run
  // sequentially.
  workers: 1,

  outputDir: '.playwright/results',

  // Without `open: 'never'`, Playwright serves the report after a failure and
  // waits, from inside the container where the host cannot reach it.
  reporter: [['list'], ['html', { outputFolder: '.playwright/report', open: 'never' }]],

  use: {
    // Home Assistant reloads the page once its service worker finishes
    // installing, which in a fresh browser happens seconds into each test.
    serviceWorkers: 'block',

    browserName: 'chromium',
    baseURL: 'http://localhost:8123',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
});
