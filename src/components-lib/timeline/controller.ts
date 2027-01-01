import { add, sub } from 'date-fns';
import type { LitElement, ReactiveController } from 'lit';
import { isEqual, throttle } from 'lodash-es';
import type { ViewContext } from 'view';
import {
  Timeline,
  type IdType,
  type TimelineEventPropertiesResult,
  type TimelineFormatOption,
  type TimelineItem,
  type TimelineOptions,
  type TimelineOptionsCluster,
  type TimelineWindow,
} from 'vis-timeline';

import type { CameraManagerEpoch } from '../../camera-manager/lifecycle';
import type { FoldersManager } from '../../card-controller/folders/manager';
import type { ViewItemManager } from '../../card-controller/view/item-manager';
import { MergeContextViewModifier } from '../../card-controller/view/modifiers/merge-context';
import { RemoveContextPropertyViewModifier } from '../../card-controller/view/modifiers/remove-context-property';
import type { ViewManagerEpoch } from '../../card-controller/view/types';
import type { ConditionStateManagerReadonlyInterface } from '../../condition-trigger/conditions/types';
import type { AdvancedCameraCardView } from '../../config/schema/common/const';
import type { ThumbnailsControlBaseConfig } from '../../config/schema/common/controls/thumbnails';
import type {
  TimelineCoreComponentConfig,
  TimelinePanMode,
} from '../../config/schema/common/controls/timeline';
import { configDefaults } from '../../config/schema/types';
import type { HomeAssistant } from '../../ha/types';
import { stopEventFromActivatingCardWideActions } from '../../utils/action';
import { isHoverableDevice, isTruthy } from '../../utils/basic';
import {
  formatDateTime,
  formatMonth,
  formatShortDate,
  formatTime,
} from '../../utils/date/localized';
import { rangesOverlap } from '../../utils/date/range';
import { findBestMediaTimeIndex } from '../../utils/find-best-media-time-index';
import { fireAdvancedCameraCardEvent } from '../../utils/fire-advanced-camera-card-event';
import { ViewItemClassifier } from '../../view/item-classifier';
import type { QueryResults } from '../../view/query-results';
import {
  getTimelinePrefetchWindow,
  getTimelineQueryRange,
} from '../../view/timeline-window';
import type { UnifiedQuery } from '../../view/unified-query';
import type { UnifiedQueryBuilder } from '../../view/unified-query-builder';
import { UnifiedQueryTransformer } from '../../view/unified-query-transformer';
import type { View } from '../../view/view';
import { setThumbnailDimensionsStyle } from '../thumbnail/dimensions';
import { resolveThumbnailStyle } from '../thumbnail/resolve-style';
import {
  canMediaBeShownAsTimelineItem,
  TimelineDataSource,
  type AdvancedCameraCardTimelineItem,
} from './source';
import type {
  ExtendedTimeline,
  ThumbnailDataRequestEvent,
  TimelineItemClickAction,
  TimelineRangeChange,
} from './types';

export interface TimelineControllerOptions {
  hass?: HomeAssistant;
  cameraManagerEpoch?: CameraManagerEpoch;
  conditionStateManager?: ConditionStateManagerReadonlyInterface;
  foldersManager?: FoldersManager;
  queryBuilder?: UnifiedQueryBuilder;
  viewItemManager?: ViewItemManager;
  timelineConfig?: TimelineCoreComponentConfig;
  mini?: boolean;
  thumbnailConfig?: ThumbnailsControlBaseConfig;
  query?: UnifiedQuery;
}

const TIMELINE_TARGET_BAR_ID = 'target_bar';

// vis-timeline labels its axis with moment.js, in English and with fixed
// 12/24-hour strings. These label functions use the card's own formatting
// instead, so the axis follows the user's language and 12/24-hour setting. A
// label function must cover every scale the axis reaches: `millisecond` up to
// `day`, as `zoomMax` keeps the window within a day.
const formatMinorLabel = (date: Date, scale: string): string => {
  switch (scale) {
    case 'millisecond':
      return String(date.getMilliseconds()).padStart(3, '0');
    case 'second':
      return String(date.getSeconds());
    case 'minute':
    case 'hour':
      return formatTime(date);
    default:
      return formatShortDate(date, new Date());
  }
};

const formatMajorLabel = (date: Date, scale: string): string => {
  switch (scale) {
    case 'millisecond':
      return formatTime(date, { seconds: true });
    case 'second':
      return formatDateTime(date);
    case 'minute':
    case 'hour':
      return formatShortDate(date, new Date());
    default:
      return formatMonth(date);
  }
};

