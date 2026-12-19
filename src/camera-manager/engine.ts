import type { CameraConfig } from '../config/schema/cameras';
import type { HomeAssistant } from '../ha/types';
import type { Limited, QueryOutcome } from '../query-source';
import type { Endpoint } from '../types';
import type { ViewMedia } from '../view/item';
import type { ViewItemCapabilities } from '../view/types';
import type { Camera } from './camera';
import type { CameraManagerReadOnlyConfigStore } from './store';
import type {
  CameraManagerCameraMetadata,
  CameraQuery,
  DefaultQueryParameters,
  Engine,
  EngineOptions,
  EventQuery,
  EventQueryResultsMap,
  MediaMetadataQuery,
  MediaMetadataQueryResultsMap,
  PartialEventQuery,
  PartialRecordingQuery,
  PartialRecordingSegmentsQuery,
  PartialReviewQuery,
  QueryReturnType,
  QueryType,
  RecordingQuery,
  RecordingQueryResultsMap,
  RecordingSegmentsQuery,
  RecordingSegmentsQueryResultsMap,
  ReviewQuery,
  ReviewQueryResultsMap,
} from './types';

export interface CameraManagerEngine {
  getEngineType(): Engine;

  // Construct an uninitialized camera: initialization (`initialize()`) and
  // subscription registration (`subscribe()`) are the caller's responsibility.
  createCamera(cameraConfig: CameraConfig): Camera;

  /**
   * Get default query parameters for a camera based on its configuration.
   * Engines read their own config and return generic filter params.
   */
  getDefaultQueryParameters(
    camera: Camera,
    queryType: QueryType,
  ): DefaultQueryParameters;

  generateDefaultEventQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: PartialEventQuery,
  ): EventQuery[] | null;

  generateDefaultRecordingQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: PartialRecordingQuery,
  ): RecordingQuery[] | null;

  generateDefaultRecordingSegmentsQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query: PartialRecordingSegmentsQuery,
  ): RecordingSegmentsQuery[] | null;

  getEvents(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<EventQuery>,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<EventQueryResultsMap | null>>;

  getRecordings(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<RecordingQuery>,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<RecordingQueryResultsMap | null>>;

  getRecordingSegments(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: RecordingSegmentsQuery,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<RecordingSegmentsQueryResultsMap | null>>;

  generateDefaultReviewQuery(
    store: CameraManagerReadOnlyConfigStore,
    cameraIDs: Set<string>,
    query?: PartialReviewQuery,
  ): ReviewQuery[] | null;

  getReviews(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<ReviewQuery>,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<ReviewQueryResultsMap | null>>;

  generateMediaFromEvents(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: EventQuery,
    results: QueryReturnType<EventQuery>,
  ): ViewMedia[] | null;

  generateMediaFromRecordings(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: RecordingQuery,
    results: QueryReturnType<RecordingQuery>,
  ): ViewMedia[] | null;

  generateMediaFromReviews(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: ReviewQuery,
    results: QueryReturnType<ReviewQuery>,
  ): ViewMedia[] | null;

  getMediaDownloadPath(
    hass: HomeAssistant,
    camera: Camera,
    media: ViewMedia,
  ): Promise<Endpoint | null>;

  favoriteMedia(
    hass: HomeAssistant,
    camera: Camera,
    media: ViewMedia,
    favorite: boolean,
  ): Promise<void>;

  reviewMedia(
    hass: HomeAssistant,
    camera: Camera,
    media: ViewMedia,
    reviewed: boolean,
  ): Promise<void>;

  getQueryResultMaxAge(query: CameraQuery): number | null;

  getMediaSeekTime(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    media: ViewMedia,
    target: Date,
    engineOptions?: EngineOptions,
  ): Promise<number | null>;

  getMediaMetadata(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: MediaMetadataQuery,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<MediaMetadataQueryResultsMap | null>>;

  getCameraMetadata(hass: HomeAssistant, camera: Camera): CameraManagerCameraMetadata;

  getMediaCapabilities(media: ViewMedia): ViewItemCapabilities | null;
}
