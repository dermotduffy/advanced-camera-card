import { expect, test, type Locator, type Page } from 'playwright/test';

import type { RawAdvancedCameraCardConfig } from '../../src/config/types';
import type { HomeAssistant } from '../../src/ha/types';

// Home Assistant serves the mounted `dist/` folder at this path.
const CARD_RESOURCE_URL = '/local/advanced-camera-card/advanced-camera-card.js';

const DASHBOARD_URL_PATH = 'acc-e2e-test';
const VIEW_PATH = 'test';

interface CardSetup {
  config: RawAdvancedCameraCardConfig;
  dashboardURLPath: string;
  resourceURL: string;
  viewPath: string;
}

/**
 * Show a card with the given configuration on a Home Assistant dashboard, and
 * return it.
 */
export const showCard = async (
  page: Page,
  config: RawAdvancedCameraCardConfig,
): Promise<Locator> => {
  // Home Assistant logs in a page that arrives from a trusted network, then
  // shows its default panel.
  await page.goto('/');

  // Note: Playwright runs these functions in the browser page, where nothing
  // else from this file exists, so each one needs to define its own `hasHASS`.

  await page.waitForFunction(() => {
    const hasHASS = (
      element: Element | null,
    ): element is Element & { hass: HomeAssistant | undefined } =>
      !!element && 'hass' in element;

    const element = document.querySelector('home-assistant');
    return hasHASS(element) && !!element.hass?.connected;
  });

  await page.evaluate(
    async (setup: CardSetup) => {
      const hasHASS = (
        element: Element | null,
      ): element is Element & { hass: HomeAssistant } => !!element && 'hass' in element;

      const element = document.querySelector('home-assistant');
      if (!hasHASS(element)) {
        throw new Error('Home Assistant is not connected');
      }
      const hass = element.hass;

      const resources = await hass.callWS<{ url: string }[]>({
        type: 'lovelace/resources',
      });
      if (!resources.some((resource) => resource.url === setup.resourceURL)) {
        await hass.callWS({
          type: 'lovelace/resources/create',
          res_type: 'module',
          url: setup.resourceURL,
        });
      }

      const dashboards = await hass.callWS<{ url_path: string }[]>({
        type: 'lovelace/dashboards/list',
      });
      if (
        !dashboards.some((dashboard) => dashboard.url_path === setup.dashboardURLPath)
      ) {
        await hass.callWS({
          type: 'lovelace/dashboards/create',
          url_path: setup.dashboardURLPath,
          mode: 'storage',
          title: 'Test',
          require_admin: false,
          show_in_sidebar: false,
        });
      }

      await hass.callWS({
        type: 'lovelace/config/save',
        url_path: setup.dashboardURLPath,
        config: {
          views: [{ path: setup.viewPath, title: 'Test', cards: [setup.config] }],
        },
      });
    },
    {
      config,
      dashboardURLPath: DASHBOARD_URL_PATH,
      resourceURL: CARD_RESOURCE_URL,
      viewPath: VIEW_PATH,
    },
  );

  // A full page load: the setup above may have just added the card's resource,
  // and Home Assistant only loads resources when a page loads.
  await page.goto(`/${DASHBOARD_URL_PATH}/${VIEW_PATH}`);

  const card = page.locator('advanced-camera-card');
  await expect(card).toBeVisible();
  return card;
};

/**
 * Extend the current test's time limit by `seconds`, for a wait that would
 * otherwise use up most of the default test timeout (30s).
 */
const extendTestTimeout = (seconds: number): void => {
  const testInfo = test.info();
  testInfo.setTimeout(testInfo.timeout + seconds * 1000);
};

// A stream should show its first frame within this time, the same limit
// Playwright gives `expect` by default.
const FIRST_FRAME_TIMEOUT_SECONDS = 5;

export interface PlaybackWatch {
  watchSeconds: number;
  frameTimeoutSeconds: number;
}

// Resolves true on the surface's next frame, or false if `seconds` pass without
// one.
//
// Caution: Each call misses any frame drawn in the few milliseconds before the
// call reaches the page.
//
const waitForNextFrame = async (surface: Locator, seconds: number): Promise<boolean> =>
  await surface.evaluate(
    async (element: Element, timeoutSeconds: number) =>
      await new Promise<boolean>((resolve) => {
        window.setTimeout(() => resolve(false), timeoutSeconds * 1000);
        if (element instanceof HTMLVideoElement) {
          element.requestVideoFrameCallback(() => resolve(true));
          new MutationObserver(() => resolve(true)).observe(element, {
            // The `go2rtc` provider shows MP4/MJPEG frames as a new `poster`.
            attributeFilter: ['poster'],
          });
        } else {
          element.addEventListener('load', () => resolve(true), { once: true });
        }
      }),
    seconds,
  );

/**
 * Wait for the first frame, then fail if `frameTimeoutSeconds` pass without a new
 * frame within `watchSeconds`.
 */
export const expectToPlay = async (
  surface: Locator,
  watch: PlaybackWatch,
): Promise<void> => {
  extendTestTimeout(watch.watchSeconds);

  expect(
    await waitForNextFrame(surface, FIRST_FRAME_TIMEOUT_SECONDS),
    `a first frame within ${FIRST_FRAME_TIMEOUT_SECONDS} s`,
  ).toBe(true);

  const endTime = new Date(new Date().getTime() + watch.watchSeconds * 1000);
  while (new Date() < endTime) {
    expect(
      await waitForNextFrame(surface, watch.frameTimeoutSeconds),
      `a new frame within ${watch.frameTimeoutSeconds} s`,
    ).toBe(true);
  }
};