// vis-timeline's TypeScript types say it calls these functions with a `Date`,
// but it actually passes a moment.js object, which lacks `Date` methods such as
// `getSeconds()`. Each function therefore makes a real `Date` from the object's
// timestamp.
const TIMELINE_FORMAT: TimelineFormatOption = {
  minorLabels: (date, scale) => formatMinorLabel(new Date(date.valueOf()), scale),
  majorLabels: (date, scale) => formatMajorLabel(new Date(date.valueOf()), scale),
};

export class TimelineController implements ReactiveController {
  private _host: LitElement;
  private _timelineElement: HTMLElement | null = null;

  private _source: TimelineDataSource | null = null;
  private _timeline: ExtendedTimeline | null = null;

  private _hass: HomeAssistant | null = null;

  private _cameraManagerEpoch: CameraManagerEpoch | null = null;
  private _foldersManager: FoldersManager | null = null;
  private _queryBuilder: UnifiedQueryBuilder | null = null;

  private _viewItemManager: ViewItemManager | null = null;
  private _viewManagerEpoch: ViewManagerEpoch | null = null;

  // The view the timeline last applied, so that it moves to the view's window
  // or selection only when it changes.
  private _appliedView: Readonly<View> | null = null;
  private _timelineConfig: TimelineCoreComponentConfig | null = null;

  private _mini = false;

  private _panMode: TimelinePanMode | null = null;
  private _targetBarVisible = false;
  private _itemClickAction: TimelineItemClickAction = 'play';

  private _thumbnailConfig: ThumbnailsControlBaseConfig | null = null;

  private readonly _isHoverableDevice = isHoverableDevice();

  // Range changes are volumonous: throttle the calls on seeking.
  private _throttledSetViewDuringRangeChange = throttle(
    this._setViewDuringRangeChange.bind(this),
    1000 / 10,
  );

  // Need a way to separate when a user clicks (to pan the timeline) vs when a
  // user clicks (to choose a recording (non-event) to play).
  private _pointerHeld:
    | (TimelineEventPropertiesResult & { window?: TimelineWindow })
    | null = null;
  private _ignoreClick = false;

  constructor(host: LitElement) {
    this._host = host;
    host.addController(this);
  }

  public hostConnected(): void {
    // Update to recreate timeline.
    this._host.requestUpdate();
  }

  public hostDisconnected(): void {
    // Avoid unintentional updates of the view when disconnected.
    this.destroyTimeline();
    this._viewManagerEpoch = null;
  }

  public setHass(hass: HomeAssistant | null): void {
    this._hass = hass;
  }

  public destroyTimeline(): void {
    this._timeline?.destroy();
    this._timeline = null;
    this._timelineElement = null;
    this._targetBarVisible = false;
    this._pointerHeld = null;
    this._appliedView = null;
  }

  /**
   * Get the "shape" of a query: what it asks for (which cameras, folders and
   * kinds of media), without when (its time range) or how much (its span). The
   * timeline draws one group per camera or folder in the shape, and fetches
   * media for whatever time it shows by adding that time to the shape. The
   * span is omitted to ensure that the fetch gets all the media in that time,
   * not just one page worth.
   */
  private _getQueryShape(query: UnifiedQuery): UnifiedQuery {
    return UnifiedQueryTransformer.stripTimeRangeAndSpan(query);
  }

  public setOptions(options: TimelineControllerOptions): void {
    const newShape = options.query ? this._getQueryShape(options.query) : null;
    const showedGroups = this._shouldShowGroups();

    // Keep the source, and the items it holds, when its config and dependencies
    // are unchanged and it can take the new shape (e.g. a new camera became
    // ready).
    if (
      this._cameraManagerEpoch?.manager === options.cameraManagerEpoch?.manager &&
      this._foldersManager === (options.foldersManager ?? null) &&
      this._queryBuilder === (options.queryBuilder ?? null) &&
      isEqual(this._timelineConfig, options.timelineConfig ?? null) &&
      newShape &&
      this._source?.extendShape(newShape)
    ) {
      if (this._shouldShowGroups() !== showedGroups) {
        // The controller creates a mini timeline with a single row without
        // groups, so give it the source's groups once the source has more than
        // one.
        this._timeline?.setGroups(this._source.groups);
      }
    } else {
      this.destroyTimeline();

      if (
        newShape &&
        options.cameraManagerEpoch &&
        options.foldersManager &&
        options.queryBuilder &&
        options.conditionStateManager &&
        options.timelineConfig
      ) {
        this._source = new TimelineDataSource(
          options.cameraManagerEpoch.manager,
          options.foldersManager,
          options.queryBuilder,
          options.conditionStateManager,
          newShape,
          options.timelineConfig.show_recordings,
        );
      } else {
        this._source = null;
      }
    }

    if (this._thumbnailConfig !== (options.thumbnailConfig ?? null)) {
      setThumbnailDimensionsStyle(this._host, options.thumbnailConfig ?? null);
    }

    if (this._timelineConfig !== (options.timelineConfig ?? null)) {
      this._timelineConfig = options?.timelineConfig ?? null;

      this._host.toggleAttribute('recordings', !!this._timelineConfig?.show_recordings);
      this._host.toggleAttribute('ribbon', this._timelineConfig?.style === 'ribbon');
      this._host.toggleAttribute('stack', this._timelineConfig?.style === 'stack');
    }

    this._thumbnailConfig = options?.thumbnailConfig ?? null;
    this._cameraManagerEpoch = options?.cameraManagerEpoch ?? null;
    this._foldersManager = options?.foldersManager ?? null;
    this._queryBuilder = options?.queryBuilder ?? null;
    this._viewItemManager = options?.viewItemManager ?? null;
    this._timelineConfig = options?.timelineConfig ?? null;
    this._mini = options?.mini ?? false;

    this._host.toggleAttribute('groups', this._shouldShowGroups());
  }

