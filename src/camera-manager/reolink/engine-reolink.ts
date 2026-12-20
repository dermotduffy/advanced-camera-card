import { add, endOfDay, parse, startOfDay } from 'date-fns';

import type { HASSManagerReadonlyInterface } from '../../card-controller/hass/types';
import type { CameraConfig } from '../../config/schema/cameras';
import { getViewMediaFromBrowseMediaArray } from '../../ha/browse-media/browse-media-to-view-media';
import { getBrowseMediaSortKey } from '../../ha/browse-media/item';
import { createOpeningOrder } from '../../ha/browse-media/opening-order';
import {
  BROWSE_MEDIA_CACHE_SECONDS,
  BrowseMediaCache,
  MEDIA_CLASS_VIDEO,
  type BrowseMedia,
  type BrowseMediaMetadata,
  type RichBrowseMedia,
} from '../../ha/browse-media/types';
import type {
  BrowseMediaTargetConfig,
  BrowseMediaWalker,
} from '../../ha/browse-media/walker';
import { isMediaWithinDates } from '../../ha/browse-media/within-dates';
import type { DeviceRegistryManager } from '../../ha/registry/device';
import type { EntityRegistryManager } from '../../ha/registry/entity/types';
import type { HomeAssistant } from '../../ha/types';
import {
  catchRequestFailure,
  getItemsBeyondCursor,
  getTimeRangeBeyondCursor,
  hasUnsupportedFilters,
  mergeRequestOutcomes,
  QuerySource,
  sortByKeyWithLimit,
  type Limited,
  type QueryOutcome,
} from '../../query-source.js';
import { allPromises } from '../../utils/basic';
import { formatISODate } from '../../utils/date/iso';
import type { PartialDateRange } from '../../utils/date/range';
import { getEndTimeIfAfterStartTime, isValidDate } from '../../utils/date/validity';
import type { ViewMedia } from '../../view/item';
import { BrowseMediaCameraManagerEngine } from '../browse-media/engine-browse-media';
import type { Camera } from '../camera';
import type { CameraManagerReadOnlyConfigStore } from '../store';
import {
  Engine,
  QueryResultsType,
  type CameraEventCallback,
  type CameraManagerCameraMetadata,
  type CameraManagerRequestCache,
  type EngineOptions,
  type EventQuery,
  type EventQueryResults,
  type EventQueryResultsMap,
  type MediaMetadata,
  type MediaMetadataQuery,
  type MediaMetadataQueryResults,
  type MediaMetadataQueryResultsMap,
  type QueryResults,
  type QueryReturnType,
} from '../types';
import { mergeMediaMetadata } from '../utils/media-metadata';
import { isReolinkCamera, ReolinkCamera } from './camera';
import type {
  BrowseMediaReolinkCameraMetadata,
  ReolinkEventQueryResults,
} from './types';

// Since Home Assistant 2025.6, a file's media content ID ends with the
// recording's start and end times, e.g. `|20241105052353|20241105052427`.
const REOLINK_FILE_ID_TIMES_REGEXP = /\|(?<start>\d{14})\|(?<end>\d{14})$/;
const REOLINK_FILE_ID_TIME_FORMAT = 'yyyyMMddHHmmss';

// A file's title holds its start time, its duration, then any triggers, e.g.:
//  - "21:47:03 0:00:44"
//  - "21:47:03 0:00:44 Vehicle Person" (https://github.com/dermotduffy/advanced-camera-card/issues/1870)
//  - "21:47:03 1 day, 0:00:44 Person", for a recording of a day or more.
const REOLINK_FILE_TITLE_TRIGGERS_REGEXP = /^[^ ]+ (?:-?\d+ days?, )?[^ ]+ (?<what>.+)$/;

export class ReolinkQueryResultsClassifier {
  public static isReolinkEventQueryResults(
    results: QueryResults,
  ): results is ReolinkEventQueryResults {
    return results.engine === Engine.Reolink && results.type === QueryResultsType.Event;
  }
}

export class ReolinkCameraManagerEngine extends BrowseMediaCameraManagerEngine {
  private _camerasCache = new BrowseMediaCache<BrowseMediaReolinkCameraMetadata>();
  private _cache = new BrowseMediaCache<BrowseMediaMetadata>();
  private _deviceRegistryManager: DeviceRegistryManager;

  public constructor(
    entityRegistryManager: EntityRegistryManager,
    deviceRegistryManager: DeviceRegistryManager,
    hassManager: HASSManagerReadonlyInterface,
    browseMediaManager: BrowseMediaWalker,
    requestCache: CameraManagerRequestCache,
    eventCallback?: CameraEventCallback,
  ) {
    super(
      entityRegistryManager,
      hassManager,
      browseMediaManager,
      requestCache,
      eventCallback,
    );
    this._deviceRegistryManager = deviceRegistryManager;
  }

  public getEngineType(): Engine {
    return Engine.Reolink;
  }

