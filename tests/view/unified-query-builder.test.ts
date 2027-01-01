import { assert, describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManager } from '../../src/camera-manager/manager';
import type { CameraManagerStore } from '../../src/camera-manager/store';
import { QueryType } from '../../src/camera-manager/types';
import type { ConfigManager } from '../../src/card-controller/config/config-manager';
import type { FoldersManager } from '../../src/card-controller/folders/manager';
import type {
  FolderPathLevel,
  FolderQuery,
} from '../../src/card-controller/folders/types';
import type { FolderConfig } from '../../src/config/schema/folders';
import type { PerformanceConfig } from '../../src/config/schema/performance';
import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../src/const';
import { QuerySource } from '../../src/query-source';
import { createLastSpan } from '../../src/view/unified-query';
import {
  MediaTypeSpec,
  UnifiedQueryBuilder,
} from '../../src/view/unified-query-builder';
import { createCapabilities } from '../camera-manager/test-utils';
import {
  createCameraConfig,
  createConfig,
  createPerformanceConfig,
} from '../config/test-utils';
import { createFolder } from '../test-utils';
import { isRecordingQuery, isReviewQuery } from './test-utils';

// Helper to create FolderQuery for tests
const createFolderQueryParams = (
  folder: FolderConfig,
  path: [FolderPathLevel, ...FolderPathLevel[]],
): FolderQuery => ({
  source: QuerySource.Folder,
  folder,
  path,
});

const createMocks = () => {
  const cameraManager = mock<CameraManager>();
  const foldersManager = mock<FoldersManager>();
  const store = mock<CameraManagerStore>();

  cameraManager.getStore.mockReturnValue(store);
  cameraManager.getDefaultQueryParameters.mockReturnValue({});

  store.getCameraIDs.mockReturnValue(new Set());
  store.getCameraIDsWithCapability.mockReturnValue(new Set());
  store.getAllDependentCameras.mockReturnValue(new Set());
  store.getCameraConfig.mockReturnValue(createCameraConfig());
  foldersManager.getFolders.mockImplementation(() =>
    new Map<string, FolderConfig>().entries(),
  );

  // By default, make getCameraCapabilities return a set of capabilities that
  // matches everything, unless the test mocks it otherwise.
  cameraManager.getCameraCapabilities.mockReturnValue(
    createCapabilities({
      clips: true,
      snapshots: true,
      recordings: true,
      reviews: true,
    }),
  );

  return { cameraManager, foldersManager, store };
};

const createBuilder = (
  cameraManager: CameraManager,
  foldersManager: FoldersManager,
  configManager?: ConfigManager,
): UnifiedQueryBuilder =>
  new UnifiedQueryBuilder({
    getCameraManager: () => cameraManager,
    getFoldersManager: () => foldersManager,
    getConfigManager: () => configManager ?? mock<ConfigManager>(),
  });

describe('MediaTypeSpec', () => {
  describe('factory helpers', () => {
    it('clips() returns correct spec', () => {
      expect(MediaTypeSpec.clips()).toEqual({
        mediaType: 'events',
        eventsSubtype: 'clips',
      });
    });

    it('snapshots() returns correct spec', () => {
      expect(MediaTypeSpec.snapshots()).toEqual({
        mediaType: 'events',
        eventsSubtype: 'snapshots',
      });
    });

    it('recordings() returns correct spec', () => {
      expect(MediaTypeSpec.recordings()).toEqual({ mediaType: 'recordings' });
    });

    it('reviews() returns correct spec', () => {
      expect(MediaTypeSpec.reviews()).toEqual({ mediaType: 'reviews' });
    });
  });
});