  public async setView(viewManagerEpoch: ViewManagerEpoch | null): Promise<void> {
    if (this._viewManagerEpoch === viewManagerEpoch) {
      return;
    }

    this._viewManagerEpoch = viewManagerEpoch ?? null;
    await this._updateTimelineFromView();
  }

  public handleThumbnailDataRequest = (request: ThumbnailDataRequestEvent): void => {
    const itemID = request.detail.item;
    const media = this._source?.dataset.get(itemID)?.media;

    request.detail.hass = this._hass ?? undefined;
    request.detail.cameraManagerEpoch = this._cameraManagerEpoch ?? undefined;
    request.detail.viewItemManager = this._viewItemManager ?? undefined;
    request.detail.media = media;
    request.detail.viewManagerEpoch = this._viewManagerEpoch ?? undefined;
    request.detail.size = this._thumbnailConfig?.size;
    request.detail.aspectRatio = this._thumbnailConfig?.aspect_ratio;
  };

  public getEffectivePanMode(): TimelinePanMode {
    return this._panMode ?? this._timelineConfig?.pan_mode ?? 'pan';
  }

  public cyclePanMode(): void {
    const panMode = this.getEffectivePanMode();
    this._panMode =
      panMode === 'pan'
        ? 'seek'
        : panMode === 'seek'
          ? 'seek-in-media'
          : panMode === 'seek-in-media'
            ? 'seek-in-camera'
            : 'pan';
    this._host.requestUpdate();
  }

  public setTimelineDate(date: Date): void {
    this._timeline?.moveTo(date);
  }

  public shouldSupportSeeking(): boolean {
    return this._mini;
  }

  /**
   * Create the timeline in an element if it wasn't already created, on the time
   * window the view requests. Returns `true` if the timeline was created.
   */
  public createTimelineIfNecessary(element: HTMLElement, view: Readonly<View>): boolean {
    if (
      !this._source ||
      !this._timelineConfig ||
      (this._timeline && this._timelineElement === element)
    ) {
      return false;
    }

    this.destroyTimeline();

    const options = this._getOptions(view);
    if (!options) {
      return false;
    }

    this._timelineElement = element;

    if (this._shouldShowGroups()) {
      this._timeline = new Timeline(
        this._timelineElement,
        this._source.dataset,
        this._source.groups,
        options,
      );
    } else {
      this._timeline = new Timeline(
        this._timelineElement,
        this._source.dataset,
        options,
      );
    }

    this._timeline.on('rangechanged', this._timelineRangeChangedHandler.bind(this));
    this._timeline.on('click', this._timelineClickHandler.bind(this));
    this._timeline.on('rangechange', this._timelineRangeChangeHandler.bind(this));

    // This complexity exists to ensure we can tell between a click that
    // causes the timeline zoom/range to change, and a 'static' click on the
    // // timeline (which may need to trigger a card wide event).
    this._timeline.on('mouseDown', (ev: TimelineEventPropertiesResult) => {
      const window = this._timeline?.getWindow();
      this._pointerHeld = {
        ...ev,
        ...(window && { window: window }),
      };
      this._ignoreClick = false;
    });
    this._timeline.on('mouseUp', () => {
      this._pointerHeld = null;
      this._removeTargetBar();
    });

    return true;
  }

  private _shouldShowGroups(): boolean {
    return !this._mini || (this._source?.groups.length ?? 0) > 1;
  }

