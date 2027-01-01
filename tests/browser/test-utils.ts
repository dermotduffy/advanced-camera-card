import { ReactiveElement } from 'lit';
import { isEqual } from 'lodash-es';
import { assert, vi } from 'vitest';

import type { ZoomSettingsObserved } from '../../src/components-lib/zoom/types';
import type {
  AdvancedCameraCardSelect,
  SelectValues,
} from '../../src/components/select';
import type { AdvancedCameraCardThumbnail } from '../../src/components/thumbnail/thumbnail';
import type {
  PartialAdvancedCameraCardConfig,
  RawAdvancedCameraCardConfig,
} from '../../src/config/types';
import type { Entity } from '../../src/ha/registry/entity/types';
import type { FrontendLocaleData } from '../../src/ha/types';
import type { MediaLoadedInfoEventDetail } from '../../src/types';
import { createLogAction } from '../../src/utils/action';
import { isRecord, isTruthy } from '../../src/utils/basic';
import { fireAdvancedCameraCardEvent } from '../../src/utils/fire-advanced-camera-card-event';
import { Timer } from '../../src/utils/timer';
import { clickElement, deepQuery, deepQueryAll, holdElement, hoverElement } from './dom';
import { FakeHASS, type FakeEntityOptions } from './fake-hass';
import { createFixtureURL, SNAPSHOT_FIXTURE_FILENAME } from './fixtures';
import { defineHAElementStubs } from './ha-element-stubs';
import type { EventLedger, MountedCard } from './mounted-card';

export const CAMERA_ENTITY = 'camera.office';
export const CAMERA_NAME = 'office';

// A same-origin still red image, served by the Vite dev server. The same image
// is handed on by the worker in test-media.ts, which can be asked to misbehave
// in useful ways.
const STILL_FIXTURE_URL = createFixtureURL(SNAPSHOT_FIXTURE_FILENAME);

/**
 * A card showing one still image and nothing else: no stream, no transport and
 * no refresh timer, so what is under test is the card rather than the media.
 *
 * The `image` provider requires a `camera_entity` with a state even in
 * `mode: url`, where nothing reads that entity. Without one it renders a
 * configuration error instead of the image.
 */
export const createStillImageCameraConfig = (
  cameraEntity: string = CAMERA_ENTITY,
  url: string = STILL_FIXTURE_URL,
): RawAdvancedCameraCardConfig => ({
  camera_entity: cameraEntity,
  live_provider: 'image',
  image: {
    mode: 'url',
    url,
    refresh_seconds: 0,
  },
});

const getCameraPictureURL = (cameraEntity: string): string =>
  `${STILL_FIXTURE_URL}?camera=${cameraEntity}`;

/**
 * Configure cameras that each show a picture with a URL of its own, so that
 * `waitForCameraPicture` can tell them apart.
 */
export const createPictureCameraConfigs = (
  cameraEntities: string[],
): RawAdvancedCameraCardConfig[] =>
  cameraEntities.map((cameraEntity) =>
    createStillImageCameraConfig(cameraEntity, getCameraPictureURL(cameraEntity)),
  );

/**
 * Wait for the picture of a camera from `createPictureCameraConfigs` to be in
 * view, as a carousel also renders cameras that are scrolled out of view.
 */
export const waitForCameraPicture = async (
  card: MountedCard,
  cameraEntity: string,
): Promise<void> => {
  await card.waitForRender(() => {
    const box = card.card.getBoundingClientRect();
    return (
      deepQueryAll<HTMLImageElement>(card.card, 'img').some((image) => {
        const center =
          image.getBoundingClientRect().left + image.getBoundingClientRect().width / 2;
        return (
          image.src.includes(`?camera=${cameraEntity}`) &&
          image.naturalWidth > 0 &&
          center > box.left &&
          center < box.right
        );
      }) || null
    );
  }, `the picture of ${cameraEntity}`);
};

export interface FakeCameraDescription {
  entityID: string;
  entity: FakeEntityOptions;
  registry: Partial<Entity>;
}

