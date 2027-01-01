import { fromUnixTime } from 'date-fns';
import type { MessageBase } from 'home-assistant-js-websocket';

import type {
  NativeFrigateEventQuery,
  NativeFrigateReviewQuery,
} from '../../src/camera-manager/frigate/requests';
import type {
  EventSummary,
  FrigateEvent,
  FrigateReview,
} from '../../src/camera-manager/frigate/types';
import type { PartialAdvancedCameraCardConfig } from '../../src/config/types';
import type { ResolvedMedia } from '../../src/ha/types';
import { createFrigateEvent, createFrigateReview } from '../test-utils';
import { createPromiseWithResolvers } from '../utils/test-utils';
import type { FakeHASS, WSCommandHandler } from './fake-hass';
import {
  CLIP_FIXTURE_FILENAME,
  createFixtureURL,
  SNAPSHOT_FIXTURE_FILENAME,
} from './fixtures';
import { MountedCardFactory, type MountedCard, type MountOptions } from './mounted-card';
import {
  CAMERA_ENTITY,
  CAMERA_NAME,
  createCameraHASS,
  createStillImageCameraConfig,
  createStillImageCardConfig,
  type CameraHASSOptions,
  type FakeCameraDescription,
} from './test-utils';

export const FRIGATE_CLIENT_ID = 'frigate';
const FRIGATE_CONFIG_ENTRY_ID = 'frigate-config-entry';

// A second Frigate instance, which fails every request.
export const UNREACHABLE_FRIGATE_CLIENT_ID = 'unreachable-frigate';
export const UNREACHABLE_CAMERA_ENTITY = 'camera.cabin';
export const UNREACHABLE_CAMERA_TITLE = 'Cabin';

export type FrigateMediaType = 'clips' | 'snapshots';

/**
 * Frigate's name for a test camera, which this harness keeps equal to the
 * entity's object ID.
 */
export const getTestFrigateCameraName = (cameraEntity: string): string =>
  cameraEntity.split('.')[1];

/**
 * A camera belonging to Frigate.
 */
export const createFrigateCameraDescription = (
  entityID: string = CAMERA_ENTITY,
  clientID: string = FRIGATE_CLIENT_ID,
): FakeCameraDescription => ({
  entityID,
  entity: { state: 'idle', attributes: { client_id: clientID } },
  registry: {
    platform: 'frigate',
    unique_id: `${clientID}:camera:${getTestFrigateCameraName(entityID)}`,
    config_entry_id: FRIGATE_CONFIG_ENTRY_ID,
  },
});

// Frigate timestamps are UNIX seconds. Two of them, so a test can have an event
// on each side of the other.
export const EVENT_TIME_OLDER = 1754300000;
export const EVENT_TIME_NEWER = 1754310000;

const EVENT_DURATION_SECONDS = 10;
const REVIEW_DURATION_SECONDS = 10;

export const createTestFrigateEvent = (
  id: string,
  startTime: number,
  event?: Partial<FrigateEvent>,
): FrigateEvent =>
  createFrigateEvent({
    camera: getTestFrigateCameraName(CAMERA_ENTITY),
    id,
    start_time: startTime,
    end_time: startTime + EVENT_DURATION_SECONDS,
    ...event,
  });

export const createTestFrigateReview = (
  id: string,
  startTime: number,
  review?: Partial<FrigateReview>,
): FrigateReview =>
  createFrigateReview({
    camera: getTestFrigateCameraName(CAMERA_ENTITY),
    id,
    start_time: startTime,
    end_time: startTime + REVIEW_DURATION_SECONDS,

    // Served by `_serveThumbnail`, which strips the prefix Frigate puts on
    // every stored path.
    thumb_path: `/media/frigate/thumbnail/${id}`,
    ...review,
  });

export interface CardWithFrigate {
  card: MountedCard;
  frigate: FakeFrigate;
  hass: FakeHASS;
}

/**
 * A card whose camera is Frigate's, with the given events already detected and
 * the given review items already raised.
 */
export const mountCardWithFrigate = async (
  events: FrigateEvent[],
  config?: PartialAdvancedCameraCardConfig,
  reviews?: FrigateReview[],
  options?: MountOptions,
  hassOptions?: CameraHASSOptions,
): Promise<CardWithFrigate> => {
  const hass = createCameraHASS([createFrigateCameraDescription()], hassOptions);
  const frigate = new FakeFrigate(hass);
  frigate.setEvents(events);
  frigate.setReviews(reviews ?? []);

  const card = await MountedCardFactory.createFromSource(
    createStillImageCardConfig(config),
    hass,
    options,
  );

  return { card, frigate, hass };
};

