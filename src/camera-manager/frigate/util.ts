import { fromUnixTime, subSeconds } from 'date-fns';

import type { Severity } from '../../severity';
import { prettifyTitle } from '../../utils/basic';
import { formatDateTime } from '../../utils/date/localized';
import { getDayHourInTimeZone, startOfHourInTimeZone } from '../../utils/date/timezone';
import type {
  FrigateEvent,
  FrigateIdentity,
  FrigateRecording,
  FrigateReview,
  FrigateReviewSeverity,
} from './types';

// Playback starts this many seconds before the media starts, so the subject is
// not already in frame. This matches the padding the Frigate integration adds:
// https://github.com/blakeblackshear/frigate-hass-integration/blob/v5.15.4/custom_components/frigate/const.py#L71
const FRIGATE_PLAYBACK_PADDING_SECONDS = 5;

/**
 * Get the time playback of an event clip starts at, as the Frigate integration
 * builds the clip from whole seconds.
 */
export const getEventClipPlaybackStartTime = (event: FrigateEvent): Date =>
  fromUnixTime(Math.floor(event.start_time - FRIGATE_PLAYBACK_PADDING_SECONDS));

/**
 * Given an event generate a title.
 * @param event
 */
export const getEventTitle = (event: FrigateEvent): string => {
  const durationSeconds = Math.round(
    event.end_time
      ? event.end_time - event.start_time
      : Date.now() / 1000 - event.start_time,
  );
  const score = event.top_score !== null ? ` ${Math.round(event.top_score * 100)}%` : '';

  return `${formatDateTime(
    new Date(event.start_time * 1000),
  )} [${durationSeconds}s, ${prettifyTitle(event.label)}${score}]`;
};

export const getRecordingTitle = (
  cameraTitle: string,
  recording: FrigateRecording,
): string => {
  return `${cameraTitle} ${formatDateTime(recording.startTime)}`;
};

/**
 * Get a thumbnail URL for an event.
 * @param clientId The Frigate client id.
 * @param event The event.
 * @returns A string URL.
 */
export const getEventThumbnailURL = (clientId: string, event: FrigateEvent): string => {
  return `/api/frigate/${clientId}/thumbnail/${event.id}`;
};

/**
 * Get a media content ID for an event.
 * @param clientId The Frigate client id.
 * @param cameraName The Frigate camera name.
 * @param event The Frigate event.
 * @param mediaType The media type required.
 * @returns A string media content id.
 */
export const getEventMediaContentID = (
  clientId: string,
  cameraName: string,
  event: FrigateEvent,
  mediaType: 'clips' | 'snapshots',
): string => {
  return `media-source://frigate/${clientId}/event/${mediaType}/${cameraName}/${event.id}`;
};

/**
 * Build a recording media content ID from a start time.
 * @param timeZone The timezone the Frigate integration resolves the day and
 * hour in.
 */
const buildRecordingMediaContentID = (
  clientId: string,
  cameraName: string,
  startTime: Date,
  timeZone: string,
): string => {
  const dayHour = getDayHourInTimeZone(startTime, timeZone);
  return [
    'media-source://frigate',
    clientId,
    'recordings',
    cameraName,
    dayHour.day,
    String(dayHour.hour).padStart(2, '0'),
  ].join('/');
};

/**
 * Generate a recording media content ID.
 */
export const getRecordingMediaContentID = (
  clientId: string,
  cameraName: string,
  recording: FrigateRecording,
  timeZone: string,
): string =>
  buildRecordingMediaContentID(clientId, cameraName, recording.startTime, timeZone);

/**
 * Get a recording ID for internal de-duping.
 */
export const getRecordingID = (
  identity: FrigateIdentity,
  recording: FrigateRecording,
): string => {
  // ID name is derived from the real camera name (not CameraID) since the
  // recordings for the same camera across multiple zones will be the same and
  // can be dedup'd from this id.
  return (
    `${identity.clientID}/${identity.cameraName}` +
    `/${recording.startTime.getTime()}/${recording.endTime.getTime()}`
  );
};