const createGenericCameraDescription = (
  entityID: string = CAMERA_ENTITY,
): FakeCameraDescription => ({
  entityID,
  entity: { state: 'idle' },
  registry: {},
});

export interface CameraHASSOptions {
  // Anything that is not a camera the card should be able to see, such as a
  // motion sensor. These get a state and no entity registry entry.
  entities?: Record<string, FakeEntityOptions | string>;

  // The language Home Assistant is set to for translation tests.
  language?: string;

  // The user's date and time settings, for tests that read a date or time.
  locale?: FrontendLocaleData;
}

/**
 * A Home Assistant holding the cameras a card is about to be given, which is
 * the minimum any browser test needs before it can mount anything.
 */
export const createCameraHASS = (
  cameras: FakeCameraDescription[],
  options?: CameraHASSOptions,
): FakeHASS =>
  new FakeHASS({
    entities: {
      ...Object.fromEntries(cameras.map((camera) => [camera.entityID, camera.entity])),
      ...options?.entities,
    },
    registry: Object.fromEntries(
      cameras.map((camera) => [camera.entityID, camera.registry]),
    ),
    ...(options?.language && { language: options.language }),
    ...(options?.locale && { locale: options.locale }),
  });

export interface GenericCameraHASSOptions extends CameraHASSOptions {
  // Camera entities beyond `CAMERA_ENTITY`, which is always present. Each gets
  // a state and an entity registry entry, which is what the card reads to
  // resolve a camera and choose its engine.
  cameras?: string[];
}

/**
 * A Home Assistant whose cameras all belong to no named integration, for a test
 * that is about the card rather than about where its media comes from.
 */
export const createGenericCameraHASS = (
  options?: GenericCameraHASSOptions,
): FakeHASS => {
  const { cameras, ...hassOptions } = options ?? {};

  return createCameraHASS(
    [CAMERA_ENTITY, ...(cameras ?? [])].map((camera) =>
      createGenericCameraDescription(camera),
    ),
    hassOptions,
  );
};

export const createStillImageCardConfig = (
  overrides?: PartialAdvancedCameraCardConfig,
): PartialAdvancedCameraCardConfig => ({
  type: 'custom:advanced-camera-card',
  cameras: [createStillImageCameraConfig()],

  // The loading screen fades out over a second and a half once the card is
  // ready. Disable it to improve screenshot fidelity.
  performance: { features: { card_loading_indicator: false } },

  ...overrides,
});

// What an initialized card writes, as the pattern the console is searched for.
export const CARD_INITIALIZED_MESSAGE = /card initialized/;

// A resize the browser had to defer, which it reports as an uncaught error. How
// many it defers follows its own frame scheduling rather than the card: the
// same test has been measured producing anywhere between none and three.
// Tolerate it only where something is known to resize in rounds.
export const RESIZE_LOOP_CONSOLE_ERROR = /ResizeObserver loop completed/;

/**
 * An automation that reports every time the card finishes initializing. A card
 * signals nothing else when it is ready to be acted on, and it initializes
 * again each time it returns to the page or Home Assistant comes back, so a
 * test that acts on a card too early sees nothing happen.
 */
export const createInitializedAutomation = (): RawAdvancedCameraCardConfig => ({
  triggers: [{ trigger: 'initialized' }],
  actions: [createLogAction(CARD_INITIALIZED_MESSAGE.source)],
});

/**
 * Disconnect the card from the page and connect it again, as Home Assistant does
 * when the user switches to another dashboard tab and returns. The card must be
 * configured with `createInitializedAutomation()`, which shows when it has started
 * again.
 */
export const reconnectCard = async (card: MountedCard): Promise<void> => {
  await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);
  const count = card.console.countMessages(CARD_INITIALIZED_MESSAGE);

  card.detach();

  // Let every element finish reacting to leaving the page.
  await flushPromises();

  // Give the card the current state only after it is back on the page.
  card.attach();
  card.renewHASS();

  await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE, { count: count + 1 });
};

