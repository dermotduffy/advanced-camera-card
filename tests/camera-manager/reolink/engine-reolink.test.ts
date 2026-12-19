import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { mock } from 'vitest-mock-extended';

import {
  ReolinkCameraManagerEngine,
  ReolinkQueryResultsClassifier,
} from '../../../src/camera-manager/reolink/engine-reolink';
import type { ReolinkEventQueryResults } from '../../../src/camera-manager/reolink/types';
import { CameraManagerStore } from '../../../src/camera-manager/store';
import {
  CameraManagerRequestCache,
  Engine,
  QueryResultsType,
  QueryType,
  type EventQuery,
  type QueryReturnType,
} from '../../../src/camera-manager/types';
import {
  browseMediaSchema,
  type BrowseMedia,
  type BrowseMediaMetadata,
} from '../../../src/ha/browse-media/types';
import { BrowseMediaWalker } from '../../../src/ha/browse-media/walker';
import type { DeviceRegistryManager } from '../../../src/ha/registry/device';
import type { EntityRegistryManager } from '../../../src/ha/registry/entity/types';
import { homeAssistantWSRequest } from '../../../src/ha/ws-request';
import { QuerySource } from '../../../src/query-source';
import { createCameraConfig } from '../../config/test-utils';
import { mockBrowseMediaTree } from '../../ha/browse-media/test-utils';
import { EntityRegistryManagerMock } from '../../ha/registry/entity/mock';
import {
  createBrowseMedia,
  createBrowseMediaFolder,
  createHASS,
  createHASSManager,
  createRegistryEntity,
  stubDateTimeLocale,
} from '../../test-utils';
import {
  createCameraFromConfig,
  createInitializedCamera,
  createStore,
} from '../test-utils';

vi.mock('../../../src/ha/ws-request');
vi.mock('../../../src/ha/camera-webrtc', () => ({
  supportsHA2WayAudio: vi.fn().mockResolvedValue(false),
}));

const TEST_CAMERAS: BrowseMedia = {
  title: 'Reolink',
  media_class: 'channel',
  media_content_type: 'playlist',
  media_content_id: 'media-source://reolink',
  children_media_class: 'directory',
  can_play: false,
  can_expand: true,
  thumbnail: null,
  children: [
    {
      title: 'Back Yard',
      media_class: 'directory',
      media_content_type: 'playlist',
      media_content_id: 'media-source://reolink/CAM|01J8XHYTNH77WE3C654K03KX1F|0',
      children_media_class: null,
      can_play: false,
      can_expand: true,
      thumbnail: null,
    },
  ],
};

const TEST_DIRECTORIES: BrowseMedia = {
  title: 'Back Yard Low res.',
  media_class: 'channel',
  media_content_type: 'playlist',
  media_content_id: 'media-source://reolink/DAYS|01J8XHYTNH77WE3C654K03KX1F|0|sub',
  children_media_class: 'directory',
  can_play: false,
  can_expand: true,
  thumbnail: null,
  children: [
    {
      title: '2024/11/4',
      media_class: 'directory',
      media_content_type: 'playlist',
      media_content_id:
        'media-source://reolink/DAY|01J8XHYTNH77WE3C654K03KX1F|0|sub|2024|11|4',
      children_media_class: null,
      can_play: false,
      can_expand: true,
      thumbnail: null,
    },
    {
      title: '2024/11/5',
      media_class: 'directory',
      media_content_type: 'playlist',
      media_content_id:
        'media-source://reolink/DAY|01J8XHYTNH77WE3C654K03KX1F|0|sub|2024|11|5',
      children_media_class: null,
      can_play: false,
      can_expand: true,
      thumbnail: null,
    },
    {
      title: '2024/11/6',
      media_class: 'directory',
      media_content_type: 'playlist',
      media_content_id:
        'media-source://reolink/DAY|01J8XHYTNH77WE3C654K03KX1F|0|sub|2024|11|6',
      children_media_class: null,
      can_play: false,
      can_expand: true,
      thumbnail: null,
    },
  ],
};

const TEST_FILES: BrowseMedia = {
  title: 'Back Yard Low res. 2024/11/4',
  media_class: 'channel',
  media_content_type: 'playlist',
  media_content_id: 'media-source://reolink/FILES|01J8XHYTNH77WE3C654K03KX1F|0|sub',
  children_media_class: 'video',
  can_play: false,
  can_expand: true,
  thumbnail: null,
  children: [
    {
      title: '21:23:53 0:00:34',
      media_class: 'video',
      media_content_type: 'video',
      media_content_id:
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052353_211_S.mp4|20241104212353|20241104212427',
      children_media_class: null,
      can_play: true,
      can_expand: false,
      thumbnail: null,
    },
    {
      title: '21:29:05 0:00:41',
      media_class: 'video',
      media_content_type: 'video',
      media_content_id:
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052905_211_S.mp4|20241104212905|20241104212946',
      children_media_class: null,
      can_play: true,
      can_expand: false,
      thumbnail: null,
    },
    {
      title: '21:35:05 0:00:41 Zebra Person Vehicle',
      media_class: 'video',
      media_content_type: 'video',
      media_content_id:
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052905_211_S.mp4|20241104213505|20241104213546',
      children_media_class: null,
      can_play: true,
      can_expand: false,
      thumbnail: null,
    },
    {
      title: '21:37:00',
      media_class: 'video',
      media_content_type: 'video',
      media_content_id:
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052905_211_S.mp4|20241104213700|20241104213700',
      children_media_class: null,
      can_play: true,
      can_expand: false,
      thumbnail: null,
    },
    {
      title: '22:04:49 0:00:35',
      media_class: 'video',
      media_content_type: 'video',
      media_content_id:
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_060449_211_S.mp4|20241104220449|20241104220524',
      children_media_class: null,
      can_play: true,
      can_expand: false,
      thumbnail: null,
    },
  ],
};

