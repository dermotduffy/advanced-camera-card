import { add, fromUnixTime } from 'date-fns';
import { isEqual, throttle, uniqWith } from 'lodash-es';

import type { HASSManagerReadonlyInterface } from '../../card-controller/hass/types';
import type { CameraConfig } from '../../config/schema/cameras';
import { QUERY_LIMIT_DEFAULT } from '../../const';
import { getEntityTitle } from '../../ha/get-entity-title';
import type { EntityRegistryManager } from '../../ha/registry/entity/types';
import type { HomeAssistant } from '../../ha/types';
import {
  getItemsBeyondCursor,
  getTimeRangeBeyondCursor,
  hasUnsupportedFilters,
  QuerySource,
  sortByKeyWithLimit,
  type Limited,
  type LimitedDataQuery,
  type SortKey,
} from '../../query-source.js';
import type { Endpoint } from '../../types';
import {
  allPromises,
  isTruthy,
  prettifyTitle,
  runWhenIdleIfSupported,
} from '../../utils/basic';
import type { DateRange } from '../../utils/date/range';
import {
  createDayHourResolver,
  endOfHourInTimeZone,
  hourInTimeZoneToDate,
  startOfHourInTimeZone,
} from '../../utils/date/timezone';
import { ViewMediaType, type ViewMedia } from '../../view/item';
import { ViewItemClassifier } from '../../view/item-classifier';
import type { ViewItemCapabilities } from '../../view/types';
import type { RecordingSegmentsCache } from '../cache';
import type { Camera } from '../camera';
import type { CameraManagerEngine } from '../engine';
import { GenericCameraManagerEngine } from '../generic/engine-generic';
import type { CameraManagerReadOnlyConfigStore } from '../store';
import {
  Engine,
  QueryResultsType,
  QueryType,
  type CameraEventCallback,
  type CameraManagerCameraMetadata,
  type CameraManagerRequestCache,
  type CameraQuery,
  type DefaultQueryParameters,
  type EngineOptions,
  type EventQuery,
  type EventQueryResults,
  type EventQueryResultsMap,
  type MediaMetadataQuery,
  type MediaMetadataQueryResults,
  type MediaMetadataQueryResultsMap,
  type MediaQuery,
  type PartialEventQuery,
  type PartialRecordingQuery,
  type PartialRecordingSegmentsQuery,
  type PartialReviewQuery,
  type QueryResults,
  type QueryReturnType,
  type RecordingQuery,
  type RecordingQueryResults,
  type RecordingQueryResultsMap,
  type RecordingSegment,
  type RecordingSegmentsQuery,
  type RecordingSegmentsQueryResultsMap,
  type ReviewQuery,
  type ReviewQueryResultsMap,
} from '../types';
import { FrigateCamera, isBirdseye, isFrigateCamera } from './camera';
import { FrigateViewMediaFactory } from './media';
import { FrigateViewMediaClassifier } from './media-classifier';
import {
  getEvents,
  getEventSummary,
  getRecordingSegments,
  getRecordingsSummary,
  getReviews,
  retainEvent,
  setReviewsReviewed,
  type NativeFrigateEventQuery,
  type NativeFrigateRecordingSegmentsQuery,
} from './requests';
import {
  FRIGATE_SEVERITY_MAP,
  type FrigateEvent,
  type FrigateEventQueryResults,
  type FrigateIdentity,
  type FrigateRecording,
  type FrigateRecordingQueryResults,
  type FrigateRecordingSegmentsQueryResults,
  type FrigateReview,
  type FrigateReviewQueryResults,
  type FrigateReviewSeverity,
} from './types';
import { getRecordingID, splitSubLabels } from './util';
import { FrigateEventWatcher, FrigateReviewWatcher } from './watcher';

const EVENT_REQUEST_CACHE_MAX_AGE_SECONDS = 60;
const RECORDING_SUMMARY_REQUEST_CACHE_MAX_AGE_SECONDS = 60;
const MEDIA_METADATA_REQUEST_CACHE_AGE_SECONDS = 60;
const REVIEW_REQUEST_CACHE_MAX_AGE_SECONDS = 60;

// The Frigate integration takes event bounds in whole seconds, and Frigate
// leaves out media at either bound, so the engine rounds each bound "wider" to
// keep all the media within the range.
const getNativeAfter = (start: Date): number => Math.ceil(start.getTime() / 1000) - 1;
const getNativeBefore = (end: Date): number => Math.floor(end.getTime() / 1000) + 1;

const getEventOrReviewSortKey = (media: FrigateEvent | FrigateReview): SortKey => ({
  startTime: fromUnixTime(media.start_time),
  isFolder: false,
  id: media.id,
});

// Frigate also returns media that do not come after a cursor (e.g. media that
// start in the cursor's own second, and reviews still in progress), so a query
// with a cursor asks Frigate for this many more than its limit to lower the
// risk of missing results. A query can still miss results when Frigate returns
// more such media than this, as Frigate has no way to page within one second
// (e.g. to ask for "the next 50 media that start at 10:00:00").
//
// The allowance of 20 is several times the most cases seen on a 10+ camera
// installation, significantly lowering (although not eliminating) the risk of
// loss.
const REPEATED_MEDIA_ALLOWANCE = 20;

/**
 * Fetch the media of `query` that come after its cursor.
 */
const fetchMediaBeyondCursor = async <T extends FrigateEvent | FrigateReview>(
  query: Partial<LimitedDataQuery>,
  fetch: (limit?: number) => Promise<T[]>,
): Promise<T[]> => {
  if (!query.cursor) {
    return await fetch(query.limit);
  }

  const limit = query.limit ?? QUERY_LIMIT_DEFAULT;
  return getItemsBeyondCursor(
    await fetch(limit + REPEATED_MEDIA_ALLOWANCE),
    getEventOrReviewSortKey,
    query.cursor,
    query.order ?? 'newest-first',
  );
};

/**
 * Fetch the media of `query` that `filter` keeps, up to its limit. The media
 * beyond those left out make up for them, so that a run of media left out does
 * not end the results.
 */
const fetchFilteredMediaBeyondCursor = async <
  T extends FrigateEvent | FrigateReview,
  Q extends Partial<LimitedDataQuery>,