const isMediaLoadedInfoEventDetail = (
  detail: unknown,
): detail is MediaLoadedInfoEventDetail =>
  !!detail &&
  typeof detail === 'object' &&
  'info' in detail &&
  'signal' in detail &&
  detail.signal instanceof AbortSignal;

/**
 * The loaded media an event ledger has recorded, in order.
 */
export const getMediaLoadedDetails = (
  events: EventLedger,
): MediaLoadedInfoEventDetail[] =>
  events
    .getEntries('advanced-camera-card:media:loaded')
    .map((entry) => entry.detail)
    .filter(isMediaLoadedInfoEventDetail);

/**
 * Wait for an element to be defined, then mount it. `setup` runs before the
 * element is connected.
 */
export const waitThenMountElement = async <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  setup?: (element: HTMLElementTagNameMap[K]) => void,
): Promise<HTMLElementTagNameMap[K]> => {
  // An element that subclasses a Home Assistant element is defined only once
  // the Home Assistant element exists.
  defineHAElementStubs();
  await customElements.whenDefined(tag);

  const element = document.createElement(tag);
  setup?.(element);
  document.body.append(element);

  assert(element instanceof ReactiveElement);
  await element.updateComplete;
  return element;
};

export const isZoomSettingsObserved = (
  detail: unknown,
): detail is ZoomSettingsObserved =>
  isRecord(detail) &&
  typeof detail.isDefault === 'boolean' &&
  isRecord(detail.pan) &&
  typeof detail.pan.x === 'number';

/**
 * The text of a block notification rendered in place of content (e.g. full-card
 * issues).
 */
export const getBlockNotificationText = (root: ParentNode): string =>
  deepQuery(root, 'advanced-camera-card-notification-block')?.shadowRoot?.textContent ??
  '';

// Everything a provider can draw media on: an image, a video, or a canvas.
const MEDIA_SELECTOR = 'img, video, canvas';

export const isLiveMediaShowing = (root: ParentNode): boolean =>
  deepQueryAll(root, 'advanced-camera-card-live-provider').some(
    (provider) => !!deepQuery(provider, MEDIA_SELECTOR),
  );

/**
 * Wait until the card has been told an element is on screen.
 *
 * Parts of the card only begin work once an element becomes visible, being
 * notified by an `IntersectionObserver`. A test cannot reach those observers,
 * but it can make one of its own: a document notifies its observers in the
 * order they were created, so one created after the card's is strictly called
 * after them. As such, by the time this function reports the element, the
 * card's intersection observer callback has already run and whatever it started
 * is deterministically under way.
 *
 * Name the element the card is itself watching, e.g.
 * `advanced-camera-card-live-provider` for liveness detection. It is waited for
 * rather than taken as an element, since the card makes its observer when the
 * element connects: observing beforehand would make this the earlier of the two
 * and run the ordering above the other way.
 */
export const waitUntilObservedVisible = async (
  card: MountedCard,
  selector: string,
): Promise<void> => {
  const element = await card.waitForSelector(selector);

  await new Promise<void>((resolve) => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(element);
  });
};

/**
 * Where a media element is being served from.
 */
const getMediaURL = (media: Element): string | null => {
  if (media instanceof HTMLImageElement || media instanceof HTMLMediaElement) {
    return media.currentSrc || media.getAttribute('src') || null;
  }
  return null;
};

/**
 * Every media the media viewer has loaded, in the order it rendered them. The
 * viewer holds a provider per media item and each loads once it has been on
 * screen, so this is one entry per media a test has visited.
 */
export const getMediaViewerMediaURLs = (root: ParentNode): string[] =>
  deepQueryAll(root, 'advanced-camera-card-viewer-provider')
    .map((provider) => deepQuery(provider, MEDIA_SELECTOR))
    .map((media) => (media ? getMediaURL(media) : null))
    .filter((url) => url !== null);