describe('UnifiedQueryBuilder', () => {
  describe('buildClipsQuery', () => {
    it('should return query with no nodes when empty camera IDs', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildClipsQuery(new Set());
      expect(query).toBeNull();
    });

    it('should build clips query with hasClip=true', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildClipsQuery(new Set(['camera1']));

      assert(query);
      expect(query.getNodes()).toHaveLength(1);
      expect(query.getNodes()[0]).toMatchObject({
        source: QuerySource.Camera,
        type: QueryType.Event,
        hasClip: true,
        cameraIDs: new Set(['camera1']),
      });
      expect(query.getNodes()[0]).not.toHaveProperty('hasSnapshot');
    });

    it('should apply all MediaQueryBuildOptions', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const start = new Date('2024-01-01');
      const end = new Date('2024-01-02');

      const query = builder.buildClipsQuery(new Set(['camera1']), {
        start,
        end,
        span: createLastSpan(25),
      });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        start,
        end,
      });
      expect(query.getSpan()).toEqual(createLastSpan(25));
    });
  });

  describe('buildSnapshotsQuery', () => {
    it('should build snapshots query with hasSnapshot=true', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildSnapshotsQuery(new Set(['camera1']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasSnapshot: true,
      });
      expect(query.getNodes()[0]).not.toHaveProperty('hasClip');
    });
  });

  describe('buildEventsQuery', () => {
    it('should build events query without clip/snapshot filter', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildEventsQuery(new Set(['camera1']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Event });
      expect(query.getNodes()[0]).not.toHaveProperty('hasClip');
      expect(query.getNodes()[0]).not.toHaveProperty('hasSnapshot');
    });
  });

  describe('buildRecordingsQuery', () => {
    it('should return null if no camera IDs provided', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      expect(builder.buildRecordingsQuery(new Set())).toBeNull();
    });

    it('should build recordings query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildRecordingsQuery(new Set(['camera1']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Recording,
        cameraIDs: new Set(['camera1']),
      });
    });

    it('should apply options to recordings query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildRecordingsQuery(new Set(['camera1']), {
        span: createLastSpan(10),
      });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Recording });
      expect(query.getSpan()).toEqual(createLastSpan(10));
    });
  });

  describe('buildReviewsQuery', () => {
    it('should return query with no nodes when empty camera IDs', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildReviewsQuery(new Set());
      expect(query).toBeNull();
    });

    it('should build reviews query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildReviewsQuery(new Set(['camera1']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Review });
    });

    it('should apply the span option', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildReviewsQuery(new Set(['camera1']), {
        span: createLastSpan(20),
      });

      assert(query);
      expect(query.getSpan()).toEqual(createLastSpan(20));
    });

    it('should apply reviewed option', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildReviewsQuery(new Set(['camera1']), {
        reviewed: true,
      });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Review,
        reviewed: true,
      });
    });

    it('should apply reviewed=false option', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildReviewsQuery(new Set(['camera1']), {
        reviewed: false,
      });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Review,
        reviewed: false,
      });
    });
  });

  describe('getAllMediaCapableCameraIDs', () => {
    it('should return cameras with any media capability', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera1', 'camera2']));

      const builder = createBuilder(cameraManager, foldersManager);
      const result = builder.getAllMediaCapableCameraIDs();

      expect(result).toEqual(new Set(['camera1', 'camera2']));
      expect(store.getCameraIDsWithCapability).toHaveBeenCalledWith({
        anyCapabilities: ['clips', 'snapshots', 'recordings', 'reviews'],
      });
    });
  });

  describe('buildFilterQuery', () => {
    it('should use default cameras when null provided', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(null, new Set(['clips']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
      });
    });

    it('should use default media types when null provided', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(new Set(['camera.office']), null);

      assert(query);

      // clips, snapshots, recordings, reviews
      expect(query.getNodes()).toHaveLength(4);
    });

    it('should build clips filter query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(
        new Set(['camera.office']),
        new Set(['clips']),
      );

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasClip: true,
      });
    });

    it('should build snapshots filter query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(
        new Set(['camera.office']),
        new Set(['snapshots']),
      );

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasSnapshot: true,
      });
    });

    it('should build recordings filter query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(
        new Set(['camera.office']),
        new Set(['recordings']),
      );

      assert(query);
      assert(isRecordingQuery(query.getNodes()[0]));
    });

    it('should build reviews filter query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(
        new Set(['camera.office']),
        new Set(['reviews']),
      );

      assert(query);
      assert(isReviewQuery(query.getNodes()[0]));
    });

    it('should apply all filter options', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const start = new Date('2024-01-01');
      const end = new Date('2024-01-02');
      const tags = new Set(['tag1']);
      const what = new Set(['person']);
      const where = new Set(['zone1']);

      const query = builder.buildFilterQuery(
        new Set(['camera.office']),
        new Set(['clips']),
        {
          start,
          end,
          span: createLastSpan(5),
          favorite: true,
          tags,
          what,
          where,
          reviewed: false,
        },
      );

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        start,
        end,
        favorite: true,
        tags,
        what,
        where,
        reviewed: false,
      });
      expect(query.getSpan()).toEqual(createLastSpan(5));
    });

    it('should apply reviewed option to reviews query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);

      const query = builder.buildFilterQuery(
        new Set(['camera.office']),
        new Set(['reviews']),
        {
          reviewed: true,
        },
      );

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Review,
        reviewed: true,
      });
    });

    it('should return null when no cameras available', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFilterQuery(new Set(), null);

      expect(query).toBeNull();
    });

    describe('filter application', () => {
      it('should apply filters to query nodes', () => {
        const { cameraManager, foldersManager } = createMocks();
        const builder = createBuilder(cameraManager, foldersManager);

        const query = builder.buildFilterQuery(
          new Set(['camera.office']),
          new Set(['clips']),
          {
            favorite: true,
            tags: new Set(['tag']),
          },
        );

        assert(query);
        const nodes = query.getNodes();
        expect(nodes).toHaveLength(1);
        expect(nodes[0].favorite).toBe(true);
        expect(nodes[0].tags).toEqual(new Set(['tag']));
      });

      it('should apply reviewed filter to reviews', () => {
        const { cameraManager, foldersManager } = createMocks();
        const builder = createBuilder(cameraManager, foldersManager);

        const query = builder.buildFilterQuery(
          new Set(['camera.office']),
          new Set(['reviews']),
          {
            reviewed: true,
          },
        );

        assert(query);
        const nodes = query.getNodes();
        expect(nodes).toHaveLength(1);
        expect(nodes[0].reviewed).toBe(true);
      });

      it('should apply what/where filters', () => {
        const { cameraManager, foldersManager } = createMocks();
        const builder = createBuilder(cameraManager, foldersManager);

        const query = builder.buildFilterQuery(
          new Set(['camera.office']),
          new Set(['clips']),
          {
            what: new Set(['person']),
            where: new Set(['zone']),
          },
        );

        assert(query);
        const nodes = query.getNodes();
        expect(nodes).toHaveLength(1);
        expect(nodes[0].what).toEqual(new Set(['person']));
        expect(nodes[0].where).toEqual(new Set(['zone']));
      });

      it('should apply severity filter', () => {
        const { cameraManager, foldersManager } = createMocks();
        const builder = createBuilder(cameraManager, foldersManager);

        const query = builder.buildFilterQuery(
          new Set(['camera.office']),
          new Set(['clips']),
          {
            severity: new Set(['high']),
          },
        );

        assert(query);
        const nodes = query.getNodes();
        expect(nodes).toHaveLength(1);
        expect(nodes[0].severity).toEqual(new Set(['high']));
      });
    });
  });

  describe('buildDefaultFolderQuery', () => {
    it('should build query from folder manager params', () => {
      const { cameraManager, foldersManager } = createMocks();
      const folder = createFolder({ id: 'folder1', title: 'Test' });
      const path: [FolderPathLevel] = [{}];

      foldersManager.getFolder.mockReturnValue(folder);
      foldersManager.getDefaultQueryParameters.mockReturnValue(
        createFolderQueryParams(folder, path),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultFolderQuery('folder1');

      assert(query);
      expect(query.hasNodes()).toBe(true);
      expect(foldersManager.getFolder).toHaveBeenCalledWith('folder1');
    });

    it('should set the span of the query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const folder = createFolder({ id: 'folder1', title: 'Test' });

      foldersManager.getFolder.mockReturnValue(folder);
      foldersManager.getDefaultQueryParameters.mockReturnValue(
        createFolderQueryParams(folder, [{}]),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultFolderQuery('folder1', {
        span: createLastSpan(50),
      });

      expect(query?.getSpan()).toEqual(createLastSpan(50));
    });

    it('should return empty query when folder not found', () => {
      const { cameraManager, foldersManager } = createMocks();
      foldersManager.getFolder.mockReturnValue(null);

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultFolderQuery('nonexistent');
      expect(query).toBeNull();
    });

    it('should return empty query when no default params', () => {
      const { cameraManager, foldersManager } = createMocks();
      const folder = createFolder({ id: 'folder1', title: 'Test' });
      foldersManager.getFolder.mockReturnValue(folder);
      foldersManager.getDefaultQueryParameters.mockReturnValue(null);

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultFolderQuery('folder1');
      expect(query).toBeNull();
    });
  });

  describe('buildFolderQuery', () => {
    it('should build query from a folder query node', () => {
      const { cameraManager, foldersManager } = createMocks();
      const folder = createFolder({ id: 'folder1', title: 'Test' });
      const node = createFolderQueryParams(folder, [{}]);

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildFolderQuery(node);

      expect(query.getNodes()).toEqual([node]);
      expect(query.getSpan()).toBeNull();
    });

    it('should set the span of the query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const folder = createFolder({ id: 'folder1', title: 'Test' });
      const node = createFolderQueryParams(folder, [{}]);

      const builder = createBuilder(cameraManager, foldersManager);

      expect(builder.buildFolderQuery(node, createLastSpan(50)).getSpan()).toEqual(
        createLastSpan(50),
      );
    });
  });

  describe('buildDefaultCameraQuery', () => {
    it('should use the camera and the cameras it depends on', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getAllDependentCameras.mockReturnValue(new Set(['camera.office', 'dep1']));
      cameraManager.getCameraCapabilities.mockReturnValue(null);

      const builder = createBuilder(cameraManager, foldersManager);
      builder.buildDefaultCameraQuery('camera.office');

      expect(store.getAllDependentCameras).toHaveBeenCalledWith('camera.office');
    });

    it('should apply the span option', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getAllDependentCameras.mockReturnValue(new Set(['camera.office']));
      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultCameraQuery('camera.office', {
        span: createLastSpan(35),
      });

      assert(query);
      expect(query.getSpan()).toEqual(createLastSpan(35));
    });

    it('should not include folders that the camera does not reference', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getAllDependentCameras.mockReturnValue(new Set(['camera.office']));
      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true }),
      );
      const folder = createFolder({ id: 'exports' });
      foldersManager.getFolders.mockImplementation(() =>
        new Map([['exports', folder]]).entries(),
      );
      foldersManager.getDefaultQueryParameters.mockReturnValue(
        createFolderQueryParams(folder, [{}]),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultCameraQuery('camera.office');

      expect(query?.getFolderQueries()).toEqual([]);
    });
  });

  describe('buildDefaultQuery', () => {
    it('should return null when no cameras available', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query).toBeNull();
    });

    it('should use every camera', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office', 'cam2']));
      cameraManager.getCameraCapabilities.mockReturnValue(null);

      const builder = createBuilder(cameraManager, foldersManager);
      builder.buildDefaultQuery();

      expect(store.getCameraIDs).toHaveBeenCalled();
    });

    it('should build reviews query for camera with reviews capability', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ reviews: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      assert(isReviewQuery(query.getNodes()[0]));
    });

    it('should apply reviewed filter from config for reviews query', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto', reviewed: 'unreviewed' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ reviews: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Review,
        reviewed: false,
      });
    });

    it('should apply reviewed=true filter from config', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto', reviewed: 'reviewed' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ reviews: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Review,
        reviewed: true,
      });
    });

    it('should not apply reviewed filter when config is all', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto', reviewed: 'all' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ reviews: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      assert(isReviewQuery(query.getNodes()[0]));
      expect(query.getNodes()[0]).not.toHaveProperty('reviewed');
    });

    it('should not apply reviewed filter to non-review queries', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({
          media: { type: 'auto', reviewed: 'unreviewed' },
        }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasClip: true,
      });
      expect(query.getNodes()[0]).not.toHaveProperty('reviewed');
    });

    it('should build clips query for camera with clips capability', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasClip: true,
      });
    });

    it('should build snapshots query for camera with only snapshots', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ snapshots: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasSnapshot: true,
      });
    });

    it('should build recordings query for camera with only recordings', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ recordings: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      assert(isRecordingQuery(query.getNodes()[0]));
    });

    it('should respect explicit recordings media type config', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'recordings' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ recordings: true, reviews: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      assert(isRecordingQuery(query.getNodes()[0]));
    });

    it('should respect explicit reviews media type config', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'reviews' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ reviews: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      assert(isReviewQuery(query.getNodes()[0]));
    });

    it('should handle explicit events type with clips', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'events', events_type: 'clips' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasClip: true,
      });
    });

    it('should handle explicit events type with snapshots', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'events', events_type: 'snapshots' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ snapshots: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasSnapshot: true,
      });
    });

    it('should handle events_type=all with both capabilities', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'events', events_type: 'all' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true, snapshots: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Event });
      // Both capabilities present with 'all' means no specific filter
      expect(query.getNodes()[0]).not.toHaveProperty('hasClip');
      expect(query.getNodes()[0]).not.toHaveProperty('hasSnapshot');
    });

    it('should handle events_type=all with only clips', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'events', events_type: 'all' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ clips: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasClip: true,
      });
    });

    it('should handle events_type=all with only snapshots', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'events', events_type: 'all' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ snapshots: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasSnapshot: true,
      });
    });

    it('should apply the span option', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'recordings' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(
        createCapabilities({ recordings: true }),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery({ span: createLastSpan(15) });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Recording });
      expect(query.getSpan()).toEqual(createLastSpan(15));
    });

    it('should return null when camera has no capabilities', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      cameraManager.getCameraCapabilities.mockReturnValue(null);

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query).toBeNull();
    });

    it('should return null for auto mode when no matching capabilities', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'auto' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(createCapabilities());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query).toBeNull();
    });

    it('should include folders that no camera references', () => {
      const { cameraManager, foldersManager } = createMocks();
      const folder = createFolder({ id: 'exports' });
      const params = createFolderQueryParams(folder, [{}]);
      foldersManager.getFolders.mockImplementation(() =>
        new Map([['exports', folder]]).entries(),
      );
      foldersManager.getDefaultQueryParameters.mockReturnValue(params);

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query?.getFolderQueries()).toEqual([params]);
    });

    it('should include each folder only once regardless of how many cameras reference it', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.front', 'camera.back']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'folder' } }),
      );
      const folder = createFolder({ id: 'recordings' });
      const params = createFolderQueryParams(folder, [{}]);
      foldersManager.getFolder.mockReturnValue(folder);
      foldersManager.getFolders.mockImplementation(() =>
        new Map([['recordings', folder]]).entries(),
      );
      foldersManager.getDefaultQueryParameters.mockReturnValue(params);

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query?.getFolderQueries()).toEqual([params]);
    });

    it('should apply a time range to camera and folder queries alike', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.folder', 'camera.clips']));
      store.getCameraConfig.mockImplementation((cameraID) =>
        createCameraConfig({
          media: { type: cameraID === 'camera.folder' ? 'folder' : 'events' },
        }),
      );

      const folder = createFolder({ id: 'folder1' });
      const params = createFolderQueryParams(folder, [{}]);
      foldersManager.getFolder.mockReturnValue(folder);
      foldersManager.getDefaultQueryParameters.mockReturnValue(params);

      const start = new Date('2026-11-12T00:00:00');
      const end = new Date('2026-11-12T23:59:59.999');
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery({ start, end });

      expect(query?.getFolderQueries()).toEqual([{ ...params, start, end }]);
      expect(query?.getMediaQueries()).toEqual([
        {
          source: QuerySource.Camera,
          type: QueryType.Event,
          cameraIDs: new Set(['camera.clips']),
          start,
          end,
        },
      ]);
    });

    it('should build folder query for folder media type', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'folder', folders: ['folder1'] } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(createCapabilities());

      const folder = createFolder({ id: 'folder1', title: 'Test Folder' });
      const path: [FolderPathLevel] = [{}];

      foldersManager.getFolder.mockReturnValue(folder);
      foldersManager.getDefaultQueryParameters.mockReturnValue(
        createFolderQueryParams(folder, path),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        source: QuerySource.Folder,
        folder: expect.objectContaining({ id: 'folder1' }),
      });
    });

    it('should build default folder query for folder media type without specific folders', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'folder' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(createCapabilities());

      const folder = createFolder({ id: 'default-folder', title: 'Default' });
      const path: [FolderPathLevel] = [{}];

      // Mock getting the default folder (id undefined)
      foldersManager.getFolder.calledWith(undefined).mockReturnValue(folder);
      foldersManager.getDefaultQueryParameters.mockReturnValue(
        createFolderQueryParams(folder, path),
      );

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        source: QuerySource.Folder,
        folder: expect.objectContaining({ id: 'default-folder' }),
      });
    });

    it('should return null when events type specified but no clips/snapshots capability', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'events', events_type: 'clips' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(createCapabilities());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query).toBeNull();
    });

    it('should return null when recordings type specified but no recordings capability', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'recordings' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(createCapabilities());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query).toBeNull();
    });

    it('should return null when reviews type specified but no reviews capability', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({ media: { type: 'reviews' } }),
      );

      cameraManager.getCameraCapabilities.mockReturnValue(createCapabilities());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      expect(query).toBeNull();
    });
  });

  describe('buildMediaQuery', () => {
    it('should build clips query', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('events', { eventsSubtype: 'clips' });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasClip: true,
      });
    });

    it('should build snapshots query', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('events', {
        eventsSubtype: 'snapshots',
      });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        hasSnapshot: true,
      });
    });

    it('should build recordings query', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('recordings');

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Recording });
    });

    it('should build reviews query', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('reviews');

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Review });
    });

    it('should use dependent cameras when cameraID provided', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getAllDependentCameras.mockReturnValue(new Set(['camera.office', 'dep1']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('events', {
        cameraID: 'camera.office',
        eventsSubtype: 'clips',
      });

      assert(query);
      expect(store.getAllDependentCameras).toHaveBeenCalledWith(
        'camera.office',
        'clips',
      );
    });

    it('should apply the span option', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('recordings', {
        span: createLastSpan(30),
      });

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Recording });
      expect(query.getSpan()).toEqual(createLastSpan(30));
    });

    it('should return null when no capable cameras', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set());

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('events', { eventsSubtype: 'clips' });

      expect(query).toBeNull();
    });

    it('should return null for folder media type', () => {
      const { cameraManager, foldersManager } = createMocks();

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('folder');

      expect(query).toBeNull();
    });

    it('should handle events without subtype', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(new Set(['camera.office']));

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('events');

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Event });
      expect(query.getNodes()[0]).not.toHaveProperty('hasClip');
      expect(query.getNodes()[0]).not.toHaveProperty('hasSnapshot');

      expect(store.getCameraIDsWithCapability).toHaveBeenCalledWith({
        anyCapabilities: ['clips', 'snapshots'],
      });
    });

    it('should skip cameras without capabilities', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDsWithCapability.mockReturnValue(
        new Set(['capable', 'not-capable']),
      );

      cameraManager.getCameraCapabilities.mockImplementation((id) => {
        if (id === 'capable') {
          return createCapabilities({ clips: true });
        }
        return null;
      });

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildCameraMediaQuery('events', { eventsSubtype: 'clips' });

      assert(query);
      expect(query.getNodes()).toHaveLength(1);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        cameraIDs: new Set(['capable']),
      });
    });

    it('should build folder query when camera media type is folder', () => {
      const { cameraManager, foldersManager, store } = createMocks();
      store.getCameraIDs.mockReturnValue(new Set(['cam1']));
      store.getCameraConfig.mockReturnValue(
        createCameraConfig({
          media: { type: 'folder', folders: ['good', 'bad'] },
        }),
      );

      foldersManager.getFolder.mockImplementation((id) => {
        if (id === 'good') {
          return createFolder({ id });
        }
        return null;
      });
      foldersManager.getDefaultQueryParameters.mockImplementation((folder) => {
        return folder ? createFolderQueryParams(folder, [{}]) : null;
      });

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildDefaultQuery();

      assert(query);

      // Expected result: good included, bad skipped.
      expect(query.getNodes()).toHaveLength(1);
      expect(query.getFolderQueries('good')).toHaveLength(1);
    });
  });

  describe('default parameters merging', () => {
    it('should merge what/where from multiple cameras', () => {
      const { cameraManager, foldersManager } = createMocks();
      cameraManager.getDefaultQueryParameters.mockImplementation((id) => {
        if (id === 'camera.office') {
          return { what: new Set(['person']) };
        }
        if (id === 'cam2') {
          return { what: new Set(['car']), where: new Set(['driveway']) };
        }
        return {};
      });

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildClipsQuery(new Set(['camera.office', 'cam2']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({
        type: QueryType.Event,
        what: new Set(['person', 'car']),
        where: new Set(['driveway']),
      });
    });

    it('should not include what/where when empty', () => {
      const { cameraManager, foldersManager } = createMocks();

      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildClipsQuery(new Set(['camera.office']));

      assert(query);
      expect(query.getNodes()[0]).toMatchObject({ type: QueryType.Event });

      expect(query.getNodes()[0]).not.toHaveProperty('what');
      expect(query.getNodes()[0]).not.toHaveProperty('where');
    });
  });

  describe('getDefaultQueryLimit', () => {
    it('should use the configured media chunk size', () => {
      const { cameraManager, foldersManager } = createMocks();
      const configManager = mock<ConfigManager>();
      configManager.getConfig.mockReturnValue({
        ...createConfig(),
        performance: createPerformanceConfig({ features: { media_chunk_size: 42 } }),
      });

      const builder = createBuilder(cameraManager, foldersManager, configManager);

      expect(builder.getDefaultQueryLimit()).toBe(42);
    });

    it('should use the default media chunk size without a performance config', () => {
      const { cameraManager, foldersManager } = createMocks();
      const configManager = mock<ConfigManager>();
      configManager.getConfig.mockReturnValue({
        ...createConfig(),
        performance: undefined as unknown as PerformanceConfig,
      });

      const builder = createBuilder(cameraManager, foldersManager, configManager);

      expect(builder.getDefaultQueryLimit()).toBe(MEDIA_CHUNK_SIZE_DEFAULT);
    });
  });
});
