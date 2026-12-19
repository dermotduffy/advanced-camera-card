import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { RecordingSegmentsCache } from '../../../src/camera-manager/cache';
import { Camera } from '../../../src/camera-manager/camera';
import type { CameraManagerEngine } from '../../../src/camera-manager/engine';
import { FrigateCamera } from '../../../src/camera-manager/frigate/camera';
import {
  FrigateCameraManagerEngine,
  FrigateQueryResultsClassifier,
} from '../../../src/camera-manager/frigate/engine-frigate';
import {
  FrigateEventViewMedia,
  FrigateRecordingViewMedia,
  FrigateReviewViewMedia,
  FrigateViewMediaFactory,
} from '../../../src/camera-manager/frigate/media';
import {
  getEvents,
  getEventSummary,
  getPTZInfo,
  getRecordingSegments,
  getRecordingsSummary,
  getReviews,
  retainEvent,
  setReviewsReviewed,
} from '../../../src/camera-manager/frigate/requests';
import type {
  FrigateEventQueryResults,
  FrigateRecording,
  FrigateRecordingQueryResults,
  FrigateReviewQueryResults,
} from '../../../src/camera-manager/frigate/types';
import type {
  FrigateEventWatcher,
  FrigateReviewWatcher,
} from '../../../src/camera-manager/frigate/watcher';
import { CameraManagerStore } from '../../../src/camera-manager/store';
import {
  CameraManagerRequestCache,
  Engine,
  QueryResultsType,
  QueryType,
  type EventQuery,
  type ReviewQuery,
} from '../../../src/camera-manager/types';
import type { CameraConfig } from '../../../src/config/schema/cameras';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { QUERY_LIMIT_DEFAULT } from '../../../src/const';
import type { EntityRegistryManager } from '../../../src/ha/registry/entity/types';
import {
  QuerySource,
  type Limited,
  type QueryFailure,
  type SortKey,
} from '../../../src/query-source';
import type { Severity } from '../../../src/severity';
import { ViewMedia, ViewMediaType } from '../../../src/view/item';
import { createCameraConfig } from '../../config/test-utils';
import { EntityRegistryManagerMock } from '../../ha/registry/entity/mock';
import {
  createFrigateEvent,
  createFrigateRecording,
  createFrigateReview,
  createHASS,
  createHASSManager,
} from '../../test-utils';
import { TestViewMedia } from '../../view/test-utils';

vi.mock('../../../src/camera-manager/frigate/requests');

const createEngine = (options?: {
  cache?: RecordingSegmentsCache;
  requestCache?: CameraManagerRequestCache;
}): FrigateCameraManagerEngine => {
  return new FrigateCameraManagerEngine(
    new EntityRegistryManagerMock(),
    createHASSManager(),
    options?.cache ?? new RecordingSegmentsCache(),
    options?.requestCache ?? new CameraManagerRequestCache(),
  );
};

const createRecordingMedia = (): FrigateRecordingViewMedia => {
  return new FrigateRecordingViewMedia(
    ViewMediaType.Recording,
    'camera-1',
    {
      cameraID: 'camera-1',
      startTime: new Date('2026-03-14T20:00:00Z'),
      endTime: new Date('2026-03-14T20:59:59Z'),
      events: 1,
    },
    'recording-id',
    'recording-content-id',
    'recording-title',
  );
};

const createClipMedia = (): FrigateEventViewMedia => {
  return new FrigateEventViewMedia(
    ViewMediaType.Clip,
    'camera-1',
    createFrigateEvent({
      camera: 'camera-1',
      id: 'event-id',
      retain_indefinitely: true,
    }),
    'event-clip-content-id',
    'event-clip-thumbnail',
  );
};

const createSnapshotMedia = (): FrigateEventViewMedia => {
  return new FrigateEventViewMedia(
    ViewMediaType.Snapshot,
    'camera-1',
    createFrigateEvent({
      camera: 'camera-1',
      id: 'event-id',
      retain_indefinitely: true,
    }),
    'event-snapshot-content-id',
    'event-snapshot-thumbnail',
  );
};

const createFrigateCameraConfig = (
  config?: RawAdvancedCameraCardConfig,
): CameraConfig => {
  return createCameraConfig({
    frigate: {
      camera_name: 'camera-1',
      client_id: 'frigate',
    },
    camera_entity: 'camera.office',
    ...config,
  });
};

const createFrigateStore = (
  entries: {
    cameraID: string;
    config?: CameraConfig;
    engine?: CameraManagerEngine;
  }[],
): CameraManagerStore => {
  const store = new CameraManagerStore();
  const cameras: Camera[] = [];
  for (const entry of entries) {
    const camera = new FrigateCamera(
      entry.config ?? createFrigateCameraConfig(),
      entry.engine ?? mock<CameraManagerEngine>(),
      {
        hassManager: createHASSManager(),
        entityRegistryManager: mock<EntityRegistryManager>(),
        frigateEventWatcher: mock<FrigateEventWatcher>(),
        frigateReviewWatcher: mock<FrigateReviewWatcher>(),
      },
    );
    camera.setID(entry.cameraID);
    cameras.push(camera);
  }
  store.setCameras(cameras);
  return store;
};

const createFrigateCamera = async (config?: RawAdvancedCameraCardConfig) => {
  const camera = new FrigateCamera(
    createFrigateCameraConfig(config),
    mock<CameraManagerEngine>(),
    {
      hassManager: createHASSManager({ hass: createHASS() }),
      entityRegistryManager: mock<EntityRegistryManager>(),
      frigateEventWatcher: mock<FrigateEventWatcher>(),
      frigateReviewWatcher: mock<FrigateReviewWatcher>(),
    },
  );
  await camera.initialize();
  return camera;
};

// @vitest-environment jsdom
describe('FrigateQueryResultsClassifier', () => {
  it('should identify frigate event query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateEventQueryResults({
        type: QueryResultsType.Event,
        engine: Engine.Frigate,
      }),
    ).toBeTruthy();
  });

  it('should reject non-frigate event query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateEventQueryResults({
        type: QueryResultsType.Event,
        engine: Engine.Generic,
      }),
    ).toBeFalsy();
  });

  it('should reject non-event query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateEventQueryResults({
        type: QueryResultsType.Recording,
        engine: Engine.Frigate,
      }),
    ).toBeFalsy();
  });

  it('should identify frigate recording query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateRecordingQueryResults({
        type: QueryResultsType.Recording,
        engine: Engine.Frigate,
      }),
    ).toBeTruthy();
  });

  it('should reject non-frigate recording query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateRecordingQueryResults({
        type: QueryResultsType.Recording,
        engine: Engine.Generic,
      }),
    ).toBeFalsy();
  });

  it('should identify frigate recording segments results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateRecordingSegmentsResults({
        type: QueryResultsType.RecordingSegments,
        engine: Engine.Frigate,
      }),
    ).toBeTruthy();
  });

  it('should reject non-frigate recording segments results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateRecordingSegmentsResults({
        type: QueryResultsType.RecordingSegments,
        engine: Engine.Generic,
      }),
    ).toBeFalsy();
  });

  it('should identify frigate review query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateReviewQueryResults({
        type: QueryResultsType.Review,
        engine: Engine.Frigate,
      }),
    ).toBeTruthy();
  });

  it('should reject non-frigate review query results', () => {
    expect(
      FrigateQueryResultsClassifier.isFrigateReviewQueryResults({
        type: QueryResultsType.Review,
        engine: Engine.Generic,
      }),
    ).toBeFalsy();
  });
});

