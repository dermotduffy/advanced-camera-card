import {
  add,
  eachDayOfInterval,
  endOfDay,
  endOfHour,
  endOfMinute,
  endOfMonth,
  endOfSecond,
  endOfYear,
  max,
  min,
  parse,
} from 'date-fns';

import type { CameraConfig } from '../../config/schema/cameras';
import { getViewMediaFromBrowseMediaArray } from '../../ha/browse-media/browse-media-to-view-media';
import { getBrowseMediaSortKey } from '../../ha/browse-media/item';
import { createOpeningOrder } from '../../ha/browse-media/opening-order';
import {
  BROWSE_MEDIA_CACHE_SECONDS,
  BrowseMediaCache,
  MEDIA_CLASS_IMAGE,
  MEDIA_CLASS_VIDEO,
  type BrowseMedia,
  type BrowseMediaMetadata,
  type RichBrowseMedia,
} from '../../ha/browse-media/types';
import type { BrowseMediaTargetConfig } from '../../ha/browse-media/walker';
import { isMediaWithinDates } from '../../ha/browse-media/within-dates';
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
import { isValidDate } from '../../utils/date/validity';
import type { ViewMedia } from '../../view/item';
import { BrowseMediaCameraManagerEngine } from '../browse-media/engine-browse-media';
import type { Camera } from '../camera';
import { EntityCamera } from '../entity-camera';
import type { CameraManagerReadOnlyConfigStore } from '../store';
import {
  Engine,
  QueryResultsType,
  type CameraManagerCameraMetadata,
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
import { MotionEyeCamera } from './camera';
import type { MotionEyeEventQueryResults } from './types';

class MotionEyeQueryResultsClassifier {
  public static isMotionEyeEventQueryResults(
    results: QueryResults,
  ): results is MotionEyeEventQueryResults {
    return (
      results.engine === Engine.MotionEye && results.type === QueryResultsType.Event
    );
  }
}

interface MotionEyeMediaRoot {
  target: string;
  directoryPattern: string;
}

interface MotionEyeDirectoryDate {
  // The date-fns format of the directory titles.
  format: string;

  // Returns the end of the period that starts at `startTime`.
  getEndTime: (startTime: Date) => Date;
}

const MOTIONEYE_REPL_SUBSTITUTIONS: Record<string, string> = {
  '%Y': 'yyyy',
  '%m': 'MM',
  '%d': 'dd',
  '%H': 'HH',
  '%M': 'mm',
  '%S': 'ss',
};
const MOTIONEYE_REPL_REGEXP = new RegExp(/(%Y|%m|%d|%H|%M|%S)/g);

// From the finest unit to the coarsest, so that a directory covers the finest
// unit its title names.
const MOTIONEYE_PERIOD_ENDS: [string, (date: Date) => Date][] = [
  ['%S', endOfSecond],
  ['%M', endOfMinute],
  ['%H', endOfHour],
  ['%d', endOfDay],
  ['%m', endOfMonth],
  ['%Y', endOfYear],
];

export class MotionEyeCameraManagerEngine extends BrowseMediaCameraManagerEngine {
  private _cache = new BrowseMediaCache<BrowseMediaMetadata>();

  public getEngineType(): Engine {
    return Engine.MotionEye;
  }

  public createCamera(cameraConfig: CameraConfig): Camera {
    return new MotionEyeCamera(
      cameraConfig,
      this,
      {
        hassManager: this._hassManager,
        entityRegistryManager: this._entityRegistryManager,
      },
      { eventCallback: this._eventCallback },
    );
  }

  private _convertMotionEyeTimeFormatToDateFNS(part: string): string {
    return part.replace(
      MOTIONEYE_REPL_REGEXP,
      (_, key) => MOTIONEYE_REPL_SUBSTITUTIONS[key],
    );
  }

  // Get metadata for a MotionEye media file.
  private _motionEyeMetadataGeneratorFile(
    cameraID: string,
    dateFormat: string | null,
    media: BrowseMedia,
    parent?: RichBrowseMedia<BrowseMediaMetadata>,
  ): BrowseMediaMetadata | null {
    let startTime = parent?._metadata?.startTime ?? new Date();
    /* v8 ignore next: dateFormat is always non-null for files because
       Zod requires file_pattern to contain % -- @preserve */
    if (dateFormat) {
      const extensionlessTitle = media.title.replace(/\.[^/.]+$/, '');
      startTime = parse(extensionlessTitle, dateFormat, startTime);
      if (!isValidDate(startTime)) {
        return null;
      }
    }

    return {
      cameraID: cameraID,
      startTime,
    };
  }

  private _getDirectoryDate(part: string): MotionEyeDirectoryDate | null {
    const getEndTime =
      MOTIONEYE_PERIOD_ENDS.find(([token]) => part.includes(token))?.[1] ?? null;
    return getEndTime
      ? { format: this._convertMotionEyeTimeFormatToDateFNS(part), getEndTime }
      : null;
  }

  private _motionEyeMetadataGeneratorDirectory(
    cameraID: string,
    directoryDate: MotionEyeDirectoryDate | null,
    media: BrowseMedia,
    parent?: RichBrowseMedia<BrowseMediaMetadata>,
  ): BrowseMediaMetadata | null {
    if (!directoryDate) {
      return parent?._metadata ?? null;
    }

    const startTime = parse(
      media.title,
      directoryDate.format,

      // Parent time used as the base for time parts missing.
      parent?._metadata?.startTime ?? new Date(),
    );

    if (!isValidDate(startTime)) {
      return null;
    }

    return {
      cameraID: cameraID,
      startTime,
      endTime: directoryDate.getEndTime(startTime),
    };
  }

  private _getMediaRoots(
    camera: EntityCamera,
    kinds?: {
      hasClip?: boolean;
      hasSnapshot?: boolean;
    },
  ): MotionEyeMediaRoot[] | null {
    const cameraConfig = camera.getConfig();
    const entity = camera.getEntity();
    const configID = entity?.config_entry_id;
    const deviceID = entity?.device_id;

    if (!configID || !deviceID) {
      return null;
    }

    // For motionEye snapshots and clips are mutually exclusive.
    return [
      ...(kinds?.hasClip !== false && !kinds?.hasSnapshot
        ? [
            {
              target: `media-source://motioneye/${configID}#${deviceID}#movies`,
              directoryPattern: cameraConfig.motioneye.movies.directory_pattern,
            },
          ]
        : []),
      ...(kinds?.hasSnapshot !== false && !kinds?.hasClip
        ? [
            {
              target: `media-source://motioneye/${configID}#${deviceID}#images`,
              directoryPattern: cameraConfig.motioneye.images.directory_pattern,
            },
          ]
        : []),
    ];
  }

  // Each part of the directory pattern names one level of directories. Without
  // a file config, the walker returns the directories of the last level.
  private _getDirectoryConfig(
    cameraID: string,
    directoryPattern: string,
    matchOptions?: PartialDateRange,
    fileConfig?: BrowseMediaTargetConfig<BrowseMediaMetadata>,
  ): BrowseMediaTargetConfig<BrowseMediaMetadata> {
    const parts = directoryPattern.split('/');

    const createConfig = (
      index: number,
    ): BrowseMediaTargetConfig<BrowseMediaMetadata> => {
      const part = parts[index];
      const directoryDate = this._getDirectoryDate(part);
      const childConfig =
        index < parts.length - 1 ? createConfig(index + 1) : fileConfig;

      return {
        metadataGenerator: (
          media: BrowseMedia,
          parent?: RichBrowseMedia<BrowseMediaMetadata>,
        ) =>
          this._motionEyeMetadataGeneratorDirectory(
            cameraID,
            directoryDate,
            media,
            parent,
          ),

        // Without a date component in the directory, match by title.
        matcher: (media: RichBrowseMedia<BrowseMediaMetadata>) =>
          media.can_expand &&
          (directoryDate
            ? isMediaWithinDates(media, matchOptions?.start, matchOptions?.end)
            : media.title === part),
        ...(childConfig && { next: () => childConfig }),
      };
    };
    return createConfig(0);
  }

  public async getEvents(
    hass: HomeAssistant,
    store: CameraManagerReadOnlyConfigStore,
    query: Limited<EventQuery>,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<EventQueryResultsMap | null>> {
    const range = getTimeRangeBeyondCursor(query);
    if (hasUnsupportedFilters(query) || !range) {
      return { results: null, failures: [] };
    }
    const cursor = query.cursor;
    const order = query.order ?? 'newest-first';

    const getEventsForCamera = async (
      cameraID: string,
    ): Promise<[EventQuery, EventQueryResults] | null> => {
      const perCameraQuery = { ...query, cameraIDs: new Set([cameraID]) };
      const cachedResult =
        engineOptions?.allowCached ?? true
          ? this._requestCache.get(perCameraQuery)
          : null;
      if (cachedResult) {
        return [perCameraQuery, cachedResult as EventQueryResults];
      }

      const camera = store.getCamera(cameraID);
      if (!(camera instanceof EntityCamera)) {
        return null;
      }
      const roots = this._getMediaRoots(camera, perCameraQuery);
      if (!roots?.length) {
        return null;
      }

      const cameraConfig = camera.getConfig();
      const moviesDateFormat = this._convertMotionEyeTimeFormatToDateFNS(
        cameraConfig.motioneye.movies.file_pattern,
      );
      const imagesDateFormat = this._convertMotionEyeTimeFormatToDateFNS(
        cameraConfig.motioneye.images.file_pattern,
      );
      const fileConfig: BrowseMediaTargetConfig<BrowseMediaMetadata> = {
        metadataGenerator: (
          media: BrowseMedia,
          parent?: RichBrowseMedia<BrowseMediaMetadata>,
        ) => {
          if (
            media.media_class === MEDIA_CLASS_IMAGE ||
            media.media_class === MEDIA_CLASS_VIDEO
          ) {
            return this._motionEyeMetadataGeneratorFile(
              cameraID,
              media.media_class === MEDIA_CLASS_IMAGE
                ? imagesDateFormat
                : moviesDateFormat,
              media,
              parent,
            );
          }
          return null;
        },
        matcher: (media: RichBrowseMedia<BrowseMediaMetadata>) =>
          !media.can_expand &&
          isMediaWithinDates(media, perCameraQuery.start, perCameraQuery.end),
        ...(cursor && {
          childrenFilter: (files: RichBrowseMedia<BrowseMediaMetadata>[]) =>
            getItemsBeyondCursor(files, getBrowseMediaSortKey, cursor, order),
        }),
      };
      const openingOrder = createOpeningOrder(perCameraQuery);

      const media = (
        await allPromises(
          roots,
          async (root) =>
            await this._browseMediaWalker.walk(
              hass,
              [root.target],
              this._getDirectoryConfig(
                cameraID,
                root.directoryPattern,
                range,
                fileConfig,
              ),
              {
                cache: this._cache,
                allowCached: engineOptions?.allowCached,
                ...(openingOrder && { openingOrder }),
              },
            ),
        )
      ).flat();

      const sortedMedia = sortByKeyWithLimit(
        media,
        getBrowseMediaSortKey,
        perCameraQuery,
      );

      const result: MotionEyeEventQueryResults = {
        type: QueryResultsType.Event,
        engine: Engine.MotionEye,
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
    return { results: results.length ? new Map(results) : null, failures };
  }

  public generateMediaFromEvents(
    _hass: HomeAssistant,
    _store: CameraManagerReadOnlyConfigStore,
    _query: EventQuery,
    results: QueryReturnType<EventQuery>,
  ): ViewMedia[] | null {
    if (!MotionEyeQueryResultsClassifier.isMotionEyeEventQueryResults(results)) {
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
    if ((engineOptions?.allowCached ?? true) && this._requestCache.has(query)) {
      const cachedResult = <MediaMetadataQueryResults | null>(
        this._requestCache.get(query)
      );
      if (cachedResult) {
        output.set(query, cachedResult as MediaMetadataQueryResults);
        return { results: output, failures: [] };
      }
    }

    const getDaysForCamera = async (cameraID: string): Promise<MediaMetadata> => {
      const days: Set<string> = new Set();
      const camera = store.getCamera(cameraID);
      if (!(camera instanceof EntityCamera)) {
        return { days };
      }
      const directories = (
        await allPromises(
          this._getMediaRoots(camera) ?? [],
          async (root) =>
            await this._browseMediaWalker.walk(
              hass,
              [root.target],
              this._getDirectoryConfig(cameraID, root.directoryPattern),
              {
                cache: this._cache,
                allowCached: engineOptions?.allowCached,
              },
            ),
        )
      ).flat();
      const now = new Date();
      for (const directory of directories) {
        const startTime = directory._metadata?.startTime;
        if (!startTime) {
          continue;
        }

        // A directory can cover many days, e.g. a year directory whose file
        // names hold the rest of the date. Days after today hold no media yet.
        const endTime = min([directory._metadata?.endTime ?? startTime, now]);
        for (const day of eachDayOfInterval({
          start: startTime,
          end: max([startTime, endTime]),
        })) {
          days.add(formatISODate(day));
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
      engine: Engine.MotionEye,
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
      engineIcon: 'motioneye',
    };
  }
}