export const splitSubLabels = (input: string): string[] => {
  // A note on Frigate sub_labels: As of Frigate v0.12 sub_labels is a string
  // (not an array) per event, but may contain comma-separated values (e.g.
  // double-take (https://github.com/jakowenko/double-take) identifying two
  // people in the same photo). When we search for multiple sub_labels, the
  // integration will comma-join them together, then the Frigate backend will
  // do the magic to match exactly or against a comma-separated part.
  return input.split(',').map((s) => s.trim());
};

/**
 * Given a review generate a title.
 * @param review The Frigate review item.
 * @param excludedSubLabels Sub labels to leave out: a review lists the sub
 * labels of all its objects, excluded ones included (and sub labels cleared
 * while it was in progress).
 */
export const getReviewTitle = (
  review: FrigateReview,
  excludedSubLabels?: Set<string>,
): string => {
  // Frigate flags Frigate+ verified detections by suffixing the object label
  // with `-verified`. The user-meaningful identification (e.g. species) lives
  // in `sub_labels` instead, so strip the suffix and surface sub_labels as a
  // tag separated by ': ' (matching event title formatting).
  const objects = review.data.objects?.length
    ? review.data.objects
        .map((o) => prettifyTitle(o.replace(/-verified$/, '')))
        .join(', ')
    : '';
  const subLabels = (review.data.sub_labels ?? [])
    .flatMap(splitSubLabels)
    .filter((s) => !excludedSubLabels?.has(s))
    .map((s) => prettifyTitle(s))
    .join(', ');

  if (objects && subLabels) {
    return `${objects}: ${subLabels}`;
  }
  if (objects || subLabels) {
    return objects || subLabels;
  }

  const durationSeconds = Math.round(
    review.end_time
      ? review.end_time - review.start_time
      : Date.now() / 1000 - review.start_time,
  );

  return `${formatDateTime(new Date(review.start_time * 1000))} [${durationSeconds}s]`;
};

/**
 * Generate a review media content ID.
 */
export const getReviewMediaContentID = (
  clientId: string,
  cameraName: string,
  review: FrigateReview,
  timeZone: string,
): string =>
  buildRecordingMediaContentID(
    clientId,
    cameraName,
    new Date(review.start_time * 1000),
    timeZone,
  );

/**
 * Get the time playback of a review should start at.
 * @param timeZone The timezone the Frigate integration resolves the day and
 * hour in.
 */
export const getReviewPlaybackStartTime = (
  review: FrigateReview,
  timeZone: string,
): Date => {
  const startTime = fromUnixTime(review.start_time);
  const paddedStartTime = subSeconds(startTime, FRIGATE_PLAYBACK_PADDING_SECONDS);
  const recordingStartTime = startOfHourInTimeZone(startTime, timeZone);

  // Frigate stores recordings in one-hour files, so ensure the padding never
  // reaches back past the start of the hour that contains the review.
  return paddedStartTime < recordingStartTime ? recordingStartTime : paddedStartTime;
};

/**
 * Get a thumbnail URL for a review.
 */
export const getReviewThumbnailURL = (
  clientId: string,
  review: FrigateReview,
): string | null => {
  if (!review.thumb_path) {
    return null;
  }
  // Some Frigate installs report the path relative to the media root (e.g.
  // `/clips/review/...`) rather than under `/media/frigate/`, so also drop any
  // leading slash to avoid a `//` that the integration's proxy cannot route.
  const path = review.thumb_path.replace(/^\/media\/frigate\//, '').replace(/^\/+/, '');
  return `/api/frigate/${clientId}/${path}`;
};

/**
 * Get generic review severity.
 */
export const getReviewSeverity = (severity: FrigateReviewSeverity): Severity => {
  // Frigate severities: 'alert' -> 'high', 'detection' -> 'medium'.
  if (severity === 'alert') {
    return 'high';
  }
  return 'medium';
};
