import {
  endOfDay,
  endOfMonth,
  endOfToday,
  endOfYesterday,
  parse,
  startOfDay,
  startOfToday,
  startOfYesterday,
  sub,
} from 'date-fns';
import type { LitElement } from 'lit';
import { isEqual, orderBy } from 'lodash-es';

import type { CameraManager } from '../camera-manager/manager';
import {
  QueryType,
  type EventQuery,
  type MediaMetadata,
  type ReviewQuery,
} from '../camera-manager/types';
import type { FoldersManager } from '../card-controller/folders/manager';
import type {
  ViewManagerEpoch,
  ViewManagerInterface,
} from '../card-controller/view/types';
import type { SelectOption, SelectValues } from '../components/select';
import { localize } from '../localize/localize';
import { SEVERITIES, type Severity } from '../severity';
import type { ViewMediaType } from '../types';
import { errorToConsole, getUnanimousValue, prettifyTitle } from '../utils/basic';
import { formatISODate } from '../utils/date/iso';
import { formatMonth } from '../utils/date/localized';
import type { DateRange, PartialDateRange } from '../utils/date/range';
import { createLastSpan } from '../view/unified-query';
import { UnifiedQueryBuilder } from '../view/unified-query-builder';
import { UnifiedQueryTransformer } from '../view/unified-query-transformer';

export interface MediaFilterCoreDefaults {
  cameraIDs?: string[];
  favorite?: MediaFilterCoreFavoriteSelection;
  reviewed?: MediaFilterCoreReviewedSelection;
  mediaTypes?: MediaFilterMediaType[];
  what?: string[];
  when?: string;
  where?: string[];
  tags?: string[];
  severity?: Severity[];
}

export enum MediaFilterCoreFavoriteSelection {
  Favorite = 'favorite',
  NotFavorite = 'not-favorite',
}

export enum MediaFilterCoreReviewedSelection {
  Reviewed = 'reviewed',
  NotReviewed = 'not-reviewed',
}

export enum MediaFilterCoreWhen {
  Today = 'today',
  Yesterday = 'yesterday',
  PastWeek = 'past-week',
  PastMonth = 'past-month',
  Custom = 'custom',
}

export enum MediaFilterMediaType {
  Clips = 'clips',
  Snapshots = 'snapshots',
  Recordings = 'recordings',
  Reviews = 'reviews',
}

export class MediaFilterController {
  private _host: LitElement;

  private _mediaTypeOptions: SelectOption[];
  private _cameraOptions: SelectOption[] = [];

  private _whenOptions: SelectOption[] = [];
  private _staticWhenOptions: SelectOption[];
  private _metaDataWhenOptions: SelectOption[] = [];

  private _whatOptions: SelectOption[] = [];
  private _whereOptions: SelectOption[] = [];
  private _tagsOptions: SelectOption[] = [];
  private _favoriteOptions: SelectOption[];
  private _reviewedOptions: SelectOption[];
  private _severityOptions: SelectOption[];

  private _defaults: MediaFilterCoreDefaults | null = null;
  private _viewManager: ViewManagerInterface | null = null;

  constructor(host: LitElement) {
    this._host = host;

    this._favoriteOptions = [
      {
        value: MediaFilterCoreFavoriteSelection.Favorite,
        label: localize('media_filter.favorite'),
      },
      {
        value: MediaFilterCoreFavoriteSelection.NotFavorite,
        label: localize('media_filter.not_favorite'),
      },
    ];
    this._mediaTypeOptions = [
      {
        value: MediaFilterMediaType.Clips,
        label: localize('media_filter.media_types.clips'),
      },
      {
        value: MediaFilterMediaType.Snapshots,
        label: localize('media_filter.media_types.snapshots'),
      },
      {
        value: MediaFilterMediaType.Recordings,
        label: localize('media_filter.media_types.recordings'),
      },
      {
        value: MediaFilterMediaType.Reviews,
        label: localize('media_filter.media_types.reviews'),
      },
    ];
    this._reviewedOptions = [
      {
        value: MediaFilterCoreReviewedSelection.Reviewed,
        label: localize('media_filter.reviewed'),
      },
      {
        value: MediaFilterCoreReviewedSelection.NotReviewed,
        label: localize('media_filter.not_reviewed'),
      },
    ];
    this._severityOptions = SEVERITIES.map((severity) => ({
      value: severity,
      label: localize(`common.severities.${severity}`),
    }));
    this._staticWhenOptions = [
      {
        value: MediaFilterCoreWhen.Today,
        label: localize('media_filter.whens.today'),
      },
      {
        value: MediaFilterCoreWhen.Yesterday,
        label: localize('media_filter.whens.yesterday'),
      },
      {
        value: MediaFilterCoreWhen.PastWeek,
        label: localize('media_filter.whens.past_week'),
      },
      {
        value: MediaFilterCoreWhen.PastMonth,
        label: localize('media_filter.whens.past_month'),
      },
      {
        value: MediaFilterCoreWhen.Custom,
        label: localize('media_filter.whens.custom'),
      },
    ];
    this._computeWhenOptions();
  }