const createEngine = (options?: {
  browseMediaManager?: BrowseMediaWalker;
  entityRegistryManager?: EntityRegistryManager;
}): ReolinkCameraManagerEngine => {
  return new ReolinkCameraManagerEngine(
    options?.entityRegistryManager ?? new EntityRegistryManagerMock(),
    mock<DeviceRegistryManager>(),
    createHASSManager(),
    options?.browseMediaManager ?? new BrowseMediaWalker(),
    new CameraManagerRequestCache(),
  );
};

const cameraEntity = createRegistryEntity({
  entity_id: 'camera.office',
  unique_id: '85270002TS7D4RUP_0_main',
  platform: 'reolink',
  config_entry_id: '01J8XHYTNH77WE3C654K03KX1F',
});

const createPopulatedEngine = (): ReolinkCameraManagerEngine => {
  const entityRegistryManager = new EntityRegistryManagerMock([cameraEntity]);
  return createEngine({ entityRegistryManager });
};

const createStoreWithReolinkCamera = async (
  engine: ReolinkCameraManagerEngine,
): Promise<CameraManagerStore> => {
  const store = new CameraManagerStore();
  const camera = engine.createCamera(
    createCameraConfig({ camera_entity: 'camera.office', id: 'office' }),
  );
  await camera.initialize();
  store.setCameras([camera]);
  return store;
};

describe('ReolinkQueryResultsClassifier', () => {
  it('should correctly identify matching results', () => {
    expect(
      ReolinkQueryResultsClassifier.isReolinkEventQueryResults({
        type: QueryResultsType.Event,
        engine: Engine.Reolink,
      }),
    ).toBeTruthy();
  });

  it('should correctly identify non-matching results', () => {
    expect(
      ReolinkQueryResultsClassifier.isReolinkEventQueryResults({
        type: QueryResultsType.Event,
        engine: Engine.MotionEye,
      }),
    ).toBeFalsy();
  });
});