  private _setTargetBarAppropriately(targetTime: Date): void {
    if (!this._timeline) {
      return;
    }

    if (this.shouldSupportSeeking() && this.getEffectivePanMode() !== 'pan') {
      if (!this._targetBarVisible) {
        this._timeline?.addCustomTime(targetTime, TIMELINE_TARGET_BAR_ID);
        this._targetBarVisible = true;
      } else {
        this._timeline?.setCustomTime(targetTime, TIMELINE_TARGET_BAR_ID);
      }

      const window = this._timeline.getWindow();
      const markerProportion =
        (targetTime.getTime() - window.start.getTime()) /
        (window.end.getTime() - window.start.getTime());

      // Position the marker proportionally to how 'far' the pointer is being
      // held relative to the timeline window.
      this._host.setAttribute(
        'target-bar-marker-direction',
        markerProportion < 0.25 ? 'right' : markerProportion > 0.75 ? 'left' : 'center',
      );
      this._timeline?.setCustomTimeMarker?.(
        formatDateTime(targetTime, { seconds: true }),
        TIMELINE_TARGET_BAR_ID,
      );
    } else {
      this._removeTargetBar();
    }
  }

  private _removeTargetBar(): void {
    this._host.removeAttribute('target-bar-direction');
    if (this._targetBarVisible) {
      this._timeline?.removeCustomTime(TIMELINE_TARGET_BAR_ID);
      this._targetBarVisible = false;
    }
  }

  /**
   * Called whenever the range is in the process of being changed.
   * @param properties
   */
  private _timelineRangeChangeHandler(properties: TimelineRangeChange): void {
    if (this._pointerHeld) {
      this._ignoreClick = true;
    }

    if (
      this.shouldSupportSeeking() &&
      this._timeline &&
      properties.byUser &&
      // Do not adjust select/seek media during zoom events.
      properties.event.type !== 'wheel' &&
      properties.event.additionalEvent !== 'pinchin' &&
      properties.event.additionalEvent !== 'pinchout'
    ) {
      const targetTime = this._pointerHeld?.window
        ? add(properties.start, {
            seconds:
              (this._pointerHeld.time.getTime() -
                this._pointerHeld.window.start.getTime()) /
              1000,
          })
        : properties.end;

      if (this._pointerHeld) {
        this._setTargetBarAppropriately(targetTime);
      }

      void this._throttledSetViewDuringRangeChange(targetTime, properties);
    }
  }

  private async _setViewDuringRangeChange(
    targetTime: Date,
    properties: TimelineRangeChange,
  ): Promise<void> {
    const view = this._viewManagerEpoch?.manager.getView();
    const results = view?.queryResults;
    const media = results?.getResults();
    const panMode = this.getEffectivePanMode();
    if (
      !media ||
      !results ||
      !this._timeline ||
      !view ||
      !this._hass ||
      !this._cameraManagerEpoch ||
      panMode === 'pan'
    ) {
      return;
    }

    const canSeek = this.shouldSupportSeeking();
    let newResults: QueryResults | null = null;

    if (panMode === 'seek') {
      newResults = results
        .clone()
        .selectBestResult(
          (mediaArray) => findBestMediaTimeIndex(mediaArray, targetTime, view?.camera),
          {
            allCameras: true,
            main: true,
          },
        );
    } else if (panMode === 'seek-in-camera' && view.camera) {
      newResults = results
        .clone()
        .selectBestResult(
          (mediaArray) => findBestMediaTimeIndex(mediaArray, targetTime),
          {
            cameraID: view.camera,
          },
        )
        .promoteCameraSelectionToMainSelection(view.camera);
    } else if (panMode === 'seek-in-media') {
      newResults = results;
    }

    const desiredView: AdvancedCameraCardView = this._mini
      ? targetTime >= new Date()
        ? 'live'
        : 'media'
      : view.view;

    const selectedItem = newResults?.getSelectedResult();
    const selectedCamera = ViewItemClassifier.isMedia(selectedItem)
      ? selectedItem.getCameraID()
      : null;

    this._viewManagerEpoch?.manager.setViewByParameters({
      params: {
        ...(selectedCamera && { camera: selectedCamera }),
        view: desiredView,
        queryResults: newResults,
      },
      modifiers: [
        new MergeContextViewModifier({
          ...(canSeek && { mediaViewer: { seek: targetTime } }),
          ...this._getTimelineContext({ start: properties.start, end: properties.end }),
        }),
      ],
    });
  }

  private _getTimelineContext(window?: TimelineWindow): ViewContext {
    const view = this._viewManagerEpoch?.manager.getView();
    const newWindow = window ?? this._timeline?.getWindow();
    return {
      timeline: {
        ...view?.context?.timeline,
        ...(newWindow && { window: newWindow }),
      },
    };
  }