/**
 * A card with two cameras: Frigate answers for the first, which has the given
 * events and reviews, and fails every request for the second.
 */
export const mountCardWithUnreachableCamera = async (
  config?: PartialAdvancedCameraCardConfig,
  media?: { events?: FrigateEvent[]; reviews?: FrigateReview[] },
  options?: MountOptions,
  prepareHASS?: (hass: FakeHASS) => void,
): Promise<CardWithFrigate> => {
  const hass = createCameraHASS([
    createFrigateCameraDescription(),
    createFrigateCameraDescription(
      UNREACHABLE_CAMERA_ENTITY,
      UNREACHABLE_FRIGATE_CLIENT_ID,
    ),
  ]);
  const frigate = new FakeFrigate(hass);
  frigate.setEvents(media?.events ?? []);
  frigate.setReviews(media?.reviews ?? []);
  prepareHASS?.(hass);

  const card = await MountedCardFactory.createFromSource(
    createStillImageCardConfig({
      cameras: [
        {
          ...createStillImageCameraConfig(),
          title: CAMERA_NAME,

          // Galleries and the viewer show the media of both cameras.
          dependencies: { all_cameras: true },
        },
        {
          ...createStillImageCameraConfig(UNREACHABLE_CAMERA_ENTITY),
          title: UNREACHABLE_CAMERA_TITLE,
        },
      ],
      ...config,
    }),
    hass,
    options,
  );
  return { card, frigate, hass };
};

const PTZ_INFO_COMMAND = 'frigate/ptz/info';

/**
 * Hold the initialization of the cameras of a Frigate client. Returns a callback
 * that lets the cameras finish initializing.
 */
export const holdFrigateCameraInitialization = (
  hass: FakeHASS,
  clientID: string,
): (() => void) => {
  const answer = hass.getCommandHandler(PTZ_INFO_COMMAND);
  if (!answer) {
    throw new Error('FakeFrigate does not answer PTZ info requests');
  }

  const held = createPromiseWithResolvers();
  hass.registerCommand(PTZ_INFO_COMMAND, async (message) => {
    if (message['instance_id'] === clientID) {
      await held.promise;
    }
    return await answer(message);
  });
  return () => held.resolve();
};

// An event's media content ID, as `getEventMediaContentID` builds it:
// media-source://frigate/<client>/event/<clips|snapshots>/<camera>/<id>
const EVENT_CONTENT_ID =
  /^media-source:\/\/frigate\/(?<clientID>[^/]+)\/event\/(?<mediaType>[^/]+)\/(?<camera>[^/]+)\/(?<eventID>[^/]+)$/;

// An event's or a review's thumbnail, as `getEventThumbnailURL` and
// `getReviewThumbnailURL` ask for them:
// /api/frigate/<client>/thumbnail/<id>
const THUMBNAIL_PATH = /^\/api\/frigate\/(?<clientID>[^/]+)\/thumbnail\/(?<id>[^/]+)$/;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

const isNumber = (value: unknown): value is number => typeof value === 'number';

const isString = (value: unknown): value is string => typeof value === 'string';

// The only order the card asks Frigate for: oldest first.
const isAscendingSort = (value: unknown): value is 'date_asc' => value === 'date_asc';

// Read a request parameter, refusing a value of the wrong type.
const readParameter = <T>(
  message: MessageBase,
  name: string,
  isExpected: (value: unknown) => value is T,
  expected: string,
): T | undefined => {
  const value: unknown = message[name];
  if (value === undefined) {
    return undefined;
  }
  if (!isExpected(value)) {
    throw new Error(
      `FakeFrigate was sent a '${name}' that is not ${expected}: ` +
        JSON.stringify(value),
    );
  }
  return value;
};

const EVERY_REQUEST_PARAMETERS = ['type'];

// Refuse a request carrying a parameter this Frigate does not recognize.
const requireKnownParameters = (message: MessageBase, parameters: string[]): void => {
  const known = [...EVERY_REQUEST_PARAMETERS, ...parameters];
  const unknown = Object.keys(message).filter((name) => !known.includes(name));

  if (unknown.length) {
    throw new Error(`FakeFrigate was sent unknown parameters: ${unknown}`);
  }
};

// Frigate keeps every sub label an event has in one comma separated string.
const getSubLabels = (event: FrigateEvent): string[] =>
  event.sub_label?.split(',').map((subLabel) => subLabel.trim()) ?? [];

