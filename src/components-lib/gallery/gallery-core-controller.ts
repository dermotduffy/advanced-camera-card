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

// An item the controller keeps in view as newer items load above it.
interface GalleryAnchor {
  element: Element;

  // The distance in pixels from the top of the gallery's contents (not just the
  // visible part) to the top of the element, which changes only when the
  // contents above the element grow or shrink.
  top: number;
}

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
  private _scrollTop = 0;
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
  private _getSpacer: () => HTMLElement | null;
  private _showLoader: Record<GalleryExtendDirection, (show: boolean) => void>;

  private _wasEverNonEmpty = false;

  // The first item, set only while newer items load. Anchors scrolling.
  private _anchor: GalleryAnchor | null = null;

  private _columnCount = 1;

  // The element the controller keeps in the first column (e.g. a media or folder
  // thumbnail).
  private _firstColumnElement: Element | null = null;

  constructor(
    host: LitElement,
    getSlot: () => HTMLSlotElement | null,
    getSentinelBottom: () => HTMLElement | null,
    getSpacer: () => HTMLElement | null,
    showLoaderTopCallback: (show: boolean) => void,
    showLoaderBottomCallback: (show: boolean) => void,
  ) {
    this._host = host;
    this._host.addController(this);

    this._getSlot = getSlot;
    this._getSentinelBottom = getSentinelBottom;
    this._getSpacer = getSpacer;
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

    // Retain where in the media the user had scrolled to so that the gallery
    // can remember its position if the DOM is re-attached (e.g. the user
    // switches dashboard tabs).
    this._host.scrollTop = this._scrollTop;
    this._host.addEventListener('scroll', this._scrollHandler, { passive: true });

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
    this._host.removeEventListener('scroll', this._scrollHandler);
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
    this._columnCount = columns;
    this._updateSpacer();
  }

  // Keep existing items in their columns as newer items load above them, by
  // spanning the spacer over enough cells to keep the same item in the first
  // column.
  private _updateSpacer(): void {
    const items = this._getSlot()?.assignedElements() ?? [];
    let itemsBefore = items.findIndex((item) => item === this._firstColumnElement);

    if (itemsBefore < 0) {
      // The element kept in the first column is gone (e.g. a new query replaced
      // the contents) or not yet set, so the controller (re-)stores the new first
      // element.
      this._firstColumnElement = items[0] ?? null;
      itemsBefore = 0;
    }

    const remainder = itemsBefore % this._columnCount;
    const span = remainder ? this._columnCount - remainder : 0;

    const spacer = this._getSpacer();
    if (spacer) {
      spacer.hidden = !span;
      spacer.style.gridColumn = `span ${span}`;
    }
  }

  private _scrollHandler = (): void => {
    this._scrollTop = this._host.scrollTop;
  };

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

    if (direction === 'up') {
      await this._host.updateComplete;
      this._anchor = this._getAnchor();
    }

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

    if (direction === 'up') {
      await this._host.updateComplete;
      this._adjustScrollToMaintainAnchor();
      this._anchor = null;
    }

    this._extending.delete(direction);
  }

  private _getAnchor(): GalleryAnchor | null {
    // Anchor on the first item in the default slot, not the folder's 'Up' item
    // (in its own slot), which stays above newer items and so never moves.
    const element = this._getSlot()?.assignedElements()[0];
    return element ? { element, top: this._getContentTop(element) } : null;
  }

  private _getContentTop(element: Element): number {
    return (
      // The element's distance below the top of the gallery's visible part.
      element.getBoundingClientRect().top -
      this._host.getBoundingClientRect().top +
      // The height of the contents scrolled out of view above that part.
      this._host.scrollTop
    );
  }

  // Scroll by as much as the contents above the anchor grew or shrank.
  private _adjustScrollToMaintainAnchor(): void {
    if (!this._anchor?.element.isConnected) {
      return;
    }
    // Where the anchor sits in the contents now.
    const top = this._getContentTop(this._anchor.element);

    // Scroll by as far as the anchor moved, so it stays where the user sees it.
    this._host.scrollTop += top - this._anchor.top;

    // Measure the next move from where the anchor sits now.
    this._anchor.top = top;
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

    this._updateSpacer();

    // New items draw themselves only *after* the slot changes, so the
    // controller measures them in the *next* frame.
    window.requestAnimationFrame(() => this._adjustScrollToMaintainAnchor());

    const contents = slot
      .assignedElements()
      .filter((element) => element instanceof HTMLElement);

    const scrollTarget = contents.find((element) =>
      element.hasAttribute('data-scroll-target'),
    );
    if (contents.length) {
      if (!this._wasEverNonEmpty && scrollTarget) {
        // The controller scrolls to the `data-scroll-target` element on the
        // first contents only, so that later extensions do not scroll back to it.
        // See: https://github.com/dermotduffy/advanced-camera-card/issues/885
        //
        // Centering a thumbnail that is taller than the gallery would put its
        // top above the top of the view.
        const fitsInGallery =
          getLayoutSize(scrollTarget).height <= this._host.clientHeight;

        scrollIntoView(scrollTarget, {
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