  private _reolinkFileMetadataGenerator(
    cameraID: string,
    media: BrowseMedia,
  ): BrowseMediaMetadata | null {
    if (media.media_class !== MEDIA_CLASS_VIDEO) {
      return null;
    }

    const idTimes = media.media_content_id.match(REOLINK_FILE_ID_TIMES_REGEXP)?.groups;
    if (!idTimes) {
      return null;
    }

    const startTime = parse(idTimes.start, REOLINK_FILE_ID_TIME_FORMAT, new Date());
    if (!isValidDate(startTime)) {
      return null;
    }

    // Reolink times are wall-clock times, which repeat when daylight saving
    // time ends, so a recording can appear to end before it starts.
    const endTime = getEndTimeIfAfterStartTime(
      startTime,
      parse(idTimes.end, REOLINK_FILE_ID_TIME_FORMAT, new Date()),
    );

    const what =
      media.title
        .match(REOLINK_FILE_TITLE_TRIGGERS_REGEXP)
        ?.groups?.what.split(/ +/)
        .map((l) => l.toLowerCase())
        .sort() ?? null;

    return {
      cameraID: cameraID,
      startTime: startTime,
      ...(endTime && { endTime }),
      ...(what && { what }),
    };
  }

  private _reolinkDirectoryMetadataGenerator(
    cameraID: string,
    media: BrowseMedia,
  ): BrowseMediaMetadata | null {
    // Title of the form: "2024/9/29"
    const parsedDate = parse(media.title, 'yyyy/M/d', new Date());

    return isValidDate(parsedDate)
      ? {
          cameraID: cameraID,
          startTime: startOfDay(parsedDate),
          endTime: endOfDay(parsedDate),
        }
      : null;
  }

  private _reolinkCameraMetadataGenerator(
    media: BrowseMedia,
  ): BrowseMediaReolinkCameraMetadata | null {
    // Example: "media-source://reolink/CAM|01J8XHYTNH77WE3C654K03KX1F|0"
    const result = media.media_content_id.match(
      /^media-source:\/\/reolink\/CAM\|(?<configEntryID>.+)\|(?<channel>\d+)$/,
    );
    return result?.groups
      ? {
          configEntryID: result.groups.configEntryID,
          channel: Number(result.groups.channel),
        }
      : null;
  }

  public createCamera(cameraConfig: CameraConfig): Camera {
    return new ReolinkCamera(
      cameraConfig,
      this,
      {
        hassManager: this._hassManager,
        entityRegistryManager: this._entityRegistryManager,
        deviceRegistryManager: this._deviceRegistryManager,
      },
      { eventCallback: this._eventCallback },
    );
  }

  // Returns the folder that holds the camera's day folders, or null if the
  // camera has none.
  private async _getDayFoldersRoot(
    hass: HomeAssistant,
    camera: ReolinkCamera,
    engineOptions?: EngineOptions,
  ): Promise<string | null> {
    const cameraConfig = camera.getConfig();
    const entity = camera.getEntity();
    const configID = entity?.config_entry_id;

    const identity = camera.getIdentity();
    if (!identity || !configID) {
      return null;
    }

    // First fetch all the Reolink cameras that show up under the media root,
    // that match the expected camera. Some Reolink cameras will not show up
    // here causing errors.
    // https://github.com/dermotduffy/advanced-camera-card/issues/1723
    const camerasWithMedia = await this._browseMediaWalker.walk(
      hass,
      [`media-source://reolink`],
      {
        metadataGenerator: (media: BrowseMedia) =>
          this._reolinkCameraMetadataGenerator(media),
        matcher: (media: RichBrowseMedia<BrowseMediaReolinkCameraMetadata>): boolean =>
          media._metadata?.channel === identity.channel &&
          media._metadata?.configEntryID === configID,
      },
      {
        cache: this._camerasCache,
        allowCached: engineOptions?.allowCached,
      },
    );

    if (!camerasWithMedia.length) {
      return null;
    }

    return (
      `media-source://reolink/RES|${configID}|${identity.channel}|` +
      `${cameraConfig.reolink?.media_resolution === 'low' ? 'sub' : 'main'}`
    );
  }

  // Without a file config, the walker returns the day folders themselves.
  private _getDayFolderConfig(
    cameraID: string,
    matchOptions?: PartialDateRange,
    fileConfig?: BrowseMediaTargetConfig<BrowseMediaMetadata>,
  ): BrowseMediaTargetConfig<BrowseMediaMetadata> {
    return {
      metadataGenerator: (media: BrowseMedia) =>
        this._reolinkDirectoryMetadataGenerator(cameraID, media),
      matcher: (media: RichBrowseMedia<BrowseMediaMetadata>) =>
        media.can_expand &&
        isMediaWithinDates(media, matchOptions?.start, matchOptions?.end),
      ...(fileConfig && { next: () => fileConfig }),
    };
  }