describe('ReolinkCameraManagerEngine', () => {
  it('should get correct engine type', () => {
    const engine = createEngine();
    expect(engine.getEngineType()).toBe('reolink');
  });

  it('should create camera', async () => {
    const engine = createPopulatedEngine();
    const config = createCameraConfig({
      camera_entity: 'camera.office',
      unique_id: 'office',
    });

    const camera = engine.createCamera(config);
    await camera.initialize();

    expect(camera.getConfig()).toBe(config);
    expect(camera.getEngine()).toBe(engine);
    expect(camera.getCapabilities()?.getRawCapabilities()).toEqual({
      '2-way-audio': false,
      clips: true,
      'remote-control-entity': true,
      live: true,
      menu: true,
      substream: true,
      trigger: true,
    });
  });

  it('should get camera metadata', () => {
    const cameraConfig = createCameraConfig({
      title: 'Office',
      camera_entity: 'camera.office',
      icon: 'mdi:camera',
    });
    const engine = createEngine();
    expect(
      engine.getCameraMetadata(createHASS(), createCameraFromConfig(cameraConfig)),
    ).toEqual({
      engineIcon: 'reolink',
      icon: {
        icon: 'mdi:camera',
        entity: 'camera.office',
        fallback: 'mdi:video',
      },
      title: 'Office',
    });
  });

  describe('should get camera endpoints', () => {
    it('should return ui endpoint', async () => {
      const engine = createPopulatedEngine();
      const camera = engine.createCamera(
        createCameraConfig({
          camera_entity: 'camera.office',
          reolink: {
            url: 'http://path-to-reolink',
          },
        }),
      );

      expect(camera.getEndpoints()).toEqual(
        expect.objectContaining({
          ui: { endpoint: 'http://path-to-reolink' },
        }),
      );
    });

    it('should return go2rtc endpoint', async () => {
      const engine = createPopulatedEngine();
      const camera = engine.createCamera(
        createCameraConfig({
          camera_entity: 'camera.office',
          go2rtc: {
            url: 'http://path-to-go2rtc',
            stream: 'stream',
          },
        }),
      );

      expect(camera.getEndpoints()).toEqual(
        expect.objectContaining({
          go2rtc: { endpoint: 'http://path-to-go2rtc/api/ws?src=stream', sign: false },
        }),
      );
    });
  });

  describe('should get events', () => {
    beforeAll(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-24T22:45:13'));
    });

    afterAll(() => {
      vi.useRealTimers();
    });

    afterEach(() => {
      vi.clearAllMocks();
    });

    describe('should get no event for unsupported features', () => {
      it.each([
        ['with favorite', { favorite: true }],
        ['with tags', { tags: new Set(['gate']) }],
        ['with what', { what: new Set(['car']) }],
        ['with where', { where: new Set(['office']) }],
        ['with hasSnapshot', { hasSnapshot: true }],
      ])('%s', async (_name: string, query: Partial<EventQuery>) => {
        const engine = createEngine();
        expect(
          (
            await engine.getEvents(createHASS(), createStore(), {
              ...query,
              source: QuerySource.Camera,
              cameraIDs: new Set(['office']),
              type: QueryType.Event,
            })
          ).results,
        ).toBeNull();
      });
    });

    it('should get events successfully without cache', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES)
        .mockResolvedValueOnce(TEST_FILES);

      const events = (
        await engine.getEvents(
          createHASS(),
          store,
          {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-04T21:00:00'),
            end: new Date('2024-11-04T22:00:00'),
          },
          {
            allowCached: false,
          },
        )
      ).results;

      expect(events).toEqual(
        new Map([
          [
            {
              cameraIDs: new Set(['office']),
              end: new Date('2024-11-04T22:00:00'),
              start: new Date('2024-11-04T21:00:00'),
              source: 'camera',
              type: 'event-query',
            },
            {
              browseMedia: [
                {
                  _metadata: {
                    cameraID: 'office',
                    // Date parsed from directory '2024/11/4' + time '21:37:00' in local time
                    startTime: new Date(2024, 10, 4, 21, 37, 0),
                  },
                  can_expand: false,
                  can_play: true,
                  children_media_class: null,
                  media_class: 'video',
                  media_content_id:
                    'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052905_211_S.mp4|20241104213700|20241104213700',
                  media_content_type: 'video',
                  thumbnail: null,
                  title: '21:37:00',
                },
                {
                  _metadata: {
                    cameraID: 'office',
                    // Date parsed from directory '2024/11/4' + time '21:35:05' with duration in local time
                    endTime: new Date(2024, 10, 4, 21, 35, 46),
                    startTime: new Date(2024, 10, 4, 21, 35, 5),
                    what: ['person', 'vehicle', 'zebra'],
                  },
                  can_expand: false,
                  can_play: true,
                  children_media_class: null,
                  media_class: 'video',
                  media_content_id:
                    'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052905_211_S.mp4|20241104213505|20241104213546',
                  media_content_type: 'video',
                  thumbnail: null,
                  title: '21:35:05 0:00:41 Zebra Person Vehicle',
                },
                {
                  _metadata: {
                    cameraID: 'office',
                    // Date parsed from directory '2024/11/4' + time '21:29:05' with duration in local time
                    endTime: new Date(2024, 10, 4, 21, 29, 46),
                    startTime: new Date(2024, 10, 4, 21, 29, 5),
                  },
                  can_expand: false,
                  can_play: true,
                  children_media_class: null,
                  media_class: 'video',
                  media_content_id:
                    'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052905_211_S.mp4|20241104212905|20241104212946',
                  media_content_type: 'video',
                  thumbnail: null,
                  title: '21:29:05 0:00:41',
                },
                {
                  _metadata: {
                    cameraID: 'office',
                    // Date parsed from directory '2024/11/4' + time '21:23:53' with duration in local time
                    endTime: new Date(2024, 10, 4, 21, 24, 27),
                    startTime: new Date(2024, 10, 4, 21, 23, 53),
                  },
                  can_expand: false,
                  can_play: true,
                  children_media_class: null,
                  media_class: 'video',
                  media_content_id:
                    'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052353_211_S.mp4|20241104212353|20241104212427',
                  media_content_type: 'video',
                  thumbnail: null,
                  title: '21:23:53 0:00:34',
                },
              ],
              engine: 'reolink',
              expiry: new Date('2026-11-24T22:46:13'),
              type: 'event-results',
            },
          ],
        ]),
      );
    });

    it('should cache event requests', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES)
        .mockResolvedValueOnce(TEST_FILES);

      for (let i = 0; i < 10; i++) {
        await engine.getEvents(
          createHASS(),
          store,
          {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-04T21:00:00'),
            end: new Date('2024-11-04T22:00:00'),
          },
          {
            allowCached: true,
          },
        );
      }

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(3);
    });

    it('should cache events fetched when allowCached is false', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES)
        .mockResolvedValueOnce(TEST_FILES);

      const query = {
        source: QuerySource.Camera as const,
        type: QueryType.Event as const,
        cameraIDs: new Set(['office']),
        start: new Date('2024-11-04T21:00:00'),
        end: new Date('2024-11-04T22:00:00'),
      };

      await engine.getEvents(createHASS(), store, query, { allowCached: false });
      await engine.getEvents(createHASS(), store, query);

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(3);
    });

    it('should fetch events again once the cached results expire', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES)
        .mockResolvedValueOnce(TEST_FILES)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES)
        .mockResolvedValueOnce(TEST_FILES);

      const query = {
        source: QuerySource.Camera as const,
        type: QueryType.Event as const,
        cameraIDs: new Set(['office']),
        start: new Date('2024-11-04T21:00:00'),
        end: new Date('2024-11-04T22:00:00'),
      };

      await engine.getEvents(createHASS(), store, query);
      vi.setSystemTime(new Date('2026-11-24T22:46:14'));
      await engine.getEvents(createHASS(), store, query);
      vi.setSystemTime(new Date('2026-11-24T22:45:13'));

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(6);
    });

    it('should request high resolution if configured', async () => {
      const engine = createPopulatedEngine();
      const camera = engine.createCamera(
        createCameraConfig({
          camera_entity: 'camera.office',
          id: 'office',
          reolink: {
            media_resolution: 'high',
          },
        }),
      );
      await camera.initialize();

      const store = new CameraManagerStore();
      store.setCameras([camera]);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES)
        .mockResolvedValueOnce(TEST_FILES);

      const hass = createHASS();
      await engine.getEvents(hass, store, {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['office']),
        start: new Date('2024-11-04T21:00:00'),
        end: new Date('2024-11-04T22:00:00'),
      });

      expect(homeAssistantWSRequest).toHaveBeenCalledWith(
        hass,
        browseMediaSchema,
        expect.objectContaining({
          media_content_id:
            // Media source request will refer to 'main' not 'sub'.
            'media-source://reolink/RES|01J8XHYTNH77WE3C654K03KX1F|0|main',
        }),
      );
    });

    describe('day folders', () => {
      const DAYS_ROOT = 'media-source://reolink/RES|01J8XHYTNH77WE3C654K03KX1F|0|sub';
      const getDayID = (day: number): string => `${DAYS_ROOT}|2024|11|${day}`;
      const getTimeID = (day: number, title: string): string =>
        `202411${String(day).padStart(2, '0')}${title.slice(0, 8).replaceAll(':', '')}`;

      const createDay = (
        day: number,
        fileTitles: string[],
        otherFiles: BrowseMedia[] = [],
      ): BrowseMedia =>
        createBrowseMediaFolder({
          title: `2024/11/${day}`,
          media_content_id: getDayID(day),
          children: [
            ...otherFiles,
            ...fileTitles.map((title) =>
              createBrowseMedia({
                title,
                media_content_id: `${getDayID(day)}|${title}|${getTimeID(day, title)}|${getTimeID(day, title)}`,
              }),
            ),
          ],
        });

      const mockDays = () =>
        mockBrowseMediaTree({
          [TEST_CAMERAS.media_content_id]: TEST_CAMERAS,
          [DAYS_ROOT]: createBrowseMediaFolder({
            media_content_id: DAYS_ROOT,
            children: [createDay(4, []), createDay(5, []), createDay(6, [])],
          }),
          [getDayID(4)]: createDay(4, ['21:00:00']),
          [getDayID(5)]: createDay(5, ['10:00:00']),
          [getDayID(6)]: createDay(6, ['08:00:00', '09:00:00 0:00:30']),
        });

      const getTitles = (
        results: Map<EventQuery, QueryReturnType<EventQuery>> | null,
      ): string[] =>
        [...(results?.values() ?? [])].flatMap((result) =>
          ReolinkQueryResultsClassifier.isReolinkEventQueryResults(result)
            ? result.browseMedia.map((media) => media.title)
            : [],
        );

      it('should open the newest day first and stop once it has `limit` media', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        const { requested } = mockDays();

        const results = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            limit: 2,
          })
        ).results;

        expect(requested).toEqual([
          TEST_CAMERAS.media_content_id,
          DAYS_ROOT,
          getDayID(6),
        ]);
        expect(getTitles(results)).toEqual(['09:00:00 0:00:30', '08:00:00']);
      });

      it('should open the oldest day first and stop once it has `limit` media, when ordered oldest first', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        const { requested } = mockDays();

        const results = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            limit: 2,
            order: 'oldest-first',
          })
        ).results;

        expect(requested).toEqual([
          TEST_CAMERAS.media_content_id,
          DAYS_ROOT,
          getDayID(4),
          getDayID(5),
        ]);
        expect(getTitles(results)).toEqual(['21:00:00', '10:00:00']);
      });

      it('should open every day at once without a limit', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        const { requested, maxInFlight } = mockDays();

        const results = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
          })
        ).results;

        expect(requested).toEqual([
          TEST_CAMERAS.media_content_id,
          DAYS_ROOT,
          getDayID(4),
          getDayID(5),
          getDayID(6),
        ]);
        expect(maxInFlight()).toBe(3);
        expect(getTitles(results)).toEqual([
          '09:00:00 0:00:30',
          '08:00:00',
          '10:00:00',
          '21:00:00',
        ]);
      });

      describe('a recording that crosses midnight', () => {
        const CROSSING = createBrowseMedia({
          title: '23:59:38 0:00:23',
          media_content_id: `${DAYS_ROOT}|crossing|20241105235938|20241106000001`,
        });

        const mockCrossingDays = () =>
          mockBrowseMediaTree({
            [TEST_CAMERAS.media_content_id]: TEST_CAMERAS,
            [DAYS_ROOT]: createBrowseMediaFolder({
              media_content_id: DAYS_ROOT,
              children: [createDay(4, []), createDay(5, []), createDay(6, [])],
            }),
            [getDayID(4)]: createDay(4, ['21:00:00']),
            [getDayID(5)]: createDay(5, [], [CROSSING]),
            [getDayID(6)]: createDay(6, ['00:00:01 0:00:25'], [CROSSING]),
          });

        it('should return it once although both days list it', async () => {
          const engine = createPopulatedEngine();
          const store = await createStoreWithReolinkCamera(engine);
          mockCrossingDays();

          const results = (
            await engine.getEvents(createHASS(), store, {
              source: QuerySource.Camera,
              type: QueryType.Event,
              cameraIDs: new Set(['office']),
            })
          ).results;

          expect(getTitles(results)).toEqual([
            '00:00:01 0:00:25',
            '23:59:38 0:00:23',
            '21:00:00',
          ]);
        });

        it('should count it once towards the limit', async () => {
          const engine = createPopulatedEngine();
          const store = await createStoreWithReolinkCamera(engine);
          const { requested } = mockCrossingDays();

          const results = (
            await engine.getEvents(createHASS(), store, {
              source: QuerySource.Camera,
              type: QueryType.Event,
              cameraIDs: new Set(['office']),
              limit: 3,
            })
          ).results;

          expect(requested).toContain(getDayID(4));
          expect(getTitles(results)).toEqual([
            '00:00:01 0:00:25',
            '23:59:38 0:00:23',
            '21:00:00',
          ]);
        });
      });

      it('should count files from the same second as one towards the limit', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        mockBrowseMediaTree({
          [TEST_CAMERAS.media_content_id]: TEST_CAMERAS,
          [DAYS_ROOT]: createBrowseMediaFolder({
            media_content_id: DAYS_ROOT,
            children: [createDay(5, []), createDay(6, [])],
          }),
          [getDayID(5)]: createDay(5, ['10:00:00']),
          [getDayID(6)]: createDay(6, ['09:00:00', '09:00:00 0:00:30']),
        });

        const results = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            limit: 2,
          })
        ).results;

        expect(getTitles(results)).toEqual(['09:00:00', '10:00:00']);
      });

      it('should open the day that a query without an end starts on', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        mockDays();

        const results = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-05T09:00:00'),
          })
        ).results;

        expect(getTitles(results)).toEqual(['09:00:00 0:00:30', '08:00:00', '10:00:00']);
      });

      it.each([
        ['newest-first' as const, '09:00:00', [6, 5], ['08:00:00', '10:00:00']],
        ['oldest-first' as const, '08:00:00', [6], ['09:00:00 0:00:30']],
      ])(
        'should fetch only the media after the cursor, %s',
        async (order, cursorTime, days, titles) => {
          const engine = createPopulatedEngine();
          const store = await createStoreWithReolinkCamera(engine);
          const { requested } = mockDays();

          const results = (
            await engine.getEvents(createHASS(), store, {
              source: QuerySource.Camera,
              type: QueryType.Event,
              cameraIDs: new Set(['office']),
              limit: titles.length,
              order,
              // The cursor is taken from a file on day 6.
              cursor: {
                startTime: new Date(`2024-11-06T${cursorTime}`),
                isFolder: false,
                id: `office/2024-11-06 ${cursorTime}`,
              },
            })
          ).results;

          expect(requested).toEqual([
            TEST_CAMERAS.media_content_id,
            DAYS_ROOT,
            ...days.map(getDayID),
          ]);
          expect(getTitles(results)).toEqual(titles);
        },
      );

      it('should not fetch media older than a cursor without a start time', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        const { requested } = mockDays();

        expect(
          (
            await engine.getEvents(createHASS(), store, {
              source: QuerySource.Camera,
              type: QueryType.Event,
              cameraIDs: new Set(['office']),
              order: 'newest-first',
              cursor: { startTime: null, isFolder: false, id: 'cursor' },
            })
          ).results,
        ).toBeNull();
        expect(requested).toEqual([]);
      });
    });

    describe('file times', () => {
      const DAYS_ROOT = 'media-source://reolink/RES|01J8XHYTNH77WE3C654K03KX1F|0|sub';
      const DAY_ID = `${DAYS_ROOT}|2024|11|4`;
      const FILE_ID =
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec.mp4';

      const getFileMetadata = async (
        file: Partial<BrowseMedia>,
      ): Promise<BrowseMediaMetadata | null> => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);
        const day = createBrowseMediaFolder({
          title: '2024/11/4',
          media_content_id: DAY_ID,
          children: [createBrowseMedia(file)],
        });
        mockBrowseMediaTree({
          [TEST_CAMERAS.media_content_id]: TEST_CAMERAS,
          [DAYS_ROOT]: createBrowseMediaFolder({
            media_content_id: DAYS_ROOT,
            children: [day],
          }),
          [DAY_ID]: day,
        });

        const results = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
          })
        ).results;
        const result = [...(results?.values() ?? [])][0];
        assert(ReolinkQueryResultsClassifier.isReolinkEventQueryResults(result));
        return result.browseMedia[0]?._metadata ?? null;
      };

      it('should take the times from the media content ID when it has them', async () => {
        // A recording split at midnight, listed under the day it started.
        expect(
          await getFileMetadata({
            title: '00:03:00 0:05:00 Person',
            media_content_id: `${FILE_ID}|20241105000300|20241105000800`,
          }),
        ).toEqual({
          cameraID: 'office',
          startTime: new Date('2024-11-05T00:03:00'),
          endTime: new Date('2024-11-05T00:08:00'),
          what: ['person'],
        });
      });

      it('should ignore a file without times in its media content ID', async () => {
        expect(
          await getFileMetadata({
            title: '21:23:53 0:00:34',
            media_content_id: FILE_ID,
          }),
        ).toBeNull();
      });

      it('should ignore a file whose media content ID has an invalid start time', async () => {
        expect(
          await getFileMetadata({
            title: '21:23:53 0:00:34',
            media_content_id: `${FILE_ID}|20241304212353|20241304212427`,
          }),
        ).toBeNull();
      });

      it('should ignore a file that is not a video', async () => {
        expect(
          await getFileMetadata({
            title: '21:23:53 0:00:34',
            media_class: 'image',
            media_content_id: `${FILE_ID}|20241104212353|20241104212427`,
          }),
        ).toBeNull();
      });

      it('should read triggers after a duration of a day or more', async () => {
        expect(
          await getFileMetadata({
            title: '21:47:03 1 day, 0:00:05 Vehicle Person',
            media_content_id: `${FILE_ID}|20241104214703|20241105214708`,
          }),
        ).toEqual({
          cameraID: 'office',
          startTime: new Date('2024-11-04T21:47:03'),
          endTime: new Date('2024-11-05T21:47:08'),
          what: ['person', 'vehicle'],
        });
      });

      it('should leave the end time of a recording unknown when it is unusable', async () => {
        // The clocks went back an hour during the recording.
        expect(
          await getFileMetadata({
            title: '01:50:00 -1 day, 23:20:00 Person',
            media_content_id: `${FILE_ID}|20241104015000|20241104011000`,
          }),
        ).toEqual({
          cameraID: 'office',
          startTime: new Date('2024-11-04T01:50:00'),
          what: ['person'],
        });
        expect(
          await getFileMetadata({
            title: '01:50:00 0:05:00',
            media_content_id: `${FILE_ID}|20241104015000|20241399999999`,
          }),
        ).toEqual({
          cameraID: 'office',
          startTime: new Date('2024-11-04T01:50:00'),
        });
      });
    });

    describe('should ignore malformed directories', () => {
      it('malformed directory title', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);

        vi.mocked(homeAssistantWSRequest)
          .mockResolvedValueOnce(TEST_CAMERAS)
          .mockResolvedValueOnce({
            title: 'Back Yard Low res.',
            media_class: 'channel',
            media_content_type: 'playlist',
            media_content_id:
              'media-source://reolink/DAYS|01J8XHYTNH77WE3C654K03KX1F|0|sub',
            children_media_class: 'directory',
            can_play: false,
            can_expand: true,
            thumbnail: null,
            children: [
              {
                // Malformed date.
                title: '__MALFORMED__',
                media_class: 'directory',
                media_content_type: 'playlist',
                media_content_id:
                  'media-source://reolink/DAY|01J8XHYTNH77WE3C654K03KX1F|0|sub|2024|11|4',
                children_media_class: null,
                can_play: false,
                can_expand: true,
                thumbnail: null,
              },
            ],
          });

        const events = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-04T21:00:00'),
            end: new Date('2024-11-04T22:00:00'),
          })
        ).results;

        expect(events).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                end: new Date('2024-11-04T22:00:00'),
                start: new Date('2024-11-04T21:00:00'),
                source: 'camera',
                type: 'event-query',
              },
              {
                browseMedia: [],
                engine: 'reolink',
                expiry: new Date('2026-11-24T22:46:13'),
                type: 'event-results',
              },
            ],
          ]),
        );
      });
    });

    describe('should ignore invalid cameras', () => {
      it('camera without a config entry id', async () => {
        const entity = createRegistryEntity({
          entity_id: 'camera.office',
          unique_id: '85270002TS7D4RUP_0_main',
          platform: 'reolink',

          // Cannot fetch events without a config_entry_id.
          config_entry_id: null,
        });
        const entityRegistryManager = new EntityRegistryManagerMock([entity]);

        const engine = createEngine({ entityRegistryManager });
        const store = await createStoreWithReolinkCamera(engine);

        const events = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-04T21:00:00'),
            end: new Date('2024-11-04T22:00:00'),
          })
        ).results;

        expect(events).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                end: new Date('2024-11-04T22:00:00'),
                start: new Date('2024-11-04T21:00:00'),
                source: 'camera',
                type: 'event-query',
              },
              {
                browseMedia: [],
                engine: 'reolink',
                expiry: new Date('2026-11-24T22:46:13'),
                type: 'event-results',
              },
            ],
          ]),
        );
      });

      it('should reject requests for non-reolink cameras', async () => {
        const engine = createPopulatedEngine();

        const store = new CameraManagerStore();
        store.setCameras([
          await createInitializedCamera(createCameraConfig({ id: 'office' }), engine),
        ]);

        const hass = createHASS();
        const events = (
          await engine.getEvents(hass, store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
          })
        ).results;

        expect(events).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                source: 'camera',
                type: 'event-query',
              },
              {
                browseMedia: [],
                engine: 'reolink',
                expiry: new Date('2026-11-24T22:46:13'),
                type: 'event-results',
              },
            ],
          ]),
        );
      });

      it('should ignore no cameras', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);

        vi.mocked(homeAssistantWSRequest).mockResolvedValueOnce({
          title: 'Reolink',
          media_class: 'channel',
          media_content_type: 'playlist',
          media_content_id: 'media-source://reolink',
          children_media_class: 'directory',
          can_play: false,
          can_expand: true,
          thumbnail: null,
          children: [
            // No cameras.
          ],
        });

        const events = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-04T21:00:00'),
            end: new Date('2024-11-04T22:00:00'),
          })
        ).results;

        expect(events).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                end: new Date('2024-11-04T22:00:00'),
                start: new Date('2024-11-04T21:00:00'),
                source: 'camera',
                type: 'event-query',
              },
              {
                browseMedia: [],
                engine: 'reolink',
                expiry: new Date('2026-11-24T22:46:13'),
                type: 'event-results',
              },
            ],
          ]),
        );
      });

      it('should ignore malformed camera', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);

        vi.mocked(homeAssistantWSRequest).mockResolvedValueOnce({
          title: 'Reolink',
          media_class: 'channel',
          media_content_type: 'playlist',
          media_content_id: 'media-source://reolink',
          children_media_class: 'directory',
          can_play: false,
          can_expand: true,
          thumbnail: null,
          children: [
            {
              title: 'Back Yard',
              media_class: 'directory',
              media_content_type: 'playlist',
              media_content_id: 'media-source://reolink/__MALFORMED__',
              children_media_class: null,
              can_play: false,
              can_expand: true,
              thumbnail: null,
            },
          ],
        });

        const events = (
          await engine.getEvents(createHASS(), store, {
            source: QuerySource.Camera,
            type: QueryType.Event,
            cameraIDs: new Set(['office']),
            start: new Date('2024-11-04T21:00:00'),
            end: new Date('2024-11-04T22:00:00'),
          })
        ).results;

        expect(events).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                end: new Date('2024-11-04T22:00:00'),
                start: new Date('2024-11-04T21:00:00'),
                source: 'camera',
                type: 'event-query',
              },
              {
                browseMedia: [],
                engine: 'reolink',
                expiry: new Date('2026-11-24T22:46:13'),
                type: 'event-results',
              },
            ],
          ]),
        );
      });
    });
  });

  describe('should generate media from events', () => {
    it('should generate media successfully', () => {
      stubDateTimeLocale({ language: 'es', time_format: '24' });

      const query: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['office']),
        start: new Date('2024-11-04T21:00:00'),
        end: new Date('2024-11-04T22:00:00'),
      };

      const results: ReolinkEventQueryResults = {
        browseMedia: [
          {
            _metadata: {
              cameraID: 'office',
              endTime: new Date('2024-11-04T22:00:00'),
              startTime: new Date('2024-11-04T21:00:00'),
            },
            can_expand: false,
            can_play: true,
            children_media_class: null,
            media_class: 'video',
            media_content_id:
              'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052353_211_S.mp4',
            media_content_type: 'video',
            thumbnail: null,
            title: '21:23:53 1:00:00',
          },
        ],
        engine: Engine.Reolink,
        type: QueryResultsType.Event,
      };

      const store = new CameraManagerStore();
      const engine = createEngine();
      const media = engine.generateMediaFromEvents(createHASS(), store, query, results);
      expect(media?.length).toBe(1);
      expect(media?.[0].getCameraID()).toBe('office');
      expect(media?.[0].getStartTime()).toEqual(new Date('2024-11-04T21:00:00'));
      expect(media?.[0].getEndTime()).toEqual(new Date('2024-11-04T22:00:00'));
      expect(media?.[0].getID()).toBe('office/2024-11-04 21:00:00');
      expect(media?.[0].getContentID()).toBe(
        'media-source://reolink/FILE|01J8XHYTNH77WE3C654K03KX1F|0|sub|Rec_20241105_052353_211_S.mp4',
      );
      expect(media?.[0].getTitle()).toBe('4 nov 2024, 21:00');
    });

    it('should reject non-reolink results', () => {
      const query: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['office']),
        start: new Date('2024-11-04T21:00:00'),
        end: new Date('2024-11-04T22:00:00'),
      };

      const results: QueryReturnType<EventQuery> = {
        engine: Engine.Frigate,
        type: QueryResultsType.Event,
      };

      const store = new CameraManagerStore();
      const engine = createEngine();
      const media = engine.generateMediaFromEvents(createHASS(), store, query, results);
      expect(media).toBeNull();
    });
  });

  describe('should get media metadata', () => {
    beforeAll(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2024-11-17T15:06:00'));
    });

    afterAll(() => {
      vi.useRealTimers();
    });

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('should get media metadata successfully', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES);

      const metadata = (
        await engine.getMediaMetadata(
          createHASS(),
          store,
          {
            type: QueryType.MediaMetadata,
            cameraIDs: new Set(['office']),
          },
          { allowCached: false },
        )
      ).results;

      expect(metadata).toEqual(
        new Map([
          [
            {
              cameraIDs: new Set(['office']),
              type: 'media-metadata',
            },
            {
              cached: false,
              engine: 'reolink',
              expiry: new Date('2024-11-17T15:07:00'),
              metadata: {
                days: new Set(['2024-11-06', '2024-11-05', '2024-11-04']),
              },
              type: 'media-metadata-results',
            },
          ],
        ]),
      );
    });

    it('should cache media metadata', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES);

      for (let i = 0; i < 10; i++) {
        await engine.getMediaMetadata(
          createHASS(),
          store,
          {
            type: QueryType.MediaMetadata,
            cameraIDs: new Set(['office']),
          },
          { allowCached: true },
        );
      }

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(2);
    });

    it('should cache media metadata fetched when allowCached is false', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);

      vi.mocked(homeAssistantWSRequest)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES);

      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['office']),
      };

      await engine.getMediaMetadata(createHASS(), store, query, { allowCached: false });
      await engine.getMediaMetadata(createHASS(), store, query);

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(2);
    });

    describe('should ignore invalid cameras', () => {
      it('should get no metdata for camera without a config entry id', async () => {
        const entity = createRegistryEntity({
          entity_id: 'camera.office',
          unique_id: '85270002TS7D4RUP_0_main',
          platform: 'reolink',

          // Cannot fetch events without a config_entry_id.
          config_entry_id: null,
        });
        const entityRegistryManager = new EntityRegistryManagerMock([entity]);

        const engine = createEngine({ entityRegistryManager });
        const store = await createStoreWithReolinkCamera(engine);

        const metadata = (
          await engine.getMediaMetadata(createHASS(), store, {
            type: QueryType.MediaMetadata,
            cameraIDs: new Set(['office']),
          })
        ).results;

        expect(metadata).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                type: 'media-metadata',
              },
              {
                cached: false,
                engine: 'reolink',
                expiry: new Date('2024-11-17T15:07:00'),
                metadata: {},
                type: 'media-metadata-results',
              },
            ],
          ]),
        );
      });

      it('should get no metdata for non-reolink camera', async () => {
        const engine = createPopulatedEngine();

        const store = new CameraManagerStore();
        store.setCameras([
          await createInitializedCamera(createCameraConfig({ id: 'office' }), engine),
        ]);

        const metadata = (
          await engine.getMediaMetadata(createHASS(), store, {
            type: QueryType.MediaMetadata,
            cameraIDs: new Set(['office']),
          })
        ).results;

        expect(metadata).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                type: 'media-metadata',
              },
              {
                cached: false,
                engine: 'reolink',
                expiry: new Date('2024-11-17T15:07:00'),
                metadata: {},
                type: 'media-metadata-results',
              },
            ],
          ]),
        );
      });
    });

    describe('should ignore malformed directories', () => {
      it('malformed directory title', async () => {
        const engine = createPopulatedEngine();
        const store = await createStoreWithReolinkCamera(engine);

        vi.mocked(homeAssistantWSRequest)
          .mockResolvedValueOnce(TEST_CAMERAS)
          .mockResolvedValueOnce({
            title: 'Back Yard Low res.',
            media_class: 'channel',
            media_content_type: 'playlist',
            media_content_id:
              'media-source://reolink/DAYS|01J8XHYTNH77WE3C654K03KX1F|0|sub',
            children_media_class: 'directory',
            can_play: false,
            can_expand: true,
            thumbnail: null,
            children: [
              {
                // Malformed date.
                title: '__MALFORMED__',
                media_class: 'directory',
                media_content_type: 'playlist',
                media_content_id:
                  'media-source://reolink/DAY|01J8XHYTNH77WE3C654K03KX1F|0|sub|2024|11|4',
                children_media_class: null,
                can_play: false,
                can_expand: true,
                thumbnail: null,
              },
            ],
          });

        const metadata = (
          await engine.getMediaMetadata(createHASS(), store, {
            type: QueryType.MediaMetadata,
            cameraIDs: new Set(['office']),
          })
        ).results;

        expect(metadata).toEqual(
          new Map([
            [
              {
                cameraIDs: new Set(['office']),
                type: 'media-metadata',
              },
              {
                cached: false,
                engine: 'reolink',
                expiry: new Date('2024-11-17T15:07:00'),
                metadata: {},
                type: 'media-metadata-results',
              },
            ],
          ]),
        );
      });
    });
  });

  describe('when a request fails', () => {
    const error = new Error('request failed');
    const failure = { error, source: QuerySource.Camera, ids: new Set(['office']) };

    afterEach(() => {
      vi.clearAllMocks();
    });

    it('should return the events of the other cameras', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);
      vi.mocked(homeAssistantWSRequest).mockRejectedValueOnce(error);

      const { results, failures } = await engine.getEvents(createHASS(), store, {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['office', 'other']),
        start: new Date('2024-11-04T21:00:00'),
        end: new Date('2024-11-04T22:00:00'),
      });

      expect([...(results?.keys() ?? [])].map((query) => query.cameraIDs)).toEqual([
        new Set(['other']),
      ]);
      expect(failures).toEqual([failure]);
    });

    it('should not cache the metadata of a call with a failed request', async () => {
      const engine = createPopulatedEngine();
      const store = await createStoreWithReolinkCamera(engine);
      const query = {
        type: QueryType.MediaMetadata as const,
        cameraIDs: new Set(['office']),
      };
      vi.mocked(homeAssistantWSRequest)
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(TEST_CAMERAS)
        .mockResolvedValueOnce(TEST_DIRECTORIES);

      const first = await engine.getMediaMetadata(createHASS(), store, query);
      const second = await engine.getMediaMetadata(createHASS(), store, query);

      expect(first.results?.get(query)?.metadata).toEqual({});
      expect(first.failures).toEqual([failure]);
      expect(second.results?.get(query)?.metadata.days?.size).toBe(3);
      expect(second.failures).toEqual([]);
    });
  });
});