  private async _timelineClickHandler(
    properties: TimelineEventPropertiesResult,
  ): Promise<void> {
    // Calls to stopEventFromActivatingCardWideActions() are included for
    // completeness. Timeline does not support card-wide events and they are
    // disabled in card.ts in `_getMergedActions`.
    if (
      this._ignoreClick ||
      (properties.what &&
        ['item', 'background', 'group-label', 'axis'].includes(properties.what))
    ) {
      stopEventFromActivatingCardWideActions(properties.event);
    }

    const view = this._viewManagerEpoch?.manager.getView();
    const id = properties.item ? String(properties.item) : null;
    const item = id ? this._source?.dataset.get(id) ?? null : null;

    if (
      this._ignoreClick ||
      !view ||
      !this._viewManagerEpoch ||
      !this._source ||
      !properties.what
    ) {
      return;
    }

    let drawerAction: 'open' | 'close' = 'close';

    if (
      this._timelineConfig?.show_recordings &&
      properties.time &&
      ['background', 'axis'].includes(properties.what) &&
      this._source &&
      this._timeline
    ) {
      const query = this._source.buildRecordingsWindowedQuery(
        getTimelineQueryRange(this._timeline.getWindow()),
      );
      if (query) {
        await this._viewManagerEpoch?.manager.setViewByParametersWithExistingQuery({
          baseView: view,
          params: { view: 'recording', query: query },
          queryExecutorOptions: {
            selectResult: {
              time: {
                time: properties.time,
              },
            },
          },
          modifiers: [
            new MergeContextViewModifier({
              mediaViewer: { seek: properties.time },
            }),
          ],
        });
      }
    } else if (item && properties.what === 'item') {
      const cameraID = String(properties.group);

      const criteria = {
        main: true,
        ...(cameraID && view.isGrid() && { cameraID: cameraID }),
      };
      const newResults = view.queryResults
        ?.clone()
        .resetSelectedResult()
        .selectResultIfFound((media) => media.getID() === id, criteria);
      const selectedItem = newResults?.getSelectedResult();

      // Only attempt to seek if the media has a real end time, otherwise the
      // viewer cannot actually seek there and would show the unseekable
      // message.
      const shouldSeek =
        canMediaBeShownAsTimelineItem(selectedItem) && !!selectedItem.getEndTime();
      const modifiers = [
        new MergeContextViewModifier(this._getTimelineContext()),
        shouldSeek
          ? new MergeContextViewModifier({ mediaViewer: { seek: properties.time } })
          : new RemoveContextPropertyViewModifier('mediaViewer', 'seek'),
      ];

      if (!newResults || !newResults.hasSelectedResult()) {
        // This can happen in a few situations:
        // - If this is a recording query (with recorded hours) and an event is
        //   clicked on the timeline
        // - If the current thumbnails/results is a filtered view from the media
        //   gallery (i.e. any case where the thumbnails may not be match the
        //   events on the timeline, e.g. in the snapshots viewer but
        //   mini-timeline showing all media).
        // - If a folder media was loaded into the timeline from a prior folder
        //   query other than the one stored in the view (e.g. user navigated to
        //   a different folder in the thumbnails carousel).
        const queryResults = item.queryResults
          ?.clone()
          .resetSelectedResult()
          .selectResultIfFound((media) => media.getID() === item.id);
        if (item.query && queryResults?.hasSelectedResult()) {
          this._viewManagerEpoch?.manager.setViewByParameters({
            params: {
              view: 'media',
              query: item.query,
              queryResults,
            },
            modifiers,
          });
        }
      } else {
        this._viewManagerEpoch.manager.setViewByParameters({
          params: {
            queryResults: newResults,
            view: this._itemClickAction === 'play' ? 'media' : view.view,
          },
          modifiers,
        });
      }

      if (this._itemClickAction === 'select') {
        drawerAction = 'open';
      }
    }

    fireAdvancedCameraCardEvent(this._host, `thumbnails:${drawerAction}`);

    this._ignoreClick = false;
  }

  /**
   * Apply a cache-friendly prefetch window to all media queries.
   */
  private _applyWindowToQuery(
    query: UnifiedQuery,
    window: TimelineWindow,
  ): UnifiedQuery {
    const windowedQuery = UnifiedQueryTransformer.rebuildQuery(
      query,
      getTimelineQueryRange(window),
    );

    if (this._mini) {
      return windowedQuery;
    }

    // Moving the window changes only the time range, not which media the query
    // asks for, so the card may still rebuild the query to include cameras
    // added later (e.g. slow-to-initialize cameras) -- as such, persist the
    // 'defaultFor'.
    return windowedQuery.clone({ defaultFor: query.getDefaultFor() });
  }

