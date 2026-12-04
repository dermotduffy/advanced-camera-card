import type { LitElement, ReactiveController } from 'lit';
import { throttle } from 'lodash-es';

import type { GalleryExtendEvent } from '../../components/gallery/types';
import { getLayoutSize } from '../../utils/basic';
import { fireAdvancedCameraCardEvent } from '../../utils/fire-advanced-camera-card-event';
import { scrollIntoView } from '../../utils/scroll';
import { sleep } from '../../utils/sleep';

const GALLERY_MIN_EXTENSION_SECONDS = 0.5;

export type GalleryColumnCountRoundMethod = 'ceil' | 'floor';

type GalleryExtendDirection = 'up' | 'down';

interface GalleryCoreOptions {
  columnWidth?: number;
  columnCountRoundMethod?: GalleryColumnCountRoundMethod;
  extendUp?: boolean;
  extendDown?: boolean;
}

export class GalleryCoreController implements ReactiveController {
  private _host: LitElement;
  private _intersectionObserver: IntersectionObserver;
  private _resizeObserver: ResizeObserver;

  private _options: GalleryCoreOptions | null = null;
  private _touchScrollYPosition: number | null = null;
  private _observedSentinel: HTMLElement | null = null;

  // Wheel / touch events may be voluminous, throttle extension calls.
  private _throttledExtendUp = throttle(
    () => this._extend('up'),
    GALLERY_MIN_EXTENSION_SECONDS * 1000,
    {
      leading: true,
      trailing: false,
    },
  );

  // The directions with an extension in flight, so that neither starts again
  // before it finishes.
  private _extending = new Set<GalleryExtendDirection>();

  private _getSlot: () => HTMLSlotElement | null;
  private _getSentinelBottom: () => HTMLElement | null;
  private _showLoader: Record<GalleryExtendDirection, (show: boolean) => void>;

  private _wasEverNonEmpty = false;

  constructor(
    host: LitElement,
    getSlot: () => HTMLSlotElement | null,
    getSentinelBottom: () => HTMLElement | null,
    showLoaderTopCallback: (show: boolean) => void,
    showLoaderBottomCallback: (show: boolean) => void,
  ) {
    this._host = host;
    this._host.addController(this);

    this._getSlot = getSlot;
    this._getSentinelBottom = getSentinelBottom;
    this._showLoader = {
      up: showLoaderTopCallback,
      down: showLoaderBottomCallback,
    };

    this._resizeObserver = new ResizeObserver(() => this._setColumnCount());
    this._intersectionObserver = new IntersectionObserver(
      async (entries: IntersectionObserverEntry[]): Promise<void> => {
        if (entries.some((entry) => entry.isIntersecting)) {
          await this._extend('down');
        }
      },
    );
  }

  public removeController(): void {
    this._host.removeController(this);
  }

  public setOptions(options: GalleryCoreOptions): void {
    this._options = options;
    this._setColumnCount();
  }

  public hostConnected(): void {
    this._resizeObserver.observe(this._host);

    // Since the scroll event does not fire if the user is already at the top of
    // the container, instead we manually use the wheel and touchstart/end
    // events to detect "top upwards scrolling" (to trigger an extension of the
    // gallery).
    this._host.addEventListener('wheel', this._wheelHandler, { passive: true });
    this._host.addEventListener('touchstart', this._touchStartHandler, {
      passive: true,
    });
    this._host.addEventListener('touchend', this._touchEndHandler);

    // Request update in order to ensure the intersection observer reconnects
    // with the loader sentinel.
    this._host.requestUpdate();
  }

  public hostDisconnected(): void {
    this._host.removeEventListener('wheel', this._wheelHandler);
    this._host.removeEventListener('touchstart', this._touchStartHandler);
    this._host.removeEventListener('touchend', this._touchEndHandler);
    this._resizeObserver.disconnect();
    this._intersectionObserver.disconnect();
    this._observedSentinel = null;
  }

  public hostUpdated(): void {
    const sentinel = this._getSentinelBottom();

    // Avoid redundant observer disconnect/reconnect on every Lit update cycle
    // when the sentinel element hasn't changed.
    if (sentinel !== this._observedSentinel) {
      this._intersectionObserver.disconnect();
      this._observedSentinel = sentinel;

      if (sentinel) {
        this._intersectionObserver.observe(sentinel);
      }
    }
  }