/**
 * Set one of the media filter's selectors, named by the label it shows (e.g.
 * 'Media Type'), without opening its dropdown. The media filter reads the
 * select element's value when the change event fires, so both are set by hand.
 */
export const setMediaFilter = async (
  card: MountedCard,
  label: string,
  value: SelectValues,
): Promise<void> => {
  const select = await card.waitForSelector<AdvancedCameraCardSelect>(
    `advanced-camera-card-select[label="${label}"]`,
  );
  select.value = value;
  fireAdvancedCameraCardEvent(select, 'select:change', value);
  await card.updateComplete;
};

/**
 * The thumbnails on screen.
 */
export const getThumbnails = (root: ParentNode): HTMLElement[] =>
  deepQueryAll<HTMLElement>(root, 'advanced-camera-card-thumbnail');

export const getSelectedThumbnail = (root: ParentNode): HTMLElement | null =>
  deepQuery<HTMLElement>(root, 'advanced-camera-card-thumbnail.slide-selected');

export const clickThumbnail = async (
  card: MountedCard,
  index: number,
): Promise<void> => {
  const thumbnail = getThumbnails(card.card)[index];
  if (!thumbnail) {
    throw new Error(`There is no thumbnail at index ${index} to click`);
  }

  // A thumbnail only fetches its image once it is on screen.
  thumbnail.scrollIntoView({ block: 'nearest' });

  // The browser drops a click pressed on the loading placeholder and released
  // on the image that replaced it. Instead, wait for the real thumbnail to
  // load.
  await card.waitForRender(
    () => (deepQuery(thumbnail, '.skeleton') ? null : true),
    `thumbnail ${index} to finish loading`,
  );

  await clickElement(thumbnail);
};

/**
 * Hover a thumbnail and wait for its controls to slide into place, ready to be
 * clicked.
 */
export const hoverThumbnail = async (
  card: MountedCard,
  index: number,
): Promise<void> => {
  const thumbnail = getThumbnails(card.card)[index];
  if (!thumbnail) {
    throw new Error(`There is no thumbnail at index ${index} to hover`);
  }

  await hoverElement(thumbnail);

  // Wait for the controls to stop moving, so that a click on one lands the first
  // time. Playwright retries a click on a moving control and scrolls the page as
  // it does, after which WebKit may decide the pointer has left the thumbnail
  // and re-hide the controls.
  await card.waitForRender(() => {
    const controls = deepQuery(thumbnail, '.controls');

    // A CSS transform holds the controls out of place until they have finished
    // sliding in.
    return controls && new DOMMatrix(getComputedStyle(controls).transform).isIdentity
      ? true
      : null;
  }, `the controls of thumbnail ${index} to slide into place`);
};

export const holdThumbnail = async (root: ParentNode, index: number): Promise<void> => {
  const thumbnail = getThumbnails(root)[index];
  if (!thumbnail) {
    throw new Error(`There is no thumbnail at index ${index} to hold`);
  }
  await holdElement(thumbnail);
};

export const waitForThumbnails = async (
  card: MountedCard,
  count: number,
): Promise<void> => {
  await card.waitForRender(
    () => (getThumbnails(card.card).length === count ? true : null),
    `${count} thumbnail(s)`,
  );
};

export const waitForThumbnailIDs = async (
  card: MountedCard,
  ids: string[],
): Promise<void> => {
  await card.waitForRender(
    () =>
      isEqual(
        deepQueryAll<AdvancedCameraCardThumbnail>(
          card.card,
          'advanced-camera-card-thumbnail',
        ).map((thumbnail) => thumbnail.item?.getID()),
        ids,
      ) || null,
    `the thumbnails ${ids.join(', ')}`,
  );
};

/**
 * Wait until the media viewer has loaded a media whose URL contains the given
 * text, which is how a test waits for the media it asked for to arrive.
 */
export const waitForMediaViewerMedia = async (
  card: MountedCard,
  url: string,
): Promise<void> => {
  await card.waitForRender(
    () =>
      getMediaViewerMediaURLs(card.card).some((shown) => shown.includes(url)) || null,
    `the media viewer showing ${url}`,
  );
};

