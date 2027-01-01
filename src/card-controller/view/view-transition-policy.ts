import { sub } from 'date-fns';

import type { AdvancedCameraCardView } from '../../config/schema/common/const';
import type { AdvancedCameraCardConfig } from '../../config/schema/types';
import { getFailedIDs, QuerySource } from '../../query-source';
import { isSuperset } from '../../utils/basic';
import type { ViewItem } from '../../view/item';
import type { QueryResults } from '../../view/query-results';
import { getTimelineQueryRange } from '../../view/timeline-window';
import {
  createLastSpan,
  type DefaultQueryTarget,
  type QuerySpan,
  type UnifiedQuery,
} from '../../view/unified-query';
import { UnifiedQueryBuilder } from '../../view/unified-query-builder';
import type { View } from '../../view/view';
import { doesViewRequireCamera, isViewSupported } from '../../view/view-support';
import type { CardViewAPI } from '../types';
import { MergeContextViewModifier } from './modifiers/merge-context';
import { RemoveContextViewModifier } from './modifiers/remove-context';
import { getViewItemSortKey } from './sort';
import type { QueryExecutorOptions, ViewModifier } from './types';

interface GalleryOrigin {
  view: AdvancedCameraCardView;
  query: UnifiedQuery;
}

interface ViewTransitionContext {
  // The query the gallery had displayed prior to viewing media.
  galleryOrigin?: GalleryOrigin;
}

declare module 'view' {
  interface ViewContext {
    viewTransition?: ViewTransitionContext;
  }
}

type QueryType = 'new' | 'existing';

interface PrepareQueryOptions {
  queryType: QueryType;

  // The number of results in each chunk of a new query.
  queryChunkSize: number;

  // The folder a new folder query refers to (default: first folder).
  folder?: string;
}

/**
 * Decides how a view transitions (including from no view).
 */
export class ViewTransitionPolicy {
  private _api: CardViewAPI;

  constructor(api: CardViewAPI) {
    this._api = api;
  }

  /**
   * Get the modifiers that migrate the state that SHOULD carry over from the
   * previous view to the next one, regardless of the views themselves (e.g. media
   * retry state).
   */
  public getTransitionModifiers(previousView: View | null): ViewModifier[] {
    const { zoom, mediaRetry } = previousView?.context ?? {};
    return [
      // The next view may be built from an older view (e.g. the view before a
      // call), so remove the older state before merging in the current state.
      new RemoveContextViewModifier(['zoom', 'mediaRetry']),
      new MergeContextViewModifier({ zoom, mediaRetry }),
    ];
  }

  /**
   * Set the view's query when `queryType` is `'new'`, and return any options to
   * run it with.
   */
  public prepareQuery(
    previousView: View | null,
    view: View,
    options: PrepareQueryOptions,
  ): QueryExecutorOptions | null {
    const isNewQuery = options.queryType === 'new';
    const originQuery = isNewQuery
      ? this._getOriginQuery(previousView, view, options.folder)
      : null;
    this._removeStaleOrigin(view, isNewQuery);

    if (!isNewQuery) {
      return null;
    }

    // A gallery opened from the viewer shows a chunk of results on each side of
    // the viewer's selected media.
    const media = this._getViewerSelectedMediaIfGalleryView(previousView, view);
    const span: QuerySpan | null = media
      ? {
          reference: getViewItemSortKey(media),
          before: options.queryChunkSize,
          after: options.queryChunkSize,
        }
      : null;

    // Run the user's earlier query for this view again, so that it keeps what
    // they chose there (e.g. a filter or a subfolder).
    if (originQuery) {
      view.query = span ? originQuery.clone({ span }) : originQuery;
    } else {
      this._setDefaultQuery(
        view,
        span ?? createLastSpan(options.queryChunkSize),
        options.folder,
      );
    }

    const id = media?.getID();
    return id ? { selectResult: { id } } : null;
  }