  public getMediaTypeOptions(): SelectOption[] {
    return this._mediaTypeOptions;
  }
  public getCameraOptions(): SelectOption[] {
    return this._cameraOptions;
  }
  public getWhenOptions(): SelectOption[] {
    return this._whenOptions;
  }
  public getWhatOptions(): SelectOption[] {
    return this._whatOptions;
  }
  public getWhereOptions(): SelectOption[] {
    return this._whereOptions;
  }
  public getTagsOptions(): SelectOption[] {
    return this._tagsOptions;
  }
  public getFavoriteOptions(): SelectOption[] {
    return this._favoriteOptions;
  }
  public getReviewedOptions(): SelectOption[] {
    return this._reviewedOptions;
  }
  public getSeverityOptions(): SelectOption[] {
    return this._severityOptions;
  }
  public getDefaults(): MediaFilterCoreDefaults | null {
    return this._defaults;
  }
  public setViewManager(viewManager: ViewManagerInterface | null): void {
    this._viewManager = viewManager;
  }

  /**
   * Whether the filter should set its fields from the view's query, because
   * that query is a different default query from the previous view's (e.g. the
   * user opened another gallery). Changes to the time range and span, as the
   * gallery loads more, do not count.
   */
  public shouldResetFields(viewManagerEpoch: ViewManagerEpoch): boolean {
    const query = viewManagerEpoch.manager.getView()?.query;
    if (!query?.getDefaultFor()) {
      return false;
    }

    const oldQuery = viewManagerEpoch.oldView?.query;
    return (
      !oldQuery ||
      !isEqual(query.getDefaultFor(), oldQuery.getDefaultFor()) ||
      !UnifiedQueryTransformer.stripTimeRangeAndSpan(query).isEqual(
        UnifiedQueryTransformer.stripTimeRangeAndSpan(oldQuery),
      )
    );
  }

  public async valueChangeHandler(
    cameraManager: CameraManager,
    foldersManager: FoldersManager,
    values: {
      camera?: SelectValues;
      mediaTypes?: SelectValues;
      when: {
        selected?: SelectValues;
        from?: Date | null;
        to?: Date | null;
      };
      favorite?: SelectValues;
      reviewed?: SelectValues;
      where?: SelectValues;
      what?: SelectValues;
      tags?: SelectValues;
      severity?: SelectValues;
    },
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _ev?: unknown,
  ): Promise<void> {
    const getArrayValueAsSet = <T extends string>(val?: SelectValues): Set<T> | null => {
      // The reported value may be '' if the field is clearable (i.e. the user
      // can click 'x').
      if (val && Array.isArray(val) && val.length && !val.includes('')) {
        return new Set([...val]) as Set<T>;
      }
      return null;
    };

    const when = this._getWhen(values.when);
    const favorite = values.favorite
      ? values.favorite === MediaFilterCoreFavoriteSelection.Favorite
      : null;
    const reviewed = values.reviewed
      ? values.reviewed === MediaFilterCoreReviewedSelection.Reviewed
      : null;
    const where = getArrayValueAsSet(values.where);
    const what = getArrayValueAsSet(values.what);
    const tags = getArrayValueAsSet(values.tags);
    const severity = getArrayValueAsSet<Severity>(values.severity);

    const builder = new UnifiedQueryBuilder(cameraManager, foldersManager);
    const query = builder.buildFilterQuery(
      getArrayValueAsSet(values.camera),
      getArrayValueAsSet<ViewMediaType>(values.mediaTypes),
      {
        ...(when?.start && { start: when.start }),
        ...(when?.end && { end: when.end }),
        ...(this._viewManager && {
          span: createLastSpan(this._viewManager.getQueryChunkSize()),
        }),
        ...(favorite !== null && { favorite }),
        ...(reviewed !== null && { reviewed }),
        ...(tags && { tags }),
        ...(what && { what }),
        ...(where && { where }),
        ...(severity && { severity }),
      },
    );

    if (!query) {
      return;
    }

    // Get camera IDs from the query (builder may have defaulted these)
    const queryCameraIDs = query.getAllCameraIDs();
    const cameraID = queryCameraIDs.size === 1 ? [...queryCameraIDs][0] : undefined;

    void this._viewManager?.setViewByParametersWithExistingQuery({
      params: {
        query,
        // If single camera, set it as the active camera for menu navigation
        ...(cameraID && { camera: cameraID }),
      },
    });

    // Need to ensure we update the element as the date-picker selections may
    // have changed, and we need to un/set the selected class.
    this._host.requestUpdate();
  }