/**
 * Move the media viewer to the next or previous media.
 *
 * A next/previous control has no size of its own: what is drawn and positioned
 * is within it, so that is what a real pointer can reach.
 */
export const clickNextPreviousMedia = async (
  card: MountedCard,
  side: 'left' | 'right',
): Promise<void> => {
  // Wait for the viewer to resize to fit its first media: a control that moves
  // between the press and the release of a click never receives the click.
  await card.events.waitForFirst('advanced-camera-card:media:loaded');

  // Wait for the control's thumbnail to replace its loading placeholder, as the
  // browser drops a click pressed on one and released on the other.
  const thumbnail = await card.waitForRender(() => {
    const control = deepQuery(
      card.card,
      `advanced-camera-card-next-previous-control[slot="${side}"]`,
    );
    return control ? deepQuery(control, 'img.controls') : null;
  }, `the thumbnail on the ${side} control`);
  await clickElement(thumbnail);
};

// Enough wheel movement to drag the media viewer a whole media item along.
const WHEEL_GESTURE_EVENTS = 10;
const WHEEL_GESTURE_EVENT_DELTA = 100;

/**
 * Move the media viewer to the next or previous media with a mouse wheel
 * gesture: a burst of wheel events over the carousel, which its wheel plugin
 * turns into a drag of the slides.
 */
export const wheelNextPreviousMedia = (
  root: ParentNode,
  direction: 'next' | 'previous',
): void => {
  const carousel = deepQuery(root, 'advanced-camera-card-viewer-carousel');
  const viewport = carousel ? deepQuery(carousel, '.embla__viewport') : null;
  if (!viewport) {
    throw new Error('The media viewer is showing no carousel');
  }

  const deltaY = (direction === 'next' ? 1 : -1) * WHEEL_GESTURE_EVENT_DELTA;
  for (let i = 0; i < WHEEL_GESTURE_EVENTS; i++) {
    viewport.dispatchEvent(
      new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY }),
    );
  }
};

// Everything the status bar is displaying gets this class, whether it is a
// string, an icon or an image.
const STATUS_BAR_ITEM_SELECTOR = '.item';

const getStatusBarItems = (root: ParentNode): Element[] => [
  ...(deepQuery(root, 'advanced-camera-card-status-bar')?.shadowRoot?.querySelectorAll(
    STATUS_BAR_ITEM_SELECTOR,
  ) ?? []),
];

/**
 * What the status bar is displaying, one entry per item, in the order shown.
 * Items with no text of their own (an icon, an image) are omitted.
 */
export const getStatusBarStrings = (root: ParentNode): string[] =>
  getStatusBarItems(root)
    .map((item) => (item.textContent ?? '').trim())
    .filter(isTruthy);

/**
 * Get a status bar item by the title it carries.
 */
export const getStatusBarItem = (root: ParentNode, title: string): Element | null =>
  getStatusBarItems(root).find((item) => item.getAttribute('title') === title) ?? null;

/**
 * Wait until every pending promise callback has run: the browser runs a timer
 * callback only once they all have.
 *
 * The `flushPromises` in `tests/test-utils.ts` waits on Node's
 * `process.nextTick`, which the browser does not have.
 */
export const flushPromises = async (): Promise<void> => {
  await new Promise<void>((resolve) => new Timer().start(0, resolve));
};

/**
 * Record the configuration of every peer connection created from now on, until
 * `vi.unstubAllGlobals()`.
 *
 * A peer connection with no reachable ICE server can fail, and be closed by its
 * owner, as soon as it is created, so its configuration is captured on the way
 * in rather than read back from the owner.
 */
export const captureRTCPeerConnectionConfigurations = (): RTCConfiguration[] => {
  const configurations: RTCConfiguration[] = [];
  vi.stubGlobal(
    'RTCPeerConnection',
    class extends RTCPeerConnection {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        configurations.push(configuration ?? {});
      }
    },
  );
  return configurations;
};