  private _timelineRangeChangedHandler = async (properties: {
    start: Date;
    end: Date;
    byUser: boolean;
    event: Event & { additionalEvent: string };
  }): Promise<void> => {
    this._removeTargetBar();
    const view = this._viewManagerEpoch?.manager.getView();

    if (
      !this._timeline ||
      !view ||
      // When in mini mode, something else is in charge of the primary media
      // population (e.g. the live view), in this case only act when the user
      // themselves are interacting with the timeline.
      (this._mini && !properties.byUser)
    ) {
      return;
    }

    await this._source?.refresh(getTimelinePrefetchWindow(properties));

    // Apply the window to the view showing now, which may have changed during
    // the refresh (the controller has no view once the host disconnects).
    const currentView = this._viewManagerEpoch?.manager.getView();
    if (!currentView?.query) {
      return;
    }
    const query = this._applyWindowToQuery(currentView.query, properties);

    if (this._alreadyHasAcceptableMediaQuery(query)) {
      const manager = this._viewManagerEpoch?.manager;

      if (properties.byUser && manager?.getView()?.context?.timeline?.window) {
        manager.setViewWithMergedContext(this._getTimelineContext());
      }
      return;
    }

    await this._viewManagerEpoch?.manager.setViewByParametersWithExistingQuery({
      params: {
        query,
      },
      queryExecutorOptions: {
        selectResult: {
          id:
            this._viewManagerEpoch?.manager
              .getView()
              ?.queryResults?.getSelectedResult()
              ?.getID() ?? undefined,
        },
      },
      modifiers: [new MergeContextViewModifier(this._getTimelineContext())],
    });
  };

  private _alreadyHasAcceptableMediaQuery(freshQuery: UnifiedQuery): boolean {
    const view = this._viewManagerEpoch?.manager.getView();
    const query = view?.query;

    if (!this._source || !query) {
      return false;
    }

    const currentResultTimestamp = view?.queryResults?.getResultsTimestamp();
    if (!currentResultTimestamp) {
      return false;
    }

    return (
      query.isSupersetOf(freshQuery) &&
      this._source.areResultsFresh(currentResultTimestamp, query)
    );
  }

  /**
   * Get the window that the timeline should show for a view:
   * - The window in the view context, if it changed since the timeline last
   *   applied a view.
   * - If the view context has no window, one around the selected media, if the
   *   selection changed to media outside the current window.
   * - Otherwise the current window, so that the timeline stays where the user
   *   moved it.
   */
  private _getDesiredWindow(
    view: Readonly<View>,
    currentWindow: TimelineWindow,
  ): TimelineWindow {
    const item = view.queryResults?.getSelectedResult();
    const media = item && ViewItemClassifier.isMedia(item) ? item : null;
    const mediaStartTime = media?.getStartTime() ?? null;
    const mediaEndTime = media?.getEndTime() ?? null;
    const mediaIsEvent = media ? ViewItemClassifier.isEvent(media) : false;

    const mediaWindow: TimelineWindow | null =
      media && mediaStartTime
        ? // If this media has no end time, it's just a "point" in time so the
          // range effectively starts/ends at the same time.
          { start: mediaStartTime, end: mediaEndTime ?? mediaStartTime }
        : null;
    const context = view.context?.timeline;
    const appliedView = this._appliedView;

    if (context && context.window) {
      if (!isEqual(context.window, appliedView?.context?.timeline?.window)) {
        return context.window;
      }
    } else if (
      item?.getID() !== appliedView?.queryResults?.getSelectedResult()?.getID() &&
      mediaWindow &&
      !rangesOverlap(mediaWindow, currentWindow)
    ) {
      const perfectMediaWindow = this._getPerfectWindowFromMediaStartAndEndTime(
        mediaIsEvent,
        mediaStartTime,
        mediaEndTime,
      );
      if (perfectMediaWindow) {
        return perfectMediaWindow;
      }
    }

    return currentWindow;
  }