>(
  query: Q,
  fetch: (pageQuery: Q) => Promise<T[]>,
  filter: (media: T[]) => T[] | Promise<T[]>,
): Promise<T[]> => {
  const limit = query.limit ?? QUERY_LIMIT_DEFAULT;
  const output: T[] = [];
  let pageQuery = query;
  while (true) {
    const wanted = limit - output.length;
    const fetched = await fetch(pageQuery);
    output.push(...(await filter(fetched)));

    const last = fetched.at(-1);
    if (!last || fetched.length < wanted || output.length >= limit) {
      return output;
    }
    pageQuery = {
      ...pageQuery,
      limit: limit - output.length,
      cursor: getEventOrReviewSortKey(last),
    };
  }
};

// An event starts when Frigate first detects its object, which can be before
// the object becomes active and its review starts (e.g. a parked car that
// drives off). Looking further back for the events of reviews costs larger
// requests, so the card looks this far back, and keeps the reviews of events
// it cannot find.
const REVIEW_EVENT_LOOKBACK_SECONDS = 60;

// Frigate returns the newest media by default, so only an oldest-first query
// sends the `sort` parameter. Every other request then still works with a
// Frigate integration that does not accept the `sort` parameter.
//
// See: https://github.com/blakeblackshear/frigate-hass-integration/pull/1185
//
const getNativeSort = (query: Limited<MediaQuery>): { sort?: 'date_asc' } =>
  query.order === 'oldest-first' ? { sort: 'date_asc' } : {};

// ==== TEMPORARY START ====
//
// Released Frigate versions ignore `sort` for reviews and return the newest
// first, so the engine fetches every review after an oldest-first query's
// cursor (up to `QUERY_LIMIT_DEFAULT`) and keeps the oldest itself.
//
// This code can be removed when this issue is resolved:
// https://github.com/dermotduffy/advanced-camera-card/issues/2971
//
const fetchReviewsBeyondCursor = async (
  query: Partial<LimitedDataQuery>,
  fetch: (limit?: number) => Promise<FrigateReview[]>,
): Promise<FrigateReview[]> => {
  if (query.order !== 'oldest-first') {
    return await fetchMediaBeyondCursor(query, fetch);
  }

  const reviews = await fetch(QUERY_LIMIT_DEFAULT);
  return sortByKeyWithLimit(
    query.cursor
      ? getItemsBeyondCursor(reviews, getEventOrReviewSortKey, query.cursor, query.order)
      : reviews,
    getEventOrReviewSortKey,
    query,
  );
};
// ==== TEMPORARY END ====

export class FrigateQueryResultsClassifier {
  public static isFrigateEventQueryResults(
    results: QueryResults,
  ): results is FrigateEventQueryResults {
    return results.engine === Engine.Frigate && results.type === QueryResultsType.Event;
  }

  public static isFrigateRecordingQueryResults(
    results: QueryResults,
  ): results is FrigateRecordingQueryResults {
    return (
      results.engine === Engine.Frigate && results.type === QueryResultsType.Recording
    );
  }

  public static isFrigateRecordingSegmentsResults(
    results: QueryResults,
  ): results is FrigateRecordingSegmentsQueryResults {
    return (
      results.engine === Engine.Frigate &&
      results.type === QueryResultsType.RecordingSegments
    );
  }

  public static isFrigateReviewQueryResults(
    results: QueryResults,
  ): results is FrigateReviewQueryResults {
    return results.engine === Engine.Frigate && results.type === QueryResultsType.Review;
  }
}

const getFrigateIdentity = (camera: Camera | null): FrigateIdentity | null =>
  isFrigateCamera(camera) ? camera.getIdentity() : null;

const getFrigateClientID = (camera: Camera | null): string | null =>
  isFrigateCamera(camera) ? camera.getClientID() : null;

