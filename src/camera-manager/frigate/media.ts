import { fromUnixTime } from 'date-fns';

import type { CameraConfig } from '../../config/schema/cameras';
import type { Severity } from '../../severity';
import {
  ViewMedia,
  ViewMediaType,
  type EventViewMedia,
  type RecordingViewMedia,
  type ReviewViewMedia,
} from '../../view/item';
import type { FrigateEvent, FrigateRecording, FrigateReview } from './types';
import {
  getEventClipPlaybackStartTime,
  getEventMediaContentID,
  getEventThumbnailURL,
  getEventTitle,
  getRecordingID,
  getRecordingMediaContentID,
  getRecordingTitle,
  getReviewMediaContentID,
  getReviewPlaybackStartTime,
  getReviewSeverity,
  getReviewThumbnailURL,
  getReviewTitle,
} from './util';

export class FrigateEventViewMedia extends ViewMedia implements EventViewMedia {
  private _event: FrigateEvent;
  private _contentID: string;
  private _thumbnail: string;
  private _subLabels: string[] | null;

  constructor(
    mediaType: ViewMediaType,
    cameraID: string,
    event: FrigateEvent,
    contentID: string,
    thumbnail: string,
    // See 'A note on Frigate sub_labels' in engine-frigate.ts for more
    // details about why sub-labels are treated specially. By taking in
    // subLabels as an array here, we can keep a single place that splits
    // sublabels (`_splitSubLabels` in engine-frigate.ts).
    subLabels?: string[],
  ) {
    super(mediaType, { cameraID });
    this._event = event;
    this._contentID = contentID;
    this._thumbnail = thumbnail;
    this._subLabels = subLabels ?? null;
  }

  public getStartTime(): Date {
    return fromUnixTime(this._event.start_time);
  }
  public getPlaybackStartTime(): Date {
    return this.getMediaType() === ViewMediaType.Clip
      ? getEventClipPlaybackStartTime(this._event)
      : this.getStartTime();
  }
  public getEndTime(): Date | null {
    return this._event.end_time ? fromUnixTime(this._event.end_time) : null;
  }
  public inProgress(): boolean | null {
    // In Frigate, events/recordings always have end times unless they are in
    // progress.
    return !this.getEndTime();
  }
  public getID(): string {
    return this._event.id;
  }
  public getContentID(): string {
    return this._contentID;
  }
  public getTitle(): string | null {
    return getEventTitle(this._event);
  }
  public getDescription(): string | null {
    return this._event.data?.description ?? null;
  }
  public getThumbnail(): string | null {
    return this._thumbnail;
  }
  public isFavorite(): boolean | null {
    return this._event.retain_indefinitely ?? null;
  }
  public setFavorite(favorite: boolean): void {
    this._event.retain_indefinitely = favorite;
  }
  public getWhat(): string[] | null {
    return [this._event.label];
  }
  public getWhere(): string[] | null {
    const zones = this._event.zones;
    return zones.length ? zones : null;
  }
  public getScore(): number | null {
    return this._event.top_score;
  }
  public getTags(): string[] | null {
    return this._subLabels;
  }
}

export class FrigateRecordingViewMedia extends ViewMedia implements RecordingViewMedia {
  private _recording: FrigateRecording;
  private _id: string;
  private _contentID: string;
  private _title: string;

  constructor(
    mediaType: ViewMediaType,
    cameraID: string,
    recording: FrigateRecording,
    id: string,
    contentID: string,
    title: string,
  ) {
    super(mediaType, { cameraID });
    this._recording = recording;
    this._id = id;
    this._contentID = contentID;
    this._title = title;
  }

  public getID(): string {
    return this._id;
  }
  public getStartTime(): Date {
    return this._recording.startTime;
  }
  public getEndTime(): Date {
    return this._recording.endTime;
  }
  public inProgress(): boolean | null {
    // In Frigate, events/recordings always have end times unless they are in
    // progress.
    return !this.getEndTime();
  }
  public getContentID(): string | null {
    return this._contentID;
  }
  public getTitle(): string | null {
    return this._title;
  }
  public getEventCount(): number {
    return this._recording.events;
  }
}

