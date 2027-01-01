import { assert, describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManager } from '../../src/camera-manager/manager';
import type { CameraManagerStore } from '../../src/camera-manager/store';
import type { ConfigManager } from '../../src/card-controller/config/config-manager';
import type { FoldersManager } from '../../src/card-controller/folders/manager';
import { QuerySource } from '../../src/query-source';
import { createLastSpan, UnifiedQuery } from '../../src/view/unified-query';
import { UnifiedQueryBuilder } from '../../src/view/unified-query-builder';
import { UnifiedQueryTransformer } from '../../src/view/unified-query-transformer';
import { createCapabilities } from '../camera-manager/test-utils';
import { createFolder } from '../test-utils';
import { isEventQuery, isFolderQuery, isRecordingQuery } from './test-utils';

const createMocks = () => {
  const cameraManager = mock<CameraManager>();
  const foldersManager = mock<FoldersManager>();
  const store = mock<CameraManagerStore>();

  cameraManager.getStore.mockReturnValue(store);
  store.getCameraIDs.mockReturnValue(new Set(['camera.office']));
  store.getAllDependentCameras.mockImplementation((id) => new Set([id]));
  cameraManager.getCameraCapabilities.mockReturnValue(
    createCapabilities({ clips: true, snapshots: true, recordings: true }),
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

describe('UnifiedQueryTransformer', () => {
  describe('stripTimeRangeAndSpan', () => {
    it('should remove the time range from camera queries and the span from the query', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildClipsQuery(new Set(['camera.office']), {
        start: new Date('2024-01-01'),
        end: new Date('2024-01-02'),
        span: createLastSpan(10),
      });
      assert(query);

      const stripped = UnifiedQueryTransformer.stripTimeRangeAndSpan(query);
      const node = stripped.getNodes()[0];
      assert(isEventQuery(node));

      expect(node).not.toHaveProperty('start');
      expect(node).not.toHaveProperty('end');
      expect(stripped.getSpan()).toBeNull();
      expect(node.cameraIDs).toEqual(new Set(['camera.office']));
    });

    it('should remove the time range from folder queries', () => {
      const folder = createFolder({ id: 'f1', title: 'Test' });
      const query = new UnifiedQuery({
        nodes: [
          {
            source: QuerySource.Folder,
            folder,
            path: [{}],
            start: new Date('2024-06-01'),
            end: new Date('2024-06-02'),
          },
        ],
      });

      const stripped = UnifiedQueryTransformer.stripTimeRangeAndSpan(query);

      expect(stripped.getNodes()).toEqual([
        { source: QuerySource.Folder, folder, path: [{}] },
      ]);
    });
  });

  describe('rebuildQuery', () => {
    it('should apply a time range to camera queries and keep the span', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildClipsQuery(new Set(['camera.office']), {
        span: createLastSpan(100),
      });
      assert(query);

      const start = new Date('2024-06-01');
      const end = new Date('2024-06-02');

      const rebuilt = UnifiedQueryTransformer.rebuildQuery(query, { start, end });

      const node = rebuilt.getNodes()[0];
      assert(isEventQuery(node));
      expect(node.start).toEqual(start);
      expect(node.end).toEqual(end);
      expect(rebuilt.getSpan()).toEqual(createLastSpan(100));
    });

    it('should apply a time range to folder queries', () => {
      const folder = createFolder({ id: 'f1', title: 'Test' });
      const query = new UnifiedQuery({
        nodes: [{ source: QuerySource.Folder, folder, path: [{}] }],
      });

      const start = new Date('2024-06-01');
      const end = new Date('2024-06-02');
      const rebuilt = UnifiedQueryTransformer.rebuildQuery(query, { start, end });

      expect(rebuilt.getNodes()).toEqual([
        { source: QuerySource.Folder, folder, path: [{}], start, end },
      ]);
    });
  });

  describe('convertToClips', () => {
    it('should convert event query to clips', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildSnapshotsQuery(new Set(['camera.office']));
      assert(query);

      const converted = UnifiedQueryTransformer.convertToClips(query);
      const node = converted.getNodes()[0];
      assert(isEventQuery(node));

      expect(node.hasClip).toBe(true);
      expect(node.hasSnapshot).toBeUndefined();
    });

    it('should not affect recording queries', () => {
      const { cameraManager, foldersManager } = createMocks();
      const builder = createBuilder(cameraManager, foldersManager);
      const query = builder.buildRecordingsQuery(new Set(['camera.office']));
      assert(query);

      const converted = UnifiedQueryTransformer.convertToClips(query);
      const node = converted.getNodes()[0];
      assert(isRecordingQuery(node));
      expect(node).not.toHaveProperty('hasClip');
    });

    it('should not affect folder queries', () => {
      const folder = createFolder({ id: 'f1', title: 'Test' });
      const query = new UnifiedQuery({
        nodes: [{ source: QuerySource.Folder, folder, path: [{}] }],
      });

      const converted = UnifiedQueryTransformer.convertToClips(query);
      const node = converted.getNodes()[0];
      assert(isFolderQuery(node));
      expect(node.folder.id).toBe('f1');
    });
  });
});
