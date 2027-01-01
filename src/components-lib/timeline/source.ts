import { add, sub } from 'date-fns';
import { DataSet } from 'vis-data';
import type { IdType, TimelineItem, TimelineWindow } from 'vis-timeline/esnext';

import type { CameraManager } from '../../camera-manager/manager';
import type { RecordingSegment } from '../../camera-manager/types';
import type { FoldersManager } from '../../card-controller/folders/manager';
import type { ConditionStateManagerReadonlyInterface } from '../../condition-trigger/conditions/types';
import type { FolderConfig } from '../../config/schema/folders';
import { logQueryFailures } from '../../query-source';
import { errorToConsole } from '../../utils/basic.js';
import { capEndDate } from '../../utils/date/cap-end-date';
import {
  compressRanges,
  ExpiringMemoryRangeSet,
  MemoryRangeSet,
} from '../../utils/date/range';
import { convertRangeToCacheFriendlyTimes } from '../../utils/date/range-to-cache-friendly';
import type {
  EventViewMedia,
  ReviewViewMedia,
  ViewItem,
  ViewMedia,
} from '../../view/item';
import { ViewItemClassifier } from '../../view/item-classifier';
import { QueryResults } from '../../view/query-results';
import type { UnifiedQuery } from '../../view/unified-query';
import type { UnifiedQueryBuilder } from '../../view/unified-query-builder';
import { UnifiedQueryRunner } from '../../view/unified-query-runner';
import { UnifiedQueryTransformer } from '../../view/unified-query-transformer';

// Allow timeline freshness to be at least this number of seconds out of date
// (caching times in the data-engine may increase the effective delay).
const TIMELINE_FRESHNESS_TOLERANCE_SECONDS = 30;

// Number of seconds gap allowable in order to consider two recording segments
// to be consecutive. Some low performance cameras have trouble and without a
// generous allowance here the timeline may be littered with individual segments
// instead of clean recording blocks.
const TIMELINE_RECORDING_SEGMENT_CONSECUTIVE_TOLERANCE_SECONDS = 60;

export type AdvancedCameraCardTimelineItem = TimelineItem & {
  // Use numbers to avoid significant volumes of Date object construction (for
  // high-quantity recording segments).
  start: number;
  end?: number;

  // DataSet requires string (not HTMLElement) content.
  content: string;

  // Severity is duplicated here (also available via media.getSeverity())
  // because vis-timeline's dataAttributes option requires properties to exist
  // directly on the item object to render them as data-* HTML attributes for
  // CSS styling.
  severity?: string;
} & ( // Ensure that a media item has the query that fetched it, and its results.
    | {
        media: ViewMedia;
        query: UnifiedQuery;
        queryResults: QueryResults;
      }
    | {
        media?: never;
        query?: never;
        queryResults?: never;
      }
  );

interface AdvancedCameraCardGroup {
  id: string;
  content: string;

  // The position of the group's row, counted from the top.
  order: number;
}

// Events and reviews each get their own timeline item. Recordings do not: they
// are drawn as the timeline background.
export const canMediaBeShownAsTimelineItem = (
  media?: ViewItem | null,
): media is EventViewMedia | ReviewViewMedia =>
  ViewItemClassifier.isEvent(media) || ViewItemClassifier.isReview(media);

export class TimelineDataSource {
  private _cameraManager: CameraManager;

  private _builder: UnifiedQueryBuilder;
  private _runner: UnifiedQueryRunner;

  private _dataset: DataSet<AdvancedCameraCardTimelineItem> = new DataSet();
  private _groups: DataSet<AdvancedCameraCardGroup>;

  // The ranges in which recordings have been calculated and added for.
  // Calculating recordings is a very expensive process since it is based on
  // segments (not just the fetch is expensive, but the JS to dedup and turn the
  // high-N segments into a smaller number of consecutive recording blocks).
  private _recordingRanges = new MemoryRangeSet();

  // Cache for all query results in this source instance.
  // Uses a single range set since shape determines content type.
  private _cache = new ExpiringMemoryRangeSet();

  private _showRecordings: boolean;

  // The "shape" of the query, a UnifiedQuery without time ranges. Determines
  // the groups/structure of the timeline.
  private _shape: UnifiedQuery;

  constructor(
    cameraManager: CameraManager,
    foldersManager: FoldersManager,
    queryBuilder: UnifiedQueryBuilder,
    conditionStateManager: ConditionStateManagerReadonlyInterface,
    shape: UnifiedQuery,
    showRecordings: boolean,
  ) {
    this._cameraManager = cameraManager;
    this._builder = queryBuilder;
    this._runner = new UnifiedQueryRunner(
      cameraManager,
      foldersManager,
      conditionStateManager,
    );
    this._shape = shape;
    this._showRecordings = showRecordings;

    this._groups = new DataSet(this._generateGroups());
  }