  public async getEvents(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<EventQuery>,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<EventQueryResultsMap | null>> {
    const range = getTimeRangeBeyondCursor(query);
    if (hasUnsupportedFilters(query) || query.hasSnapshot || !range) {
      return { results: null, failures: [] };
    }
    const cursor = query.cursor;
    const order = query.order ?? 'newest-first';

    const getEventsForCamera = async (
      cameraID: string,
    ): Promise<[EventQuery, EventQueryResults]> => {
      const perCameraQuery = { ...query, cameraIDs: new Set([cameraID]) };
      const cachedResult =
        engineOptions?.allowCached ?? true
          ? this._requestCache.get(perCameraQuery)
          : null;
      if (cachedResult) {
        return [perCameraQuery, cachedResult as EventQueryResults];
      }

      const camera = store.getCamera(cameraID);
      const root = isReolinkCamera(camera)
        ? await this._getDayFoldersRoot(hass, camera, engineOptions)
        : null;
      const openingOrder = createOpeningOrder(perCameraQuery);

      const media = root
        ? await this._browseMediaWalker.walk(
            hass,
            [root],
            this._getDayFolderConfig(cameraID, range, {
              metadataGenerator: (media: BrowseMedia) =>
                this._reolinkFileMetadataGenerator(cameraID, media),
              matcher: (media: RichBrowseMedia<BrowseMediaMetadata>) =>
                !media.can_expand &&
                isMediaWithinDates(media, perCameraQuery.start, perCameraQuery.end),
              ...(cursor && {
                childrenFilter: (files: RichBrowseMedia<BrowseMediaMetadata>[]) =>
                  getItemsBeyondCursor(files, getBrowseMediaSortKey, cursor, order),
              }),
            }),
            {
              cache: this._cache,
              allowCached: engineOptions?.allowCached,
              ...(openingOrder && { openingOrder }),
            },
          )
        : [];

      const sortedMedia = sortByKeyWithLimit(
        media,
        getBrowseMediaSortKey,
        perCameraQuery,
      );

      const result: ReolinkEventQueryResults = {
        type: QueryResultsType.Event,
        engine: Engine.Reolink,
        browseMedia: sortedMedia,
        expiry: add(new Date(), { seconds: BROWSE_MEDIA_CACHE_SECONDS }),
      };

      this._requestCache.set(perCameraQuery, { ...result, cached: true }, result.expiry);
      return [perCameraQuery, result];
    };

    const { results, failures } = mergeRequestOutcomes(
      await allPromises(query.cameraIDs, (cameraID) =>
        catchRequestFailure(QuerySource.Camera, new Set([cameraID]), () =>
          getEventsForCamera(cameraID),
        ),
      ),
    );
    return { results: new Map(results), failures };
  }

  public generateMediaFromEvents(
    _hass: HomeAssistant,
    _store: CameraManagerReadOnlyConfigStore,
    _query: EventQuery,
    results: QueryReturnType<EventQuery>,
  ): ViewMedia[] | null {
    if (!ReolinkQueryResultsClassifier.isReolinkEventQueryResults(results)) {
      return null;
    }
    return getViewMediaFromBrowseMediaArray(results.browseMedia);
  }

  public async getMediaMetadata(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: MediaMetadataQuery,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<MediaMetadataQueryResultsMap | null>> {
    const output: MediaMetadataQueryResultsMap = new Map();
    const cachedResult =
      engineOptions?.allowCached ?? true ? this._requestCache.get(query) : null;

    if (cachedResult) {
      output.set(query, cachedResult as MediaMetadataQueryResults);
      return { results: output, failures: [] };
    }

    const getDaysForCamera = async (cameraID: string): Promise<MediaMetadata> => {
      const days: Set<string> = new Set();
      const camera = store.getCamera(cameraID);
      if (!isReolinkCamera(camera)) {
        return { days };
      }
      const root = await this._getDayFoldersRoot(hass, camera, engineOptions);
      const directories = root
        ? await this._browseMediaWalker.walk(
            hass,
            [root],
            this._getDayFolderConfig(cameraID),
            {
              cache: this._cache,
              allowCached: engineOptions?.allowCached,
            },
          )
        : [];
      for (const dayDirectory of directories) {
        /* v8 ignore next: This situation cannot happen as the directory
        will not match without metadata -- @preserve */
        if (dayDirectory._metadata?.startTime) {
          days.add(formatISODate(dayDirectory._metadata.startTime));
        }
      }
      return { days };
    };

    const { results, failures } = mergeRequestOutcomes(
      await allPromises(query.cameraIDs, (cameraID) =>
        catchRequestFailure(QuerySource.Camera, new Set([cameraID]), () =>
          getDaysForCamera(cameraID),
        ),
      ),
    );

    const result: MediaMetadataQueryResults = {
      type: QueryResultsType.MediaMetadata,
      engine: Engine.Reolink,
      metadata: mergeMediaMetadata(results),
      expiry: add(new Date(), { seconds: BROWSE_MEDIA_CACHE_SECONDS }),
      cached: false,
    };

    // Do not cache failures.
    if (!failures.length) {
      this._requestCache.set(query, { ...result, cached: true }, result.expiry);
    }
    output.set(query, result);
    return { results: output, failures };
  }

  public getCameraMetadata(
    hass: HomeAssistant,
    camera: Camera,
  ): CameraManagerCameraMetadata {
    return {
      ...super.getCameraMetadata(hass, camera),
      engineIcon: 'reolink',
    };
  }
}