  /**
   * Whether the query is a default query for what the view shows.
   */
  public isDefaultQuery(view: View, query: UnifiedQuery): boolean {
    return query.isDefaultFor(this._getDefaultQueryTarget(view));
  }

  /**
   * Whether a view should replace its results with those of a retried query: fewer
   * cameras or folders failed, or there is new media, without any other camera or
   * folder having failed.
   */
  public shouldUseRetriedResults(
    currentResults: QueryResults,
    newResults: QueryResults,
  ): boolean {
    let hasFewerFailures = false;

    // Compare each source on its own, as a camera and a folder may have the same ID.
    for (const source of Object.values(QuerySource)) {
      const currentFailed = getFailedIDs(currentResults.getFailures(), source);
      const newFailed = getFailedIDs(newResults.getFailures(), source);
      if (!isSuperset(currentFailed, newFailed)) {
        return false;
      }
      hasFewerFailures ||= newFailed.size < currentFailed.size;
    }

    const currentIDs = new Set(currentResults.getResults()?.map((item) => item.getID()));
    return (
      hasFewerFailures ||
      !!newResults.getResults()?.some((item) => !currentIDs.has(item.getID()))
    );
  }

  /**
   * Get the view's default query for the available cameras and folders. Returns
   * null when the view has no default query.
   */
  public getDefaultQuery(
    view: View,
    span: QuerySpan,
    folderID?: string,
  ): UnifiedQuery | null {
    const config = this._api.getConfigManager().getConfig();
    return config && this._takesDefaultQuery(view)
      ? this._buildDefaultQuery(view, config, span, folderID)
      : null;
  }

  /**
   * Remember or forget the gallery that opened the viewer, when a view is set
   * without running a query.
   */
  public prepareView(previousView: View | null, view: View): void {
    this._removeStaleOrigin(view, false);
    this._setOrigin(previousView, view);
  }

  /**
   * Get the query of the gallery that opened the viewer, when the user goes
   * back to that same gallery (and folder).
   *
   * See: https://github.com/dermotduffy/advanced-camera-card/issues/885
   */
  private _getOriginQuery(
    previousView: View | null,
    view: View,
    folderID?: string,
  ): UnifiedQuery | null {
    const origin =
      previousView?.isViewerView() && view.isGalleryView()
        ? previousView.context?.viewTransition?.galleryOrigin
        : null;

    return origin?.view === view.view &&
      (!folderID || origin.query.hasFolderQueries(folderID))
      ? origin.query
      : null;
  }

  // Get the viewer's selected media when the user opens a gallery from the
  // viewer.
  private _getViewerSelectedMediaIfGalleryView(
    previousView: View | null,
    view: View,
  ): ViewItem | null {
    return previousView?.isViewerView() && view.isGalleryView()
      ? previousView.queryResults?.getSelectedResult() ?? null
      : null;
  }

  // Remember the gallery that opened the viewer.
  private _setOrigin(previousView: View | null, view: View): void {
    if (previousView?.isGalleryView() && previousView.query && view.isViewerView()) {
      view.mergeInContext({
        viewTransition: {
          galleryOrigin: { view: previousView.view, query: previousView.query.clone() },
        },
      });
    }
  }

  // Forget the gallery that opened the viewer once the user leaves the viewer
  // or runs a new query in it (e.g. by choosing a camera from the menu).
  private _removeStaleOrigin(view: View, isNewQuery: boolean): void {
    if (isNewQuery || !view.isViewerView()) {
      view.removeContextProperty('viewTransition', 'galleryOrigin');
    }
  }

  /**
   * Set the view's default query, open its timeline on now, and clear the
   * viewer's seek time.
   */
  private _setDefaultQuery(view: View, span: QuerySpan, folderID?: string): void {
    const config = this._api.getConfigManager().getConfig();
    if (!config || !this._takesDefaultQuery(view)) {
      return;
    }

    // Set the timeline window before building the query, as a timeline's query
    // covers that window.
    this._setDefaultTimelineWindow(view, config);
    view.query = this._buildDefaultQuery(view, config, span, folderID);

    // The viewer would otherwise seek the new query's media to a time chosen
    // for the previous media.
    view.removeContextProperty('mediaViewer', 'seek');
  }