  get dataset(): DataSet<AdvancedCameraCardTimelineItem> {
    return this._dataset;
  }

  get groups(): DataSet<AdvancedCameraCardGroup> {
    return this._groups;
  }

  /**
   * Switch to a superset of the current shape (e.g. supporting additional
   * cameras) while keeping the dataset's items, or return false for any other
   * shape.
   */
  public extendShape(shape: UnifiedQuery): boolean {
    if (!shape.isSupersetOf(this._shape)) {
      return false;
    }
    if (shape.isEqual(this._shape)) {
      return true;
    }

    this._shape = shape;
    this._groups.update(this._generateGroups());

    // These ranges were fetched for the previous shape only. A refresh still
    // running for the previous shape adds its range to the set it began with,
    // so replace the sets rather than clear them, to stop that range counting
    // as fetched for the new shape.
    this._recordingRanges = new MemoryRangeSet();
    this._cache = new ExpiringMemoryRangeSet();
    return true;
  }

  public areResultsFresh(resultsTimestamp: Date, query: UnifiedQuery): boolean {
    return this._runner.areResultsFresh(resultsTimestamp, query);
  }

  private _getGroupIDForCamera(cameraID: string): string {
    return `camera/${cameraID}`;
  }

  private _getGroupIDForFolder(folderConfig: FolderConfig): string {
    return `folder/${folderConfig.id}`;
  }

  private _generateGroups(): AdvancedCameraCardGroup[] {
    const groups: AdvancedCameraCardGroup[] = [];

    // Add folder-based groups
    const folderQueries = this._shape.getFolderQueries();
    for (const folderQuery of folderQueries) {
      const folderID = this._getGroupIDForFolder(folderQuery.folder);
      groups.push({
        id: folderID,
        content: folderQuery.folder.title ?? folderID,
        order: groups.length,
      });
    }

    // Add camera-based groups
    const cameraIDs = this._shape.getAllCameraIDs();
    cameraIDs.forEach((cameraID) => {
      const cameraMetadata = this._cameraManager.getCameraMetadata(cameraID);
      groups.push({
        id: this._getGroupIDForCamera(cameraID),
        content: cameraMetadata?.title ?? cameraID,
        order: groups.length,
      });
    });

    return groups;
  }

  public rewriteEvent(id: IdType): void {
    // Hack: For timeline uses of the event dataset clustering may not update
    // unless the dataset changes, artifically update the dataset to ensure the
    // newly selected item cannot be included in a cluster.

    // Hack2: Cannot use `updateOnly` here, as vis-data loses the object
    // prototype, see: https://github.com/visjs/vis-data/issues/997 . Instead,
    // remove then add.
    const item = this._dataset.get(id);
    if (item) {
      this._dataset.remove(id);
      this._dataset.add(item);
    }
  }

  public addMediaToDataset(
    query: UnifiedQuery,
    queryResults?: QueryResults | null,
  ): void {
    if (!queryResults) {
      return;
    }

    const data: AdvancedCameraCardTimelineItem[] = [];

    /* v8 ignore next: defensive guard, getResults() without a camera ID returns
       the main results, which are never null -- @preserve */
    const results = queryResults.getResults() ?? [];

    for (const media of results) {
      if (!canMediaBeShownAsTimelineItem(media)) {
        continue;
      }

      const startTime = media.getStartTime();
      const id = media.getID();
      const folder = media.getFolder();
      const cameraID = media.getCameraID();
      const groupID = folder
        ? this._getGroupIDForFolder(folder)
        : cameraID
          ? this._getGroupIDForCamera(cameraID)
          : null;
      if (id && startTime && groupID) {
        data.push({
          id: id,
          group: groupID,
          content: '',
          media: media,
          start: startTime.getTime(),
          type: 'range',
          end: media.getUsableEndTime()?.getTime(),
          ...(ViewItemClassifier.isReview(media) && {
            severity: media.getSeverity() ?? undefined,
          }),
          query,
          queryResults,
        });
      }
    }

    this._dataset.update(data);
  }

  public buildRecordingsWindowedQuery(window: TimelineWindow): UnifiedQuery | null {
    return this._builder.buildRecordingsQuery(this._shape.getAllCameraIDs(), {
      start: window.start,
      end: window.end,
    });
  }

