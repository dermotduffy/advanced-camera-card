import { add, endOfDay, endOfYear, startOfDay, startOfYear } from 'date-fns';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { Camera } from '../../../src/camera-manager/camera';
import { MotionEyeCamera } from '../../../src/camera-manager/motioneye/camera';
import { MotionEyeCameraManagerEngine } from '../../../src/camera-manager/motioneye/engine-motioneye';
import type { MotionEyeEventQueryResults } from '../../../src/camera-manager/motioneye/types';
import { CameraManagerStore } from '../../../src/camera-manager/store';
import {
  CameraManagerRequestCache,
  Engine,
  QueryResultsType,
  QueryType,
  type EventQueryResults,
} from '../../../src/camera-manager/types';
import type {
  BrowseMedia,
  BrowseMediaMetadata,
} from '../../../src/ha/browse-media/types';
import {
  BrowseMediaWalker,
  type BrowseMediaTargetConfig,
} from '../../../src/ha/browse-media/walker';
import type { Entity } from '../../../src/ha/registry/entity/types';
import { QuerySource } from '../../../src/query-source';
import { isTruthy } from '../../../src/utils/basic';
import { formatISODate } from '../../../src/utils/date/iso';
import { createCameraConfig } from '../../config/test-utils';
import { mockBrowseMediaTree } from '../../ha/browse-media/test-utils';
import { EntityRegistryManagerMock } from '../../ha/registry/entity/mock';
import {
  createBrowseMedia,
  createBrowseMediaFolder,
  createHASS,
  createHASSManager,
  createRegistryEntity,
  createRichBrowseMedia,
} from '../../test-utils';
import { createCameraFromConfig } from '../test-utils';

vi.mock('../../../src/ha/browse-media/browse-media-to-view-media');
vi.mock('../../../src/ha/ws-request');

const CAMERA_ENTITY_ID = 'camera.motioneye_test';
const CONFIG_ENTRY_ID = 'config-entry-1';
const DEVICE_ID = 'device-1';
const MOVIES_ROOT = `media-source://motioneye/${CONFIG_ENTRY_ID}#${DEVICE_ID}#movies`;
const IMAGES_ROOT = `media-source://motioneye/${CONFIG_ENTRY_ID}#${DEVICE_ID}#images`;

const createEntity = (overrides?: Partial<Entity>): Entity =>
  createRegistryEntity({
    entity_id: CAMERA_ENTITY_ID,
    config_entry_id: CONFIG_ENTRY_ID,
    device_id: DEVICE_ID,
    platform: 'motioneye',
    ...overrides,
  });

const createEngine = (options?: {
  entities?: Entity[];
  walker?: BrowseMediaWalker;
  requestCache?: CameraManagerRequestCache;
}): MotionEyeCameraManagerEngine => {
  return new MotionEyeCameraManagerEngine(
    new EntityRegistryManagerMock(options?.entities ?? [createEntity()]),
    createHASSManager(),
    options?.walker ?? new BrowseMediaWalker(),
    options?.requestCache ?? new CameraManagerRequestCache(),
  );
};

const createMotionEyeStore = async (
  engine: MotionEyeCameraManagerEngine,
  options?: {
    cameraID?: string;
    cameraEntity?: string;
    entityOverrides?: Partial<Entity>;
  },
): Promise<CameraManagerStore> => {
  const entity = createEntity(options?.entityOverrides);
  const config = createCameraConfig({
    camera_entity: options?.cameraEntity ?? CAMERA_ENTITY_ID,
  });
  const camera = new MotionEyeCamera(config, engine, {
    hassManager: createHASSManager(),
    entityRegistryManager: new EntityRegistryManagerMock([entity]),
  });
  await camera.initialize();
  camera.setID(options?.cameraID ?? 'camera-1');
  const store = new CameraManagerStore();
  store.setCameras([camera]);
  return store;
};

const getDirectoryConfig = (
  walker: MockProxy<BrowseMediaWalker>,
): BrowseMediaTargetConfig<BrowseMediaMetadata> =>
  // The mock records `walk`'s arguments with its type parameter as `unknown`,
  // not the `BrowseMediaMetadata` that the engine passes.
  walker.walk.mock.calls[0][2] as BrowseMediaTargetConfig<BrowseMediaMetadata>;

const getFileConfig = (
  walker: MockProxy<BrowseMediaWalker>,
): BrowseMediaTargetConfig<BrowseMediaMetadata> => {
  const fileConfig = getDirectoryConfig(walker).next?.(createDirectoryResult());
  assert(fileConfig);
  return fileConfig;
};

const getWalkedRoots = (walker: MockProxy<BrowseMediaWalker>): unknown[] =>
  walker.walk.mock.calls.map((call) => call[1]);

const createDirectoryResult = () =>
  createRichBrowseMedia({
    can_expand: true,
    _metadata: {
      cameraID: 'camera-1',
      startTime: startOfDay(new Date('2026-03-14')),
      endTime: endOfDay(new Date('2026-03-14')),
    },
  });

const createStoreWithPatterns = async (
  engine: MotionEyeCameraManagerEngine,
  patterns: {
    movies: string;
    images: string;
  },
): Promise<CameraManagerStore> => {
  const config = createCameraConfig({
    camera_entity: CAMERA_ENTITY_ID,
    motioneye: {
      movies: { directory_pattern: patterns.movies, file_pattern: '%H-%M-%S' },
      images: { directory_pattern: patterns.images, file_pattern: '%H-%M-%S' },
    },
  });
  const camera = new MotionEyeCamera(config, engine, {
    hassManager: createHASSManager(),
    entityRegistryManager: new EntityRegistryManagerMock([createEntity()]),
  });
  await camera.initialize();
  camera.setID('camera-1');
  const store = new CameraManagerStore();
  store.setCameras([camera]);
  return store;
};