  public computeInitialDefaultsFromView(
    cameraManager: CameraManager,
    foldersManager: FoldersManager,
  ): void {
    // Clear the defaults computed for the previous view first to ensure they get
    // reset to null even if validation fails below (e.g. no cameras).
    this._defaults = null;

    const view = this._viewManager?.getView();
    const query = view?.query;
    const builder = new UnifiedQueryBuilder(cameraManager, foldersManager);
    const allCameraIDs = builder.getAllMediaCapableCameraIDs();
    if (!view || !query?.hasNodes() || !allCameraIDs.size) {
      return;
    }

    const mediaQueries = query.getMediaQueries();
    const mediaTypes: MediaFilterMediaType[] = [];
    let cameraIDs: string[] | undefined;
    let what: string[] | undefined;
    let where: string[] | undefined;
    let favorite: MediaFilterCoreFavoriteSelection | undefined;
    let reviewed: MediaFilterCoreReviewedSelection | undefined;
    let tags: string[] | undefined;
    let severity: Severity[] | undefined;

    const cameraIDsFromQuery = query.getAllCameraIDs();

    // Note: With folder filtering, selecting all cameras is NOT the same as
    // selecting none. "All cameras" means just camera media, while "none"
    // would include folder media too.
    if (cameraIDsFromQuery.size > 0) {
      cameraIDs = [...cameraIDsFromQuery];
    }

    // Extract favorite from all media queries (only if explicitly set to true/false)
    const unanimousFavorite = getUnanimousValue(
      mediaQueries.map((mediaQuery) =>
        mediaQuery.type === QueryType.Event ? mediaQuery.favorite : undefined,
      ),
    );
    if (unanimousFavorite !== null) {
      favorite = unanimousFavorite
        ? MediaFilterCoreFavoriteSelection.Favorite
        : MediaFilterCoreFavoriteSelection.NotFavorite;
    }

    // Detect media types from queries
    const eventQueries = query.getMediaQueries<EventQuery>({ type: QueryType.Event });
    if (eventQueries.length > 0) {
      const hasClips = eventQueries.some((q) => q.hasClip);
      const hasSnapshots = eventQueries.some((q) => q.hasSnapshot);
      const hasNeither = !hasClips && !hasSnapshots;

      if (hasClips || hasNeither) {
        mediaTypes.push(MediaFilterMediaType.Clips);
      }
      if (hasSnapshots || hasNeither) {
        mediaTypes.push(MediaFilterMediaType.Snapshots);
      }
    }
    if (query.hasMediaQueriesOfType(QueryType.Recording)) {
      mediaTypes.push(MediaFilterMediaType.Recordings);
    }
    if (query.hasMediaQueriesOfType(QueryType.Review)) {
      mediaTypes.push(MediaFilterMediaType.Reviews);
    }

    const unanimousWhat = getUnanimousValue(eventQueries.map((q) => q.what));
    if (unanimousWhat?.size) {
      what = [...unanimousWhat];
    }

    const unanimousWhere = getUnanimousValue(eventQueries.map((q) => q.where));
    if (unanimousWhere?.size) {
      where = [...unanimousWhere];
    }

    const unanimousTags = getUnanimousValue(eventQueries.map((q) => q.tags));
    if (unanimousTags?.size) {
      tags = [...unanimousTags];
    }

    // Extract reviewed from review queries (only if explicitly set to true/false)
    const reviewQueries = query.getMediaQueries<ReviewQuery>({ type: QueryType.Review });
    const unanimousReviewed = getUnanimousValue(reviewQueries.map((q) => q.reviewed));
    if (unanimousReviewed !== null) {
      reviewed = unanimousReviewed
        ? MediaFilterCoreReviewedSelection.Reviewed
        : MediaFilterCoreReviewedSelection.NotReviewed;
    }

    const unanimousSeverity = getUnanimousValue(reviewQueries.map((q) => q.severity));
    if (unanimousSeverity?.size) {
      severity = [...unanimousSeverity];
    }

    this._defaults = {
      ...(mediaTypes.length && { mediaTypes }),
      ...(cameraIDs && { cameraIDs }),
      ...(what && { what }),
      ...(where && { where }),
      ...(favorite !== undefined && { favorite }),
      ...(reviewed !== undefined && { reviewed }),
      ...(tags && { tags }),
      ...(severity && { severity }),
    };
  }