  private async _refreshQuery(window: TimelineWindow): Promise<void> {
    const cacheFriendlyWindow = convertRangeToCacheFriendlyTimes(window);
    const cache = this._cache;

    if (
      cache.hasCoverage({
        start: cacheFriendlyWindow.start,
        end: sub(capEndDate(cacheFriendlyWindow.end), {
          seconds: TIMELINE_FRESHNESS_TOLERANCE_SECONDS,
        }),
      })
    ) {
      return;
    }

    const query = UnifiedQueryTransformer.rebuildQuery(this._shape, {
      start: cacheFriendlyWindow.start,
      end: cacheFriendlyWindow.end,
    });

    const queryResults = new QueryResults(await this._runner.execute(query));
    this.addMediaToDataset(query, queryResults);

    const failures = queryResults.getFailures();

    // Do not cache failed queries.
    if (failures.length) {
      logQueryFailures(failures);
      return;
    }

    cache.add({
      ...cacheFriendlyWindow,
      expires: add(new Date(), { seconds: TIMELINE_FRESHNESS_TOLERANCE_SECONDS }),
    });
  }

  public async refresh(window: TimelineWindow): Promise<void> {
    try {
      await Promise.all([
        this._refreshQuery(window),
        ...(this._showRecordings ? [this._refreshRecordings(window)] : []),
      ]);
    } catch (e) {
      errorToConsole(e);
    }
  }

  private async _refreshRecordings(window: TimelineWindow): Promise<void> {
    // Recordings only apply to camera-based shapes
    const cameraIDs = this._shape.getAllCameraIDs();
    if (!cameraIDs?.size) {
      return;
    }

    type AdvancedCameraCardTimelineItemWithEnd = AdvancedCameraCardTimelineItem & {
      end: number;
    };

    const convertSegmentToRecording = (
      cameraID: string,
      segment: RecordingSegment,
    ): AdvancedCameraCardTimelineItemWithEnd => {
      return {
        id: `recording-${cameraID}-${segment.id}`,
        group: this._getGroupIDForCamera(cameraID),
        start: segment.start_time * 1000,
        end: segment.end_time * 1000,
        content: '',
        type: 'background',
      };
    };

    const getExistingRecordingsForCameraID = (
      cameraID: string,
    ): AdvancedCameraCardTimelineItemWithEnd[] => {
      const groupID = this._getGroupIDForCamera(cameraID);
      return this._dataset.get({
        filter: (item) =>
          item.type === 'background' && item.group === groupID && item.end !== undefined,
      }) as AdvancedCameraCardTimelineItemWithEnd[];
    };

    const deleteRecordingsForCameraID = (cameraID: string): void => {
      const groupID = this._getGroupIDForCamera(cameraID);
      this._dataset.remove(
        this._dataset.get({
          filter: (item) => item.type === 'background' && item.group === groupID,
        }),
      );
    };

    const addRecordings = (
      recordings: AdvancedCameraCardTimelineItemWithEnd[],
    ): void => {
      this._dataset.add(recordings);
    };

    const recordingRanges = this._recordingRanges;

    // Calculate an end date that's slightly short of the current time to allow
    // for caching up to the freshness tolerance.
    if (
      recordingRanges.hasCoverage({
        start: window.start,
        end: sub(capEndDate(window.end), {
          seconds: TIMELINE_FRESHNESS_TOLERANCE_SECONDS,
        }),
      })
    ) {
      return;
    }

    const cacheFriendlyWindow = convertRangeToCacheFriendlyTimes(window);
    const { results, failures } = await this._cameraManager.getRecordingSegments(
      cameraIDs,
      cacheFriendlyWindow,
    );
    logQueryFailures(failures);

    for (const [cameraID, segments] of results) {
      const existingRecordings = getExistingRecordingsForCameraID(cameraID);
      const mergedRecordings = existingRecordings.concat(
        segments.map((segment) => convertSegmentToRecording(cameraID, segment)),
      );
      const compressedRecordings = compressRanges(
        mergedRecordings,
        TIMELINE_RECORDING_SEGMENT_CONSECUTIVE_TOLERANCE_SECONDS,
      ) as AdvancedCameraCardTimelineItemWithEnd[];

      deleteRecordingsForCameraID(cameraID);
      addRecordings(compressedRecordings);
    }

    // Do not cache the window when a request fails, or when no camera returns
    // results (e.g. while the cameras are initializing).
    if (failures.length || !results.size) {
      return;
    }

    recordingRanges.add({
      start: cacheFriendlyWindow.start,
      end: cacheFriendlyWindow.end,
    });
  }
}