  private async _updateTimelineFromView(): Promise<void> {
    const view = this._viewManagerEpoch?.manager.getView();
    if (!view || !this._timelineConfig || !this._source || !this._timeline) {
      return;
    }

    const timelineWindow = this._timeline.getWindow();
    const desiredWindow = this._getDesiredWindow(view, timelineWindow);
    const prefetchedWindow = getTimelinePrefetchWindow(desiredWindow);

    if (!this._pointerHeld && view.query) {
      // Don't fetch any data or touch the timeline in any way if the user is
      // currently interacting with it. Without this the subsequent data fetches
      // (via fetchIfNecessary) may update the timeline contents which causes
      // the visjs timeline to stop dragging/panning operations which is very
      // disruptive to the user.

      // Add the view's media before the refresh, so that the timeline shows it
      // immediately to avoid a "blanking delay" (e.g. when the user opens media
      // from a gallery, the media viewer's new mini timeline would otherwise be
      // blank until the refresh finishes). Add it again afterwards, since the
      // refresh may update the data.
      this._source.addMediaToDataset(view.query, view.queryResults);
      const viewManagerEpoch = this._viewManagerEpoch;
      await this._source.refresh(prefetchedWindow);

      // Drop the result if the view changed or the host disconnected.
      if (this._viewManagerEpoch !== viewManagerEpoch) {
        return;
      }
      this._source.addMediaToDataset(view.query, view.queryResults);
    }

    const currentSelection = this._timeline.getSelection();
    const mediaIDsToSelect = this._getAllSelectedMediaIDsFromView();

    const needToSelect = mediaIDsToSelect.some(
      (mediaID) => !currentSelection.includes(mediaID),
    );

    if (needToSelect) {
      if (this._isClustering()) {
        // Hack: Clustering may not update unless the dataset changes, artifically
        // update the dataset to ensure the newly selected item cannot be included
        // in a cluster.

        for (const mediaID of mediaIDsToSelect) {
          // Need to this rewrite prior to setting the selection (just below), or
          // the selection will be lost on rewrite.
          this._source?.rewriteEvent(mediaID);
        }
      }

      this._timeline?.setSelection(mediaIDsToSelect, {
        focus: false,
        animation: {
          animation: false,
          zoom: false,
        },
      });
    }

    // Set the timeline window if necessary.
    if (!this._pointerHeld && !isEqual(desiredWindow, timelineWindow)) {
      this._timeline.setWindow(desiredWindow.start, desiredWindow.end);
    }

    this._appliedView = view;

    // Only generate thumbnails if the existing query is not an acceptable
    // match, to avoid getting stuck in a loop (the subsequent fetches will not
    // actually fetch since the data will have been cached).
    //
    // Timeline receives a new `view`
    //  -> Events fetched
    //    -> Thumbnails generated
    //      -> New view dispatched (to load thumbnails into outer carousel).
    //  -> New view received ... [loop]
    //
    // Also don't generate thumbnails in mini-timelines (they will already have
    // been generated).
    if (!view.query) {
      return;
    }

    const freshMediaQuery = this._applyWindowToQuery(view.query, desiredWindow);

    if (
      !this._mini &&
      !view.context?.loading?.query &&
      freshMediaQuery &&
      !this._alreadyHasAcceptableMediaQuery(freshMediaQuery)
    ) {
      const currentlySelectedResult = this._viewManagerEpoch?.manager
        .getView()
        ?.queryResults?.getSelectedResult();

      await this._viewManagerEpoch?.manager.setViewByParametersWithExistingQuery({
        params: {
          query: freshMediaQuery,
        },
        queryExecutorOptions: {
          selectResult: {
            id: currentlySelectedResult?.getID() ?? undefined,
          },
        },
        modifiers: [
          new MergeContextViewModifier(this._getTimelineContext(desiredWindow)),
        ],
      });
    }
  }

  private _getAllSelectedMediaIDsFromView(): IdType[] {
    const view = this._viewManagerEpoch?.manager.getView();
    return (
      view?.queryResults?.getMultipleSelectedResults({
        main: true,
        ...(view.isGrid() && { allCameras: true }),
      }) ?? []
    )
      .filter((media) => canMediaBeShownAsTimelineItem(media))
      .map((media) => media.getID())
      .filter(isTruthy);
  }

  private _isClustering(): boolean {
    return (
      this._timelineConfig?.style === 'stack' &&
      !!this._timelineConfig?.clustering_threshold &&
      this._timelineConfig.clustering_threshold > 0
    );
  }

  private _getPerfectWindowFromMediaStartAndEndTime(
    isEvent: boolean,
    startTime: Date | null,
    endTime: Date | null,
  ): TimelineWindow | null {
    if (isEvent) {
      const windowSeconds = this._getConfiguredWindowSeconds();

      if (startTime && endTime) {
        if (endTime.getTime() - startTime.getTime() > windowSeconds * 1000) {
          // If the event is larger than the configured window, only show the most
          // recent portion of the event that fits in the window.
          return {
            start: sub(endTime, { seconds: windowSeconds }),
            end: endTime,
          };
        } else {
          // If the event is shorter than the configured window, center the event
          // in the window.
          const gap = windowSeconds - (endTime.getTime() - startTime.getTime()) / 1000;
          return {
            start: sub(startTime, { seconds: gap / 2 }),
            end: add(endTime, { seconds: gap / 2 }),
          };
        }
      } else if (startTime) {
        // If there's no end-time yet, place the start-time in the center of the
        // time window.
        return {
          start: sub(startTime, { seconds: windowSeconds / 2 }),
          end: add(startTime, { seconds: windowSeconds / 2 }),
        };
      }
    } else if (startTime && endTime) {
      return {
        start: startTime,
        end: endTime,
      };
    }
    return null;
  }

