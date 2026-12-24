import { expect, test, type Locator, type Page } from 'playwright/test';

import type { RawAdvancedCameraCardConfig } from '../../src/config/types';
import type {
  HomeAssistant,
  LovelaceCardConfig,
  ServiceCallRequest,
} from '../../src/ha/types';
import type { Size } from '../../src/utils/basic';

// With `E2E_RECORD` set, the test fixture keeps every test's recording
// (regardless of pass or fail), and tests may pause to make the recording more
// human-representative.
export const RECORD = !!process.env.E2E_RECORD;

const VIEW_PATH = 'test';
const CARD_TAB_TITLE = 'Advanced Camera Card';
const OTHER_TAB_TITLE = 'Other';

interface Dashboard {
  url_path: string;
}

interface CardInDashboard {
  // Users can specify both ACC and any other stock cards that HA can render.
  card: LovelaceCardConfig | RawAdvancedCameraCardConfig;

  cardTabTitle: string;
  dashboardURLPath: string;
  otherTabTitle: string;
  viewPath: string;
}

/**
 * Open Home Assistant in the page, and wait until it is connected.
 */
const openHomeAssistant = async (page: Page): Promise<void> => {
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
};

/**
 * Show a card with the given configuration on a Home Assistant dashboard, with
 * any `additionalCards` below it, and return it.
 */
export const showCard = async (
  page: Page,
  config: RawAdvancedCameraCardConfig,
  additionalCards: LovelaceCardConfig[] = [],
): Promise<Locator> => {
  await openHomeAssistant(page);

  // Each Playwright worker shows its cards on its own dashboard, so that
  // workers running at the same time do not replace each other's card.
  const dashboardURLPath = `e2e-test-${test.info().parallelIndex}`;

  await page.evaluate(
    async (cardInDashboard: CardInDashboard) => {
      const hasHASS = (
        element: Element | null,
      ): element is Element & { hass: HomeAssistant } => !!element && 'hass' in element;

      const element = document.querySelector('home-assistant');
      if (!hasHASS(element)) {
        throw new Error('Home Assistant is not connected');
      }

      const dashboards = await element.hass.callWS<Dashboard[]>({
        type: 'lovelace/dashboards/list',
      });
      if (
        !dashboards.some(
          (dashboard) => dashboard.url_path === cardInDashboard.dashboardURLPath,
        )
      ) {
        await element.hass.callWS({
          type: 'lovelace/dashboards/create',
          url_path: cardInDashboard.dashboardURLPath,
          mode: 'storage',
          title: cardInDashboard.dashboardURLPath,
          require_admin: false,
          show_in_sidebar: false,
        });
      }

      await element.hass.callWS({
        type: 'lovelace/config/save',
        url_path: cardInDashboard.dashboardURLPath,
        config: {
          views: [
            {
              path: cardInDashboard.viewPath,
              title: cardInDashboard.cardTabTitle,
              cards: [cardInDashboard.card],
            },

            // An empty tab, so that a test can switch away from the card.
            { title: cardInDashboard.otherTabTitle },
          ],
        },
      });
    },
    {
      // Additional cards render in the same column as the Advanced Camera Card.
      card: additionalCards.length
        ? { type: 'vertical-stack', cards: [config, ...additionalCards] }
        : config,
      cardTabTitle: CARD_TAB_TITLE,
      dashboardURLPath,
      otherTabTitle: OTHER_TAB_TITLE,
      viewPath: VIEW_PATH,
    },
  );

  await page.goto(`/${dashboardURLPath}/${VIEW_PATH}`);

  const card = page.locator('advanced-camera-card');
  await expect(card).toBeVisible();
  return card;
};

/**
 * Switch to another dashboard tab, then return to the card's tab.
 */
export const switchDashboardTabAndReturn = async (card: Locator): Promise<void> => {
  const page = card.page();

  await page.getByRole('tab', { name: OTHER_TAB_TITLE }).click();
  await expect(card).toBeHidden();

  await page.getByRole('tab', { name: CARD_TAB_TITLE }).click();
  await expect(card).toBeVisible();
};

/**
 * Get an entity's state from the page's Home Assistant connection.
 */
const getEntityState = async (page: Page, entity: string): Promise<string | null> =>
  await page.evaluate((entity: string) => {
    const hasHASS = (
      element: Element | null,
    ): element is Element & { hass: HomeAssistant } => !!element && 'hass' in element;

    const element = document.querySelector('home-assistant');
    return hasHASS(element) ? element.hass.states[entity]?.state ?? null : null;
  }, entity);

/**
 * Wait until Home Assistant reports `entity` in `state`.
 */
export const waitForEntityState = async (
  page: Page,
  entity: string,
  state = 'on',
): Promise<void> => {
  await expect.poll(() => getEntityState(page, entity)).toBe(state);
};

/**
 * Perform a Home Assistant action through the page's Home Assistant connection.
 */
const performAction = async (page: Page, request: ServiceCallRequest): Promise<void> => {
  await page.evaluate(async (request: ServiceCallRequest) => {
    const hasHASS = (
      element: Element | null,
    ): element is Element & { hass: HomeAssistant } => !!element && 'hass' in element;

    const element = document.querySelector('home-assistant');
    if (!hasHASS(element)) {
      throw new Error('Home Assistant is not connected');
    }
    await element.hass.callService(
      request.domain,
      request.service,
      request.serviceData,
      request.target,
    );
  }, request);
};

/**
 * Turn `entities` off, and wait until Home Assistant reports each one off.
 */
export const turnOffEntities = async (page: Page, entities: string[]): Promise<void> => {
  await openHomeAssistant(page);
  await performAction(page, {
    domain: 'homeassistant',
    service: 'turn_off',
    serviceData: { entity_id: entities },
  });

  for (const entity of entities) {
    await waitForEntityState(page, entity, 'off');
  }
};

/**
 * Press an `input_button` entity.
 */
export const pressInputButton = async (page: Page, entity: string): Promise<void> => {
  await performAction(page, {
    domain: 'input_button',
    service: 'press',
    serviceData: { entity_id: entity },
  });
};

/**
 * Check whether the page shows anything in fullscreen.
 */
export const isFullscreen = async (page: Page): Promise<boolean> =>
  await page.evaluate(() => !!document.fullscreenElement);

/**
 * Find a submenu's button in the card by its icon.
 */
export const getSubmenuButton = (card: Locator, icon: string): Locator =>
  card
    .locator('advanced-camera-card-submenu-button')
    .filter({ has: card.page().locator(`ha-icon[icon="${icon}"]`) });

/**
 * Wait when recording, so that a person watching the recording sees the result
 * of the last step.
 */
export const pauseForRecording = async (page: Page, seconds = 1.5): Promise<void> => {
  if (RECORD) {
    await page.waitForTimeout(seconds * 1000);
  }
};

/**
 * Show the card's menu, when its style is `hidden`, by clicking the iris button.
 */
export const unhideMenu = async (card: Locator): Promise<void> => {
  await card.getByRole('button', { name: 'Iris / Default View / Unhide menu' }).click();
  await pauseForRecording(card.page());
};

/**
 * Open a submenu with its `button`, then choose the item named `item`.
 */
export const chooseFromSubmenu = async (
  button: Locator,
  item: string,
): Promise<void> => {
  await button.click();
  await pauseForRecording(button.page());

  // `getByRole` ignores hidden elements, so it finds only the open submenu's item.
  await button.page().getByRole('menuitem', { name: item }).click();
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
