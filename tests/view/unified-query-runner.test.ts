import { assert, describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManager } from '../../src/camera-manager/manager';
import type { FoldersManager } from '../../src/card-controller/folders/manager';
import type { ConditionStateManagerReadonlyInterface } from '../../src/condition-trigger/conditions/types';
import { QuerySource } from '../../src/query-source';
import { ViewFolder, type ViewItem, type ViewMedia } from '../../src/view/item';
import { UnifiedQuery } from '../../src/view/unified-query';
import { UnifiedQueryRunner } from '../../src/view/unified-query-runner';
import { createFolder } from '../test-utils';
import { createEventQuery, createFolderQuery, TestViewMedia } from './test-utils';

describe('UnifiedQueryRunner', () => {
  describe('execute', () => {
    it('should aggregate results from camera and folder sources', async () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();
      const conditionStateManager = mock<ConditionStateManagerReadonlyInterface>();

      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        conditionStateManager,
      );

      const cameraItem = mock<ViewMedia>();
      const folderItem = mock<ViewMedia>();

      cameraManager.executeMediaQueries.mockResolvedValue([cameraItem]);
      foldersManager.expandFolder.mockResolvedValue([folderItem]);

      const query = new UnifiedQuery();
      query.addNode(createEventQuery('camera1'));
      query.addNode(createFolderQuery('f1'));

      const results = await runner.execute(query);

      expect(results).toHaveLength(2);
      expect(results).toContain(cameraItem);
      expect(results).toContain(folderItem);

      expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
        [expect.objectContaining({ source: QuerySource.Camera })],
        expect.anything(),
      );
      expect(foldersManager.expandFolder).toHaveBeenCalledWith(
        expect.objectContaining({ source: QuerySource.Folder }),
        undefined,
        expect.objectContaining({ allowCached: undefined }),
      );
    });

    it('should sort results across all sources by time', async () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const createMedia = (id: string, startTime: string) =>
        new TestViewMedia({ id, startTime: new Date(startTime) });

      const camera = createMedia('camera', '2026-11-12T10:00:00');
      const f1Old = createMedia('f1-old', '2026-11-10T10:00:00');
      const f1New = createMedia('f1-new', '2026-11-14T10:00:00');
      const f2Old = createMedia('f2-old', '2026-11-09T10:00:00');
      const f2New = createMedia('f2-new', '2026-11-11T10:00:00');

      // Each source returns its own sorted results, and the last source does
      // not hold the most recent media.
      cameraManager.executeMediaQueries.mockResolvedValue([camera]);
      foldersManager.expandFolder
        .mockResolvedValueOnce([f1Old, f1New])
        .mockResolvedValueOnce([f2Old, f2New]);

      const query = new UnifiedQuery();
      query.addNode(createEventQuery('camera1'));
      query.addNode(createFolderQuery('f1'));
      query.addNode(createFolderQuery('f2'));

      expect(await runner.execute(query)).toEqual([f2Old, f1Old, f2New, camera, f1New]);
    });

    describe('should cut the results to the window size', () => {
      const createMedia = (id: string, startTime: string, cameraID: string) =>
        new TestViewMedia({ id, cameraID, startTime: new Date(startTime) });

      const busyOld = createMedia('busy-old', '2026-11-30T09:00:00', 'busy');
      const busyNew = createMedia('busy-new', '2026-11-30T10:00:00', 'busy');
      const quietOld = createMedia('quiet-old', '2026-11-01T10:00:00', 'quiet');
      const quietNew = createMedia('quiet-new', '2026-11-30T09:30:00', 'quiet');
      const folderOld = new TestViewMedia({
        id: 'folder-old',
        folder: createFolder(),
        startTime: new Date('2026-01-01T10:00:00'),
      });
      const folderNew = new TestViewMedia({
        id: 'folder-new',
        folder: createFolder(),
        startTime: new Date('2026-11-30T09:45:00'),
      });

      const execute = async (limit?: number): Promise<ViewItem[]> => {
        const cameraManager = mock<CameraManager>();
        cameraManager.executeMediaQueries.mockResolvedValue([
          quietOld,
          busyOld,
          quietNew,
          busyNew,
        ]);
        const foldersManager = mock<FoldersManager>();
        foldersManager.expandFolder.mockResolvedValue([folderOld, folderNew]);

        return await new UnifiedQueryRunner(
          cameraManager,
          foldersManager,
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(
          new UnifiedQuery({
            nodes: [
              createEventQuery('busy'),
              createEventQuery('quiet'),
              createFolderQuery('f1'),
            ],
            limit,
          }),
        );
      };

      it('should keep the newest camera and folder items in aggregate up to the limit', async () => {
        expect(await execute(2)).toEqual([folderNew, busyNew]);
      });

      it('should keep every item when there is no limit', async () => {
        expect(await execute()).toEqual([
          folderOld,
          quietOld,
          busyOld,
          quietNew,
          folderNew,
          busyNew,
        ]);
      });
    });

    it.each([
      ['with the limit', 2, { limit: 2 }],
      ['without a limit', undefined, {}],
    ])('should run every query %s', async (_name, limit, expected) => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();

      await new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      ).execute(
        new UnifiedQuery({
          nodes: [
            createEventQuery('busy'),
            createEventQuery('quiet'),
            createFolderQuery('f1'),
          ],
          limit,
        }),
      );

      expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
        [
          { ...createEventQuery('busy'), ...expected },
          { ...createEventQuery('quiet'), ...expected },
        ],
        expect.anything(),
      );
      expect(foldersManager.expandFolder).toHaveBeenCalledWith(
        { ...createFolderQuery('f1'), ...expected },
        undefined,
        expect.anything(),
      );
    });

    it('should handle empty query gracefully', async () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const results = await runner.execute(new UnifiedQuery());
      expect(results).toHaveLength(0);
      expect(cameraManager.executeMediaQueries).not.toHaveBeenCalled();
      expect(foldersManager.expandFolder).not.toHaveBeenCalled();
    });

    it('should handle null returns from managers', async () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      cameraManager.executeMediaQueries.mockResolvedValue(null);
      foldersManager.expandFolder.mockResolvedValue(null);

      const query = new UnifiedQuery();
      query.addNode(createEventQuery('camera1'));
      query.addNode(createFolderQuery('f1'));

      const results = await runner.execute(query);

      expect(results).toHaveLength(0);
    });

    it('should pass options to managers', async () => {
      const cameraManager = mock<CameraManager>();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        mock<FoldersManager>(),
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery();
      query.addNode(createEventQuery('camera1'));

      await runner.execute(query, { allowCached: false });

      expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ allowCached: false }),
      );
    });
  });

  describe('areResultsFresh', () => {
    it('should return true if managers report fresh', () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();
      cameraManager.areMediaQueriesResultsFresh.mockReturnValue(true);
      foldersManager.areResultsFresh.mockReturnValue(true);

      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery();
      query.addNode(createEventQuery('camera1'));
      query.addNode(createFolderQuery('f1'));

      expect(runner.areResultsFresh(new Date(), query)).toBe(true);
    });

    it('should return false if any manager reports stale', () => {
      const cameraManager = mock<CameraManager>();
      cameraManager.areMediaQueriesResultsFresh.mockReturnValue(false);

      const runner = new UnifiedQueryRunner(
        cameraManager,
        mock<FoldersManager>(),
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery({ nodes: [createEventQuery('camera1')] });
      expect(runner.areResultsFresh(new Date(), query)).toBe(false);
    });

    it('should return false if folder manager reports stale', () => {
      const foldersManager = mock<FoldersManager>();
      foldersManager.areResultsFresh.mockReturnValue(false);

      const runner = new UnifiedQueryRunner(
        mock<CameraManager>(),
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery({ nodes: [createFolderQuery('f1')] });
      expect(runner.areResultsFresh(new Date(), query)).toBe(false);
    });
  });

  describe('extend', () => {
    const createRunner = (cameraManager: CameraManager): UnifiedQueryRunner =>
      new UnifiedQueryRunner(
        cameraManager,
        mock<FoldersManager>(),
        mock<ConditionStateManagerReadonlyInterface>(),
      );

    const createMedia = (id: string, startTime: string, cameraID = 'camera1') =>
      new TestViewMedia({ id, cameraID, startTime: new Date(startTime) });

    const shown = createMedia('shown', '2026-11-30T10:00:00');

    it('should raise the limit by the chunk size and keep every query', async () => {
      const cameraManager = mock<CameraManager>();
      const older = createMedia('older', '2026-11-30T09:00:00');
      cameraManager.extendMediaQueries.mockResolvedValue([older]);

      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera1'), createFolderQuery('f1')],
        limit: 50,
      });
      const result = await createRunner(cameraManager).extend(
        query,
        [shown],
        'earlier',
        20,
      );

      assert(result);
      expect(result.results).toEqual([older, shown]);
      expect(result.query.getLimit()).toBe(70);
      expect(result.query.getNodes()).toEqual(query.getNodes());
    });

    it('should leave a query without a limit as it is', async () => {
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue([
        createMedia('older', '2026-11-30T09:00:00'),
      ]);

      const query = new UnifiedQuery({ nodes: [createEventQuery('camera1')] });
      const result = await createRunner(cameraManager).extend(
        query,
        [shown],
        'earlier',
        20,
      );

      assert(result);
      expect(result.query.getLimit()).toBeNull();
      expect(result.query.getNodes()).toEqual(query.getNodes());
    });

    it('should fetch beyond the shown media with the chunk size and cache option', async () => {
      const cameraManager = mock<CameraManager>();
      const query = new UnifiedQuery({ nodes: [createEventQuery('camera1')] });

      await createRunner(cameraManager).extend(query, [shown], 'earlier', 20, {
        allowCached: false,
      });

      expect(cameraManager.extendMediaQueries).toHaveBeenCalledWith(
        [expect.objectContaining({ source: QuerySource.Camera })],
        [shown],
        'earlier',
        shown.getStartTime(),
        20,
        { allowCached: false },
      );
    });

    it('should add the earlier media nearest the shown media, across cameras', async () => {
      const busyBefore2 = createMedia('busy-before-2', '2026-11-30T09:58:00', 'busy');
      const quietBefore = createMedia('quiet-before', '2026-11-30T09:58:30', 'quiet');
      const busyBefore1 = createMedia('busy-before-1', '2026-11-30T09:59:00', 'busy');
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue([
        busyBefore2,
        quietBefore,
        busyBefore1,
      ]);

      const result = await createRunner(cameraManager).extend(
        new UnifiedQuery({
          nodes: [createEventQuery('busy'), createEventQuery('quiet')],
        }),
        [shown],
        'earlier',
        2,
      );

      expect(result?.results).toEqual([quietBefore, busyBefore1, shown]);
    });

    it('should add the later media nearest the shown media, across cameras', async () => {
      const busyAfter1 = createMedia('busy-after-1', '2026-11-30T10:01:00', 'busy');
      const quietAfter = createMedia('quiet-after', '2026-11-30T10:01:30', 'quiet');
      const busyAfter2 = createMedia('busy-after-2', '2026-11-30T10:02:00', 'busy');
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue([
        busyAfter1,
        quietAfter,
        busyAfter2,
      ]);

      const result = await createRunner(cameraManager).extend(
        new UnifiedQuery({
          nodes: [createEventQuery('busy'), createEventQuery('quiet')],
        }),
        [shown],
        'later',
        2,
      );

      expect(result?.results).toEqual([shown, busyAfter1, quietAfter]);
    });

    it.each([
      ['earlier' as const, '2026-11-30T09:00:00'],
      ['later' as const, '2026-11-30T10:00:00'],
    ])('should fetch %s media from beyond the media at %s', async (direction, time) => {
      const cameraManager = mock<CameraManager>();

      await createRunner(cameraManager).extend(
        new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
        [shown, createMedia('older', '2026-11-30T09:00:00')],
        direction,
        1,
      );

      expect(cameraManager.extendMediaQueries).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        direction,
        new Date(time),
        1,
        expect.anything(),
      );
    });

    it.each([
      [
        'earlier' as const,
        [createMedia('newer', '2026-11-30T11:00:00')],
        ['older', 'shown', 'shown-twin', 'newer'],
      ],
      [
        'later' as const,
        [createMedia('older', '2026-11-30T09:00:00')],
        ['older', 'a-shown-twin', 'shown', 'newer'],
      ],
    ])(
      'should add media a previous fetch omitted when fetching %s media',
      async (direction, otherResults, expectedIDs) => {
        // Starts at the same time as `shown`, and sorts on the other side of it by ID.
        const twin = createMedia(
          direction === 'earlier' ? 'shown-twin' : 'a-shown-twin',
          '2026-11-30T10:00:00',
        );
        const cameraManager = mock<CameraManager>();
        cameraManager.extendMediaQueries.mockResolvedValue([
          twin,
          direction === 'earlier'
            ? createMedia('older', '2026-11-30T09:00:00')
            : createMedia('newer', '2026-11-30T11:00:00'),
        ]);

        const result = await createRunner(cameraManager).extend(
          new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
          [shown, ...otherResults],
          direction,
          1,
        );

        expect(result?.results.map((item) => item.getID())).toEqual(expectedIDs);
      },
    );

    it('should add media a previous fetch omitted even with nothing new beyond the results', async () => {
      const twin = createMedia('shown-twin', '2026-11-30T10:00:00');
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue([twin]);

      const result = await createRunner(cameraManager).extend(
        new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
        [shown],
        'earlier',
        1,
      );

      expect(result?.results).toEqual([shown, twin]);
    });

    it('should continue from the oldest camera media not older folder media', async () => {
      const folderMedia = new TestViewMedia({
        id: 'folder-media',
        folder: createFolder(),
        startTime: new Date('2026-01-01T10:00:00'),
      });
      const cameraManager = mock<CameraManager>();

      await createRunner(cameraManager).extend(
        new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
        [folderMedia, shown],
        'earlier',
        1,
      );

      expect(cameraManager.extendMediaQueries).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'earlier',
        shown.getStartTime(),
        1,
        expect.anything(),
      );
    });

    it.each([
      ['no camera media is shown', [new ViewFolder(createFolder(), [])]],
      [
        'the shown camera media has no start',
        [new TestViewMedia({ cameraID: 'camera1' })],
      ],
    ])('should return null when %s', async (_name, results) => {
      const cameraManager = mock<CameraManager>();

      expect(
        await createRunner(cameraManager).extend(
          new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
          results,
          'earlier',
          1,
        ),
      ).toBeNull();
      expect(cameraManager.extendMediaQueries).not.toHaveBeenCalled();
    });

    it('should return null when nothing beyond the shown media is fetched', async () => {
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue([]);

      expect(
        await createRunner(cameraManager).extend(
          new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
          [shown],
          'earlier',
          1,
        ),
      ).toBeNull();
    });

    it('should return null for query with no media nodes', async () => {
      const cameraManager = mock<CameraManager>();

      expect(
        await createRunner(cameraManager).extend(
          new UnifiedQuery({ nodes: [createFolderQuery('f1')] }),
          [shown],
          'earlier',
          1,
        ),
      ).toBeNull();
      expect(cameraManager.extendMediaQueries).not.toHaveBeenCalled();
    });

    it('should return null if camera manager fails to extend', async () => {
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue(null);

      expect(
        await createRunner(cameraManager).extend(
          new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
          [shown],
          'earlier',
          1,
        ),
      ).toBeNull();
    });
  });
});