  private _setColumnCount(): void {
    if (!this._options?.columnWidth) {
      return;
    }
    const roundFunc =
      this._options.columnCountRoundMethod === 'ceil' ? Math.ceil : Math.floor;

    const columns = Math.max(
      1,
      roundFunc(this._host.clientWidth / this._options.columnWidth),
    );
    this._host.style.setProperty(
      '--advanced-camera-card-gallery-columns',
      String(columns),
    );
  }

  private _touchStartHandler = (ev: TouchEvent): void => {
    // Remember the Y touch position on touch start, so that we can calculate if
    // the user gestured upwards or downards on touchend.
    if (ev.touches.length === 1) {
      this._touchScrollYPosition = ev.touches[0].screenY;
    } else {
      this._touchScrollYPosition = null;
    }
  };

  private _touchEndHandler = async (ev: TouchEvent): Promise<void> => {
    if (
      !this._host.scrollTop &&
      ev.changedTouches.length === 1 &&
      this._touchScrollYPosition !== null
    ) {
      if (ev.changedTouches[0].screenY > this._touchScrollYPosition) {
        await this._throttledExtendUp();
      }
    }
    this._touchScrollYPosition = null;
  };

  private _wheelHandler = async (ev: WheelEvent): Promise<void> => {
    if (!this._host.scrollTop && ev.deltaY < 0) {
      await this._throttledExtendUp();
    }
  };

  private _canExtend(direction: GalleryExtendDirection): boolean {
    return !!(direction === 'up' ? this._options?.extendUp : this._options?.extendDown);
  }

  private async _extend(direction: GalleryExtendDirection): Promise<void> {
    if (!this._canExtend(direction) || this._extending.has(direction)) {
      return;
    }

    this._extending.add(direction);
    this._showLoader[direction](true);

    const start = new Date();
    await this._waitForExtend(direction);
    const delta = new Date().getTime() - start.getTime();

    if (direction === 'up' && delta < GALLERY_MIN_EXTENSION_SECONDS * 1000) {
      // Hidden gem: "legitimate" (?!) use of sleep() :-) These calls can return
      // very quickly even with caching disabled since the time window
      // constraints on the query will usually be very narrow and the backend
      // can thus very quickly reply. It's often so fast it actually looks like
      // a rendering issue where the progress indictor barely registers before
      // it's gone again. This optional pause ensures there is at least some
      // visual feedback to the user that lasts long enough they can 'feel' the
      // fetch has happened.
      //
      // Downwards extensions are not paused, so that a gallery that is not yet
      // full can extend again without undue delay.
      await sleep(GALLERY_MIN_EXTENSION_SECONDS - delta / 1000);
    }

    this._showLoader[direction](false);
    this._extending.delete(direction);
  }

  // The observer reports the sentinel only when it comes into view, so the
  // sentinel is observed afresh to learn whether it is still in view after the
  // contents change (e.g. a page that ends above the bottom of the gallery).
  private _reobserveSentinelBottom(): void {
    const sentinel = this._getSentinelBottom();
    if (sentinel) {
      this._intersectionObserver.unobserve(sentinel);
      this._intersectionObserver.observe(sentinel);
    }
  }

  private async _waitForExtend(direction: GalleryExtendDirection): Promise<void> {
    await new Promise<void>((resolve) => {
      fireAdvancedCameraCardEvent<GalleryExtendEvent>(
        this._host,
        `gallery:extend:${direction}`,
        { resolve },
        {
          bubbles: false,
          composed: false,
        },
      );
    });
  }

  public updateContents(): void {
    const slot = this._getSlot();

    if (!slot) {
      return;
    }

    const contents = slot
      .assignedElements()
      .filter((element) => element instanceof HTMLElement);

    const firstSelected = contents.find(
      (element) => element.getAttribute('selected') !== null,
    );
    if (contents.length) {
      if (!this._wasEverNonEmpty && firstSelected) {
        // As a special case, if this is the first setting of the slot contents,
        // the gallery is scrolled to the selected element (if any). This is
        // only done on the first setting, as subsequent gallery extensions
        // should not cause the gallery to rescroll to the item that happens to
        // be selected.
        // See: https://github.com/dermotduffy/advanced-camera-card/issues/885
        //
        // Centering a thumbnail that is taller than the gallery would put its
        // top above the top of the view.
        const fitsInGallery =
          getLayoutSize(firstSelected).height <= this._host.clientHeight;

        scrollIntoView(firstSelected, {
          boundary: this._host,
          block: fitsInGallery ? 'center' : 'start',
        });
      }

      this._wasEverNonEmpty = true;
    }

    // New contents may leave the bottom of the gallery still in view, in which
    // case the gallery is extended further.
    this._reobserveSentinelBottom();
  }
}