// The day an event falls on. Always UTC, the only time zone a `FakeHASS` reports,
// so `formatISODate` cannot be used: it renders in local time.
const getEventDay = (event: FrigateEvent): string =>
  fromUnixTime(event.start_time).toISOString().slice(0, 'YYYY-MM-DD'.length);

interface FrigateMediaReference {
  clientID: string;
  mediaType: FrigateMediaType;
  camera: string;
  eventID: string;
}

// The event media a request is asking for, read out of its media content ID.
const parseContentID = (contentID: string): FrigateMediaReference | null => {
  const groups = EVENT_CONTENT_ID.exec(contentID)?.groups;
  if (!groups) {
    return null;
  }

  const mediaType = groups['mediaType'];
  if (mediaType !== 'clips' && mediaType !== 'snapshots') {
    return null;
  }

  return {
    clientID: groups['clientID'],
    mediaType,
    camera: groups['camera'],
    eventID: groups['eventID'],
  };
};

// The instance is separate from the actual query.
type EventQuery = Omit<NativeFrigateEventQuery, 'instance_id'>;

// Read the whole query before applying any of it. A request carrying nonsense is
// then refused even when no event would have matched anyway.
const readEventQuery = (message: MessageBase): EventQuery => {
  const getList = (name: string): string[] | undefined =>
    readParameter(message, name, isStringArray, 'a list of strings');
  const getBoolean = (name: string): boolean | undefined =>
    readParameter(message, name, isBoolean, 'true or false');
  const getCount = (name: string): number | undefined =>
    readParameter(message, name, isNumber, 'a number');

  return {
    cameras: getList('cameras'),
    labels: getList('labels'),
    sub_labels: getList('sub_labels'),
    zones: getList('zones'),
    after: getCount('after'),
    before: getCount('before'),
    favorites: getBoolean('favorites'),
    has_clip: getBoolean('has_clip'),
    has_snapshot: getBoolean('has_snapshot'),
    limit: getCount('limit'),
    sort: readParameter(message, 'sort', isAscendingSort, "'date_asc'"),
  };
};

const matchesEventQuery = (event: FrigateEvent, query: EventQuery): boolean =>
  (!query.cameras || query.cameras.includes(event.camera)) &&
  (!query.labels || query.labels.includes(event.label)) &&
  (!query.sub_labels ||
    getSubLabels(event).some((subLabel) => query.sub_labels?.includes(subLabel))) &&
  (!query.zones || query.zones.some((zone) => event.zones.includes(zone))) &&
  // An event that began before the period and was still running when it started
  // counts as falling within it.
  (query.after === undefined || (event.end_time ?? Infinity) >= query.after) &&
  (query.before === undefined || event.start_time <= query.before) &&
  (!query.favorites || !!event.retain_indefinitely) &&
  (!query.has_clip || event.has_clip) &&
  (!query.has_snapshot || event.has_snapshot);

type ReviewQuery = Omit<NativeFrigateReviewQuery, 'instance_id'>;

const readReviewQuery = (message: MessageBase): ReviewQuery => {
  const getList = (name: string): string[] | undefined =>
    readParameter(message, name, isStringArray, 'a list of strings');
  const getCount = (name: string): number | undefined =>
    readParameter(message, name, isNumber, 'a number');

  return {
    cameras: getList('cameras'),
    labels: getList('labels'),
    zones: getList('zones'),
    severity: readParameter(message, 'severity', isString, 'a string'),
    after: getCount('after'),
    before: getCount('before'),
    limit: getCount('limit'),
    reviewed: readParameter(message, 'reviewed', isBoolean, 'true or false'),
    sort: readParameter(message, 'sort', isAscendingSort, "'date_asc'"),
  };
};

const matchesReviewQuery = (review: FrigateReview, query: ReviewQuery): boolean =>
  (!query.cameras || query.cameras.includes(review.camera)) &&
  (!query.labels ||
    query.labels.some((label) => review.data.objects?.includes(label))) &&
  (!query.zones || query.zones.some((zone) => review.data.zones?.includes(zone))) &&
  (query.severity === undefined || query.severity === review.severity) &&
  // A review that began before the period and was still running when it started
  // counts as falling within it.
  (query.after === undefined || (review.end_time ?? Infinity) >= query.after) &&
  (query.before === undefined || review.start_time <= query.before) &&
  // Frigate uses `reviewed: false` to ask for only the reviews nobody has looked
  // at yet.
  (query.reviewed !== false || !review.has_been_reviewed);