export class FrigateCameraManagerEngine
  extends GenericCameraManagerEngine
  implements CameraManagerEngine
{
  protected override _entityRegistryManager: EntityRegistryManager;
  private _frigateEventWatcher: FrigateEventWatcher;
  private _frigateReviewWatcher: FrigateReviewWatcher;
  private _recordingSegmentsCache: RecordingSegmentsCache;
  private _requestCache: CameraManagerRequestCache;

  // Garbage collect segments at most once an hour.
  private _throttledSegmentGarbageCollector = throttle(
    this._garbageCollectSegments.bind(this),
    60 * 60 * 1000,
    { leading: false, trailing: true },
  );

  constructor(
    entityRegistryManager: EntityRegistryManager,
    hassManager: HASSManagerReadonlyInterface,
    recordingSegmentsCache: RecordingSegmentsCache,
    requestCache: CameraManagerRequestCache,
    eventCallback?: CameraEventCallback,
  ) {
    super(hassManager, entityRegistryManager, eventCallback);
    this._entityRegistryManager = entityRegistryManager;
    this._frigateEventWatcher = new FrigateEventWatcher(hassManager);
    this._frigateReviewWatcher = new FrigateReviewWatcher(hassManager);
    this._recordingSegmentsCache = recordingSegmentsCache;
    this._requestCache = requestCache;
  }

  public getEngineType(): Engine {
    return Engine.Frigate;
  }

  public createCamera(cameraConfig: CameraConfig): Camera {
    return new FrigateCamera(
      cameraConfig,
      this,
      {
        hassManager: this._hassManager,
        entityRegistryManager: this._entityRegistryManager,
        frigateEventWatcher: this._frigateEventWatcher,
        frigateReviewWatcher: this._frigateReviewWatcher,
      },
      { eventCallback: this._eventCallback },
    );
  }

  public override getDefaultQueryParameters(
    camera: Camera,
    queryType: QueryType,
  ): DefaultQueryParameters {
    if (queryType !== QueryType.Event && queryType !== QueryType.Review) {
      return {};
    }

    const cameraConfig = camera.getConfig();
    return {
      ...(cameraConfig.frigate.labels && { what: new Set(cameraConfig.frigate.labels) }),
      ...(cameraConfig.frigate.zones && { where: new Set(cameraConfig.frigate.zones) }),
    };
  }

  public async getMediaDownloadPath(
    _hass: HomeAssistant,
    camera: Camera,
    media: ViewMedia,
  ): Promise<Endpoint | null> {
    const clientID = getFrigateClientID(camera);
    if (!clientID) {
      return null;
    }
    if (FrigateViewMediaClassifier.isFrigateEvent(media)) {
      return {
        endpoint:
          `/api/frigate/${clientID}` +
          `/notifications/${media.getID()}/` +
          `${ViewItemClassifier.isClip(media) ? 'clip.mp4' : 'snapshot.jpg'}` +
          `?download=true`,
        sign: true,
      };
    }

    const identity = getFrigateIdentity(camera);
    if (identity && FrigateViewMediaClassifier.isFrigateRecording(media)) {
      return {
        endpoint:
          `/api/frigate/${identity.clientID}` +
          `/recording/${identity.cameraName}` +
          `/start/${Math.floor(media.getStartTime().getTime() / 1000)}` +
          `/end/${Math.floor(media.getEndTime().getTime() / 1000)}` +
          `?download=true`,
        sign: true,
      };
    }
    return null;
  }

  public generateDefaultEventQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query?: PartialEventQuery,
  ): EventQuery[] | null {
    return this._generateBatchableQuery(store, cameraIDs, {
      type: QueryType.Event,
      ...query,
    });
  }

  public generateDefaultRecordingQuery(
    _store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query?: PartialRecordingQuery,
  ): RecordingQuery[] {
    return [
      {
        source: QuerySource.Camera,
        type: QueryType.Recording,
        cameraIDs: cameraIDs,
        ...query,
      },
    ];
  }

  public generateDefaultRecordingSegmentsQuery(
    _store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: PartialRecordingSegmentsQuery,
  ): RecordingSegmentsQuery[] | null {
    if (!query.start || !query.end) {
      return null;
    }
    return [
      {
        type: QueryType.RecordingSegments,
        cameraIDs: cameraIDs,
        start: query.start,
        end: query.end,
        ...query,
      },
    ];
  }

  public generateDefaultReviewQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query?: PartialReviewQuery,
  ): ReviewQuery[] | null {
    return this._generateBatchableQuery(store, cameraIDs, {
      type: QueryType.Review,
      ...query,
    });
  }

  /**
   * Helper to generate batchable queries for events and reviews.
   * If all cameras have identical zones/labels config, creates a single batch query.
   * Otherwise fans out to per-camera queries.
   */
  private _generateBatchableQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: PartialEventQuery & { type: QueryType.Event },
  ): EventQuery[] | null;
  private _generateBatchableQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: PartialReviewQuery & { type: QueryType.Review },
  ): ReviewQuery[] | null;
  private _generateBatchableQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: (PartialEventQuery | PartialReviewQuery) & {
      type: QueryType.Event | QueryType.Review;
    },
  ): (EventQuery | ReviewQuery)[] | null {
    const relevantCameraConfigs = [...store.getCameraConfigs(cameraIDs)];

    // If all cameras specify exactly the same zones or labels (incl. none), we
    // can use a single batch query which will be better performance wise,
    // otherwise we must fan out to multiple queries in order to precisely match
    // the user's intent.
    const uniqueZoneArrays = uniqWith(
      relevantCameraConfigs.map((config) => config?.frigate.zones),
      isEqual,
    );
    const uniqueLabelArrays = uniqWith(
      relevantCameraConfigs.map((config) => config?.frigate.labels),
      isEqual,
    );

    if (uniqueZoneArrays.length === 1 && uniqueLabelArrays.length === 1) {
      return [
        {
          source: QuerySource.Camera,
          ...query,
          cameraIDs: cameraIDs,
          ...(uniqueLabelArrays[0] && { what: new Set(uniqueLabelArrays[0]) }),
          ...(uniqueZoneArrays[0] && { where: new Set(uniqueZoneArrays[0]) }),
        },
      ];
    }

    const output: (EventQuery | ReviewQuery)[] = [];
    for (const cameraID of cameraIDs) {
      const cameraConfig = store.getCameraConfig(cameraID);
      if (cameraConfig) {
        output.push({
          source: QuerySource.Camera,
          ...query,
          cameraIDs: new Set([cameraID]),
          ...(cameraConfig.frigate.labels && {
            what: new Set(cameraConfig.frigate.labels),
          }),
          ...(cameraConfig.frigate.zones && {
            where: new Set(cameraConfig.frigate.zones),
          }),
        });
      }
    }
    return output.length ? output : null;
  }

  // Return every cached payload with the given id; there can be several, since
  // each query parses its own returned data from Frigate. The cache holds
  // results of every query type, so `select` returns the payloads within a
  // result, or null if it does not handle that type.
  private _getCachedPayloads<T extends { id: string }>(
    id: string,
    select: (results: QueryResults) => T[] | null,
  ): T[] {
    const payloads: T[] = [];
    for (const [, results] of this._requestCache.entries()) {
      payloads.push(...(select(results) ?? []).filter((payload) => payload.id === id));
    }
    return payloads;
  }

  public async favoriteMedia(
    hass: HomeAssistant,
    camera: Camera,
    media: ViewMedia,
    favorite: boolean,
  ): Promise<void> {
    const instanceID = getFrigateClientID(camera);
    if (!FrigateViewMediaClassifier.isFrigateEvent(media) || !instanceID) {
      return;
    }

    const eventID = media.getID();
    await retainEvent(hass, instanceID, eventID, favorite);

    const cachedEvents = this._getCachedPayloads(eventID, (results) =>
      FrigateQueryResultsClassifier.isFrigateEventQueryResults(results) &&
      results.instanceID === instanceID
        ? results.events
        : null,
    );

    media.setFavorite(favorite);
    cachedEvents.forEach((event) => (event.retain_indefinitely = favorite));
  }

  public async reviewMedia(
    hass: HomeAssistant,
    camera: Camera,
    media: ViewMedia,
    reviewed: boolean,
  ): Promise<void> {
    const instanceID = getFrigateClientID(camera);
    if (!FrigateViewMediaClassifier.isFrigateReview(media) || !instanceID) {
      return;
    }

    const reviewID = media.getID();
    await setReviewsReviewed(hass, instanceID, [reviewID], reviewed);

    const cachedReviews = this._getCachedPayloads(reviewID, (results) =>
      FrigateQueryResultsClassifier.isFrigateReviewQueryResults(results) &&
      results.instanceID === instanceID
        ? results.reviews
        : null,
    );

    media.setReviewed(reviewed);
    cachedReviews.forEach((review) => (review.has_been_reviewed = reviewed));
  }

  private _buildInstanceToCameraIDMapFromQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
  ): Map<string, Set<string>> {
    const output: Map<string, Set<string>> = new Map();
    for (const cameraID of cameraIDs) {
      const queryableCamera = this._getQueryableCamera(store, cameraID);
      if (queryableCamera) {
        if (!output.has(queryableCamera.clientID)) {
          output.set(queryableCamera.clientID, new Set());
        }
        output.get(queryableCamera.clientID)?.add(cameraID);
      }
    }
    return output;
  }

  private _getFrigateCameraNamesForCameraIDs(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
  ): Set<string> {
    return new Set(
      [...cameraIDs]
        .map((cameraID) => this._getQueryableCamera(store, cameraID)?.cameraName)
        .filter(isTruthy),
    );
  }

  // The sub labels each Frigate camera excludes, by camera name. Cameras that
  // share a Frigate camera exclude all their sub labels from it.
  private _getExcludedSubLabels(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
  ): Map<string, Set<string>> {
    const output = new Map<string, Set<string>>();
    for (const cameraID of cameraIDs) {
      const cameraName = this._getQueryableCamera(store, cameraID)?.cameraName;
      const subLabels = store.getCameraConfig(cameraID)?.frigate.exclude_sub_labels;
      if (cameraName && subLabels?.length) {
        const excluded = output.get(cameraName) ?? new Set<string>();
        subLabels.forEach((subLabel) => excluded.add(subLabel));
        output.set(cameraName, excluded);
      }
    }
    return output;
  }

  private _hasExcludedSubLabel(event: FrigateEvent, excluded?: Set<string>): boolean {
    return (
      !!excluded &&
      !!event.sub_label &&
      splitSubLabels(event.sub_label).some((subLabel) => excluded.has(subLabel))
    );
  }

  // Frigate matches a review when one of its objects or sounds has one of the
  // labels of the query and one of its objects was in one of the zones of the
  // query, and cannot exclude sub labels. On the cameras that exclude sub
  // labels, a review with an excluded event is matched as Frigate would match
  // it without the excluded objects, so it needs another object or a sound. It
  // keeps the severity Frigate gave it. A review without an excluded event
  // stays as Frigate matched it, and an event that cannot be found (e.g. it
  // started before the events looked up) keeps its review.
  private async _getShownReviews(
    hass: HomeAssistant,
    instanceID: string,
    query: Limited<ReviewQuery>,
    reviews: FrigateReview[],
    excludedSubLabels: Map<string, Set<string>>,
  ): Promise<FrigateReview[]> {
    const checked = reviews.filter(
      (review) => excludedSubLabels.has(review.camera) && review.data.detections?.length,
    );
    if (!checked.length) {
      return reviews;
    }

    // The events of every review checked, in a single request unless there are
    // more than a response holds. A failed request fails the reviews, rather
    // than show those that are excluded.
    const ids = new Set(checked.flatMap((review) => review.data.detections));
    const cameras = [...new Set(checked.map((review) => review.camera))];
    const after = getNativeAfter(
      fromUnixTime(
        Math.min(...checked.map((review) => review.start_time)) -
          REVIEW_EVENT_LOOKBACK_SECONDS,
      ),
    );
    const endTimes = checked.flatMap((review) => review.end_time ?? []);
    // A review in progress has events up to now.
    const end =
      endTimes.length === checked.length ? fromUnixTime(Math.max(...endTimes)) : null;
    const eventsByID = new Map<string, FrigateEvent>();
    let pageQuery: Partial<LimitedDataQuery> = { limit: QUERY_LIMIT_DEFAULT };
    while (true) {
      const before = pageQuery.cursor?.startTime ?? end;
      const page = await fetchMediaBeyondCursor(pageQuery, (limit) =>
        getEvents(hass, {
          instance_id: instanceID,
          cameras,
          after,
          ...(before && { before: getNativeBefore(before) }),
          limit,
        }),
      );
      page
        .filter((event) => ids.has(event.id))
        .forEach((event) => eventsByID.set(event.id, event));

      const last = page.at(-1);
      if (!last || page.length < QUERY_LIMIT_DEFAULT || eventsByID.size === ids.size) {
        break;
      }
      pageQuery = { ...pageQuery, cursor: getEventOrReviewSortKey(last) };
    }

    const isShown = (review: FrigateReview): boolean => {
      const detections = review.data.detections ?? [];
      const events = detections.flatMap((id) => eventsByID.get(id) ?? []);
      const excluded = excludedSubLabels.get(review.camera);
      const objects = events.filter(
        (event) => !this._hasExcludedSubLabel(event, excluded),
      );
      if (events.length < detections.length || objects.length === events.length) {
        return true;
      }
      // Frigate lists the sounds of a review apart from its objects, and
      // without zones.
      const sounds = review.data.audio ?? [];
      const { what, where } = query;
      return (
        (!!objects.length || !!sounds.length) &&
        (!what?.size ||
          [...sounds, ...objects.map((object) => object.label)].some((label) =>
            what.has(label),
          )) &&
        (!where?.size ||
          objects.some((object) => object.zones.some((zone) => where.has(zone))))
      );
    };
    return reviews.filter(isShown);
  }

  public async getEvents(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<EventQuery>,
    engineOptions?: EngineOptions,
  ): Promise<EventQueryResultsMap | null> {
    if (
      hasUnsupportedFilters(query, {
        favorite: true,
        tags: true,
        what: true,
        where: true,
      })
    ) {
      return null;
    }

    if (!getTimeRangeBeyondCursor(query)) {
      return null;
    }

    const output: EventQueryResultsMap = new Map();

    const fetchEventPage = async (
      instanceID: string,
      cameraIDs: Set<string>,
      pageQuery: Limited<EventQuery>,
    ): Promise<FrigateEvent[]> => {
      const range = getTimeRangeBeyondCursor(pageQuery);
      /* v8 ignore next: defensive guard, the range of the first page is checked
         above, and the next pages start beyond an event, which has a start
         time -- @preserve */
      if (!range) {
        return [];
      }
      const nativeQuery: NativeFrigateEventQuery = {
        instance_id: instanceID,
        cameras: Array.from(this._getFrigateCameraNamesForCameraIDs(store, cameraIDs)),
        ...(pageQuery.what && { labels: Array.from(pageQuery.what) }),
        ...(pageQuery.where && { zones: Array.from(pageQuery.where) }),
        ...(pageQuery.tags && { sub_labels: Array.from(pageQuery.tags) }),
        ...(range.end && { before: getNativeBefore(range.end) }),
        ...(range.start && { after: getNativeAfter(range.start) }),
        ...(pageQuery.hasClip && { has_clip: pageQuery.hasClip }),
        ...(pageQuery.hasSnapshot && { has_snapshot: pageQuery.hasSnapshot }),
        ...(pageQuery.favorite && { favorites: pageQuery.favorite }),
        ...getNativeSort(pageQuery),
      };
      return await fetchMediaBeyondCursor(pageQuery, (limit) =>
        getEvents(hass, { ...nativeQuery, limit: limit ?? QUERY_LIMIT_DEFAULT }),
      );
    };

    const processInstanceQuery = async (
      instanceID: string,
      cameraIDs?: Set<string>,
    ): Promise<void> => {
      /* v8 ignore next: defensive guard, instances.get() always returns
         a value when iterating instances.keys() -- @preserve */
      if (!cameraIDs?.size) {
        return;
      }
      const instanceQuery = { ...query, cameraIDs: cameraIDs };
      const cachedResult =
        engineOptions?.allowCached ?? true
          ? this._requestCache.get(instanceQuery)
          : null;
      if (cachedResult) {
        output.set(instanceQuery, cachedResult as EventQueryResults);
        return;
      }

      // Frigate can only include events by sub label, so the card leaves out
      // the excluded ones itself.
      const excludedSubLabels = this._getExcludedSubLabels(store, cameraIDs);
      const events = await fetchFilteredMediaBeyondCursor(
        query,
        (pageQuery) => fetchEventPage(instanceID, cameraIDs, pageQuery),
        (fetched) =>
          fetched.filter(
            (event) =>
              !this._hasExcludedSubLabel(event, excludedSubLabels.get(event.camera)),
          ),
      );

      const result: FrigateEventQueryResults = {
        type: QueryResultsType.Event,
        engine: Engine.Frigate,
        instanceID: instanceID,
        events,
        expiry: add(new Date(), { seconds: EVENT_REQUEST_CACHE_MAX_AGE_SECONDS }),
        cached: false,
      };

      this._requestCache.set(instanceQuery, { ...result, cached: true }, result.expiry);
      output.set(instanceQuery, result);
    };

    // Frigate allows multiple cameras to be searched for events in a single
    // query. Break them down into groups of cameras per Frigate instance, then
    // query once per instance for all cameras in that instance.
    const instances = this._buildInstanceToCameraIDMapFromQuery(store, query.cameraIDs);

    await Promise.all(
      Array.from(instances.keys()).map((instanceID) =>
        processInstanceQuery(instanceID, instances.get(instanceID)),
      ),
    );
    return output.size ? output : null;
  }

  public async getReviews(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<ReviewQuery>,
    engineOptions?: EngineOptions,
  ): Promise<ReviewQueryResultsMap | null> {
    if (
      hasUnsupportedFilters(query, {
        what: true,
        where: true,
        reviewed: true,
        severity: true,
      })
    ) {
      return null;
    }

    if (!getTimeRangeBeyondCursor(query)) {
      return null;
    }

    const output: ReviewQueryResultsMap = new Map();

    const fetchReviewPage = async (
      instanceID: string,
      cameraIDs: Set<string>,
      pageQuery: Limited<ReviewQuery>,
      severity?: FrigateReviewSeverity,
    ): Promise<FrigateReview[]> => {
      const range = getTimeRangeBeyondCursor(pageQuery);
      /* v8 ignore next: defensive guard, the range of the first page is checked
         above, and the next pages start beyond a review, which has a start
         time -- @preserve */
      if (!range) {
        return [];
      }
      // TEMPORARY: call `fetchMediaBeyondCursor` instead.
      // See: https://github.com/dermotduffy/advanced-camera-card/issues/2971
      return await fetchReviewsBeyondCursor(pageQuery, (limit) =>
        getReviews(hass, {
          instance_id: instanceID,
          cameras: Array.from(this._getFrigateCameraNamesForCameraIDs(store, cameraIDs)),
          ...(pageQuery.what && { labels: Array.from(pageQuery.what) }),
          ...(pageQuery.where && { zones: Array.from(pageQuery.where) }),
          ...(range.end && { before: getNativeBefore(range.end) }),
          after: Math.max(
            range.start ? getNativeAfter(range.start) : 0,
            // Frigate deliberately substitutes the last 24 hours for a
            // missing or zero `after`, so an unbounded query sends the
            // earliest non-zero time:
            //
            // See: https://github.com/blakeblackshear/frigate/discussions/24968
            1,
          ),

          ...(limit && { limit }),
          severity,
          ...(pageQuery.reviewed !== undefined && { reviewed: pageQuery.reviewed }),
          ...getNativeSort(pageQuery),
        }),
      );
    };

    const processInstanceQuery = async (
      instanceID: string,
      cameraIDs?: Set<string>,
    ): Promise<void> => {
      /* v8 ignore next: defensive guard, instances.get() always returns
         a value when iterating instances.keys() -- @preserve */
      if (!cameraIDs?.size) {
        return;
      }
      const instanceQuery = { ...query, cameraIDs: cameraIDs };
      const cachedResult =
        engineOptions?.allowCached ?? true
          ? this._requestCache.get(instanceQuery)
          : null;
      if (cachedResult) {
        output.set(instanceQuery, cachedResult as FrigateReviewQueryResults);
        return;
      }

      const severities = query.severity?.size ? Array.from(query.severity) : [undefined];
      const excludedSubLabels = this._getExcludedSubLabels(store, cameraIDs);

      // Frigate only supports querying for a single severity, so we generate
      // multiple queries and combine the results.
      const reviewPromises = severities
        // Frigate does not support a 'low' severity.
        .filter((severity) => severity !== 'low')
        .map((severity) => (!!severity ? FRIGATE_SEVERITY_MAP[severity] : undefined))
        .map((frigateSeverity) =>
          fetchFilteredMediaBeyondCursor(
            query,
            (pageQuery) =>
              fetchReviewPage(instanceID, cameraIDs, pageQuery, frigateSeverity),
            (fetched) =>
              this._getShownReviews(hass, instanceID, query, fetched, excludedSubLabels),
          ),
        );

      const result: FrigateReviewQueryResults = {
        type: QueryResultsType.Review,
        engine: Engine.Frigate,
        instanceID: instanceID,
        reviews: (await Promise.all(reviewPromises)).flat(),
        expiry: add(new Date(), { seconds: REVIEW_REQUEST_CACHE_MAX_AGE_SECONDS }),
        cached: false,
      };

      this._requestCache.set(instanceQuery, { ...result, cached: true }, result.expiry);
      output.set(instanceQuery, result);
    };

    const instances = this._buildInstanceToCameraIDMapFromQuery(store, query.cameraIDs);

    await Promise.all(
      Array.from(instances.keys()).map((instanceID) =>
        processInstanceQuery(instanceID, instances.get(instanceID)),
      ),
    );
    return output.size ? output : null;
  }

  public async getRecordings(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<RecordingQuery>,
    engineOptions?: EngineOptions,
  ): Promise<RecordingQueryResultsMap | null> {
    if (hasUnsupportedFilters(query)) {
      return null;
    }

    const output: RecordingQueryResultsMap = new Map();

    const processQuery = async (
      baseQuery: Limited<RecordingQuery>,
      cameraID: string,
    ): Promise<void> => {
      const query = { ...baseQuery, cameraIDs: new Set([cameraID]) };
      const cachedResult =
        engineOptions?.allowCached ?? true ? this._requestCache.get(query) : null;
      if (cachedResult) {
        output.set(query, cachedResult as RecordingQueryResults);
        return;
      }

      const queryableCamera = this._getQueryableCamera(store, cameraID);
      if (!queryableCamera) {
        return;
      }

      const recordingSummary = await getRecordingsSummary(hass, queryableCamera);

      let recordings: FrigateRecording[] = [];

      for (const dayData of recordingSummary ?? []) {
        for (const hourData of dayData.hours) {
          // The day and hour carry no timezone, so converting them to a point
          // in time needs to use the HA timezone, as the Frigate integration
          // returns the summary using that timezone.
          const startHour = hourInTimeZoneToDate(
            dayData.day,
            hourData.hour,
            hass.config.time_zone,
          );
          const endHour = endOfHourInTimeZone(startHour, hass.config.time_zone);
          // The query window and a recording hour can start on different
          // minutes, so an overlap counts.
          if (
            (!query.end || startHour <= query.end) &&
            (!query.start || endHour >= query.start)
          ) {
            recordings.push({
              cameraID: cameraID,
              startTime: startHour,
              endTime: endHour,
              events: hourData.events,
            });
          }
        }
      }

      const getRecordingSortKey = (recording: FrigateRecording): SortKey => ({
        startTime: recording.startTime,
        isFolder: false,
        id: getRecordingID(queryableCamera, recording),
      });

      if (query.cursor) {
        recordings = getItemsBeyondCursor(
          recordings,
          getRecordingSortKey,
          query.cursor,
          query.order ?? 'newest-first',
        );
      }

      if (query.limit !== undefined) {
        // Frigate does not natively support a way to limit recording searches so
        // this simulates it.
        recordings = sortByKeyWithLimit(recordings, getRecordingSortKey, query);
      }

      const result: FrigateRecordingQueryResults = {
        type: QueryResultsType.Recording,
        engine: Engine.Frigate,
        instanceID: queryableCamera.clientID,
        recordings: recordings,
        expiry: add(new Date(), {
          seconds: RECORDING_SUMMARY_REQUEST_CACHE_MAX_AGE_SECONDS,
        }),
        cached: false,
      };
      this._requestCache.set(query, { ...result, cached: true }, result.expiry);
      output.set(query, result);
    };

    // Frigate recordings can only be queried for a single camera, so fan out
    // the inbound query into multiple outbound queries.
    await Promise.all(
      Array.from(query.cameraIDs).map((cameraID) => processQuery(query, cameraID)),
    );
    return output.size ? output : null;
  }

  public async getRecordingSegments(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: RecordingSegmentsQuery,
    engineOptions?: EngineOptions,
  ): Promise<RecordingSegmentsQueryResultsMap | null> {
    const output: RecordingSegmentsQueryResultsMap = new Map();

    const processQuery = async (
      baseQuery: RecordingSegmentsQuery,
      cameraID: string,
    ): Promise<void> => {
      const query = { ...baseQuery, cameraIDs: new Set([cameraID]) };
      const queryableCamera = this._getQueryableCamera(store, cameraID);
      if (!queryableCamera) {
        return;
      }

      const range: DateRange = { start: query.start, end: query.end };

      // A note on Frigate Recording Segments:
      // - There is an internal cache at the engine level for segments to allow
      //   caching "within an existing query" (e.g. if we already cached hour
      //   1-8, we will avoid a fetch if we request hours 2-3 even though the
      //   query is different -- the segments won't be). This is since the
      //   volume of data in segment transfers can be high, and the segments can
      //   be used in high frequency situations (e.g. video seeking).
      const cachedSegments =
        engineOptions?.allowCached ?? true
          ? this._recordingSegmentsCache.get(cameraID, range)
          : null;
      if (cachedSegments) {
        output.set(query, <FrigateRecordingSegmentsQueryResults>{
          type: QueryResultsType.RecordingSegments,
          engine: Engine.Frigate,
          instanceID: queryableCamera.clientID,
          segments: cachedSegments,
          cached: true,
        });
        return;
      }

      const request: NativeFrigateRecordingSegmentsQuery = {
        instance_id: queryableCamera.clientID,
        camera: queryableCamera.cameraName,
        after: Math.floor(query.start.getTime() / 1000),
        before: Math.floor(query.end.getTime() / 1000),
      };

      const segments = await getRecordingSegments(hass, request);

      this._recordingSegmentsCache.add(cameraID, range, segments);

      output.set(query, <FrigateRecordingSegmentsQueryResults>{
        type: QueryResultsType.RecordingSegments,
        engine: Engine.Frigate,
        instanceID: queryableCamera.clientID,
        segments: segments,
        cached: false,
      });
    };

    // Frigate recording segments can only be queried for a single camera, so
    // fan out the inbound query into multiple outbound queries.
    await Promise.all(
      Array.from(query.cameraIDs).map((cameraID) => processQuery(query, cameraID)),
    );

    runWhenIdleIfSupported(() => this._throttledSegmentGarbageCollector(hass, store));
    return output.size ? output : null;
  }

  private _getCameraIDMatch(
    store: CameraManagerReadOnlyConfigStore,
    query: CameraQuery,
    instanceID: string,
    cameraName: string,
  ): string | null {
    // If the query is only for a single cameraID, all results are assumed to
    // belong to it for performance reasons. Otherwise, we need to map the
    // instanceID and camera name for the known cameras, and get the precise
    // cameraID that matches the expected instance ID / camera name.
    if (query.cameraIDs.size === 1) {
      return [...query.cameraIDs][0];
    }
    for (const cameraID of store.getCameraIDs()) {
      const queryableCamera = this._getQueryableCamera(store, cameraID);
      if (
        queryableCamera?.clientID === instanceID &&
        queryableCamera.cameraName === cameraName
      ) {
        return cameraID;
      }
    }
    return null;
  }

  public generateMediaFromEvents(
    _hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: EventQuery,
    results: QueryReturnType<EventQuery>,
  ): ViewMedia[] | null {
    if (!FrigateQueryResultsClassifier.isFrigateEventQueryResults(results)) {
      return null;
    }

    const output: ViewMedia[] = [];
    for (const event of results.events) {
      const cameraID = this._getCameraIDMatch(
        store,
        query,
        results.instanceID,
        event.camera,
      );
      if (!cameraID) {
        continue;
      }
      const queryableCamera = this._getQueryableCamera(store, cameraID);
      if (!queryableCamera) {
        continue;
      }
      let mediaType: ViewMediaType | null = null;
      if (
        !query.hasClip &&
        !query.hasSnapshot &&
        (event.has_clip || event.has_snapshot)
      ) {
        mediaType = event.has_clip ? ViewMediaType.Clip : ViewMediaType.Snapshot;
      } else if (query.hasSnapshot && event.has_snapshot) {
        mediaType = ViewMediaType.Snapshot;
      } else if (query.hasClip && event.has_clip) {
        mediaType = ViewMediaType.Clip;
      }
      if (!mediaType) {
        continue;
      }
      const media = FrigateViewMediaFactory.createEventViewMedia(
        mediaType,
        cameraID,
        queryableCamera,
        event,
        event.sub_label ? splitSubLabels(event.sub_label) : undefined,
      );
      if (media) {
        output.push(media);
      }
    }
    return output;
  }

  public generateMediaFromRecordings(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    _query: RecordingQuery,
    results: QueryReturnType<RecordingQuery>,
  ): ViewMedia[] | null {
    if (!FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(results)) {
      return null;
    }

    const output: ViewMedia[] = [];
    for (const recording of results.recordings) {
      const camera = store.getCamera(recording.cameraID);
      const queryableCamera = this._getQueryableCamera(store, recording.cameraID);
      if (!camera || !queryableCamera) {
        continue;
      }
      output.push(
        FrigateViewMediaFactory.createRecordingViewMedia(
          recording.cameraID,
          recording,
          queryableCamera,
          this.getCameraMetadata(hass, camera).title,
          hass.config.time_zone,
        ),
      );
    }
    return output;
  }

  public generateMediaFromReviews(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: ReviewQuery,
    results: QueryReturnType<ReviewQuery>,
  ): ViewMedia[] | null {
    if (!FrigateQueryResultsClassifier.isFrigateReviewQueryResults(results)) {
      return null;
    }

    // The sub labels the reviews were filtered with, by Frigate camera.
    const excludedSubLabels = this._getExcludedSubLabels(
      store,
      this._buildInstanceToCameraIDMapFromQuery(store, query.cameraIDs).get(
        results.instanceID,
      ) ?? new Set(),
    );
    const output: ViewMedia[] = [];
    for (const review of results.reviews) {
      const cameraID = this._getCameraIDMatch(
        store,
        query,
        results.instanceID,
        review.camera,
      );
      if (!cameraID) {
        continue;
      }
      const queryableCamera = this._getQueryableCamera(store, cameraID);
      if (!queryableCamera) {
        continue;
      }
      output.push(
        FrigateViewMediaFactory.createReviewViewMedia(
          cameraID,
          review,
          queryableCamera,
          hass.config.time_zone,
          excludedSubLabels.get(review.camera),
        ),
      );
    }
    return output;
  }

  public getQueryResultMaxAge(query: CameraQuery): number | null {
    if (query.type === QueryType.Event) {
      return EVENT_REQUEST_CACHE_MAX_AGE_SECONDS;
    } else if (query.type === QueryType.Recording) {
      return RECORDING_SUMMARY_REQUEST_CACHE_MAX_AGE_SECONDS;
    } else if (query.type === QueryType.Review) {
      return REVIEW_REQUEST_CACHE_MAX_AGE_SECONDS;
    }
    return null;
  }

  public async getMediaSeekTime(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    media: ViewMedia,
    target: Date,
    engineOptions?: EngineOptions,
  ): Promise<number | null> {
    // A clip plays from its playback start time, which can be earlier than the
    // media's official start time (e.g. the Frigate integration starts an event
    // clip 5 seconds before the event).
    const playbackStart = media.getPlaybackStartTime();
    const mediaEnd = media.getEndTime();
    const cameraID = media.getCameraID();
    const mediaType = media.getMediaType();

    if (!playbackStart || !cameraID) {
      return null;
    }

    // For recordings/reviews, use hour boundaries since Frigate recordings are
    // hour-long, bucketed by the Frigate integration in the Home Assistant
    // timezone. For clips/snapshots, use the actual media time range.
    const isRecordingBased = mediaType === 'recording' || mediaType === 'review';
    const timeZone = hass.config.time_zone;
    const start = isRecordingBased
      ? startOfHourInTimeZone(playbackStart, timeZone)
      : playbackStart;
    const end = isRecordingBased
      ? endOfHourInTimeZone(playbackStart, timeZone)
      : mediaEnd;

    if (!end || target < start || target > end) {
      return null;
    }

    const query: RecordingSegmentsQuery = {
      cameraIDs: new Set([cameraID]),
      start: start,
      end: end,
      type: QueryType.RecordingSegments,
    };

    const results = await this.getRecordingSegments(hass, store, query, engineOptions);

    if (results) {
      return this._getSeekTimeInSegments(
        start,
        target,
        // There will only be a single result since Frigate recording segments
        // searches are per camera which is specified singularly above.
        Array.from(results.values())[0].segments,
      );
    }
    return null;
  }

  private _getQueryableCamera(
    store: CameraManagerReadOnlyConfigStore,
    cameraID: string,
  ): FrigateIdentity | null {
    const identity = getFrigateIdentity(store.getCamera(cameraID));
    return identity && !isBirdseye(identity.cameraName) ? identity : null;
  }

  public async getMediaMetadata(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: MediaMetadataQuery,
    engineOptions?: EngineOptions,
  ): Promise<MediaMetadataQueryResultsMap | null> {
    const output: MediaMetadataQueryResultsMap = new Map();
    if ((engineOptions?.allowCached ?? true) && this._requestCache.has(query)) {
      const cachedResult = <MediaMetadataQueryResults | null>(
        this._requestCache.get(query)
      );
      if (cachedResult) {
        output.set(query, cachedResult as MediaMetadataQueryResults);
        return output;
      }
    }

    const what: Set<string> = new Set();
    const where: Set<string> = new Set();
    const days: Set<string> = new Set();
    const tags: Set<string> = new Set();

    const instances = this._buildInstanceToCameraIDMapFromQuery(store, query.cameraIDs);

    const processEventSummary = async (
      instanceID: string,
      cameraIDs: Set<string>,
    ): Promise<void> => {
      const cameraNames = this._getFrigateCameraNamesForCameraIDs(store, cameraIDs);
      for (const entry of await getEventSummary(hass, instanceID)) {
        if (!cameraNames.has(entry.camera)) {
          // If this entry applies to a camera that *is* in this Frigate
          // instance, but is *not* a configured camera in the card, skip it.
          continue;
        }
        if (entry.label) {
          what.add(entry.label);
        }
        if (entry.zones.length) {
          entry.zones.forEach(where.add, where);
        }
        if (entry.day) {
          days.add(entry.day);
        }
        if (entry.sub_label) {
          splitSubLabels(entry.sub_label).forEach(tags.add, tags);
        }
      }
    };

    const resolveDayHour = createDayHourResolver(hass.config.time_zone);

    const processRecordings = async (cameraIDs: Set<string>): Promise<void> => {
      const recordings = await this.getRecordings(
        hass,
        store,
        {
          source: QuerySource.Camera,
          type: QueryType.Recording,
          cameraIDs: cameraIDs,
        },
        engineOptions,
      );
      /* v8 ignore next 3: the cameras reached here are the queryable ones, which
         are exactly the cameras getRecordings() produces results for -- @preserve */
      if (!recordings) {
        return;
      }

      for (const result of recordings.values()) {
        /* v8 ignore next: this engine's getRecordings() always produces
           FrigateRecordingQueryResults -- @preserve */
        if (!FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(result)) {
          continue;
        }

        for (const recording of result.recordings) {
          // Frigate recordings are always 1 hour long, i.e. never span a day.
          // The event summary reports its days in the Home Assistant timezone,
          // so use the same timezone here.
          days.add(resolveDayHour(recording.startTime).day);
        }
      }
    };

    await allPromises([...instances.entries()], ([instanceID, cameraIDs]) =>
      (async () => {
        await Promise.all([
          processEventSummary(instanceID, cameraIDs),
          processRecordings(cameraIDs),
        ]);
      })(),
    );

    const result: MediaMetadataQueryResults = {
      type: QueryResultsType.MediaMetadata,
      engine: Engine.Frigate,
      metadata: {
        ...(what.size && { what: what }),
        ...(where.size && { where: where }),
        ...(days.size && { days: days }),
        ...(tags.size && { tags: tags }),
      },
      expiry: add(new Date(), { seconds: MEDIA_METADATA_REQUEST_CACHE_AGE_SECONDS }),
      cached: false,
    };

    this._requestCache.set(query, { ...result, cached: true }, result.expiry);
    output.set(query, result);
    return output;
  }

  /**
   * Garbage collect recording segments that no longer feature in the recordings
   * returned by the Frigate backend.
   */
  private async _garbageCollectSegments(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
  ): Promise<void> {
    const cameraIDs = this._recordingSegmentsCache.getCameraIDs();
    const recordingQuery: RecordingQuery = {
      source: QuerySource.Camera,
      cameraIDs: new Set(cameraIDs),
      type: QueryType.Recording,
    };

    // Performance: _recordingSegments is potentially very large (e.g. 10K - 1M
    // items) and each item must be examined, so care required here to stick to
    // nothing worse than O(n) performance.
    const resolveDayHour = createDayHourResolver(hass.config.time_zone);
    const getHourID = (cameraID: string, startTime: Date): string => {
      // Recordings are bucketed by the Home Assistant hour, so segments must be
      // bucketed the same way to be matched against them.
      const { day, hour } = resolveDayHour(startTime);
      return `${cameraID}/${day}/${hour}`;
    };

    const results = await this.getRecordings(hass, store, recordingQuery);
    if (!results) {
      return;
    }

    for (const [query, result] of results) {
      /* v8 ignore next: this engine's getRecordings() always produces
         FrigateRecordingQueryResults -- @preserve */
      if (!FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(result)) {
        continue;
      }

      const goodHours: Set<string> = new Set();
      for (const recording of result.recordings) {
        goodHours.add(getHourID(recording.cameraID, recording.startTime));
      }

      // Frigate recordings are always executed individually, so there'll only
      // be a single results.
      const cameraID = Array.from(query.cameraIDs)[0];
      this._recordingSegmentsCache.expireMatches(
        cameraID,
        (segment: RecordingSegment) => {
          const hourID = getHourID(cameraID, fromUnixTime(segment.start_time));
          // ~O(1) lookup time for a JS set.
          return !goodHours.has(hourID);
        },
      );
    }
  }

  /**
   * Get the number of seconds to seek into a video stream consisting of the
   * provided segments to reach the target time provided.
   * @param startTime The earliest allowable time to seek from.
   * @param targetTime Target time.
   * @param segments An array of segments dataset items. Must be sorted from oldest to youngest.
   * @returns
   */
  private _getSeekTimeInSegments(
    startTime: Date,
    targetTime: Date,
    segments: RecordingSegment[],
  ): number | null {
    if (!segments.length) {
      return null;
    }
    let seekMilliseconds = 0;

    // Inspired by: https://github.com/blakeblackshear/frigate/blob/release-0.11.0/web/src/routes/Recording.jsx#L27
    for (const segment of segments) {
      const segmentStart = fromUnixTime(segment.start_time);
      if (segmentStart > targetTime) {
        break;
      }
      const segmentEnd = fromUnixTime(segment.end_time);
      const start = segmentStart < startTime ? startTime : segmentStart;
      const end = segmentEnd > targetTime ? targetTime : segmentEnd;
      seekMilliseconds += end.getTime() - start.getTime();
    }
    return seekMilliseconds / 1000;
  }

  public getMediaCapabilities(media: ViewMedia): ViewItemCapabilities {
    return {
      canFavorite: ViewItemClassifier.isEvent(media),
      canDownload: true,
    };
  }

  public getCameraMetadata(
    hass: HomeAssistant,
    camera: Camera,
  ): CameraManagerCameraMetadata {
    const cameraConfig = camera.getConfig();
    return {
      ...super.getCameraMetadata(hass, camera),
      title:
        cameraConfig.title ??
        getEntityTitle(hass, cameraConfig.camera_entity) ??
        getEntityTitle(hass, cameraConfig.webrtc_card?.entity) ??
        prettifyTitle(getFrigateIdentity(camera)?.cameraName ?? undefined) ??
        camera.getID(),
      engineIcon: 'frigate',
    };
  }
}