  private _getConfiguredWindowSeconds(): number {
    return (
      this._timelineConfig?.window_seconds ?? configDefaults.timeline.window_seconds
    );
  }

  /**
   * Get desired timeline start/end time.
   * @returns A tuple of start/end date.
   */
  private _getDefaultStartEnd(): TimelineWindow {
    const end = new Date();
    const start = sub(end, {
      seconds: this._getConfiguredWindowSeconds(),
    });
    return { start: start, end: end };
  }

  private _canCluster(first: TimelineItem, second: TimelineItem): boolean {
    const selectedIDs = this._getAllSelectedMediaIDsFromView();
    const firstMedia = (<AdvancedCameraCardTimelineItem>first).media;
    const secondMedia = (<AdvancedCameraCardTimelineItem>second).media;

    // Never include the currently selected item in a cluster.
    if (
      first.type === 'background' ||
      first.type !== second.type ||
      selectedIDs.includes(first.id) ||
      selectedIDs.includes(second.id) ||
      !firstMedia ||
      !secondMedia
    ) {
      return false;
    }

    // Events cluster with events and reviews with reviews.
    return (
      (ViewItemClassifier.isEvent(firstMedia) &&
        ViewItemClassifier.isEvent(secondMedia)) ||
      (ViewItemClassifier.isReview(firstMedia) &&
        ViewItemClassifier.isReview(secondMedia))
    );
  }

  private _getOptions(view: Readonly<View>): TimelineOptions | null {
    if (!this._timelineConfig) {
      return null;
    }

    const initialWindow = this._getDesiredWindow(view, this._getDefaultStartEnd());
    const stack = this._timelineConfig.style === 'stack';
    // Configuration for the Timeline, see:
    // https://visjs.github.io/vis-timeline/docs/timeline/#Configuration_Options
    return {
      cluster: this._isClustering()
        ? {
            // It would be better to automatically calculate `maxItems` from the
            // rendered height of the timeline (or group within the timeline) so
            // as to not waste vertical space (e.g. after the user changes to
            // fullscreen mode). Unfortunately this is not easy to do, as we
            // don't know the height of the timeline until after it renders --
            // and if we adjust `maxItems` then we can get into an infinite
            // resize loop. Adjusting the `maxItems` of a timeline, after it's
            // created, also does not appear to work as expected.
            maxItems: this._timelineConfig.clustering_threshold,

            clusterCriteria: this._canCluster.bind(this),
          }
        : // Timeline type information is incorrect requiring this 'as'.
          (false as unknown as TimelineOptionsCluster),

      dataAttributes: ['severity'],

      minHeight: '100%',
      maxHeight: '100%',
      zoomMax: 1 * 24 * 60 * 60 * 1000,
      zoomMin: 1 * 1000,
      margin: {
        item: {
          // In ribbon mode, a 20px item is reduced to 6px, so need to add a
          // 14px margin to ensure items line up with subgroups.
          vertical: stack ? 10 : 24,
        },
      },
      selectable: true,
      stack: stack,

      // vis-timeline moves back to this window on its first draw, so it must
      // already be the one that the view requests.
      start: initialWindow.start,
      end: initialWindow.end,
      groupHeightMode: 'auto',
      tooltip: {
        followMouse: true,
        overflowMethod: 'cap',
        template: this._getTooltip.bind(this),
      },
      format: TIMELINE_FORMAT,
      xss: {
        disabled: false,
        filterOptions: {
          whiteList: {
            'advanced-camera-card-timeline-thumbnail': ['thumbnail-style', 'item'],
            div: ['title'],
            span: ['style'],
          },
        },
      },
    };
  }

  /**
   * Get a tooltip for a given timeline event.
   * @param item The TimelineItem in question.
   * @returns The tooltip as a string to render.
   */
  private _getTooltip(item: TimelineItem): string {
    if (!this._isHoverableDevice) {
      // Don't display tooltips on touch devices, they just get in the way of
      // the drawer.
      return '';
    }

    const thumbnailStyle = this._thumbnailConfig
      ? resolveThumbnailStyle(this._thumbnailConfig, { placement: 'popup' })
      : null;

    // Cannot use Lit data-bindings as visjs requires a string for tooltips.
    // Note that changes to attributes here must be mirrored in the xss
    // whitelist in `_getOptions()` .
    return `
        <advanced-camera-card-timeline-thumbnail
          item='${item.id}'
          ${thumbnailStyle ? `thumbnail-style='${thumbnailStyle}'` : ''}
        >
        </advanced-camera-card-timeline-thumbnail>`;
  }
}