  public computeCameraOptions(
    cameraManager: CameraManager,
    foldersManager: FoldersManager,
  ): void {
    const builder = new UnifiedQueryBuilder(cameraManager, foldersManager);
    this._cameraOptions = [...builder.getAllMediaCapableCameraIDs()].map((cameraID) => ({
      value: cameraID,
      label: cameraManager.getCameraMetadata(cameraID)?.title ?? cameraID,
    }));
  }

  public async computeMetadataOptions(cameraManager: CameraManager): Promise<void> {
    let metadata: MediaMetadata | null = null;
    try {
      metadata = await cameraManager.getMediaMetadata();
    } catch (e) {
      errorToConsole(e);
    }
    if (!metadata) {
      return;
    }

    if (metadata.what) {
      this._whatOptions = [...metadata.what]
        .sort()
        .map((what) => ({ value: what, label: prettifyTitle(what) }));
    }
    if (metadata.where) {
      this._whereOptions = [...metadata.where]
        .sort()
        .map((where) => ({ value: where, label: prettifyTitle(where) }));
    }
    if (metadata.tags) {
      this._tagsOptions = [...metadata.tags]
        .sort()
        .map((tag) => ({ value: tag, label: prettifyTitle(tag) }));
    }
    if (metadata.days) {
      const yearMonths: Set<string> = new Set();
      [...metadata.days].forEach((day) => {
        // An efficient conversion: "2023-01-26" -> "2023-01"
        yearMonths.add(day.substring(0, 7));
      });

      const monthStarts: Date[] = [];
      yearMonths.forEach((yearMonth) => {
        monthStarts.push(parse(yearMonth, 'yyyy-MM', new Date()));
      });

      this._metaDataWhenOptions = orderBy(
        monthStarts,
        (date) => date.getTime(),
        'desc',
      ).map((monthStart) => ({
        label: formatMonth(monthStart),
        value: this._dateRangeToString({
          start: monthStart,
          end: endOfMonth(monthStart),
        }),
      }));
      this._computeWhenOptions();
    }

    this._host.requestUpdate();
  }

  private _computeWhenOptions(): void {
    this._whenOptions = [...this._staticWhenOptions, ...this._metaDataWhenOptions];
  }

  private _dateRangeToString(when: DateRange): string {
    return `${formatISODate(when.start)},${formatISODate(when.end)}`;
  }

  private _stringToDateRange(input: string): DateRange {
    const dates = input.split(',');
    return {
      start: parse(dates[0], 'yyyy-MM-dd', new Date()),
      end: endOfDay(parse(dates[1], 'yyyy-MM-dd', new Date())),
    };
  }

  private _getWhen(values: {
    selected?: string | string[];
    from?: Date | null;
    to?: Date | null;
  }): PartialDateRange | null {
    if (values.from || values.to) {
      return {
        ...(values.from && { start: values.from }),
        ...(values.to && { end: values.to }),
      };
    }

    if (!values.selected || Array.isArray(values.selected)) {
      return null;
    }

    const now = new Date();
    switch (values.selected) {
      case MediaFilterCoreWhen.Custom:
        return null;
      case MediaFilterCoreWhen.Today:
        return { start: startOfToday(), end: endOfToday() };
      case MediaFilterCoreWhen.Yesterday:
        return { start: startOfYesterday(), end: endOfYesterday() };
      case MediaFilterCoreWhen.PastWeek:
        return { start: startOfDay(sub(now, { days: 7 })), end: endOfDay(now) };
      case MediaFilterCoreWhen.PastMonth:
        return { start: startOfDay(sub(now, { months: 1 })), end: endOfDay(now) };
      default:
        return this._stringToDateRange(values.selected);
    }
  }
}