// The first `limit` of `items`, which are held newest first, in the order the
// query asks for.
const getLimited = <T>(
  items: T[],
  query: { limit?: number; sort?: 'date_asc' },
): T[] => {
  const ordered = query.sort === 'date_asc' ? [...items].reverse() : items;
  return query.limit === undefined ? ordered : ordered.slice(0, query.limit);
};

/**
 * A Frigate instance behind a `FakeHASS`. Holds the events a test wants a camera
 * to have detected, and answers what the card asks about them.
 *
 * Any missing functionality returns an error.
 */
export class FakeFrigate {
  private _events: FrigateEvent[] = [];
  private _reviews: FrigateReview[] = [];
  private _mediaURLs = new Map<string, string>();
  private _thumbnailFailureStatus: number | null = null;

  constructor(hass: FakeHASS) {
    hass.registerCommand(
      'frigate/events/get',
      this._answerAsFrigate(
        [
          'after',
          'before',
          'cameras',
          'favorites',
          'has_clip',
          'has_snapshot',
          'labels',
          'limit',
          'sort',
          'sub_labels',
          'zones',
        ],
        (message) => this._queryEvents(message),
      ),
    );
    hass.registerCommand(
      'frigate/events/summary',
      this._answerAsFrigate(['timezone'], () => this._summariseEvents()),
    );

    // This Frigate keeps no recordings and cannot be given any. The media filter
    // and the viewer's seek still ask, and an unanswered request is an error.
    hass.registerCommand(
      'frigate/recordings/summary',
      this._answerAsFrigate(['camera', 'timezone'], () => []),
    );
    hass.registerCommand(
      'frigate/recordings/get',
      this._answerAsFrigate(['after', 'before', 'camera'], () => []),
    );

    hass.registerCommand(
      'frigate/event/retain',
      this._answerAsFrigate(['event_id', 'retain'], (message) =>
        this._setEventRetained(message),
      ),
    );
    hass.registerCommand(
      'frigate/reviews/get',
      this._answerAsFrigate(
        [
          'after',
          'before',
          'cameras',
          'labels',
          'limit',
          'reviewed',
          'severity',
          'sort',
          'zones',
        ],
        (message) => this._queryReviews(message),
      ),
    );
    hass.registerCommand(
      'frigate/reviews/viewed',
      this._answerAsFrigate(
        ['ids', 'viewed'],
        (message) => this._setReviewsViewed(message),
        false,
      ),
    );
    hass.registerCommand(
      'frigate/ptz/info',
      this._answerAsFrigate(['camera'], () => ({})),
    );
    hass.registerPath(THUMBNAIL_PATH, (path) => this._serveThumbnail(path));

    hass.registerMediaSource(EVENT_CONTENT_ID, (contentID) =>
      this._resolveMedia(contentID),
    );
  }

  /**
   * The events this Frigate instance has. Held newest first, as Frigate returns them.
   */
  public setEvents(events: FrigateEvent[]): void {
    this._events = [...events].sort((a, b) => b.start_time - a.start_time);
  }

  /**
   * Set the URL for a media item.
   */
  /**
   * The reviews this Frigate instance has. Held newest first (as Frigate
   * returns them).
   */
  public setReviews(reviews: FrigateReview[]): void {
    this._reviews = [...reviews].sort((a, b) => b.start_time - a.start_time);
  }

  public setMediaURL(eventID: string, mediaType: FrigateMediaType, url: string): void {
    this._mediaURLs.set(this._getMediaKey(eventID, mediaType), url);
  }

  /**
   * Refuse every thumbnail request with the given HTTP status.
   */
  public failThumbnails(status = 404): void {
    this._thumbnailFailureStatus = status;
  }

  // Answer a command addressed to this instance, refusing one meant for
  // another. The integration asks Frigate for most endpoints with
  // `decode_json=False` and hands the raw JSON string on for the card to parse;
  // the few it decodes itself arrive as an object, which `encodeJSON: false`
  // models.
  private _answerAsFrigate(
    parameters: string[],
    handler: (message: MessageBase) => unknown,
    encodeJSON = true,
  ): WSCommandHandler {
    return (message: MessageBase): unknown => {
      const instanceID: unknown = message['instance_id'];
      if (instanceID === UNREACHABLE_FRIGATE_CLIENT_ID) {
        throw new Error('Frigate is unreachable');
      }
      if (instanceID !== FRIGATE_CLIENT_ID) {
        throw new Error(
          `FakeFrigate was asked for another instance: ${String(instanceID)}`,
        );
      }
      requireKnownParameters(message, ['instance_id', ...parameters]);

      const result = handler(message);
      return encodeJSON ? JSON.stringify(result) : result;
    };
  }