const createDirectory = (id: string, title: string, children: BrowseMedia[]) =>
  createBrowseMediaFolder({ media_content_id: id, title, children });

const createMovie = (id: string, title: string) =>
  createBrowseMedia({ media_content_id: id, title, media_class: 'video' });

const createImage = (id: string, title: string) =>
  createBrowseMedia({ media_content_id: id, title, media_class: 'image' });

const isMotionEyeResults = (
  results: EventQueryResults,
): results is MotionEyeEventQueryResults => results.engine === Engine.MotionEye;

const getTitles = (results: Map<unknown, EventQueryResults> | null): string[] => {
  assert(results);
  const queryResults = [...results.values()][0];
  assert(isMotionEyeResults(queryResults));
  return queryResults.browseMedia.map((media) => media.title);
};

const createDefaultEventQuery = (overrides?: Record<string, unknown>) => ({
  type: QueryType.Event as const,
  source: QuerySource.Camera as const,
  cameraIDs: new Set(['camera-1']),
  ...overrides,
});

describe('MotionEyeCameraManagerEngine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('getEngineType', () => {
    it('should return MotionEye engine type', () => {
      expect(createEngine().getEngineType()).toBe(Engine.MotionEye);
    });
  });

  describe('createCamera', () => {
    it('should create a MotionEyeCamera', async () => {
      const engine = createEngine({ entities: [createEntity()] });
      const config = createCameraConfig({
        camera_entity: CAMERA_ENTITY_ID,
      });

      const camera = engine.createCamera(config);

      expect(camera).toBeInstanceOf(Camera);
      expect(camera).toBeInstanceOf(MotionEyeCamera);
    });
  });

  describe('getEvents', () => {
    it('should return null for unsupported filters', async () => {
      const engine = createEngine();
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ favorite: true }),
        )
      ).results;

      expect(results).toBeNull();
    });

    it('should return null when camera is not EntityCamera', async () => {
      const engine = createEngine();
      const store = new CameraManagerStore();
      const camera = new Camera(createCameraConfig(), engine, {
        hassManager: createHASSManager(),
      });
      camera.setID('camera-1');
      store.setCameras([camera]);

      const results = (
        await engine.getEvents(createHASS(), store, createDefaultEventQuery())
      ).results;

      expect(results).toBeNull();
    });

    it('should return null when entity has no config_entry_id', async () => {
      const entity = createEntity({ config_entry_id: null });
      const engine = createEngine({ entities: [entity] });
      const store = await createMotionEyeStore(engine, {
        entityOverrides: { config_entry_id: null },
      });

      const results = (
        await engine.getEvents(createHASS(), store, createDefaultEventQuery())
      ).results;

      expect(results).toBeNull();
    });

    it('should return null when entity has no device_id', async () => {
      const entity = createEntity({ device_id: null });
      const engine = createEngine({ entities: [entity] });
      const store = await createMotionEyeStore(engine, {
        entityOverrides: { device_id: null },
      });

      const results = (
        await engine.getEvents(createHASS(), store, createDefaultEventQuery())
      ).results;

      expect(results).toBeNull();
    });

    it('should return no media when the camera has no directories', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([]);
      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getEvents(createHASS(), store, createDefaultEventQuery())
      ).results;

      expect(getTitles(results)).toEqual([]);
    });

    it('should return null when the query asks for neither clips nor snapshots', async () => {
      const walker = mock<BrowseMediaWalker>();
      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ hasClip: false, hasSnapshot: false }),
        )
      ).results;

      expect(results).toBeNull();
      expect(walker.walk).not.toHaveBeenCalled();
    });

    it('should return null when camera config not found', async () => {
      const walker = mock<BrowseMediaWalker>();
      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ cameraIDs: new Set(['nonexistent']) }),
        )
      ).results;

      expect(results).toBeNull();
    });

    it('should return event results from walker', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValueOnce([
        createRichBrowseMedia({
          title: '20-15-00.mp4',
          media_class: 'video',
          can_expand: false,
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date('2026-03-14T20:15:00'),
            endTime: new Date('2026-03-14T20:15:00'),
          },
        }),
      ]);
      walker.walk.mockResolvedValueOnce([]);

      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getEvents(createHASS(), store, createDefaultEventQuery())
      ).results;

      assert(results);
      expect(results.size).toBe(1);
      const queryResult = [...results.values()][0];
      expect(queryResult.engine).toBe(Engine.MotionEye);
      expect(queryResult.type).toBe(QueryResultsType.Event);
    });

    it('should use cache when available', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValueOnce([createDirectoryResult()]);
      walker.walk.mockResolvedValueOnce([]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);
      const query = createDefaultEventQuery();

      await engine.getEvents(createHASS(), store, query);
      await engine.getEvents(createHASS(), store, query);

      // Only 2 calls (movies + images) for the first request; second uses cache.
      expect(walker.walk).toHaveBeenCalledTimes(2);
    });

    it('should skip cache when allowCached is false', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([createDirectoryResult()]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);
      const query = createDefaultEventQuery();

      await engine.getEvents(createHASS(), store, query, { allowCached: false });
      await engine.getEvents(createHASS(), store, query, { allowCached: false });

      // Both requests hit the walker: 2 calls (movies + images) per request.
      expect(walker.walk).toHaveBeenCalledTimes(4);
    });

    it('should cache events fetched when allowCached is false', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([createDirectoryResult()]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);
      const query = createDefaultEventQuery();

      await engine.getEvents(createHASS(), store, query, { allowCached: false });
      await engine.getEvents(createHASS(), store, query);

      // Only the first request hits the walker: 2 calls (movies + images).
      expect(walker.walk).toHaveBeenCalledTimes(2);
    });

    it('should fetch events again once the cached results expire', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-24T22:45:13'));

      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([createDirectoryResult()]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);
      const query = createDefaultEventQuery();

      await engine.getEvents(createHASS(), store, query);
      vi.setSystemTime(new Date('2026-11-24T22:46:14'));
      await engine.getEvents(createHASS(), store, query);

      vi.useRealTimers();

      // Both requests hit the walker: 2 calls (movies + images) per request.
      expect(walker.walk).toHaveBeenCalledTimes(4);
    });

    it('should tell the walker not to read its cache when allowCached is false', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([]);
      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      await engine.getEvents(createHASS(), store, createDefaultEventQuery(), {
        allowCached: false,
      });

      expect(walker.walk).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        {
          cache: expect.anything(),
          allowCached: false,
        },
      );
    });

    it.each([
      ['newest' as const, undefined, 'newest-first', 'late.mp4'],
      ['oldest' as const, 'oldest-first' as const, 'oldest-first', 'early.mp4'],
    ])(
      'should keep the %s media within the limit',
      async (_name, order, expectedOrder, title) => {
        const walker = mock<BrowseMediaWalker>();
        const earlyMedia = createRichBrowseMedia({
          title: 'early.mp4',
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date('2026-03-14T10:00:00'),
            endTime: new Date('2026-03-14T10:00:00'),
          },
        });
        const lateMedia = createRichBrowseMedia({
          title: 'late.mp4',
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date('2026-03-14T20:00:00'),
            endTime: new Date('2026-03-14T20:00:00'),
          },
        });
        walker.walk.mockResolvedValueOnce([earlyMedia, lateMedia]);
        walker.walk.mockResolvedValueOnce([]);

        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        const results = (
          await engine.getEvents(
            createHASS(),
            store,
            createDefaultEventQuery({ limit: 1, order }),
          )
        ).results;

        expect(walker.walk.mock.calls[0][3]?.openingOrder?.order).toBe(expectedOrder);
        assert(results);
        const queryResult = [...results.values()][0] as MotionEyeEventQueryResults;
        expect(queryResult.browseMedia).toHaveLength(1);
        expect(queryResult.browseMedia[0].title).toBe(title);
      },
    );

    describe('directory configs', () => {
      it('should walk both movies and images by default', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        expect(getWalkedRoots(walker)).toEqual([[MOVIES_ROOT], [IMAGES_ROOT]]);
      });

      it('should walk only movies when hasClip is true', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ hasClip: true }),
        );

        expect(getWalkedRoots(walker)).toEqual([[MOVIES_ROOT]]);
      });

      it('should walk only images when hasSnapshot is true', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ hasSnapshot: true }),
        );

        expect(getWalkedRoots(walker)).toEqual([[IMAGES_ROOT]]);
      });

      it('should parse valid date directories into metadata', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const step = getDirectoryConfig(walker);
        assert(step.metadataGenerator);

        const metadata = step.metadataGenerator(
          createRichBrowseMedia({ title: '2026-03-14' }),
        );

        assert(metadata);
        expect(metadata.cameraID).toBe('camera-1');
        expect(metadata.startTime).toEqual(startOfDay(new Date(2026, 2, 14)));
        expect(metadata.endTime).toEqual(endOfDay(new Date(2026, 2, 14)));
      });

      it.each([
        {
          pattern: '%Y',
          title: '2026',
          startTime: new Date(2026, 0, 1),
          endTime: new Date(2026, 11, 31, 23, 59, 59, 999),
        },
        {
          pattern: '%Y-%m-%d_%H-%M',
          title: '2026-03-14_13-05',
          startTime: new Date(2026, 2, 14, 13, 5),
          endTime: new Date(2026, 2, 14, 13, 5, 59, 999),
        },
        {
          pattern: '%Y-%m-%d_%H-%M-%S',
          title: '2026-03-14_13-05-09',
          startTime: new Date(2026, 2, 14, 13, 5, 9),
          endTime: new Date(2026, 2, 14, 13, 5, 9, 999),
        },
      ])(
        'should end a $pattern directory at the end of its finest unit',
        async ({ pattern, title, startTime, endTime }) => {
          const walker = mock<BrowseMediaWalker>();
          walker.walk.mockResolvedValue([]);
          const engine = createEngine({ walker });
          const store = await createStoreWithPatterns(engine, {
            movies: pattern,
            images: pattern,
          });

          await engine.getEvents(createHASS(), store, createDefaultEventQuery());

          const config = getDirectoryConfig(walker);
          assert(config.metadataGenerator);
          expect(config.metadataGenerator(createRichBrowseMedia({ title }))).toEqual({
            cameraID: 'camera-1',
            startTime,
            endTime,
          });
        },
      );

      it('should date each directory by the finest unit its title names', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createStoreWithPatterns(engine, {
          movies: '%Y-%m/%d/%H',
          images: '%Y-%m/%d/%H',
        });

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const monthConfig = getDirectoryConfig(walker);
        const dayConfig = monthConfig.next?.(createDirectoryResult());
        const hourConfig = dayConfig?.next?.(createDirectoryResult());
        assert(monthConfig.metadataGenerator);
        assert(dayConfig?.metadataGenerator);
        assert(hourConfig?.metadataGenerator);

        const month = createRichBrowseMedia({ title: '2026-03' });
        month._metadata = monthConfig.metadataGenerator(month) ?? undefined;
        expect(month._metadata).toEqual({
          cameraID: 'camera-1',
          startTime: new Date(2026, 2, 1),
          endTime: new Date(2026, 2, 31, 23, 59, 59, 999),
        });

        const day = createRichBrowseMedia({ title: '14' });
        day._metadata = dayConfig.metadataGenerator(day, month) ?? undefined;
        expect(day._metadata).toEqual({
          cameraID: 'camera-1',
          startTime: new Date(2026, 2, 14),
          endTime: new Date(2026, 2, 14, 23, 59, 59, 999),
        });

        expect(
          hourConfig.metadataGenerator(createRichBrowseMedia({ title: '13' }), day),
        ).toEqual({
          cameraID: 'camera-1',
          startTime: new Date(2026, 2, 14, 13),
          endTime: new Date(2026, 2, 14, 13, 59, 59, 999),
        });
      });

      it('should return null metadata for invalid date directories', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const step = getDirectoryConfig(walker);
        assert(step.metadataGenerator);

        const metadata = step.metadataGenerator(
          createRichBrowseMedia({ title: 'not-a-date' }),
        );

        expect(metadata).toBeNull();
      });

      it('should match only expandable directories', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const step = getDirectoryConfig(walker);
        assert(step.matcher);

        const expandable = createRichBrowseMedia({
          can_expand: true,
          _metadata: {
            startTime: new Date('2026-03-14'),
            endTime: new Date('2026-03-14'),
          },
        });
        expect(step.matcher(expandable)).toBe(true);

        const nonExpandable = createRichBrowseMedia({
          can_expand: false,
          _metadata: {
            startTime: new Date('2026-03-14'),
            endTime: new Date('2026-03-14'),
          },
        });
        expect(step.matcher(nonExpandable)).toBe(false);
      });

      it('should open the directories of a single-part pattern as file directories', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        // Default pattern '%Y-%m-%d' is a single part, so its directories hold
        // the files, which the walker returns rather than opens.
        expect(getFileConfig(walker).next).toBeUndefined();
      });

      it('should use parent metadata for literal directory parts', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const config = createCameraConfig({
          camera_entity: CAMERA_ENTITY_ID,
          motioneye: {
            movies: {
              directory_pattern: 'fixed/%Y-%m-%d',
              file_pattern: '%H-%M-%S',
            },
            images: {
              directory_pattern: 'fixed/%Y-%m-%d',
              file_pattern: '%H-%M-%S',
            },
          },
        });

        const engine = createEngine({ walker });
        const camera = new MotionEyeCamera(config, engine, {
          hassManager: createHASSManager(),
          entityRegistryManager: new EntityRegistryManagerMock([createEntity()]),
        });
        await camera.initialize();
        camera.setID('camera-1');
        const store = new CameraManagerStore();
        store.setCameras([camera]);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fixedStep = getDirectoryConfig(walker);
        assert(fixedStep.metadataGenerator);

        const parentMedia = createRichBrowseMedia({
          _metadata: {
            startTime: new Date('2026-03-14'),
            endTime: new Date('2026-03-15'),
          },
        });
        const metadata = fixedStep.metadataGenerator(
          createRichBrowseMedia({ title: 'fixed' }),
          parentMedia,
        );

        assert(metadata);
        expect(metadata.endTime).toEqual(new Date('2026-03-15'));
      });

      it('should match literal directory parts by title', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const config = createCameraConfig({
          camera_entity: CAMERA_ENTITY_ID,
          motioneye: {
            movies: {
              directory_pattern: 'fixed/%Y-%m-%d',
              file_pattern: '%H-%M-%S',
            },
            images: {
              directory_pattern: 'fixed/%Y-%m-%d',
              file_pattern: '%H-%M-%S',
            },
          },
        });

        const engine = createEngine({ walker });
        const camera = new MotionEyeCamera(config, engine, {
          hassManager: createHASSManager(),
          entityRegistryManager: new EntityRegistryManagerMock([createEntity()]),
        });
        await camera.initialize();
        camera.setID('camera-1');
        const store = new CameraManagerStore();
        store.setCameras([camera]);

        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({
            start: new Date('2026-03-14T09:00:00'),
            end: new Date('2026-03-14T11:00:00'),
          }),
        );

        const fixedStep = getDirectoryConfig(walker);
        assert(fixedStep.matcher);
        assert(fixedStep.metadataGenerator);

        // A literal directory at the top has no parent to take dates from, so
        // it matches by title alone, whatever the query's time range.
        const undated = createRichBrowseMedia({ title: 'fixed', can_expand: true });
        undated._metadata = fixedStep.metadataGenerator(undated) ?? undefined;
        expect(undated._metadata).toBeUndefined();
        expect(fixedStep.matcher(undated)).toBe(true);

        const matching = createRichBrowseMedia({
          title: 'fixed',
          can_expand: true,
          _metadata: {
            startTime: new Date('2026-03-14'),
            endTime: new Date('2026-03-14'),
          },
        });
        expect(fixedStep.matcher(matching)).toBe(true);

        const nonMatching = createRichBrowseMedia({
          title: 'other',
          can_expand: true,
          _metadata: {
            startTime: new Date('2026-03-14'),
            endTime: new Date('2026-03-14'),
          },
        });
        expect(fixedStep.matcher(nonMatching)).toBe(false);
      });

      it('should open the next part for multi-part directory patterns', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const config = createCameraConfig({
          camera_entity: CAMERA_ENTITY_ID,
          motioneye: {
            movies: {
              directory_pattern: 'fixed/%Y-%m-%d',
              file_pattern: '%H-%M-%S',
            },
            images: {
              directory_pattern: 'fixed/%Y-%m-%d',
              file_pattern: '%H-%M-%S',
            },
          },
        });

        const engine = createEngine({ walker });
        const camera = new MotionEyeCamera(config, engine, {
          hassManager: createHASSManager(),
          entityRegistryManager: new EntityRegistryManagerMock([createEntity()]),
        });
        await camera.initialize();
        camera.setID('camera-1');
        const store = new CameraManagerStore();
        store.setCameras([camera]);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fixedStep = getDirectoryConfig(walker);
        const dateStep = fixedStep.next?.(createRichBrowseMedia({ can_expand: true }));
        assert(dateStep?.metadataGenerator);

        expect(
          dateStep.metadataGenerator(createRichBrowseMedia({ title: '2026-03-14' }))
            ?.startTime,
        ).toEqual(startOfDay(new Date(2026, 2, 14)));
        expect(dateStep.next?.(createDirectoryResult())?.next).toBeUndefined();
      });
    });

    describe('file configs', () => {
      it('should generate metadata for video files', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.metadataGenerator);

        const metadata = fileStep.metadataGenerator(
          createRichBrowseMedia({
            title: '20-15-00.mp4',
            media_class: 'video',
          }),
        );

        assert(metadata);
        expect(metadata.cameraID).toBe('camera-1');
      });

      it('should generate metadata for image files', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.metadataGenerator);

        const metadata = fileStep.metadataGenerator(
          createRichBrowseMedia({
            title: '20-15-00.jpg',
            media_class: 'image',
          }),
        );

        assert(metadata);
        expect(metadata.cameraID).toBe('camera-1');
      });

      it('should return null metadata for non-media files', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.metadataGenerator);

        const metadata = fileStep.metadataGenerator(
          createRichBrowseMedia({
            title: 'readme.txt',
            media_class: 'other',
          }),
        );

        expect(metadata).toBeNull();
      });

      it('should return null metadata for invalid date in file title', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.metadataGenerator);

        const metadata = fileStep.metadataGenerator(
          createRichBrowseMedia({
            title: 'invalid.mp4',
            media_class: 'video',
          }),
        );

        expect(metadata).toBeNull();
      });

      it('should parse time relative to parent startTime', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.metadataGenerator);

        const parent = createRichBrowseMedia({
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date('2026-03-14T00:00:00'),
            endTime: endOfDay(new Date('2026-03-14')),
          },
        });
        const metadata = fileStep.metadataGenerator(
          createRichBrowseMedia({
            title: '20-15-00.mp4',
            media_class: 'video',
          }),
          parent,
        );

        assert(metadata);
        assert(metadata.startTime);
        expect(metadata.startTime.getHours()).toBe(20);
        expect(metadata.startTime.getMinutes()).toBe(15);
      });

      it('should leave the end time of a media item unknown', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.metadataGenerator);

        const metadata = fileStep.metadataGenerator(
          createRichBrowseMedia({
            title: '20-15-00.mp4',
            media_class: 'video',
          }),
          createRichBrowseMedia({
            _metadata: {
              cameraID: 'camera-1',
              startTime: new Date('2026-03-14T00:00:00'),
              endTime: endOfDay(new Date('2026-03-14')),
            },
          }),
        );

        expect(metadata).toEqual({
          cameraID: 'camera-1',
          startTime: new Date('2026-03-14T20:15:00'),
        });
      });

      it('should match only non-expandable files', async () => {
        const walker = mock<BrowseMediaWalker>();
        walker.walk.mockResolvedValue([]);
        const engine = createEngine({ walker });
        const store = await createMotionEyeStore(engine);

        await engine.getEvents(createHASS(), store, createDefaultEventQuery());

        const fileStep = getFileConfig(walker);
        assert(fileStep.matcher);

        const file = createRichBrowseMedia({
          can_expand: false,
          _metadata: {
            startTime: new Date('2026-03-14T20:15:00'),
            endTime: new Date('2026-03-14T20:15:00'),
          },
        });
        expect(fileStep.matcher(file)).toBe(true);

        const directory = createRichBrowseMedia({
          can_expand: true,
          _metadata: {
            startTime: new Date('2026-03-14T20:15:00'),
            endTime: new Date('2026-03-14T20:15:00'),
          },
        });
        expect(fileStep.matcher(directory)).toBe(false);
      });
    });
  });

  describe('walking directories', () => {
    const DAY_12 = `${MOVIES_ROOT}/2026-03-12`;
    const DAY_13 = `${MOVIES_ROOT}/2026-03-13`;
    const DAY_14 = `${MOVIES_ROOT}/2026-03-14`;

    const mockMovieDays = () =>
      mockBrowseMediaTree({
        [MOVIES_ROOT]: createDirectory(MOVIES_ROOT, 'movies', [
          createDirectory(DAY_12, '2026-03-12', []),
          createDirectory(DAY_13, '2026-03-13', []),
          createDirectory(DAY_14, '2026-03-14', []),
        ]),
        [DAY_12]: createDirectory(DAY_12, '2026-03-12', [
          createMovie(`${DAY_12}/a`, '09-00-00.mp4'),
        ]),
        [DAY_13]: createDirectory(DAY_13, '2026-03-13', [
          createMovie(`${DAY_13}/a`, '10-00-00.mp4'),
        ]),
        [DAY_14]: createDirectory(DAY_14, '2026-03-14', [
          createMovie(`${DAY_14}/a`, '20-15-00.mp4'),
          createMovie(`${DAY_14}/b`, '21-00-00.mp4'),
        ]),
      });

    it('should open the newest day first and stop once it has `limit` media', async () => {
      const engine = createEngine();
      const store = await createMotionEyeStore(engine);
      const { requested } = mockMovieDays();

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ hasClip: true, limit: 2 }),
        )
      ).results;

      expect(requested).toEqual([MOVIES_ROOT, DAY_14]);
      expect(getTitles(results)).toEqual(['21-00-00.mp4', '20-15-00.mp4']);
    });

    it('should open every day in parallel when there is no item limit', async () => {
      const engine = createEngine();
      const store = await createMotionEyeStore(engine);
      const { requested, maxInFlight } = mockMovieDays();

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ hasClip: true }),
        )
      ).results;

      expect(requested).toEqual([MOVIES_ROOT, DAY_12, DAY_13, DAY_14]);
      expect(maxInFlight()).toBe(3);
      expect(getTitles(results)).toEqual([
        '21-00-00.mp4',
        '20-15-00.mp4',
        '10-00-00.mp4',
        '09-00-00.mp4',
      ]);
    });

    it.each([
      [
        'newest-first' as const,
        '21:00:00',
        [DAY_14, DAY_13],
        ['20-15-00.mp4', '10-00-00.mp4'],
      ],
      ['oldest-first' as const, '20:15:00', [DAY_14], ['21-00-00.mp4']],
    ])(
      'should fetch only the media after the cursor, %s',
      async (order, cursorTime, days, titles) => {
        const engine = createEngine();
        const store = await createMotionEyeStore(engine);
        const { requested } = mockMovieDays();

        const results = (
          await engine.getEvents(
            createHASS(),
            store,
            createDefaultEventQuery({
              hasClip: true,
              limit: titles.length,
              order,
              // The cursor is taken from a movie on the 14th.
              cursor: {
                startTime: new Date(`2026-03-14T${cursorTime}`),
                isFolder: false,
                id: `camera-1/2026-03-14 ${cursorTime}`,
              },
            }),
          )
        ).results;

        expect(requested).toEqual([MOVIES_ROOT, ...days]);
        expect(getTitles(results)).toEqual(titles);
      },
    );

    it('should not fetch media older than a cursor without a start time', async () => {
      const engine = createEngine();
      const store = await createMotionEyeStore(engine);
      const { requested } = mockMovieDays();

      expect(
        (
          await engine.getEvents(
            createHASS(),
            store,
            createDefaultEventQuery({
              hasClip: true,
              order: 'newest-first',
              cursor: { startTime: null, isFolder: false, id: 'cursor' },
            }),
          )
        ).results,
      ).toBeNull();
      expect(requested).toEqual([]);
    });

    it('should open the newest hour first and stop once it has `limit` media', async () => {
      const HOUR_13_10 = `${DAY_13}/10`;
      const HOUR_14_20 = `${DAY_14}/20`;
      const HOUR_14_21 = `${DAY_14}/21`;
      const engine = createEngine();
      const store = await createStoreWithPatterns(engine, {
        movies: '%Y-%m-%d/%H',
        images: '%Y-%m-%d/%H',
      });
      const { requested } = mockBrowseMediaTree({
        [MOVIES_ROOT]: createDirectory(MOVIES_ROOT, 'movies', [
          createDirectory(DAY_13, '2026-03-13', []),
          createDirectory(DAY_14, '2026-03-14', []),
        ]),
        [DAY_13]: createDirectory(DAY_13, '2026-03-13', [
          createDirectory(HOUR_13_10, '10', []),
        ]),
        [DAY_14]: createDirectory(DAY_14, '2026-03-14', [
          createDirectory(HOUR_14_20, '20', []),
          createDirectory(HOUR_14_21, '21', []),
        ]),
        [HOUR_13_10]: createDirectory(HOUR_13_10, '10', [
          createMovie(`${HOUR_13_10}/a`, '10-00-00.mp4'),
        ]),
        [HOUR_14_20]: createDirectory(HOUR_14_20, '20', [
          createMovie(`${HOUR_14_20}/a`, '20-15-00.mp4'),
        ]),
        [HOUR_14_21]: createDirectory(HOUR_14_21, '21', [
          createMovie(`${HOUR_14_21}/a`, '21-00-00.mp4'),
        ]),
      });

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ hasClip: true, limit: 1 }),
        )
      ).results;

      expect(requested).toEqual([MOVIES_ROOT, DAY_14, HOUR_14_21]);
      expect(getTitles(results)).toEqual(['21-00-00.mp4']);
    });

    it('should find media mid-month in a month directory', async () => {
      const MONTH = `${MOVIES_ROOT}/2026-03`;
      const DAY = `${MONTH}/14`;
      const engine = createEngine();
      const store = await createStoreWithPatterns(engine, {
        movies: '%Y-%m/%d',
        images: '%Y-%m/%d',
      });
      mockBrowseMediaTree({
        [MOVIES_ROOT]: createDirectory(MOVIES_ROOT, 'movies', [
          createDirectory(MONTH, '2026-03', []),
        ]),
        [MONTH]: createDirectory(MONTH, '2026-03', [createDirectory(DAY, '14', [])]),
        [DAY]: createDirectory(DAY, '14', [createMovie(`${DAY}/a`, '10-00-00.mp4')]),
      });

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({
            hasClip: true,
            start: new Date('2026-03-14T09:00:00'),
            end: new Date('2026-03-14T11:00:00'),
          }),
        )
      ).results;

      expect(getTitles(results)).toEqual(['10-00-00.mp4']);
    });

    it('should find media in a time range under a directory without a date', async () => {
      const FIXED = `${MOVIES_ROOT}/fixed`;
      const DAY = `${FIXED}/2026-03-14`;
      const engine = createEngine();
      const store = await createStoreWithPatterns(engine, {
        movies: 'fixed/%Y-%m-%d',
        images: 'fixed/%Y-%m-%d',
      });
      mockBrowseMediaTree({
        [MOVIES_ROOT]: createDirectory(MOVIES_ROOT, 'movies', [
          createDirectory(FIXED, 'fixed', []),
        ]),
        [FIXED]: createDirectory(FIXED, 'fixed', [
          createDirectory(DAY, '2026-03-14', []),
        ]),
        [DAY]: createDirectory(DAY, '2026-03-14', [
          createMovie(`${DAY}/a`, '10-00-00.mp4'),
        ]),
      });

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({
            hasClip: true,
            start: new Date('2026-03-14T09:00:00'),
            end: new Date('2026-03-14T11:00:00'),
          }),
        )
      ).results;

      expect(getTitles(results)).toEqual(['10-00-00.mp4']);
    });

    it('should stop each of movies and images on its own and merge them', async () => {
      const IMAGES_DAY_13 = `${IMAGES_ROOT}/2026-03-13`;
      const IMAGES_DAY_14 = `${IMAGES_ROOT}/2026-03-14`;
      const IMAGES_HOUR_14_20 = `${IMAGES_DAY_14}/20`;
      const engine = createEngine();
      const store = await createStoreWithPatterns(engine, {
        movies: '%Y-%m-%d',
        images: '%Y-%m-%d/%H',
      });
      const { requested } = mockBrowseMediaTree({
        [MOVIES_ROOT]: createDirectory(MOVIES_ROOT, 'movies', [
          createDirectory(DAY_13, '2026-03-13', []),
          createDirectory(DAY_14, '2026-03-14', []),
        ]),
        [DAY_13]: createDirectory(DAY_13, '2026-03-13', [
          createMovie(`${DAY_13}/a`, '10-00-00.mp4'),
        ]),
        [DAY_14]: createDirectory(DAY_14, '2026-03-14', [
          createMovie(`${DAY_14}/a`, '21-00-00.mp4'),
        ]),
        [IMAGES_ROOT]: createDirectory(IMAGES_ROOT, 'images', [
          createDirectory(IMAGES_DAY_13, '2026-03-13', []),
          createDirectory(IMAGES_DAY_14, '2026-03-14', []),
        ]),
        [IMAGES_DAY_14]: createDirectory(IMAGES_DAY_14, '2026-03-14', [
          createDirectory(IMAGES_HOUR_14_20, '20', []),
        ]),
        [IMAGES_HOUR_14_20]: createDirectory(IMAGES_HOUR_14_20, '20', [
          createImage(`${IMAGES_HOUR_14_20}/a`, '20-15-00.jpg'),
        ]),
      });

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ limit: 1 }),
        )
      ).results;

      expect([...requested].sort()).toEqual(
        [MOVIES_ROOT, DAY_14, IMAGES_ROOT, IMAGES_DAY_14, IMAGES_HOUR_14_20].sort(),
      );
      expect(getTitles(results)).toEqual(['21-00-00.mp4']);
    });

    it('should count a movie and an image from the same second as one towards the limit', async () => {
      const IMAGES_DAY_14 = `${IMAGES_ROOT}/2026-03-14`;
      const engine = createEngine();
      const store = await createMotionEyeStore(engine);
      mockBrowseMediaTree({
        [MOVIES_ROOT]: createDirectory(MOVIES_ROOT, 'movies', [
          createDirectory(DAY_13, '2026-03-13', []),
          createDirectory(DAY_14, '2026-03-14', []),
        ]),
        [DAY_13]: createDirectory(DAY_13, '2026-03-13', [
          createMovie(`${DAY_13}/a`, '10-00-00.mp4'),
        ]),
        [DAY_14]: createDirectory(DAY_14, '2026-03-14', [
          createMovie(`${DAY_14}/a`, '21-00-00.mp4'),
        ]),
        [IMAGES_ROOT]: createDirectory(IMAGES_ROOT, 'images', [
          createDirectory(IMAGES_DAY_14, '2026-03-14', []),
        ]),
        [IMAGES_DAY_14]: createDirectory(IMAGES_DAY_14, '2026-03-14', [
          createImage(`${IMAGES_DAY_14}/a`, '21-00-00.jpg'),
        ]),
      });

      const results = (
        await engine.getEvents(
          createHASS(),
          store,
          createDefaultEventQuery({ limit: 2 }),
        )
      ).results;

      expect(getTitles(results)).toEqual(['21-00-00.mp4', '10-00-00.mp4']);
    });
  });

  describe('generateMediaFromEvents', () => {
    it('should return null for non-motioneye results', () => {
      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        new CameraManagerStore(),
        createDefaultEventQuery(),
        {
          type: QueryResultsType.Event,
          engine: Engine.Generic,
        } as EventQueryResults,
      );

      expect(result).toBeNull();
    });

    it('should generate media from motioneye event results', async () => {
      const { getViewMediaFromBrowseMediaArray } = await import(
        '../../../src/ha/browse-media/browse-media-to-view-media'
      );
      vi.mocked(getViewMediaFromBrowseMediaArray).mockReturnValue([]);

      const browseMedia = [createRichBrowseMedia()];
      const result = createEngine().generateMediaFromEvents(
        createHASS(),
        new CameraManagerStore(),
        createDefaultEventQuery(),
        {
          type: QueryResultsType.Event,
          engine: Engine.MotionEye,
          browseMedia,
        } as MotionEyeEventQueryResults,
      );

      expect(result).toEqual([]);
      expect(getViewMediaFromBrowseMediaArray).toHaveBeenCalledWith(browseMedia);
    });
  });

  describe('getMediaMetadata', () => {
    it('should return metadata with days from directories', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([
        createRichBrowseMedia({
          can_expand: true,
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date(2026, 2, 14),
            endTime: endOfDay(new Date(2026, 2, 14)),
          },
        }),
        createRichBrowseMedia({
          can_expand: true,
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date(2026, 2, 15),
            endTime: endOfDay(new Date(2026, 2, 15)),
          },
        }),
      ]);

      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      assert(queryResult.metadata.days);
      expect(queryResult.metadata.days.size).toBe(2);
    });

    it('should report every day that a directory covers up to today', async () => {
      const now = new Date();
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([
        createRichBrowseMedia({
          can_expand: true,
          _metadata: {
            cameraID: 'camera-1',
            startTime: new Date(2025, 0, 1),
            endTime: endOfYear(new Date(2025, 0, 1)),
          },
        }),
        createRichBrowseMedia({
          can_expand: true,
          _metadata: {
            cameraID: 'camera-1',
            startTime: startOfYear(now),
            endTime: endOfYear(now),
          },
        }),
      ]);

      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const days = [...results.values()][0].metadata.days;
      assert(days);
      expect(days).toContain('2025-01-01');
      expect(days).toContain('2025-12-31');
      expect(days).toContain(formatISODate(now));
      expect(days).not.toContain(formatISODate(add(now, { days: 1 })));
    });

    it('should report only its first day for a directory without an end time', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([
        createRichBrowseMedia({
          can_expand: true,
          _metadata: { cameraID: 'camera-1', startTime: new Date(2026, 2, 14) },
        }),
      ]);

      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      expect([...results.values()][0].metadata.days).toEqual(new Set(['2026-03-14']));
    });

    it('should report only its first day for a directory that starts after today', async () => {
      const startTime = startOfDay(add(new Date(), { days: 2 }));
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([
        createRichBrowseMedia({
          can_expand: true,
          _metadata: { cameraID: 'camera-1', startTime, endTime: endOfDay(startTime) },
        }),
      ]);

      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      expect([...results.values()][0].metadata.days).toEqual(
        new Set([formatISODate(startTime)]),
      );
    });

    it('should use cache when available', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      await engine.getMediaMetadata(createHASS(), store, query);
      await engine.getMediaMetadata(createHASS(), store, query);

      // Only 2 calls (movies + images) for the first request; second uses cache.
      expect(walker.walk).toHaveBeenCalledTimes(2);
    });

    it('should skip cache when allowCached is false', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      await engine.getMediaMetadata(createHASS(), store, query);
      await engine.getMediaMetadata(createHASS(), store, query, {
        allowCached: false,
      });

      // Both requests hit the walker: 2 calls (movies + images) per request.
      expect(walker.walk).toHaveBeenCalledTimes(4);
    });

    it('should cache metadata fetched when allowCached is false', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      await engine.getMediaMetadata(createHASS(), store, query, {
        allowCached: false,
      });
      await engine.getMediaMetadata(createHASS(), store, query);

      // Only the first request hits the walker: 2 calls (movies + images).
      expect(walker.walk).toHaveBeenCalledTimes(2);
    });

    it('should handle directories without startTime metadata', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockResolvedValue([
        createRichBrowseMedia({
          can_expand: true,
          _metadata: { cameraID: 'camera-1' },
        }),
      ]);

      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine);

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.days).toBeUndefined();
    });

    it('should return no days for a camera that is not an entity camera', async () => {
      const engine = createEngine();
      const store = new CameraManagerStore();
      const camera = new Camera(createCameraConfig(), engine, {
        hassManager: createHASSManager(),
      });
      camera.setID('camera-1');
      store.setCameras([camera]);

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.days).toBeUndefined();
    });

    it('should return no days when the entity has no config entry', async () => {
      const walker = mock<BrowseMediaWalker>();
      const engine = createEngine({ walker });
      const store = await createMotionEyeStore(engine, {
        entityOverrides: { config_entry_id: null },
      });

      const results = (
        await engine.getMediaMetadata(createHASS(), store, {
          type: QueryType.MediaMetadata,
          cameraIDs: new Set(['camera-1']),
        })
      ).results;

      assert(results);
      const queryResult = [...results.values()][0];
      expect(queryResult.metadata.days).toBeUndefined();
      expect(walker.walk).not.toHaveBeenCalled();
    });

    it('should re-fetch when cached result is expired', async () => {
      const walker = mock<BrowseMediaWalker>();
      const requestCache = new CameraManagerRequestCache();
      walker.walk.mockResolvedValue([]);

      const engine = createEngine({ walker, requestCache });
      const store = await createMotionEyeStore(engine);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['camera-1']),
      };

      await engine.getMediaMetadata(createHASS(), store, query);

      vi.spyOn(requestCache, 'has').mockReturnValue(true);
      vi.spyOn(requestCache, 'get').mockReturnValue(null);

      await engine.getMediaMetadata(createHASS(), store, query);

      // Both requests hit the walker: 2 calls (movies + images) per request.
      expect(walker.walk).toHaveBeenCalledTimes(4);
    });
  });

  describe('getCameraMetadata', () => {
    it('should return motioneye engine icon', () => {
      const config = createCameraConfig({
        title: 'My Camera',
        camera_entity: CAMERA_ENTITY_ID,
      });

      const metadata = createEngine().getCameraMetadata(
        createHASS(),
        createCameraFromConfig(config),
      );

      expect(metadata.title).toBe('My Camera');
      expect(metadata.engineIcon).toBe('motioneye');
    });
  });

  describe('when a request fails', () => {
    const error = new Error('request failed');
    const failure = { error, source: QuerySource.Camera, ids: new Set(['failing']) };

    // The engine fetches the media of the camera `failing` first.
    const cameraIDs = new Set(['failing', 'working']);

    const createTwoCameraStore = async (
      engine: MotionEyeCameraManagerEngine,
    ): Promise<CameraManagerStore> => {
      const cameras = await Promise.all(
        [...cameraIDs].map(async (cameraID) =>
          (await createMotionEyeStore(engine, { cameraID })).getCamera(cameraID),
        ),
      );
      const store = new CameraManagerStore();
      store.setCameras(cameras.filter(isTruthy));
      return store;
    };

    it('should return the events of the other cameras', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk.mockRejectedValueOnce(error).mockResolvedValue([]);
      const engine = createEngine({ walker });

      const { results, failures } = await engine.getEvents(
        createHASS(),
        await createTwoCameraStore(engine),
        createDefaultEventQuery({ cameraIDs }),
      );

      expect([...(results?.keys() ?? [])].map((query) => query.cameraIDs)).toEqual([
        new Set(['working']),
      ]);
      expect(failures).toEqual([failure]);
    });

    it('should not cache the metadata of a call with a failed request', async () => {
      const walker = mock<BrowseMediaWalker>();
      walker.walk
        .mockRejectedValueOnce(error)
        .mockResolvedValue([createDirectoryResult()]);
      const engine = createEngine({ walker });
      const store = await createTwoCameraStore(engine);
      const query = { type: QueryType.MediaMetadata as const, cameraIDs };

      const first = await engine.getMediaMetadata(createHASS(), store, query);
      const walksInFirstCall = walker.walk.mock.calls.length;
      const second = await engine.getMediaMetadata(createHASS(), store, query);

      expect(first.results?.get(query)?.metadata.days?.size).toBe(1);
      expect(first.failures).toEqual([failure]);
      expect(walker.walk.mock.calls.length).toBeGreaterThan(walksInFirstCall);
      expect(second.failures).toEqual([]);
    });
  });
});
