import { expect, test, type Locator, type Page } from 'playwright/test';

import type { RawAdvancedCameraCardConfig } from '../../src/config/types';
import type { HomeAssistant } from '../../src/ha/types';
import type { Size } from '../../src/utils/basic';

// Home Assistant serves the mounted `dist/` folder at this path.
const CARD_RESOURCE_URL = '/local/advanced-camera-card/advanced-camera-card.js';

// The Frigate integration's entity for the stack's Frigate camera (see
// `stack/frigate/config.yml`).
export const FRIGATE_CAMERA_ENTITY = 'camera.stairwell';

// Frigate streams and records the stack's video at the video's own size (see
// `stack/assets/README.md`).
export const FRIGATE_CAMERA_SIZE: Size = { width: 1280, height: 720 };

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

  // Defaults to `FIRST_FRAME_TIMEOUT_SECONDS`.
  firstFrameTimeoutSeconds?: number;
}

// Resolves with the size of the surface's next frame, or null if `seconds` pass
// without one.
//
// Caution: Each call misses any frame drawn in the few milliseconds before the
// call reaches the page.
//
const waitForNextFrame = async (
  surface: Locator,
  seconds: number,
): Promise<Size | null> =>
  await surface.evaluate(
    async (element: Element, timeoutSeconds: number) => {
      const frame = await new Promise<
        HTMLVideoElement | HTMLImageElement | string | null
      >((resolve) => {
        window.setTimeout(() => resolve(null), timeoutSeconds * 1000);
        if (element instanceof HTMLVideoElement) {
          element.requestVideoFrameCallback(() => resolve(element));
          new MutationObserver(() => resolve(element.poster)).observe(element, {
            // The `go2rtc` provider shows MP4/MJPEG frames as a new `poster`.
            attributeFilter: ['poster'],
          });
        } else if (element instanceof HTMLImageElement) {
          element.addEventListener('load', () => resolve(element), { once: true });
        }
      });

      if (frame === null) {
        return null;
      }
      if (frame instanceof HTMLVideoElement) {
        return { width: frame.videoWidth, height: frame.videoHeight };
      }
      if (typeof frame === 'string') {
        const poster = new Image();
        poster.src = frame;
        await poster.decode();
        return { width: poster.naturalWidth, height: poster.naturalHeight };
      }
      return { width: frame.naturalWidth, height: frame.naturalHeight };
    },
    seconds,

    // Playwright otherwise waits until the overall test times out.
    { timeout: seconds * 1000 },
  );

/**
 * Fail unless the surface shows a frame of `size` within `seconds`.
 */
const expectNextFrame = async (
  surface: Locator,
  size: Size,
  seconds: number,
  description: string,
): Promise<void> => {
  const frameSize = await waitForNextFrame(surface, seconds);
  expect(frameSize, description).not.toBeNull();

  // A frame of another size is not the expected media (e.g. it could be the
  // card's stock image).
  expect(frameSize).toEqual(size);
};

/**
 * Wait for the first frame, then fail if `frameTimeoutSeconds` pass without a new
 * frame within `watchSeconds`, or if any frame is not `size`.
 */
export const expectToPlay = async (
  surface: Locator,
  size: Size,
  watch: PlaybackWatch,
): Promise<void> => {
  const firstFrameTimeoutSeconds =
    watch.firstFrameTimeoutSeconds ?? FIRST_FRAME_TIMEOUT_SECONDS;
  extendTestTimeout(firstFrameTimeoutSeconds + watch.watchSeconds);

  await expectNextFrame(
    surface,
    size,
    firstFrameTimeoutSeconds,
    `a first frame within ${firstFrameTimeoutSeconds} s`,
  );

  const endTime = new Date(new Date().getTime() + watch.watchSeconds * 1000);
  while (new Date() < endTime) {
    await expectNextFrame(
      surface,
      size,
      watch.frameTimeoutSeconds,
      `a new frame within ${watch.frameTimeoutSeconds} s`,
    );
  }
};