describe('FrigateCameraManagerEngine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  describe('getEngineType', () => {
    it('should return Frigate engine type', () => {
      expect(createEngine().getEngineType()).toBe(Engine.Frigate);
    });
  });

  describe('createCamera', () => {
    it('should create a FrigateCamera', async () => {
      const engine = createEngine();
      vi.mocked(getPTZInfo).mockResolvedValue({ features: [], presets: [] });

      const camera = await engine.createCamera(createFrigateCameraConfig());

      expect(camera).toBeInstanceOf(Camera);
    });
  });

  describe('getDefaultQueryParameters', () => {
    it('should return labels and zones for event queries', () => {
      const engine = createEngine();
      const config = createCameraConfig({
        frigate: {
          camera_name: 'camera-1',
          labels: ['person', 'car'],
          zones: ['front_yard'],
        },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config, engine }]);
      const camera = store.getCamera('camera-1');
      assert(camera);

      const params = engine.getDefaultQueryParameters(camera, QueryType.Event);

      expect(params).toEqual({
        what: new Set(['person', 'car']),
        where: new Set(['front_yard']),
      });
    });

    it('should return labels and zones for review queries', () => {
      const engine = createEngine();
      const config = createCameraConfig({
        frigate: {
          camera_name: 'camera-1',
          labels: ['person'],
          zones: ['backyard'],
        },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config, engine }]);
      const camera = store.getCamera('camera-1');
      assert(camera);

      const params = engine.getDefaultQueryParameters(camera, QueryType.Review);

      expect(params).toEqual({
        what: new Set(['person']),
        where: new Set(['backyard']),
      });
    });

    it('should return empty for recording queries', () => {
      const engine = createEngine();
      const config = createCameraConfig({
        frigate: {
          camera_name: 'camera-1',
          labels: ['person'],
        },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config, engine }]);
      const camera = store.getCamera('camera-1');
      assert(camera);

      const params = engine.getDefaultQueryParameters(camera, QueryType.Recording);

      expect(params).toEqual({});
    });

    it('should return empty when no labels or zones', () => {
      const engine = createEngine();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config, engine }]);
      const camera = store.getCamera('camera-1');
      assert(camera);

      const params = engine.getDefaultQueryParameters(camera, QueryType.Event);

      expect(params).toEqual({});
    });
  });

  describe('getMediaDownloadPath', () => {
    it('should get event with clip download path', async () => {
      const endpoint = await createEngine().getMediaDownloadPath(
        createHASS(),
        await createFrigateCamera(),
        createClipMedia(),
      );

      expect(endpoint).toEqual({
        endpoint: '/api/frigate/frigate/notifications/event-id/clip.mp4?download=true',
        sign: true,
      });
    });

    it('should get event with snapshot download path', async () => {
      const endpoint = await createEngine().getMediaDownloadPath(
        createHASS(),
        await createFrigateCamera(),
        createSnapshotMedia(),
      );

      expect(endpoint).toEqual({
        endpoint:
          '/api/frigate/frigate/notifications/event-id/snapshot.jpg?download=true',
        sign: true,
      });
    });

    it('should get recording download path', async () => {
      const endpoint = await createEngine().getMediaDownloadPath(
        createHASS(),
        await createFrigateCamera(),
        createRecordingMedia(),
      );

      expect(endpoint).toEqual({
        endpoint:
          '/api/frigate/frigate/recording/camera-1/start/1773518400/end/1773521999?download=true',
        sign: true,
      });
    });

    it('should get no path for unknown type', async () => {
      const endpoint = await createEngine().getMediaDownloadPath(
        createHASS(),
        await createFrigateCamera(),
        new ViewMedia(ViewMediaType.Clip, {
          cameraID: 'camera-1',
        }),
      );
      expect(endpoint).toBeNull();
    });

    it('should get no path for a camera that has not been initialized', async () => {
      const endpoint = await createEngine().getMediaDownloadPath(
        createHASS(),
        new Camera(createFrigateCameraConfig(), mock<CameraManagerEngine>(), {
          hassManager: createHASSManager(),
        }),
        createClipMedia(),
      );
      expect(endpoint).toBeNull();
    });
  });

  describe('generateDefaultEventQuery', () => {
    it('should batch cameras with same config', () => {
      const engine = createEngine();
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', labels: ['person'] },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', labels: ['person'] },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);

      const queries = engine.generateDefaultEventQuery(
        store,
        new Set(['camera-1', 'camera-2']),
      );

      expect(queries).toHaveLength(1);
      assert(queries);
      expect(queries[0].cameraIDs).toEqual(new Set(['camera-1', 'camera-2']));
      expect(queries[0].what).toEqual(new Set(['person']));
    });

    it('should fan out cameras with different configs', () => {
      const engine = createEngine();
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', labels: ['person'] },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', labels: ['car'] },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);

      const queries = engine.generateDefaultEventQuery(
        store,
        new Set(['camera-1', 'camera-2']),
      );

      expect(queries).toHaveLength(2);
    });

    it('should fan out cameras with different zones', () => {
      const engine = createEngine();
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', zones: ['front'] },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', zones: ['back'] },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);

      const queries = engine.generateDefaultEventQuery(
        store,
        new Set(['camera-1', 'camera-2']),
      );

      expect(queries).toHaveLength(2);
      assert(queries);
      expect(queries[0].where).toEqual(new Set(['front']));
      expect(queries[1].where).toEqual(new Set(['back']));
    });

    it('should return null when no cameras produce queries', () => {
      const engine = createEngine();
      const store = createFrigateStore([]);

      const queries = engine.generateDefaultEventQuery(
        store,
        new Set(['camera-nonexistent']),
      );

      expect(queries).toBeNull();
    });

    it('should include partial query overrides', () => {
      const engine = createEngine();
      const config = createCameraConfig({
        frigate: { camera_name: 'cam1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const start = new Date('2026-03-14');
      const end = new Date('2026-03-15');

      const queries = engine.generateDefaultEventQuery(store, new Set(['camera-1']), {
        start,
        end,
        favorite: true,
      });

      assert(queries);
      expect(queries[0].start).toEqual(start);
      expect(queries[0].end).toEqual(end);
      expect(queries[0].favorite).toBe(true);
    });

    it('should batch cameras with shared zones in event query', () => {
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', zones: ['front'] },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', zones: ['front'] },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);

      const queries = createEngine().generateDefaultEventQuery(
        store,
        new Set(['camera-1', 'camera-2']),
      );

      assert(queries);
      expect(queries).toHaveLength(1);
      expect(queries[0].where).toEqual(new Set(['front']));
    });
  });

  describe('generateDefaultRecordingQuery', () => {
    it('should generate recording query', () => {
      const engine = createEngine();
      const store = createFrigateStore([]);

      const queries = engine.generateDefaultRecordingQuery(store, new Set(['camera-1']));

      expect(queries).toHaveLength(1);
      expect(queries[0].type).toBe(QueryType.Recording);
      expect(queries[0].cameraIDs).toEqual(new Set(['camera-1']));
    });

    it('should include partial query overrides', () => {
      const engine = createEngine();
      const store = createFrigateStore([]);
      const start = new Date('2026-03-14');

      const queries = engine.generateDefaultRecordingQuery(
        store,
        new Set(['camera-1']),
        { start },
      );

      expect(queries[0].start).toEqual(start);
    });
  });

  describe('generateDefaultRecordingSegmentsQuery', () => {
    it('should generate segments query with start and end', () => {
      const engine = createEngine();
      const store = createFrigateStore([]);
      const start = new Date('2023-01-01T00:00:00Z');
      const end = new Date('2023-01-01T01:00:00Z');

      const queries = engine.generateDefaultRecordingSegmentsQuery(
        store,
        new Set(['camera-1']),
        { start, end },
      );

      assert(queries);
      expect(queries).toHaveLength(1);
      expect(queries[0].start).toEqual(start);
      expect(queries[0].end).toEqual(end);
    });

    it('should return null without start', () => {
      const engine = createEngine();
      const store = createFrigateStore([]);

      const queries = engine.generateDefaultRecordingSegmentsQuery(
        store,
        new Set(['camera-1']),
        { end: new Date() },
      );

      expect(queries).toBeNull();
    });

    it('should return null without end', () => {
      const engine = createEngine();
      const store = createFrigateStore([]);

      const queries = engine.generateDefaultRecordingSegmentsQuery(
        store,
        new Set(['camera-1']),
        { start: new Date() },
      );

      expect(queries).toBeNull();
    });
  });

  describe('generateDefaultReviewQuery', () => {
    it('should batch cameras with same config', () => {
      const engine = createEngine();
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1' },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);

      const queries = engine.generateDefaultReviewQuery(
        store,
        new Set(['camera-1', 'camera-2']),
      );

      expect(queries).toHaveLength(1);
    });
  });

  describe('favoriteMedia', () => {
    it('should retain a frigate event', async () => {
      const hass = createHASS();
      const media = createClipMedia();
      vi.mocked(retainEvent).mockResolvedValue();

      await createEngine().favoriteMedia(hass, await createFrigateCamera(), media, true);

      expect(retainEvent).toHaveBeenCalledWith(hass, 'frigate', 'event-id', true);
      expect(media.isFavorite()).toBe(true);
    });

    it('should unretain a frigate event', async () => {
      const hass = createHASS();
      vi.mocked(retainEvent).mockResolvedValue();

      await createEngine().favoriteMedia(
        hass,
        await createFrigateCamera(),
        createClipMedia(),
        false,
      );

      expect(retainEvent).toHaveBeenCalledWith(hass, 'frigate', 'event-id', false);
    });

    it('should favorite every copy of the event', async () => {
      // A gallery showing both clips and snapshots runs two queries. Each
      // parses its own copy of the event, so there are two resulting
      // FrigateEvent objects that share an id.
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createFrigateCameraConfig();
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEvents).mockImplementation(async () => [
        createFrigateEvent({ camera: 'camera-1', id: 'event-id' }),
        createFrigateEvent({ camera: 'camera-1', id: 'other-event-id' }),
      ]);
      vi.mocked(retainEvent).mockResolvedValue();

      const buildQuery = (extra: Partial<EventQuery>): EventQuery => ({
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        ...extra,
      });
      const generate = async (query: EventQuery): Promise<ViewMedia[]> => {
        const results = (await engine.getEvents(hass, store, query)).results;
        assert(results);
        return engine.generateMediaFromEvents(
          hass,
          store,
          query,
          [...results.values()][0],
        ) as ViewMedia[];
      };

      const clips = await generate(buildQuery({ hasClip: true }));
      const snapshots = await generate(buildQuery({ hasSnapshot: true }));

      const clip = clips[0];
      const snapshot = snapshots[0];
      assert(clip && snapshot);
      expect(clip.isFavorite()).toBe(false);
      expect(snapshot.isFavorite()).toBe(false);

      await engine.favoriteMedia(hass, await createFrigateCamera(), clip, true);

      expect(retainEvent).toHaveBeenCalledWith(hass, 'frigate', 'event-id', true);
      expect(clip.isFavorite()).toBe(true);
      expect(snapshot.isFavorite()).toBe(true);

      // A different event in the same results is left alone.
      expect(clips[1]?.isFavorite()).toBe(false);
    });

    it('should favorite uncached media', async () => {
      const clip = createClipMedia();
      vi.mocked(retainEvent).mockResolvedValue();

      await createEngine().favoriteMedia(
        createHASS(),
        await createFrigateCamera(),
        clip,
        false,
      );

      expect(clip.isFavorite()).toBe(false);
    });

    it('should not favorite the same id on another instance', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createFrigateCameraConfig();
      const otherConfig = createFrigateCameraConfig({
        frigate: { camera_name: 'camera-2', client_id: 'other-instance' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config },
        { cameraID: 'camera-2', config: otherConfig },
      ]);

      vi.mocked(getEvents).mockImplementation(async () => [
        createFrigateEvent({ camera: 'camera-1', id: 'event-id' }),
      ]);
      vi.mocked(retainEvent).mockResolvedValue();

      const generate = async (cameraID: string): Promise<ViewMedia[]> => {
        const query: EventQuery = {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set([cameraID]),
        };
        const results = (await engine.getEvents(hass, store, query)).results;
        assert(results);
        return engine.generateMediaFromEvents(
          hass,
          store,
          query,
          [...results.values()][0],
        ) as ViewMedia[];
      };

      const media = (await generate('camera-1'))[0];
      const otherMedia = (await generate('camera-2'))[0];
      assert(media && otherMedia);

      await engine.favoriteMedia(hass, await createFrigateCamera(), media, true);

      expect(media.isFavorite()).toBe(true);
      expect(otherMedia.isFavorite()).toBe(false);
    });

    it('should do nothing for non-frigate event media', async () => {
      const media = new ViewMedia(ViewMediaType.Clip, { cameraID: 'camera-1' });

      await createEngine().favoriteMedia(
        createHASS(),
        await createFrigateCamera(),
        media,
        true,
      );

      expect(retainEvent).not.toHaveBeenCalled();
    });
  });

  describe('reviewMedia', () => {
    it('should mark a frigate review as reviewed', async () => {
      const hass = createHASS();
      const media = new FrigateReviewViewMedia(
        'camera-1',
        createFrigateReview(),
        'content-id',
        'thumb',
        new Date(),
      );
      vi.mocked(setReviewsReviewed).mockResolvedValue();

      await createEngine().reviewMedia(hass, await createFrigateCamera(), media, true);

      expect(setReviewsReviewed).toHaveBeenCalledWith(
        hass,
        'frigate',
        ['review_id'],
        true,
      );
      expect(media.isReviewed()).toBe(true);
    });

    it('should not mark a review when the request fails', async () => {
      const media = new FrigateReviewViewMedia(
        'camera-1',
        createFrigateReview(),
        'content-id',
        'thumb',
        new Date(),
      );
      vi.mocked(setReviewsReviewed).mockRejectedValue(new Error('fail'));

      await expect(
        createEngine().reviewMedia(
          createHASS(),
          await createFrigateCamera(),
          media,
          true,
        ),
      ).rejects.toThrow();

      expect(media.isReviewed()).toBe(false);
    });

    it('should mark every copy of the review', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createFrigateCameraConfig();
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      // Each fetch parses its own copy, so the two results below do not share
      // a review object.
      vi.mocked(getReviews).mockImplementation(async () => [
        createFrigateReview({ camera: 'camera-1', id: 'review_id' }),
      ]);
      vi.mocked(setReviewsReviewed).mockResolvedValue();

      const generate = async (query: ReviewQuery): Promise<ViewMedia[]> => {
        const results = (await engine.getReviews(hass, store, query)).results;
        assert(results);
        return engine.generateMediaFromReviews(
          hass,
          store,
          query,
          [...results.values()][0],
        ) as ViewMedia[];
      };

      const first = (
        await generate({
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      )[0];
      const second = (
        await generate({
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          severity: new Set(['high' as const]),
        })
      )[0];
      assert(first && second);
      expect(first.isReviewed()).toBe(false);
      expect(second.isReviewed()).toBe(false);

      await engine.reviewMedia(hass, await createFrigateCamera(), first, true);

      expect(first.isReviewed()).toBe(true);
      expect(second.isReviewed()).toBe(true);
    });

    it('should not mark the same id on another instance', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createFrigateCameraConfig();
      const otherConfig = createFrigateCameraConfig({
        frigate: { camera_name: 'camera-2', client_id: 'other-instance' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config },
        { cameraID: 'camera-2', config: otherConfig },
      ]);

      vi.mocked(getReviews).mockImplementation(async () => [
        createFrigateReview({ camera: 'camera-1', id: 'review_id' }),
      ]);
      vi.mocked(setReviewsReviewed).mockResolvedValue();

      const generate = async (cameraID: string): Promise<ViewMedia[]> => {
        const query: ReviewQuery = {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set([cameraID]),
        };
        const results = (await engine.getReviews(hass, store, query)).results;
        assert(results);
        return engine.generateMediaFromReviews(
          hass,
          store,
          query,
          [...results.values()][0],
        ) as ViewMedia[];
      };

      const media = (await generate('camera-1'))[0];
      const otherMedia = (await generate('camera-2'))[0];
      assert(media && otherMedia);

      await engine.reviewMedia(hass, await createFrigateCamera(), media, true);

      expect(media.isReviewed()).toBe(true);
      expect(otherMedia.isReviewed()).toBe(false);
    });

    it('should mark uncached media as reviewed', async () => {
      const review = new FrigateReviewViewMedia(
        'camera-1',
        createFrigateReview(),
        'content-id',
        'thumb',
        new Date(),
      );
      vi.mocked(setReviewsReviewed).mockResolvedValue();

      await createEngine().reviewMedia(
        createHASS(),
        await createFrigateCamera(),
        review,
        true,
      );

      expect(review.isReviewed()).toBe(true);
    });

    it('should do nothing for non-frigate review media', async () => {
      const media = new ViewMedia(ViewMediaType.Review, { cameraID: 'camera-1' });

      await createEngine().reviewMedia(
        createHASS(),
        await createFrigateCamera(),
        media,
        true,
      );

      expect(setReviewsReviewed).not.toHaveBeenCalled();
    });
  });

  const cursor: SortKey = {
    startTime: new Date('2023-01-01T10:00:00.400Z'),
    isFolder: false,
    id: 'cursor',
  };
  const undatedCursor: SortKey = { ...cursor, startTime: null };

  const cursorSecond = Math.floor(Date.parse('2023-01-01T10:00:00Z') / 1000);

  describe('getEvents', () => {
    it('should return null for unsupported filters', async () => {
      const results = (
        await createEngine().getEvents(createHASS(), createFrigateStore([]), {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          reviewed: true,
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should fetch events successfully', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({ camera: 'camera-1' });
      vi.mocked(getEvents).mockResolvedValue([event]);

      const results = (
        await createEngine().getEvents(createHASS(), store, {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      expect(results.size).toBe(1);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateEventQueryResults(queryResult));
      expect(queryResult.events).toEqual([event]);
      expect(queryResult.cached).toBe(false);
    });

    it('should only fetch events for the queryable cameras', async () => {
      const queryableConfig = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });

      // No client_id.
      const unqueryableConfig = createCameraConfig({
        frigate: { camera_name: 'camera-2' },
      });

      const store = createFrigateStore([
        { cameraID: 'camera-1', config: queryableConfig },
        { cameraID: 'camera-2', config: unqueryableConfig },
      ]);
      vi.mocked(getEvents).mockResolvedValue([]);

      await createEngine().getEvents(createHASS(), store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1', 'camera-2']),
      });

      expect(getEvents).toHaveBeenCalledTimes(1);
      expect(getEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ instance_id: 'client-1', cameras: ['camera-1'] }),
      );
    });

    it('should ask Frigate for the default number of events without a limit', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      vi.mocked(getEvents).mockResolvedValue([]);

      await createEngine().getEvents(createHASS(), store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      expect(vi.mocked(getEvents).mock.calls[0][1]?.limit).toBe(QUERY_LIMIT_DEFAULT);
    });

    it('should pass query parameters to native query', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const start = new Date('2023-01-01T00:00:00Z');
      const end = new Date('2023-01-02T00:00:00Z');
      vi.mocked(getEvents).mockResolvedValue([]);

      await createEngine().getEvents(hass, store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        what: new Set(['person']),
        where: new Set(['front_yard']),
        tags: new Set(['john']),
        start,
        end,
        limit: 5,
        hasClip: true,
        hasSnapshot: true,
        favorite: true,
      });

      expect(getEvents).toHaveBeenCalledWith(hass, {
        instance_id: 'client-1',
        cameras: ['camera-1'],
        labels: ['person'],
        zones: ['front_yard'],
        sub_labels: ['john'],

        // Frigate leaves out media at either bound, so the engine widens each
        // whole-second bound by a second.
        after: Math.floor(start.getTime() / 1000) - 1,
        before: Math.floor(end.getTime() / 1000) + 1,
        limit: 5,
        has_clip: true,
        has_snapshot: true,
        favorites: true,
      });
    });

    it.each([
      ['newest' as const, undefined, undefined],
      ['oldest' as const, 'oldest-first' as const, 'date_asc'],
    ])('should ask Frigate for the %s events', async (_name, order, sort) => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      vi.mocked(getEvents).mockResolvedValue([]);

      await createEngine().getEvents(hass, store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        limit: 5,
        order,
      });

      expect(vi.mocked(getEvents).mock.calls[0][1]?.sort).toBe(sort);
    });

    it.each([
      ['newest-first' as const, { before: cursorSecond + 1 }],
      ['oldest-first' as const, { after: cursorSecond }],
    ])(
      "should ask Frigate for the events from the cursor's second onward, %s",
      async (order, bound) => {
        const hass = createHASS();
        const config = createCameraConfig({
          frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        });
        const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
        vi.mocked(getEvents).mockResolvedValue([]);

        await createEngine().getEvents(hass, store, {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          limit: 5,
          order,
          cursor,
        });

        expect(getEvents).toHaveBeenCalledWith(hass, expect.objectContaining(bound));
      },
    );

    it('should not ask Frigate for events older than a cursor without a start time', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      expect(
        (
          await createEngine().getEvents(createHASS(), store, {
            type: QueryType.Event,
            source: QuerySource.Camera,
            cameraIDs: new Set(['camera-1']),
            limit: 5,
            order: 'newest-first',
            cursor: undatedCursor,
          })
        ).results,
      ).toBeNull();
      expect(getEvents).not.toHaveBeenCalled();
    });

    describe('after a cursor', () => {
      const createEvent = (id: string, secondsAfterCursorSecond: number) =>
        createFrigateEvent({
          id,
          camera: 'camera-1',
          start_time: cursorSecond + secondsAfterCursorSecond,
        });

      // The cursor starts 0.4 seconds into its second.
      const cursorEvent = createEvent('cursor', 0.4);
      const sameSecondOlder = createEvent('same-second-older', 0.2);
      const sameSecondNewer = createEvent('same-second-newer', 0.7);
      const older = createEvent('older', -60);
      const newer = createEvent('newer', 60);

      const getResultAfterCursor = async (
        query: Partial<Limited<EventQuery>>,
      ): Promise<FrigateEventQueryResults> => {
        const config = createCameraConfig({
          frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        });
        const results = (
          await createEngine().getEvents(
            createHASS(),
            createFrigateStore([{ cameraID: 'camera-1', config }]),
            {
              type: QueryType.Event,
              source: QuerySource.Camera,
              cameraIDs: new Set(['camera-1']),
              cursor,
              ...query,
            },
          )
        ).results;
        const queryResult = results ? [...results.values()][0] : null;
        assert(
          queryResult &&
            FrigateQueryResultsClassifier.isFrigateEventQueryResults(queryResult),
        );
        return queryResult;
      };

      const getRequestedLimits = (): (number | undefined)[] =>
        vi.mocked(getEvents).mock.calls.map(([, query]) => query?.limit);

      it.each([
        [
          'newest-first by default',
          undefined,
          [sameSecondNewer, cursorEvent, sameSecondOlder, older],
          [sameSecondOlder, older],
        ],
        [
          'oldest-first',
          'oldest-first' as const,
          [sameSecondOlder, cursorEvent, sameSecondNewer, newer],
          [sameSecondNewer, newer],
        ],
      ])(
        'should return only the events after the cursor, %s',
        async (_name, order, events, expected) => {
          vi.mocked(getEvents).mockResolvedValue(events);

          const result = await getResultAfterCursor({ limit: 5, order });

          expect(result.events).toEqual(expected);
        },
      );

      it('should ask Frigate for 20 more events than the limit', async () => {
        vi.mocked(getEvents).mockResolvedValue([]);

        await getResultAfterCursor({ limit: 2 });
        expect(getRequestedLimits()).toEqual([22]);
      });

      it('should ask Frigate for 20 more events than the default limit without a limit', async () => {
        vi.mocked(getEvents).mockResolvedValue([]);

        await getResultAfterCursor({});
        expect(getRequestedLimits()).toEqual([QUERY_LIMIT_DEFAULT + 20]);
      });
    });

    it('should use cache when available', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({ camera: 'camera-1' });

      vi.mocked(getEvents).mockResolvedValue([event]);

      // First call populates cache.
      await engine.getEvents(hass, store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      // Second call should use cache.
      const results = (
        await engine.getEvents(hass, store, {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      expect(getEvents).toHaveBeenCalledTimes(1);
      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateEventQueryResults(queryResult));
      expect(queryResult.cached).toBe(true);
    });

    it('should skip cache when allowCached is false', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEvents).mockResolvedValue([]);

      await engine.getEvents(hass, store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      await engine.getEvents(
        hass,
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        { allowCached: false },
      );

      expect(getEvents).toHaveBeenCalledTimes(2);
    });

    it('should return null when no cameras map to instances', async () => {
      // Birdseye cameras are excluded from queries.
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const results = (
        await createEngine().getEvents(createHASS(), store, {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should group cameras by instance', async () => {
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', client_id: 'instance-1' },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', client_id: 'instance-1' },
      });
      const config3 = createCameraConfig({
        frigate: { camera_name: 'cam3', client_id: 'instance-2' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
        { cameraID: 'camera-3', config: config3 },
      ]);

      vi.mocked(getEvents).mockResolvedValue([]);

      await createEngine().getEvents(createHASS(), store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1', 'camera-2', 'camera-3']),
      });

      // Two calls: one per Frigate instance.
      expect(getEvents).toHaveBeenCalledTimes(2);
    });

    it('should serve each instance its own cached events', async () => {
      const engine = createEngine();
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', client_id: 'instance-1' },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', client_id: 'instance-2' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);
      const query = {
        type: QueryType.Event as const,
        source: QuerySource.Camera as const,
        cameraIDs: new Set(['camera-1', 'camera-2']),
      };

      vi.mocked(getEvents).mockImplementation(async (_hass, nativeQuery) => {
        assert(nativeQuery);
        return [createFrigateEvent({ id: `${nativeQuery.instance_id}-event` })];
      });

      await engine.getEvents(createHASS(), store, query);
      const cached = (await engine.getEvents(createHASS(), store, query)).results;

      // One call per instance on the first query, none on the second.
      expect(getEvents).toHaveBeenCalledTimes(2);

      assert(cached);
      expect([...cached.values()]).toEqual([
        expect.objectContaining({
          instanceID: 'instance-1',
          cached: true,
          events: [createFrigateEvent({ id: 'instance-1-event' })],
        }),
        expect.objectContaining({
          instanceID: 'instance-2',
          cached: true,
          events: [createFrigateEvent({ id: 'instance-2-event' })],
        }),
      ]);
    });

    it('should not query a camera without a Frigate camera name', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: '', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEvents).mockResolvedValue([]);

      const results = (
        await createEngine().getEvents(hass, store, {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      expect(results).toBeNull();
      expect(getEvents).not.toHaveBeenCalled();
    });

    it('should cache events fetched when allowCached is false', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEvents).mockResolvedValue([]);

      await engine.getEvents(
        hass,
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        { allowCached: false },
      );

      await engine.getEvents(hass, store, {
        type: QueryType.Event,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      expect(getEvents).toHaveBeenCalledTimes(1);
    });
  });

  describe('getReviews', () => {
    it('should return null for unsupported filters', async () => {
      const results = (
        await createEngine().getReviews(createHASS(), createFrigateStore([]), {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          favorite: true,
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should fan out requests for multiple severities', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const reviewHigh = createFrigateReview({ id: 'review-high' });
      const reviewMedium = createFrigateReview({ id: 'review-medium' });

      vi.mocked(getReviews)
        .mockResolvedValueOnce([reviewHigh])
        .mockResolvedValueOnce([reviewMedium]);

      const resultsMap = (
        await createEngine().getReviews(hass, store, {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          severity: new Set<Severity>(['high', 'medium']),
        })
      ).results;

      expect(getReviews).toHaveBeenCalledTimes(2);
      expect(getReviews).toHaveBeenCalledWith(
        hass,
        expect.objectContaining({ severity: 'alert' }),
      );
      expect(getReviews).toHaveBeenCalledWith(
        hass,
        expect.objectContaining({ severity: 'detection' }),
      );

      assert(resultsMap);
      const result = [...resultsMap.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateReviewQueryResults(result));
      expect(result.reviews).toHaveLength(2);
    });

    it('should handle single severity', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getReviews).mockResolvedValue([]);

      await createEngine().getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        severity: new Set<Severity>(['high']),
      });

      expect(getReviews).toHaveBeenCalledTimes(1);
      expect(getReviews).toHaveBeenCalledWith(
        hass,
        expect.objectContaining({ severity: 'alert' }),
      );
    });

    it.each([
      ['newest' as const, undefined, undefined, 5],
      ['oldest' as const, 'oldest-first' as const, 'date_asc', QUERY_LIMIT_DEFAULT],
    ])('should ask Frigate for the %s reviews', async (_name, order, sort, limit) => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      vi.mocked(getReviews).mockResolvedValue([]);

      await createEngine().getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        limit: 5,
        order,
      });

      const nativeQuery = vi.mocked(getReviews).mock.calls[0][1];
      expect(nativeQuery.sort).toBe(sort);
      expect(nativeQuery.limit).toBe(limit);
    });

    it.each([
      ['with a cursor', cursor, ['plus-1', 'plus-2']],
      ['without a cursor', undefined, ['before-cursor', 'plus-1']],
    ])(
      'should return the oldest reviews of an oldest-first query %s when Frigate returns the newest first',
      async (_name, queryCursor, expectedIDs) => {
        const createReview = (id: string, secondsAfterCursorSecond: number) =>
          createFrigateReview({
            id,
            camera: 'camera-1',
            start_time: cursorSecond + secondsAfterCursorSecond,
          });
        const config = createCameraConfig({
          frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        });
        vi.mocked(getReviews).mockResolvedValue([
          createReview('plus-3', 3),
          createReview('plus-2', 2),
          createReview('plus-1', 1),
          createReview('before-cursor', 0.1),
        ]);

        const results = (
          await createEngine().getReviews(
            createHASS(),
            createFrigateStore([{ cameraID: 'camera-1', config }]),
            {
              type: QueryType.Review,
              source: QuerySource.Camera,
              cameraIDs: new Set(['camera-1']),
              limit: 2,
              order: 'oldest-first',
              cursor: queryCursor,
            },
          )
        ).results;

        assert(results);
        const queryResult = [...results.values()][0];
        assert(FrigateQueryResultsClassifier.isFrigateReviewQueryResults(queryResult));
        expect(queryResult.reviews.map((review) => review.id)).toEqual(expectedIDs);
      },
    );

    it('should ignore low severity', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getReviews).mockResolvedValue([]);

      await createEngine().getReviews(createHASS(), store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        severity: new Set<Severity>(['low']),
      });

      expect(getReviews).not.toHaveBeenCalled();
    });

    it('should query all valid severities when severity is undefined', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getReviews).mockResolvedValue([]);

      await createEngine().getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        severity: undefined,
      });

      expect(getReviews).toHaveBeenCalledTimes(1);
      expect(getReviews).toHaveBeenCalledWith(
        hass,
        expect.objectContaining({ severity: undefined }),
      );
    });

    it('should use cache when available', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getReviews).mockResolvedValue([]);

      await engine.getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      await engine.getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      expect(getReviews).toHaveBeenCalledTimes(1);
    });

    it('should serve each instance its own cached reviews', async () => {
      const engine = createEngine();
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', client_id: 'instance-1' },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', client_id: 'instance-2' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);
      const query = {
        type: QueryType.Review as const,
        source: QuerySource.Camera as const,
        cameraIDs: new Set(['camera-1', 'camera-2']),
      };

      vi.mocked(getReviews).mockImplementation(async (_hass, nativeQuery) => [
        createFrigateReview({ id: `${nativeQuery.instance_id}-review` }),
      ]);

      await engine.getReviews(createHASS(), store, query);
      const cached = (await engine.getReviews(createHASS(), store, query)).results;

      // One call per instance on the first query, none on the second.
      expect(getReviews).toHaveBeenCalledTimes(2);

      assert(cached);
      expect([...cached.values()]).toEqual([
        expect.objectContaining({
          instanceID: 'instance-1',
          cached: true,
          reviews: [createFrigateReview({ id: 'instance-1-review' })],
        }),
        expect.objectContaining({
          instanceID: 'instance-2',
          cached: true,
          reviews: [createFrigateReview({ id: 'instance-2-review' })],
        }),
      ]);
    });

    it('should pass query parameters to review request', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const start = new Date('2023-01-01T00:00:00Z');
      const end = new Date('2023-01-02T00:00:00Z');

      vi.mocked(getReviews).mockResolvedValue([]);

      await createEngine().getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
        what: new Set(['person']),
        where: new Set(['zone1']),
        start,
        end,
        limit: 5,
        reviewed: false,
        severity: new Set<Severity>(['high']),
      });

      expect(getReviews).toHaveBeenCalledWith(hass, {
        instance_id: 'client-1',
        cameras: ['camera-1'],
        labels: ['person'],
        zones: ['zone1'],

        // Frigate leaves out media at either bound, so the engine widens each
        // whole-second bound by a second.
        after: Math.floor(start.getTime() / 1000) - 1,
        before: Math.floor(end.getTime() / 1000) + 1,
        limit: 5,
        severity: 'alert',
        reviewed: false,
      });
    });

    it.each([
      ['no start', undefined],
      ['a start at the epoch', new Date(0)],
    ])(
      'should request reviews from the earliest nonzero time with %s',
      async (_name: string, start?: Date) => {
        const hass = createHASS();
        const config = createCameraConfig({
          frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        });
        const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

        vi.mocked(getReviews).mockResolvedValue([]);

        await createEngine().getReviews(hass, store, {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          start,
        });

        expect(getReviews).toHaveBeenCalledWith(
          hass,
          expect.objectContaining({ after: 1 }),
        );
      },
    );

    it.each([
      ['newest-first' as const, { before: cursorSecond + 1 }],
      ['oldest-first' as const, { after: cursorSecond }],
    ])(
      "should ask Frigate for the reviews from the cursor's second onward, %s",
      async (order, bound) => {
        const hass = createHASS();
        const config = createCameraConfig({
          frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        });
        const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
        vi.mocked(getReviews).mockResolvedValue([]);

        await createEngine().getReviews(hass, store, {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          limit: 5,
          order,
          cursor,
        });

        expect(getReviews).toHaveBeenCalledWith(hass, expect.objectContaining(bound));
      },
    );

    it('should not ask Frigate for reviews older than a cursor without a start time', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      expect(
        (
          await createEngine().getReviews(createHASS(), store, {
            type: QueryType.Review,
            source: QuerySource.Camera,
            cameraIDs: new Set(['camera-1']),
            limit: 5,
            order: 'newest-first',
            cursor: undatedCursor,
          })
        ).results,
      ).toBeNull();
      expect(getReviews).not.toHaveBeenCalled();
    });

    it('should fetch 20 more reviews than the limit, and return only those after the cursor', async () => {
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const cursorReview = createFrigateReview({
        id: 'cursor',
        camera: 'camera-1',
        start_time: cursorSecond + 0.4,
      });
      const olderReview = createFrigateReview({
        id: 'older',
        camera: 'camera-1',
        start_time: cursorSecond - 60,
      });
      vi.mocked(getReviews).mockResolvedValue([cursorReview, olderReview]);

      const results = (
        await createEngine().getReviews(hass, store, {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          limit: 5,
          order: 'newest-first',
          cursor,
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateReviewQueryResults(queryResult));
      expect(queryResult.reviews).toEqual([olderReview]);
      expect(getReviews).toHaveBeenCalledWith(
        hass,
        expect.objectContaining({ limit: 25 }),
      );
    });

    it.each([
      // Offsets are seconds from the cursor's second: the cursor starts at 0.4.
      ['newest-first' as const, [0.7, 0.9], -30, -60],
      ['oldest-first' as const, [0.1, 0.2], 30, 60],
    ])(
      'should return the reviews of every severity that are after the cursor, %s',
      async (order, notAfterCursor, nearer, further) => {
        const createReview = (id: string, secondsAfterCursorSecond: number) =>
          createFrigateReview({
            id,
            camera: 'camera-1',
            start_time: cursorSecond + secondsAfterCursorSecond,
          });
        const config = createCameraConfig({
          frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        });
        const nearerReview = createReview('nearer', nearer);
        const furtherReview = createReview('further', further);

        // Each response holds a single review after the cursor.
        vi.mocked(getReviews).mockImplementation(async (_hass, query) => [
          ...notAfterCursor.map((offset) =>
            createReview(`${query?.severity}-${offset}`, offset),
          ),
          query?.severity === 'alert' ? furtherReview : nearerReview,
        ]);

        const results = (
          await createEngine().getReviews(
            createHASS(),
            createFrigateStore([{ cameraID: 'camera-1', config }]),
            {
              type: QueryType.Review,
              source: QuerySource.Camera,
              cameraIDs: new Set(['camera-1']),
              severity: new Set<Severity>(['high', 'medium']),
              limit: 2,
              order,
              cursor,
            },
          )
        ).results;

        assert(results);
        const queryResult = [...results.values()][0];
        assert(FrigateQueryResultsClassifier.isFrigateReviewQueryResults(queryResult));
        expect(queryResult.reviews).toEqual([furtherReview, nearerReview]);
      },
    );

    it('should return null when no cameras map to instances', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const results = (
        await createEngine().getReviews(createHASS(), store, {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should cache reviews fetched when allowCached is false', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getReviews).mockResolvedValue([]);

      await engine.getReviews(
        hass,
        store,
        {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        { allowCached: false },
      );

      await engine.getReviews(hass, store, {
        type: QueryType.Review,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      expect(getReviews).toHaveBeenCalledTimes(1);
    });
  });

  describe('getRecordings', () => {
    it('should return null for unsupported filters', async () => {
      const results = (
        await createEngine().getRecordings(createHASS(), createFrigateStore([]), {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          what: new Set(['person']),
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should fetch recordings successfully', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 5,
          hours: [{ hour: 20, duration: 3600, events: 5 }],
        },
      ]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      expect(results.size).toBe(1);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));
      expect(queryResult.recordings).toHaveLength(1);
      expect(queryResult.recordings[0].events).toBe(5);
    });

    it('should resolve recording hours in the Home Assistant timezone', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const getFirstRecording = async (timeZone: string): Promise<FrigateRecording> => {
        const hass = createHASS();
        hass.config.time_zone = timeZone;

        vi.mocked(getRecordingsSummary).mockResolvedValue([
          {
            day: '2026-03-14',
            events: 5,
            hours: [{ hour: 20, duration: 3600, events: 5 }],
          },
        ]);

        const results = (
          await createEngine().getRecordings(hass, store, {
            type: QueryType.Recording,
            source: QuerySource.Camera,
            cameraIDs: new Set(['camera-1']),
          })
        ).results;

        assert(results);
        const queryResult = [...results.values()][0];
        assert(
          FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult),
        );
        return queryResult.recordings[0];
      };

      // The same summary hour resolves to a different instant per timezone.
      expect(await getFirstRecording('America/Chicago')).toEqual(
        expect.objectContaining({
          startTime: new Date('2026-03-15T01:00:00.000Z'),
          endTime: new Date('2026-03-15T01:59:59.999Z'),
        }),
      );
      expect(await getFirstRecording('America/New_York')).toEqual(
        expect.objectContaining({
          startTime: new Date('2026-03-15T00:00:00.000Z'),
          endTime: new Date('2026-03-15T00:59:59.999Z'),
        }),
      );

      // Frigate buckets its summary with a separate minute offset, so hours in
      // a timezone offset by 30 minutes start on the half hour.
      expect(await getFirstRecording('Asia/Kolkata')).toEqual(
        expect.objectContaining({
          startTime: new Date('2026-03-14T14:30:00.000Z'),
          endTime: new Date('2026-03-14T15:29:59.999Z'),
        }),
      );
    });

    it('should filter recordings by date range', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 10,
          hours: [
            { hour: 10, duration: 3600, events: 3 },
            { hour: 14, duration: 3600, events: 4 },
            { hour: 20, duration: 3600, events: 3 },
          ],
        },
      ]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          start: new Date(2026, 2, 14, 12, 0, 0),
          end: new Date(2026, 2, 14, 18, 0, 0),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));

      // Only the hour 14 recording falls within 12:00-18:00.
      expect(queryResult.recordings).toHaveLength(1);
      expect(queryResult.recordings[0].events).toBe(4);
    });

    it('should include recordings that only overlap the query range', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const hass = createHASS();
      hass.config.time_zone = 'Asia/Kolkata';

      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 5,
          hours: [{ hour: 20, duration: 3600, events: 5 }],
        },
      ]);

      // The recording spans 14:30 to 15:30, so a query for the whole 14:00 hour
      // contains neither its start nor its end.
      const results = (
        await createEngine().getRecordings(hass, store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          start: new Date('2026-03-14T14:00:00.000Z'),
          end: new Date('2026-03-14T14:59:59.999Z'),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));
      expect(queryResult.recordings).toHaveLength(1);
    });

    it.each([
      ['newest' as const, undefined, [14, 20]],
      ['oldest' as const, 'oldest-first' as const, [10, 14]],
    ])('should keep the %s recordings within the limit', async (_name, order, hours) => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 6,
          hours: [
            { hour: 10, duration: 3600, events: 2 },
            { hour: 14, duration: 3600, events: 2 },
            { hour: 20, duration: 3600, events: 2 },
          ],
        },
      ]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          limit: 2,
          order,
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));
      expect(
        queryResult.recordings
          .map((recording) => recording.startTime.getHours())
          .sort((a, b) => a - b),
      ).toEqual(hours);
    });

    it.each([
      ['newest-first' as const, [10, 14]],
      ['oldest-first' as const, [20]],
    ])('should keep only the recordings after the cursor, %s', async (order, hours) => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 6,
          hours: [
            { hour: 10, duration: 3600, events: 2 },
            { hour: 14, duration: 3600, events: 2 },
            { hour: 20, duration: 3600, events: 2 },
          ],
        },
      ]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          order,
          cursor: { ...cursor, startTime: new Date(2026, 2, 14, 14, 30, 0) },
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));
      expect(
        queryResult.recordings
          .map((recording) => recording.startTime.getHours())
          .sort((a, b) => a - b),
      ).toEqual(hours);
    });

    it('should return no recordings older than a cursor without a start time', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 2,
          hours: [{ hour: 10, duration: 3600, events: 2 }],
        },
      ]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          cursor: undatedCursor,
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));
      expect(queryResult.recordings).toEqual([]);
    });

    it('should use cache when available', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      await engine.getRecordings(hass, store, {
        type: QueryType.Recording,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      await engine.getRecordings(hass, store, {
        type: QueryType.Recording,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      expect(getRecordingsSummary).toHaveBeenCalledTimes(1);
    });

    it('should skip birdseye cameras', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      expect(results).toBeNull();
      expect(getRecordingsSummary).not.toHaveBeenCalled();
    });

    it('should skip cameras without camera_name', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: '' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should handle null recording summary', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue(
        null as unknown as Awaited<ReturnType<typeof getRecordingsSummary>>,
      );

      const results = (
        await createEngine().getRecordings(createHASS(), store, {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(FrigateQueryResultsClassifier.isFrigateRecordingQueryResults(queryResult));
      expect(queryResult.recordings).toHaveLength(0);
    });

    it('should cache recordings fetched when allowCached is false', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      await engine.getRecordings(
        hass,
        store,
        {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        { allowCached: false },
      );

      await engine.getRecordings(hass, store, {
        type: QueryType.Recording,
        source: QuerySource.Camera,
        cameraIDs: new Set(['camera-1']),
      });

      expect(getRecordingsSummary).toHaveBeenCalledTimes(1);
    });
  });

  describe('getRecordingSegments', () => {
    it('should fetch segments successfully', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const segments = [{ start_time: 100, end_time: 200, id: 'seg-1' }];
      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      const start = new Date('2026-03-14T20:00:00Z');
      const end = new Date('2026-03-14T21:00:00Z');

      const results = (
        await createEngine().getRecordingSegments(createHASS(), store, {
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(['camera-1']),
          start,
          end,
        })
      ).results;

      assert(results);
      expect(results.size).toBe(1);
      const queryResult = [...results.values()][0];
      assert(
        FrigateQueryResultsClassifier.isFrigateRecordingSegmentsResults(queryResult),
      );
      expect(queryResult.segments).toEqual(segments);
      expect(queryResult.cached).toBe(false);
    });

    it('should use segment cache when available', async () => {
      const cache = new RecordingSegmentsCache();
      const engine = createEngine({ cache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const start = new Date('2026-03-14T20:00:00Z');
      const end = new Date('2026-03-14T21:00:00Z');
      const segments = [{ start_time: 100, end_time: 200, id: 'seg-1' }];

      cache.add('camera-1', { start, end }, segments);

      const results = (
        await engine.getRecordingSegments(hass, store, {
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(['camera-1']),
          start,
          end,
        })
      ).results;

      expect(getRecordingSegments).not.toHaveBeenCalled();
      assert(results);
      const queryResult = [...results.values()][0];
      assert(
        FrigateQueryResultsClassifier.isFrigateRecordingSegmentsResults(queryResult),
      );
      expect(queryResult.cached).toBe(true);
    });

    it('should skip birdseye cameras', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const results = (
        await createEngine().getRecordingSegments(createHASS(), store, {
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(['camera-1']),
          start: new Date(),
          end: new Date(),
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should skip cameras without camera_name', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: '' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const results = (
        await createEngine().getRecordingSegments(createHASS(), store, {
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(['camera-1']),
          start: new Date(),
          end: new Date(),
        })
      ).results;

      expect(results).toBeNull();
    });

    it('should skip segment cache when allowCached is false', async () => {
      const cache = new RecordingSegmentsCache();
      const engine = createEngine({ cache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const start = new Date('2026-03-14T20:00:00Z');
      const end = new Date('2026-03-14T21:00:00Z');
      const segments = [{ start_time: 100, end_time: 200, id: 'seg-1' }];

      cache.add('camera-1', { start, end }, segments);

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      await engine.getRecordingSegments(
        hass,
        store,
        {
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(['camera-1']),
          start,
          end,
        },
        { allowCached: false },
      );

      expect(getRecordingSegments).toHaveBeenCalled();
    });

    it('should cache segments fetched when allowCached is false', async () => {
      const cache = new RecordingSegmentsCache();
      const engine = createEngine({ cache });
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const start = new Date('2026-03-14T20:00:00Z');
      const end = new Date('2026-03-14T21:00:00Z');

      vi.mocked(getRecordingSegments).mockResolvedValue([
        { start_time: 100, end_time: 200, id: 'seg-1' },
      ]);

      await engine.getRecordingSegments(
        createHASS(),
        store,
        {
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(['camera-1']),
          start,
          end,
        },
        { allowCached: false },
      );

      expect(cache.hasCoverage('camera-1', { start, end })).toBe(true);
    });
  });

  describe('generateMediaFromEvents', () => {
    it('should return null for non-frigate results', () => {
      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        createFrigateStore([]),
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Generic,
        },
      );

      expect(result).toBeNull();
    });

    it('should generate clip media from events', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
        has_snapshot: false,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0]).toBeInstanceOf(FrigateEventViewMedia);
      expect(result[0].getMediaType()).toBe(ViewMediaType.Clip);
    });

    it('should generate snapshot media when only snapshot available', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: false,
        has_snapshot: true,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0].getMediaType()).toBe(ViewMediaType.Snapshot);
    });

    it('should respect hasSnapshot query filter', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
        has_snapshot: true,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          hasSnapshot: true,
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0].getMediaType()).toBe(ViewMediaType.Snapshot);
    });

    it('should respect hasClip query filter', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
        has_snapshot: true,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          hasClip: true,
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0].getMediaType()).toBe(ViewMediaType.Clip);
    });

    it('should skip events without matching media type', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: false,
        has_snapshot: false,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      expect(result).toEqual([]);
    });

    it('should skip events with hasSnapshot but no snapshot', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
        has_snapshot: false,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
          hasSnapshot: true,
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      expect(result).toEqual([]);
    });

    it('should handle sub_labels on events', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
        sub_label: 'john, jane',
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      assert(result[0] instanceof FrigateEventViewMedia);
      expect(result[0].getTags()).toEqual(['john', 'jane']);
    });

    it('should skip events for birdseye cameras', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      expect(result).toEqual([]);
    });

    it('should match camera by instance and name for multi-camera queries', () => {
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', client_id: 'client-1' },
      });
      const config2 = createCameraConfig({
        frigate: { camera_name: 'cam2', client_id: 'client-1' },
      });
      const store = createFrigateStore([
        { cameraID: 'camera-1', config: config1 },
        { cameraID: 'camera-2', config: config2 },
      ]);
      const event = createFrigateEvent({
        camera: 'cam2',
        has_clip: true,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1', 'camera-2']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0].getCameraID()).toBe('camera-2');
    });

    it('should skip events with no matching camera', () => {
      const config1 = createCameraConfig({
        frigate: { camera_name: 'cam1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config: config1 }]);
      const event = createFrigateEvent({
        camera: 'unknown-cam',
        has_clip: true,
      });

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1', 'camera-2']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      expect(result).toEqual([]);
    });

    it('should skip events when factory returns null', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const event = createFrigateEvent({
        camera: 'camera-1',
        has_clip: true,
      });

      vi.spyOn(FrigateViewMediaFactory, 'createEventViewMedia').mockReturnValue(null);

      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        store,
        {
          type: QueryType.Event,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Event,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          events: [event],
        } as FrigateEventQueryResults,
      );

      expect(result).toEqual([]);
    });
  });

  describe('generateMediaFromRecordings', () => {
    it('should return null for non-frigate results', () => {
      const result = createEngine().generateMediaFromRecordings(
        createHASS(),
        createFrigateStore([]),
        {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Recording,
          engine: Engine.Generic,
        },
      );

      expect(result).toBeNull();
    });

    it('should generate media from recordings', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        camera_entity: 'camera.office',
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const recording = createFrigateRecording({
        cameraID: 'camera-1',
      });

      const result = createEngine().generateMediaFromRecordings(
        createHASS(),
        store,
        {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Recording,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          recordings: [recording],
        } as FrigateRecordingQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0]).toBeInstanceOf(FrigateRecordingViewMedia);
    });

    it('should generate recording content IDs in the Home Assistant timezone', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
        camera_entity: 'camera.office',
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const recording = createFrigateRecording({
        cameraID: 'camera-1',
        startTime: new Date('2026-08-30T19:19:00Z'),
      });

      const getContentID = (timeZone: string): string | null => {
        const hass = createHASS();
        hass.config.time_zone = timeZone;

        const result = createEngine().generateMediaFromRecordings(
          hass,
          store,
          {
            type: QueryType.Recording,
            source: QuerySource.Camera,
            cameraIDs: new Set(['camera-1']),
          },
          {
            type: QueryResultsType.Recording,
            engine: Engine.Frigate,
            instanceID: 'client-1',
            recordings: [recording],
          } as FrigateRecordingQueryResults,
        );

        assert(result);
        return result[0].getContentID();
      };

      // 19:19 UTC is 14:19 in Chicago and 15:19 in New York.
      expect(getContentID('America/Chicago')).toBe(
        'media-source://frigate/client-1/recordings/camera-1/2026-08-30/14',
      );
      expect(getContentID('America/New_York')).toBe(
        'media-source://frigate/client-1/recordings/camera-1/2026-08-30/15',
      );
    });

    it('should skip birdseye camera recordings', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const recording = createFrigateRecording({
        cameraID: 'camera-1',
      });

      const result = createEngine().generateMediaFromRecordings(
        createHASS(),
        store,
        {
          type: QueryType.Recording,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Recording,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          recordings: [recording],
        } as FrigateRecordingQueryResults,
      );

      expect(result).toEqual([]);
    });
  });

  describe('generateMediaFromReviews', () => {
    it('should return null for non-frigate results', () => {
      const result = createEngine().generateMediaFromReviews(
        createHASS(),
        createFrigateStore([]),
        {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Review,
          engine: Engine.Generic,
        },
      );

      expect(result).toBeNull();
    });

    it('should generate media from reviews', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const review = createFrigateReview({ camera: 'camera-1' });

      const result = createEngine().generateMediaFromReviews(
        createHASS(),
        store,
        {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Review,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          reviews: [review],
        } as FrigateReviewQueryResults,
      );

      assert(result);
      expect(result).toHaveLength(1);
      expect(result[0]).toBeInstanceOf(FrigateReviewViewMedia);
    });

    it('should generate review content IDs in the Home Assistant timezone', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const review = createFrigateReview({
        camera: 'camera-1',
        start_time: new Date('2026-08-30T19:19:00Z').getTime() / 1000,
      });

      const getContentID = (timeZone: string): string | null => {
        const hass = createHASS();
        hass.config.time_zone = timeZone;

        const result = createEngine().generateMediaFromReviews(
          hass,
          store,
          {
            type: QueryType.Review,
            source: QuerySource.Camera,
            cameraIDs: new Set(['camera-1']),
          },
          {
            type: QueryResultsType.Review,
            engine: Engine.Frigate,
            instanceID: 'client-1',
            reviews: [review],
          } as FrigateReviewQueryResults,
        );

        assert(result);
        return result[0].getContentID();
      };

      // 19:19 UTC is 14:19 in Chicago and 15:19 in New York.
      expect(getContentID('America/Chicago')).toBe(
        'media-source://frigate/client-1/recordings/camera-1/2026-08-30/14',
      );
      expect(getContentID('America/New_York')).toBe(
        'media-source://frigate/client-1/recordings/camera-1/2026-08-30/15',
      );
    });

    it('should skip reviews for birdseye cameras', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const review = createFrigateReview({ camera: 'camera-1' });

      const result = createEngine().generateMediaFromReviews(
        createHASS(),
        store,
        {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1']),
        },
        {
          type: QueryResultsType.Review,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          reviews: [review],
        } as FrigateReviewQueryResults,
      );

      expect(result).toEqual([]);
    });

    it('should skip reviews with no matching camera', () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'cam1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);
      const review = createFrigateReview({ camera: 'unknown-cam' });

      const result = createEngine().generateMediaFromReviews(
        createHASS(),
        store,
        {
          type: QueryType.Review,
          source: QuerySource.Camera,
          cameraIDs: new Set(['camera-1', 'camera-2']),
        },
        {
          type: QueryResultsType.Review,
          engine: Engine.Frigate,
          instanceID: 'client-1',
          reviews: [review],
        } as FrigateReviewQueryResults,
      );

      expect(result).toEqual([]);
    });
  });

  describe('getQueryResultMaxAge', () => {
    it('should return 60 for event queries', () => {
      expect(
        createEngine().getQueryResultMaxAge({
          type: QueryType.Event,
          cameraIDs: new Set(),
        }),
      ).toBe(60);
    });

    it('should return 60 for recording queries', () => {
      expect(
        createEngine().getQueryResultMaxAge({
          type: QueryType.Recording,
          cameraIDs: new Set(),
        }),
      ).toBe(60);
    });

    it('should return 60 for review queries', () => {
      expect(
        createEngine().getQueryResultMaxAge({
          type: QueryType.Review,
          cameraIDs: new Set(),
        }),
      ).toBe(60);
    });

    it('should return null for other query types', () => {
      expect(
        createEngine().getQueryResultMaxAge({
          type: QueryType.RecordingSegments,
          cameraIDs: new Set(),
        }),
      ).toBeNull();
    });
  });

  describe('getMediaSeekTime', () => {
    it('should get seek time for review media', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00');
      const endTime = new Date('2026-03-14T20:45:00');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Review,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      const segments = [
        {
          start_time: new Date('2026-03-14T20:00:00').getTime() / 1000,
          end_time: new Date('2026-03-14T21:00:00').getTime() / 1000,
          id: 'segment-1',
        },
      ];

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        startTime,
      );

      // 15 minutes into the hour-long recording.
      expect(seekTime).toBe(15 * 60);
    });

    it('should use Home Assistant timezone hour boundaries for review media', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T18:43:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Review,
        cameraID: 'camera-1',
        startTime,
        endTime: new Date('2026-03-14T18:45:00Z'),
      });

      // The segment spans both candidate hour starts, so the seek offset is
      // decided by which hour boundary the engine picks.
      vi.mocked(getRecordingSegments).mockResolvedValue([
        {
          start_time: new Date('2026-03-14T18:00:00Z').getTime() / 1000,
          end_time: new Date('2026-03-14T19:30:00Z').getTime() / 1000,
          id: 'segment-1',
        },
      ]);

      const getSeekTime = async (timeZone: string): Promise<number | null> => {
        const hass = createHASS();
        hass.config.time_zone = timeZone;
        return await createEngine().getMediaSeekTime(hass, store, media, startTime);
      };

      // 18:43 UTC is 00:13 in Kolkata (UTC+5:30), so the hour starts at 18:30
      // UTC and the target is 13 minutes into it.
      expect(await getSeekTime('Asia/Kolkata')).toBe(13 * 60);

      // In UTC the same hour starts at 18:00, putting the target 43 minutes in.
      expect(await getSeekTime('UTC')).toBe(43 * 60);
    });

    it('should get seek time for padded Frigate review media', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00');
      const media = new FrigateReviewViewMedia(
        'camera-1',
        createFrigateReview({
          camera: 'camera-1',
          start_time: startTime.getTime() / 1000,
          end_time: new Date('2026-03-14T20:45:00').getTime() / 1000,
        }),
        'content-id',
        'thumbnail',
        new Date('2026-03-14T20:14:55'),
      );

      vi.mocked(getRecordingSegments).mockResolvedValue([
        {
          start_time: new Date('2026-03-14T20:00:00').getTime() / 1000,
          end_time: new Date('2026-03-14T21:00:00').getTime() / 1000,
          id: 'segment-1',
        },
      ]);

      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        media.getPlaybackStartTime(),
      );

      // Five seconds of context before the review starts at 15 minutes.
      expect(seekTime).toBe(15 * 60 - 5);
    });

    it("should seek a Frigate event clip from five seconds before the event's start", async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00Z');
      const media = new FrigateEventViewMedia(
        ViewMediaType.Clip,
        'camera-1',
        createFrigateEvent({
          camera: 'camera-1',
          start_time: startTime.getTime() / 1000,
          end_time: new Date('2026-03-14T20:15:10Z').getTime() / 1000,
        }),
        'content-id',
        'thumbnail',
      );

      vi.mocked(getRecordingSegments).mockResolvedValue([
        {
          start_time: new Date('2026-03-14T20:00:00Z').getTime() / 1000,
          end_time: new Date('2026-03-14T21:00:00Z').getTime() / 1000,
          id: 'segment-1',
        },
      ]);

      expect(
        await createEngine().getMediaSeekTime(createHASS(), store, media, startTime),
      ).toBe(5);
    });

    it('should get zero seek time for clip media when seeking to start', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00Z');
      const endTime = new Date('2026-03-14T20:15:10Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      const segments = [
        {
          start_time: startTime.getTime() / 1000,
          end_time: endTime.getTime() / 1000,
          id: 'segment-1',
        },
      ];

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        startTime,
      );

      expect(seekTime).toBe(0);
    });

    it('should return null when media has no start time', async () => {
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
      });

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        createFrigateStore([]),
        media,
        new Date(),
      );

      expect(result).toBeNull();
    });

    it('should return null when media has no cameraID', async () => {
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        startTime: new Date(),
      });

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        createFrigateStore([]),
        media,
        new Date(),
      );

      expect(result).toBeNull();
    });

    it('should return null when media has no end time', async () => {
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime: new Date('2026-03-14T20:15:00Z'),
      });

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        createFrigateStore([]),
        media,
        new Date('2026-03-14T20:20:00Z'),
      );

      expect(result).toBeNull();
    });

    it('should return null when target is before start', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00Z');
      const endTime = new Date('2026-03-14T20:45:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:00:00Z'),
      );

      expect(result).toBeNull();
    });

    it('should return null when target is after end', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00Z');
      const endTime = new Date('2026-03-14T20:45:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T21:00:00Z'),
      );

      expect(result).toBeNull();
    });

    it('should return null when no segments found', async () => {
      // Use birdseye so getRecordingSegments returns null.
      const config = createCameraConfig({
        frigate: { camera_name: 'birdseye', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00Z');
      const endTime = new Date('2026-03-14T20:45:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:20:00Z'),
      );

      expect(result).toBeNull();
    });

    it('should handle empty segments', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00Z');
      const endTime = new Date('2026-03-14T20:45:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      vi.mocked(getRecordingSegments).mockResolvedValue([]);

      const result = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:20:00Z'),
      );

      expect(result).toBeNull();
    });

    it('should handle multiple segments with gaps', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:00:00');
      const endTime = new Date('2026-03-14T20:30:00');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Recording,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      // Two 10-minute segments with a gap.
      const segments = [
        {
          start_time: new Date('2026-03-14T20:00:00').getTime() / 1000,
          end_time: new Date('2026-03-14T20:10:00').getTime() / 1000,
          id: 'seg-1',
        },
        {
          start_time: new Date('2026-03-14T20:20:00').getTime() / 1000,
          end_time: new Date('2026-03-14T20:30:00').getTime() / 1000,
          id: 'seg-2',
        },
      ];

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:25:00'),
      );

      // 10 min from first segment + 5 min from second segment = 15 min.
      expect(seekTime).toBe(15 * 60);
    });

    it('should use recording type for seek (hour boundaries)', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:15:00');
      const endTime = new Date('2026-03-14T20:45:00');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Recording,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      const segments = [
        {
          start_time: new Date('2026-03-14T20:00:00').getTime() / 1000,
          end_time: new Date('2026-03-14T21:00:00').getTime() / 1000,
          id: 'segment-1',
        },
      ];

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      // For recording, start is startOfHour(20:15) = 20:00, end = endOfHour = ~21:00.
      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:30:00'),
      );

      // 30 minutes from start of hour.
      expect(seekTime).toBe(30 * 60);
    });

    it('should handle segment starting after target in seek', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:00:00Z');
      const endTime = new Date('2026-03-14T20:30:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      // First segment is before target, second starts after target.
      const segments = [
        {
          start_time: new Date('2026-03-14T20:00:00Z').getTime() / 1000,
          end_time: new Date('2026-03-14T20:05:00Z').getTime() / 1000,
          id: 'seg-1',
        },
        {
          start_time: new Date('2026-03-14T20:20:00Z').getTime() / 1000,
          end_time: new Date('2026-03-14T20:30:00Z').getTime() / 1000,
          id: 'seg-2',
        },
      ];

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:10:00Z'),
      );

      // Only first 5-minute segment counts; second segment starts after target.
      expect(seekTime).toBe(5 * 60);
    });

    it('should clamp segment start to startTime in seek', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const startTime = new Date('2026-03-14T20:05:00Z');
      const endTime = new Date('2026-03-14T20:15:00Z');
      const media = new TestViewMedia({
        mediaType: ViewMediaType.Clip,
        cameraID: 'camera-1',
        startTime,
        endTime,
      });

      // Segment starts before the media start time.
      const segments = [
        {
          start_time: new Date('2026-03-14T20:00:00Z').getTime() / 1000,
          end_time: new Date('2026-03-14T20:20:00Z').getTime() / 1000,
          id: 'seg-1',
        },
      ];

      vi.mocked(getRecordingSegments).mockResolvedValue(segments);

      const seekTime = await createEngine().getMediaSeekTime(
        createHASS(),
        store,
        media,
        new Date('2026-03-14T20:10:00Z'),
      );

      // From startTime (20:05) to target (20:10) = 5 minutes.
      expect(seekTime).toBe(5 * 60);
    });
  });

  describe('getMediaMetadata', () => {
    it('should return cached results', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([
        {
          camera: 'camera-1',
          day: '2026-03-14',
          label: 'person',
          sub_label: null,
          zones: [],
        },
      ]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      await engine.getMediaMetadata(hass, store, query);
      await engine.getMediaMetadata(hass, store, query);

      expect(getEventSummary).toHaveBeenCalledTimes(1);
    });

    it('should aggregate event metadata', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([
        {
          camera: 'camera-1',
          day: '2026-03-14',
          label: 'person',
          sub_label: 'john, jane',
          zones: ['front_yard', 'driveway'],
        },
        {
          camera: 'camera-1',
          day: '2026-03-15',
          label: 'car',
          sub_label: null,
          zones: [],
        },
      ]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const results = (
        await createEngine().getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.what).toEqual(new Set(['person', 'car']));
      expect(queryResult.metadata.where).toEqual(new Set(['front_yard', 'driveway']));
      expect(queryResult.metadata.tags).toEqual(new Set(['john', 'jane']));
      expect(queryResult.metadata.days).toContain('2026-03-14');
      expect(queryResult.metadata.days).toContain('2026-03-15');
    });

    it('should omit recording days without a Frigate camera name', async () => {
      const config = createCameraConfig({ frigate: { client_id: 'client-1' } });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([]);

      const results = (
        await createEngine().getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      expect([...results.values()][0].metadata.days).toBeUndefined();
    });

    it('should include recording days in metadata', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const getDays = async (timeZone: string, hour: number): Promise<Set<string>> => {
        const hass = createHASS();
        hass.config.time_zone = timeZone;

        vi.mocked(getEventSummary).mockResolvedValue([]);
        vi.mocked(getRecordingsSummary).mockResolvedValue([
          {
            day: '2026-03-01',
            events: 3,
            hours: [{ hour, duration: 3600, events: 3 }],
          },
        ]);

        const results = (
          await createEngine().getMediaMetadata(hass, store, {
            type: QueryType.MediaMetadata,
            cameraIDs: new Set(['camera-1']),
          })
        ).results;

        assert(results);
        const days = [...results.values()][0].metadata.days;
        assert(days);
        return days;
      };

      // Hour 0 in Kolkata and hour 23 in Los Angeles both land on a different
      // UTC day, in opposite directions.
      expect(await getDays('Asia/Kolkata', 0)).toEqual(new Set(['2026-03-01']));
      expect(await getDays('America/Los_Angeles', 23)).toEqual(new Set(['2026-03-01']));
    });

    it('should skip events from non-configured cameras', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([
        {
          camera: 'other-camera',
          day: '2026-03-14',
          label: 'dog',
          sub_label: null,
          zones: [],
        },
      ]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const results = (
        await createEngine().getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.what).toBeUndefined();
    });

    it('should skip cache when allowCached is false', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      await engine.getMediaMetadata(hass, store, query);
      await engine.getMediaMetadata(hass, store, query, { allowCached: false });

      expect(getEventSummary).toHaveBeenCalledTimes(2);
    });

    it('should handle metadata with empty zones and no sub_label', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([
        {
          camera: 'camera-1',
          day: '2026-03-14',
          label: 'person',
          sub_label: null,
          zones: [],
        },
      ]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const results = (
        await createEngine().getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.what).toEqual(new Set(['person']));
      expect(queryResult.metadata.where).toBeUndefined();
      expect(queryResult.metadata.tags).toBeUndefined();
    });

    it('should handle metadata where recordings return null', async () => {
      // Camera with empty name skips recordings (no camera_name to query).
      const config = createCameraConfig({
        frigate: { camera_name: '', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([]);

      const results = (
        await createEngine().getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.days).toBeUndefined();
    });

    it('should handle event summary with empty label and day', async () => {
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([
        {
          camera: 'camera-1',
          day: '',
          label: '',
          sub_label: null,
          zones: [],
        },
      ]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const results = (
        await createEngine().getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      // Empty strings are falsy, so neither label nor day is added.
      expect(queryResult.metadata.what).toBeUndefined();
      expect(queryResult.metadata.days).toBeUndefined();
    });

    it('should re-fetch when cached result has expired', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      // First call populates cache.
      await engine.getMediaMetadata(hass, store, query);

      // Spy on requestCache.get to return null (simulating expired/null cache).
      vi.spyOn(requestCache, 'has').mockReturnValue(true);
      vi.spyOn(requestCache, 'get').mockReturnValue(null);

      const results = (await engine.getMediaMetadata(hass, store, query)).results;

      assert(results);
      // Even though cache.has returns true, cache.get returns null,
      // so it falls through to re-fetch.
      expect(getEventSummary).toHaveBeenCalledTimes(2);
    });

    it('should cache metadata fetched when allowCached is false', async () => {
      const requestCache = new CameraManagerRequestCache();
      const engine = createEngine({ requestCache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      vi.mocked(getEventSummary).mockResolvedValue([]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([]);

      await engine.getMediaMetadata(
        hass,
        store,
        {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        },
        { allowCached: false },
      );

      await engine.getMediaMetadata(hass, store, {
        type: QueryType.MediaMetadata,
        cameraIDs: new Set(['camera-1']),
      });

      expect(getEventSummary).toHaveBeenCalledTimes(1);
    });
  });

  describe('getMediaCapabilities', () => {
    it('should return canFavorite true for event media', () => {
      const media = createClipMedia();
      const capabilities = createEngine().getMediaCapabilities(media);

      expect(capabilities).toEqual({
        canFavorite: true,
        canDownload: true,
      });
    });

    it('should return canFavorite false for non-event media', () => {
      const media = createRecordingMedia();
      const capabilities = createEngine().getMediaCapabilities(media);

      expect(capabilities).toEqual({
        canFavorite: false,
        canDownload: true,
      });
    });
  });

  describe('getCameraMetadata', () => {
    it('should use camera title when set', async () => {
      const metadata = createEngine().getCameraMetadata(
        createHASS(),
        await createFrigateCamera({ title: 'My Camera' }),
      );

      expect(metadata.title).toBe('My Camera');
      expect(metadata.engineIcon).toBe('frigate');
    });

    it('should fall back to the camera name Frigate knows', async () => {
      const camera = await createFrigateCamera({
        camera_entity: undefined,
        frigate: { camera_name: 'front_door', client_id: 'frigate' },
      });
      camera.setID('camera-1');

      const metadata = createEngine().getCameraMetadata(createHASS(), camera);

      expect(metadata.title).toBe('Front Door');
    });

    it('should fall back to camera id for a non-Frigate camera', () => {
      const camera = new Camera(
        createFrigateCameraConfig({ camera_entity: undefined }),
        mock<CameraManagerEngine>(),
        { hassManager: createHASSManager() },
      );
      camera.setID('my-camera');

      const metadata = createEngine().getCameraMetadata(createHASS(), camera);

      expect(metadata.title).toBe('my-camera');
    });

    it('should fall back to camera id for a camera with an empty name', async () => {
      const camera = await createFrigateCamera({
        camera_entity: undefined,
        frigate: { camera_name: '', client_id: 'frigate' },
      });
      camera.setID('my-camera');

      const metadata = createEngine().getCameraMetadata(createHASS(), camera);

      expect(metadata.title).toBe('my-camera');
    });
  });

  describe('segment garbage collection', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('should garbage collect expired segments', async () => {
      vi.useFakeTimers();

      const cache = new RecordingSegmentsCache();
      const engine = createEngine({ cache });
      const hass = createHASS();
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const start = new Date('2026-03-14T20:00:00Z');
      const end = new Date('2026-03-14T21:00:00Z');

      // Add segments to the cache so GC has something to process.
      cache.add('camera-1', { start, end }, [
        {
          start_time: start.getTime() / 1000,
          end_time: end.getTime() / 1000,
          id: 'seg-1',
        },
      ]);

      vi.mocked(getRecordingSegments).mockResolvedValue([
        {
          start_time: start.getTime() / 1000,
          end_time: end.getTime() / 1000,
          id: 'seg-1',
        },
      ]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 1,
          hours: [{ hour: 20, duration: 3600, events: 1 }],
        },
      ]);

      // Trigger getRecordingSegments which schedules GC via
      // runWhenIdleIfSupported -> throttle.
      await engine.getRecordingSegments(hass, store, {
        type: QueryType.RecordingSegments,
        cameraIDs: new Set(['camera-1']),
        start,
        end,
      });

      // In jsdom, requestIdleCallback falls back to setTimeout(fn, 0).
      // Then the lodash throttle (leading: false, trailing: true) needs
      // the 1-hour timer to fire.
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000 + 1);

      // getRecordingsSummary is called by getRecordings, which is called
      // internally by _garbageCollectSegments. Verifying it was called
      // confirms the throttled GC callback fired.
      expect(getRecordingsSummary).toHaveBeenCalled();
    });

    it('should keep segments belonging to a Home Assistant hour', async () => {
      vi.useFakeTimers();

      const cache = new RecordingSegmentsCache();
      const engine = createEngine({ cache });
      const hass = createHASS();
      hass.config.time_zone = 'Asia/Kolkata';
      const config = createCameraConfig({
        frigate: { camera_name: 'camera-1', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      // Kolkata hour 20 runs 14:30 to 15:30, so it spans two browser hours.
      const start = new Date('2026-03-14T14:30:00Z');
      const end = new Date('2026-03-14T16:30:00Z');
      const kept = {
        start_time: new Date('2026-03-14T15:05:00Z').getTime() / 1000,
        end_time: new Date('2026-03-14T15:10:00Z').getTime() / 1000,
        id: 'kept',
      };
      const expired = {
        start_time: new Date('2026-03-14T16:00:00Z').getTime() / 1000,
        end_time: new Date('2026-03-14T16:05:00Z').getTime() / 1000,
        id: 'expired',
      };

      cache.add('camera-1', { start, end }, [kept, expired]);
      vi.mocked(getRecordingSegments).mockResolvedValue([kept, expired]);
      vi.mocked(getRecordingsSummary).mockResolvedValue([
        {
          day: '2026-03-14',
          events: 1,
          hours: [{ hour: 20, duration: 3600, events: 1 }],
        },
      ]);

      await engine.getRecordingSegments(hass, store, {
        type: QueryType.RecordingSegments,
        cameraIDs: new Set(['camera-1']),
        start,
        end,
      });
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000 + 1);

      expect(cache.get('camera-1', { start, end })).toEqual([kept]);
    });

    it('should return early when getRecordings returns null', async () => {
      vi.useFakeTimers();

      const cache = new RecordingSegmentsCache();
      const engine = createEngine({ cache });
      const hass = createHASS();
      // Camera with no camera_name so getRecordings returns null.
      const config = createCameraConfig({
        frigate: { camera_name: '', client_id: 'client-1' },
      });
      const store = createFrigateStore([{ cameraID: 'camera-1', config }]);

      const start = new Date('2026-03-14T20:00:00Z');
      const end = new Date('2026-03-14T21:00:00Z');
      cache.add('camera-1', { start, end }, [
        {
          start_time: start.getTime() / 1000,
          end_time: end.getTime() / 1000,
          id: 'seg-1',
        },
      ]);

      vi.mocked(getRecordingSegments).mockResolvedValue([
        {
          start_time: start.getTime() / 1000,
          end_time: end.getTime() / 1000,
          id: 'seg-1',
        },
      ]);

      await engine.getRecordingSegments(hass, store, {
        type: QueryType.RecordingSegments,
        cameraIDs: new Set(['camera-1']),
        start,
        end,
      });

      await vi.advanceTimersByTimeAsync(60 * 60 * 1000 + 1);

      // GC returned early because getRecordings returned null
      // (no camera_name). Segments remain in cache.
      expect(cache.getSize('camera-1')).toBe(1);
    });
  });

  describe('when a request fails', () => {
    const error = new Error('request failed');
    const start = new Date('2026-03-14T20:00:00Z');
    const end = new Date('2026-03-14T21:00:00Z');
    const cameraIDs = new Set(['office', 'garden', 'cabin']);

    // Two cameras on the Frigate instance `home`, and one on the instance `away`.
    const createStore = (): CameraManagerStore =>
      createFrigateStore(
        [
          { cameraID: 'office', client_id: 'home' },
          { cameraID: 'garden', client_id: 'home' },
          { cameraID: 'cabin', client_id: 'away' },
        ].map(({ cameraID, client_id }) => ({
          cameraID,
          config: createCameraConfig({ frigate: { camera_name: cameraID, client_id } }),
        })),
      );

    const createFailure = (...ids: string[]): QueryFailure => ({
      error,
      source: QuerySource.Camera,
      ids: new Set(ids),
    });

    it('should return the events of the other Frigate instances', async () => {
      vi.mocked(getEvents).mockImplementation(async (_hass, query) => {
        if (query?.instance_id === 'home') {
          throw error;
        }
        return [createFrigateEvent({ camera: 'cabin' })];
      });

      const { results, failures } = await createEngine().getEvents(
        createHASS(),
        createStore(),
        { type: QueryType.Event, source: QuerySource.Camera, cameraIDs },
      );

      expect([...(results?.keys() ?? [])].map((query) => query.cameraIDs)).toEqual([
        new Set(['cabin']),
      ]);
      expect(failures).toEqual([createFailure('office', 'garden')]);
    });

    it('should return the reviews of the other Frigate instances', async () => {
      vi.mocked(getReviews).mockImplementation(async (_hass, query) => {
        if (query.instance_id === 'home') {
          throw error;
        }
        return [createFrigateReview({ camera: 'cabin' })];
      });

      const { results, failures } = await createEngine().getReviews(
        createHASS(),
        createStore(),
        { type: QueryType.Review, source: QuerySource.Camera, cameraIDs },
      );

      expect([...(results?.keys() ?? [])].map((query) => query.cameraIDs)).toEqual([
        new Set(['cabin']),
      ]);
      expect(failures).toEqual([createFailure('office', 'garden')]);
    });

    it('should return the recordings of the other cameras', async () => {
      vi.mocked(getRecordingsSummary).mockImplementation(async (_hass, identity) => {
        if (identity.cameraName === 'garden') {
          throw error;
        }
        return [];
      });

      const { results, failures } = await createEngine().getRecordings(
        createHASS(),
        createStore(),
        { type: QueryType.Recording, source: QuerySource.Camera, cameraIDs },
      );

      expect([...(results?.keys() ?? [])].map((query) => query.cameraIDs)).toEqual([
        new Set(['office']),
        new Set(['cabin']),
      ]);
      expect(failures).toEqual([createFailure('garden')]);
    });

    it('should return the recording segments of the other cameras', async () => {
      vi.mocked(getRecordingSegments).mockImplementation(async (_hass, query) => {
        if (query.camera === 'garden') {
          throw error;
        }
        return [];
      });

      const { results, failures } = await createEngine().getRecordingSegments(
        createHASS(),
        createStore(),
        { type: QueryType.RecordingSegments, cameraIDs, start, end },
      );

      expect([...(results?.keys() ?? [])].map((query) => query.cameraIDs)).toEqual([
        new Set(['office']),
        new Set(['cabin']),
      ]);
      expect(failures).toEqual([createFailure('garden')]);
    });

    describe('for media metadata', () => {
      const query = { type: QueryType.MediaMetadata as const, cameraIDs };

      const mockRequests = (failing: {
        eventSummaryInstance?: string;
        recordingsCamera?: string;
      }): void => {
        vi.mocked(getEventSummary).mockImplementation(async (_hass, instanceID) => {
          if (instanceID === failing.eventSummaryInstance) {
            throw error;
          }
          return [
            {
              camera: instanceID === 'home' ? 'office' : 'cabin',
              day: '2026-03-14',
              label: instanceID === 'home' ? 'person' : 'car',
              sub_label: null,
              zones: [],
            },
          ];
        });
        vi.mocked(getRecordingsSummary).mockImplementation(async (_hass, identity) => {
          if (identity.cameraName === failing.recordingsCamera) {
            throw error;
          }
          return [];
        });
      };

      it('should return the metadata of the other Frigate instances when an event summary fails', async () => {
        mockRequests({ eventSummaryInstance: 'home' });

        const { results, failures } = await createEngine().getMediaMetadata(
          createHASS(),
          createStore(),
          query,
        );

        expect(results?.get(query)?.metadata.what).toEqual(new Set(['car']));
        expect(failures).toEqual([createFailure('office', 'garden')]);
      });

      it('should return the metadata of the events when the recordings of a camera fail', async () => {
        mockRequests({ recordingsCamera: 'garden' });

        const { results, failures } = await createEngine().getMediaMetadata(
          createHASS(),
          createStore(),
          query,
        );

        expect(results?.get(query)?.metadata.what).toEqual(new Set(['person', 'car']));
        expect(failures).toEqual([createFailure('garden')]);
      });

      it('should return a failure when the recordings of the only camera fail', async () => {
        mockRequests({ recordingsCamera: 'cabin' });
        const cabinQuery = { ...query, cameraIDs: new Set(['cabin']) };

        const { failures } = await createEngine().getMediaMetadata(
          createHASS(),
          createStore(),
          cabinQuery,
        );

        expect(failures).toEqual([createFailure('cabin')]);
      });

      it('should not cache the metadata of a call with a failed request', async () => {
        const engine = createEngine();
        const store = createStore();
        mockRequests({ eventSummaryInstance: 'home' });
        await engine.getMediaMetadata(createHASS(), store, query);

        mockRequests({});
        const { results, failures } = await engine.getMediaMetadata(
          createHASS(),
          store,
          query,
        );

        expect(results?.get(query)?.metadata.what).toEqual(new Set(['person', 'car']));
        expect(failures).toEqual([]);
      });
    });
  });
});