export class FrigateReviewViewMedia extends ViewMedia implements ReviewViewMedia {
  private _review: FrigateReview;
  private _contentID: string;
  private _thumbnail: string | null;
  private _title: string;
  private _playbackStartTime: Date;

  constructor(
    cameraID: string,
    review: FrigateReview,
    contentID: string,
    thumbnail: string | null,
    playbackStartTime: Date,
  ) {
    super(ViewMediaType.Review, { cameraID });
    this._review = review;
    this._contentID = contentID;
    this._thumbnail = thumbnail;
    this._title = this._review.data.metadata?.title ?? getReviewTitle(review);
    this._playbackStartTime = playbackStartTime;
  }

  public getID(): string {
    return this._review.id;
  }
  public getStartTime(): Date {
    return fromUnixTime(this._review.start_time);
  }
  public getPlaybackStartTime(): Date {
    return this._playbackStartTime;
  }
  public getEndTime(): Date | null {
    return this._review.end_time ? fromUnixTime(this._review.end_time) : null;
  }
  public inProgress(): boolean | null {
    return !this.getEndTime();
  }
  public getContentID(): string | null {
    return this._contentID;
  }
  public getTitle(): string | null {
    return this._review.data.metadata?.title ?? this._title;
  }
  public getDescription(): string | null {
    return (
      this._review.data.metadata?.scene ??
      this._review.data.metadata?.shortSummary ??
      null
    );
  }
  public getThumbnail(): string | null {
    return this._thumbnail;
  }
  public getSeverity(): Severity | null {
    return getReviewSeverity(this._review.severity);
  }
  public isReviewed(): boolean {
    return !!this._review.has_been_reviewed;
  }
  public setReviewed(reviewed: boolean): void {
    this._review.has_been_reviewed = reviewed;
  }
  public getWhat(): string[] | null {
    return this._review.data.objects ?? null;
  }
  public getWhere(): string[] | null {
    const zones = this._review.data.zones;
    return zones?.length ? zones : null;
  }
}

export class FrigateViewMediaFactory {
  static createEventViewMedia(
    mediaType: ViewMediaType,
    cameraID: string,
    cameraConfig: CameraConfig,
    event: FrigateEvent,
    subLabels?: string[],
  ): FrigateEventViewMedia | null {
    if (
      (mediaType === 'clip' && !event.has_clip) ||
      (mediaType === 'snapshot' && !event.has_snapshot) ||
      !cameraConfig.frigate.client_id ||
      !cameraConfig.frigate.camera_name
    ) {
      return null;
    }

    return new FrigateEventViewMedia(
      mediaType,
      cameraID,
      event,
      getEventMediaContentID(
        cameraConfig.frigate.client_id,
        cameraConfig.frigate.camera_name,
        event,
        mediaType === 'clip' ? 'clips' : 'snapshots',
      ),
      getEventThumbnailURL(cameraConfig.frigate.client_id, event),
      subLabels,
    );
  }

  static createRecordingViewMedia(
    cameraID: string,
    recording: FrigateRecording,
    cameraConfig: CameraConfig,
    cameraTitle: string,
    timeZone: string,
  ): FrigateRecordingViewMedia | null {
    if (!cameraConfig.frigate.client_id || !cameraConfig.frigate.camera_name) {
      return null;
    }

    return new FrigateRecordingViewMedia(
      ViewMediaType.Recording,
      cameraID,
      recording,
      getRecordingID(cameraConfig, recording),
      getRecordingMediaContentID(
        cameraConfig.frigate.client_id,
        cameraConfig.frigate.camera_name,
        recording,
        timeZone,
      ),
      getRecordingTitle(cameraTitle, recording),
    );
  }

  static createReviewViewMedia(
    cameraID: string,
    review: FrigateReview,
    cameraConfig: CameraConfig,
    timeZone: string,
  ): FrigateReviewViewMedia | null {
    if (!cameraConfig.frigate.client_id || !cameraConfig.frigate.camera_name) {
      return null;
    }

    return new FrigateReviewViewMedia(
      cameraID,
      review,
      getReviewMediaContentID(
        cameraConfig.frigate.client_id,
        cameraConfig.frigate.camera_name,
        review,
        timeZone,
      ),
      getReviewThumbnailURL(cameraConfig.frigate.client_id, review),
      getReviewPlaybackStartTime(review, timeZone),
    );
  }
}
