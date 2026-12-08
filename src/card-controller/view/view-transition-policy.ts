import { sub } from 'date-fns';

import type { AdvancedCameraCardView } from '../../config/schema/common/const';
import type { DateRange } from '../../utils/date/range';
import { getTimelineQueryRange } from '../../view/timeline-window';
import { createLastSpan, type UnifiedQuery } from '../../view/unified-query';
import { UnifiedQueryBuilder } from '../../view/unified-query-builder';
import type { View } from '../../view/view';
import { doesViewRequireCamera, isViewSupported } from '../../view/view-support';
import type { CardViewAPI } from '../types';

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
   * Set the query of a view that asks for a new query, and return whether it
   * runs a new query or one the user already had.
   */
  public prepareQuery(
    previousView: View | null,
    view: View,
    options: PrepareQueryOptions,
  ): QueryType {
    const isNewQuery = options.queryType === 'new';
    const originQuery = isNewQuery
      ? this._getOriginQuery(previousView, view, options.folder)
      : null;
    this._removeStaleOrigin(view, isNewQuery);

    // Run the user's earlier query for this view again, so that it keeps what
    // they chose there (e.g. a filter or a subfolder).
    if (originQuery) {
      view.query = originQuery;
      return 'existing';
    }

    if (isNewQuery) {
      this._setDefaultQuery(view, options);
    }
    return options.queryType;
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
  private _setDefaultQuery(view: View, options: PrepareQueryOptions): void {
    const config = this._api.getConfigManager().getConfig();
    const cameraManager = this._api.getCameraManager();
    const foldersManager = this._api.getFoldersManager();

    // Leave the view without a query when it is not supported (e.g. a
    // camera-based view with no cameras), or when it requires a camera, has
    // none and is not in grid mode.
    if (
      !config ||
      !isViewSupported(view.view, cameraManager, foldersManager, view.camera) ||
      (!view.isGrid() && !view.camera && doesViewRequireCamera(view.view))
    ) {
      return;
    }

    const builder = new UnifiedQueryBuilder(cameraManager, foldersManager);
    const cameraID = view.isGrid() ? undefined : view.camera ?? undefined;
    const span = createLastSpan(options.queryChunkSize);
    const buildDefaultQuery = (): UnifiedQuery | null =>
      cameraID
        ? builder.buildDefaultCameraQuery(cameraID, { span })
        : builder.buildDefaultQuery({ span });

    // Timeline opens on "now".
    //  - See: https://github.com/dermotduffy/advanced-camera-card/issues/1301
    const now = new Date();
    const getWindowEndingNow = (windowSeconds: number): DateRange => ({
      start: sub(now, { seconds: windowSeconds }),
      end: now,
    });

    let timelineWindow: DateRange | null = null;
    let query: UnifiedQuery | null = null;

    switch (view.view) {
      case 'live':
        timelineWindow = getWindowEndingNow(
          config.live.controls.timeline.window_seconds,
        );
        if (config.live.controls.thumbnails.mode !== 'none') {
          query = buildDefaultQuery();
        }
        break;
      case 'timeline':
        timelineWindow = getWindowEndingNow(config.timeline.window_seconds);
        query = builder.buildDefaultQuery(getTimelineQueryRange(timelineWindow));
        break;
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
        const folder = foldersManager.getFolder(options.folder);
        query = folder ? builder.buildDefaultFolderQuery(folder.id, { span }) : null;
        break;
      }
    }

    view.query = query;

    if (timelineWindow) {
      view.mergeInContext({ timeline: { window: timelineWindow } });
    } else {
      // Without a window, the timeline itself uses the selected media's time.
      view.removeContextProperty('timeline', 'window');
    }

    // The viewer would otherwise seek the new query's media to a time chosen
    // for the previous media.
    view.removeContextProperty('mediaViewer', 'seek');
  }
}