  private _getMediaKey(eventID: string, mediaType: FrigateMediaType): string {
    return `${eventID}/${mediaType}`;
  }

  private _getEvent(eventID: string): FrigateEvent | null {
    return this._events.find((event) => event.id === eventID) ?? null;
  }

  private _getReview(reviewID: string): FrigateReview | null {
    return this._reviews.find((review) => review.id === reviewID) ?? null;
  }

  private _queryReviews(message: MessageBase): FrigateReview[] {
    const query = readReviewQuery(message);
    const matching = this._reviews.filter((review) => matchesReviewQuery(review, query));

    // TEMPORARY: released Frigate versions ignore `sort` for reviews.
    // See: https://github.com/dermotduffy/advanced-camera-card/issues/2971
    return getLimited(matching, { limit: query.limit });
  }

  // Mark reviews as reviewed, which Frigate calls 'viewed'. The card sends this
  // when the user presses a review control.
  private _setReviewsViewed(message: MessageBase): {
    success: boolean;
    message: string;
  } {
    const ids = readParameter(message, 'ids', isStringArray, 'a list of strings') ?? [];
    const viewed = readParameter(message, 'viewed', isBoolean, 'true or false') ?? true;

    for (const id of ids) {
      const review = this._getReview(id);
      if (!review) {
        throw new Error(`FakeFrigate has no such review: ${id}`);
      }
      review.has_been_reviewed = viewed;
    }

    return { success: true, message: '' };
  }

  // Retain an event indefinitely, which the card calls favoriting.
  private _setEventRetained(message: MessageBase): {
    success: boolean;
    message: string;
  } {
    const id = readParameter(message, 'event_id', isString, 'a string') ?? '';
    const retain = readParameter(message, 'retain', isBoolean, 'true or false') ?? true;

    const event = this._getEvent(id);
    if (!event) {
      throw new Error(`FakeFrigate has no such event: ${id}`);
    }
    event.retain_indefinitely = retain;

    return { success: true, message: '' };
  }

  private _queryEvents(message: MessageBase): FrigateEvent[] {
    const query = readEventQuery(message);
    const matching = this._events.filter((event) => matchesEventQuery(event, query));
    return getLimited(matching, query);
  }

  // What the media filter offers to filter by: every camera, day, label and zone
  // combination the events cover.
  private _summariseEvents(): EventSummary {
    const summaries = new Map<string, EventSummary[number]>();

    for (const event of this._events) {
      const summary = {
        camera: event.camera,
        day: getEventDay(event),
        label: event.label,
        sub_label: event.sub_label,
        zones: event.zones,
      };
      summaries.set(JSON.stringify(summary), summary);
    }

    return [...summaries.values()];
  }

  // Where an event's media is served from. The URL names the event, so a test can
  // tell which media is on screen without looking at the picture.
  private _resolveMedia(contentID: string): ResolvedMedia {
    const media = parseContentID(contentID);
    const event = media ? this._getEvent(media.eventID) : null;
    const isClip = media?.mediaType === 'clips';

    if (
      !media ||
      !event ||
      media.clientID !== FRIGATE_CLIENT_ID ||
      media.camera !== event.camera ||
      !(isClip ? event.has_clip : event.has_snapshot)
    ) {
      throw new Error(`FakeFrigate has no such media: ${contentID}`);
    }

    const filename = isClip ? CLIP_FIXTURE_FILENAME : SNAPSHOT_FIXTURE_FILENAME;

    return {
      url:
        this._mediaURLs.get(this._getMediaKey(media.eventID, media.mediaType)) ??
        `${createFixtureURL(filename)}?event=${media.eventID}`,
      mime_type: isClip ? 'video/webm' : 'image/png',
    };
  }

  private async _serveThumbnail(path: string): Promise<Response> {
    const groups = THUMBNAIL_PATH.exec(path)?.groups;
    const id = groups?.['id'];

    if (
      !groups ||
      !id ||
      groups['clientID'] !== FRIGATE_CLIENT_ID ||
      (!this._getEvent(id) && !this._getReview(id))
    ) {
      throw new Error(`FakeFrigate has no thumbnail at: ${path}`);
    }

    if (this._thumbnailFailureStatus !== null) {
      return new Response(null, { status: this._thumbnailFailureStatus });
    }

    return await fetch(createFixtureURL(SNAPSHOT_FIXTURE_FILENAME));
  }
}