  // A view takes no default query when it is not supported (e.g. a camera-based
  // view with no cameras), or when it requires a camera, has none and is not in
  // grid mode.
  private _takesDefaultQuery(view: View): boolean {
    return (
      isViewSupported(
        view.view,
        this._api.getCameraManager(),
        this._api.getFoldersManager(),
        view.camera,
      ) &&
      (view.isGrid() || !!view.camera || !doesViewRequireCamera(view.view))
    );
  }

  // Timeline opens on "now".
  //  - See: https://github.com/dermotduffy/advanced-camera-card/issues/1301
  private _setDefaultTimelineWindow(view: View, config: AdvancedCameraCardConfig): void {
    const windowSeconds =
      view.view === 'live'
        ? config.live.controls.timeline.window_seconds
        : view.view === 'timeline'
          ? config.timeline.window_seconds
          : null;

    if (windowSeconds === null) {
      // Without a window, the timeline itself uses the selected media's time.
      view.removeContextProperty('timeline', 'window');
      return;
    }

    const now = new Date();
    view.mergeInContext({
      timeline: { window: { start: sub(now, { seconds: windowSeconds }), end: now } },
    });
  }

  private _getDefaultQueryTarget(view: View): DefaultQueryTarget {
    return { view: view.view, camera: view.isGrid() ? null : view.camera };
  }

  private _buildDefaultQuery(
    view: View,
    config: AdvancedCameraCardConfig,
    span: QuerySpan,
    folderID?: string,
  ): UnifiedQuery | null {
    const cameraManager = this._api.getCameraManager();
    const foldersManager = this._api.getFoldersManager();

    const builder = new UnifiedQueryBuilder(cameraManager, foldersManager);
    const cameraID = view.isGrid() ? undefined : view.camera ?? undefined;
    const buildDefaultQuery = (): UnifiedQuery | null =>
      cameraID
        ? builder.buildDefaultCameraQuery(cameraID, { span })
        : builder.buildDefaultQuery({ span });

    let query: UnifiedQuery | null = null;

    switch (view.view) {
      case 'live':
        if (config.live.controls.thumbnails.mode !== 'none') {
          query = buildDefaultQuery();
        }
        break;
      case 'timeline': {
        const timelineWindow = view.context?.timeline?.window;
        query = timelineWindow
          ? builder.buildDefaultQuery(getTimelineQueryRange(timelineWindow))
          : null;
        break;
      }
      case 'gallery':
      case 'media':
        // If the user is looking at media in the `media` view and then changes
        // camera (via the menu) it should default to the default camera media
        // type.
        query = buildDefaultQuery();
        break;
      case 'clip':
      case 'clips':
        query = builder.buildCameraMediaQuery('events', {
          cameraID,
          eventsSubtype: 'clips',
          span,
        });
        break;
      case 'snapshot':
      case 'snapshots':
        query = builder.buildCameraMediaQuery('events', {
          cameraID,
          eventsSubtype: 'snapshots',
          span,
        });
        break;
      case 'recording':
      case 'recordings':
        query = builder.buildCameraMediaQuery('recordings', { cameraID, span });
        break;
      case 'review':
      case 'reviews':
        query = builder.buildCameraMediaQuery('reviews', { cameraID, span });
        break;
      case 'folder':
      case 'folders': {
        const folder = foldersManager.getFolder(folderID);
        query = folder ? builder.buildDefaultFolderQuery(folder.id, { span }) : null;
        break;
      }
    }

    // Mark the query as this view's default, so that the card may rebuild it
    // when the cameras change.
    return query?.clone({ defaultFor: this._getDefaultQueryTarget(view) }) ?? null;
  }
}
