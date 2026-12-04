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
    const createRunner = (
      cameraManager = mock<CameraManager>(),
      foldersManager = mock<FoldersManager>(),
    ): UnifiedQueryRunner =>
      new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

    const createMedia = (id: string, startTime: string, cameraID = 'camera1') =>
      new TestViewMedia({ id, cameraID, startTime: new Date(startTime) });

    const shown = createMedia('shown', '2026-11-30T10:00:00');

    const folderQuery = createFolderQuery('f1');

    const createFolderMedia = (id: string, startTime?: string) =>
      new TestViewMedia({
        id,
        folder: folderQuery.folder,
        ...(startTime && { startTime: new Date(startTime) }),
      });

    const createCameraAndFolderQuery = (): UnifiedQuery =>
      new UnifiedQuery({ nodes: [createEventQuery('camera1'), folderQuery] });

    it('should raise the limit by the chunk size and keep every query', async () => {
      const cameraManager = mock<CameraManager>();
      const older = createMedia('older', '2026-11-30T09:00:00');
      cameraManager.extendMediaQueries.mockResolvedValue([older]);

      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera1'), folderQuery],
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

    it('should return null without results to continue from', async () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();

      expect(
        await createRunner(cameraManager, foldersManager).extend(
          createCameraAndFolderQuery(),
          [],
          'earlier',
          1,
        ),
      ).toBeNull();
      expect(cameraManager.extendMediaQueries).not.toHaveBeenCalled();
      expect(foldersManager.expandFolder).not.toHaveBeenCalled();
    });

    it.each([
      ['earlier' as const, 'folder-item'],
      ['later' as const, 'shown'],
    ])(
      'should continue %s from the furthest item of any source, %s',
      async (direction, furthestID) => {
        const folderItem = createFolderMedia('folder-item', '2026-11-30T09:00:00');
        const furthest = furthestID === 'shown' ? shown : folderItem;
        const cameraManager = mock<CameraManager>();
        const foldersManager = mock<FoldersManager>();

        await createRunner(cameraManager, foldersManager).extend(
          createCameraAndFolderQuery(),
          [folderItem, shown],
          direction,
          1,
        );

        expect(cameraManager.extendMediaQueries).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          direction,
          furthest.getStartTime(),
          1,
          expect.anything(),
        );
        expect(foldersManager.expandFolder).toHaveBeenCalledWith(
          expect.objectContaining({
            cursor: {
              startTime: furthest.getStartTime(),
              isFolder: false,
              id: furthestID,
            },
          }),
          undefined,
          expect.anything(),
        );
      },
    );

    it.each([
      [
        'earlier' as const,
        [createMedia('camera-older', '2026-11-30T09:30:00')],
        [
          createFolderMedia('folder-older', '2026-11-30T09:45:00'),
          createFolderMedia('folder-oldest', '2026-11-30T09:00:00'),
        ],
        ['camera-older', 'folder-older', 'shown'],
      ],
      [
        'later' as const,
        [createMedia('camera-newer', '2026-11-30T10:30:00')],
        [
          createFolderMedia('folder-newer', '2026-11-30T10:15:00'),
          createFolderMedia('folder-newest', '2026-11-30T11:00:00'),
        ],
        ['shown', 'folder-newer', 'camera-newer'],
      ],
    ])(
      'should add the %s items nearest the furthest item, across sources',
      async (direction, cameraItems, folderItems, expectedIDs) => {
        const cameraManager = mock<CameraManager>();
        cameraManager.extendMediaQueries.mockResolvedValue(cameraItems);
        const foldersManager = mock<FoldersManager>();
        foldersManager.expandFolder.mockResolvedValue(folderItems);

        const result = await createRunner(cameraManager, foldersManager).extend(
          createCameraAndFolderQuery(),
          [shown],
          direction,
          2,
        );

        expect(result?.results.map((item) => item.getID())).toEqual(expectedIDs);
      },
    );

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

    it('should return null when nothing beyond the shown media is fetched', async () => {
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue([]);
      const foldersManager = mock<FoldersManager>();
      foldersManager.expandFolder.mockResolvedValue([]);

      expect(
        await createRunner(cameraManager, foldersManager).extend(
          createCameraAndFolderQuery(),
          [shown],
          'earlier',
          1,
        ),
      ).toBeNull();
    });

    it.each([
      ['camera manager', createEventQuery('camera1')],
      ['folders manager', folderQuery],
    ])('should return null if the %s fails', async (_name, node) => {
      const cameraManager = mock<CameraManager>();
      cameraManager.extendMediaQueries.mockResolvedValue(null);
      const foldersManager = mock<FoldersManager>();
      foldersManager.expandFolder.mockResolvedValue(null);

      expect(
        await createRunner(cameraManager, foldersManager).extend(
          new UnifiedQuery({ nodes: [node] }),
          [shown],
          'earlier',
          1,
        ),
      ).toBeNull();
    });

    describe('cameras', () => {
      it('should fetch media earlier than the start time of the furthest item', async () => {
        const cameraManager = mock<CameraManager>();

        await createRunner(cameraManager).extend(
          new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
          [shown],
          'earlier',
          20,
          { allowCached: false },
        );

        expect(cameraManager.extendMediaQueries).toHaveBeenCalledWith(
          [expect.objectContaining({ source: QuerySource.Camera })],
          [shown],
          'earlier',
          shown.getStartTime(),
          20,
          { allowCached: false },
        );
      });

      it.each(['earlier' as const, 'later' as const])(
        'should not fetch media %s than an item without a start time',
        async (direction) => {
          const cameraManager = mock<CameraManager>();

          expect(
            await createRunner(cameraManager).extend(
              new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
              [new ViewFolder(createFolder(), [], { id: 'undated' })],
              direction,
              1,
            ),
          ).toBeNull();
          expect(cameraManager.extendMediaQueries).not.toHaveBeenCalled();
        },
      );
    });

    describe('folders', () => {
      it.each([
        ['earlier' as const, 'newest-first'],
        ['later' as const, 'oldest-first'],
      ])(
        'should fetch items %s than the furthest item, %s',
        async (direction, order) => {
          const foldersManager = mock<FoldersManager>();

          await createRunner(mock<CameraManager>(), foldersManager).extend(
            new UnifiedQuery({ nodes: [folderQuery] }),
            [shown],
            direction,
            20,
            { allowCached: false },
          );

          expect(foldersManager.expandFolder).toHaveBeenCalledWith(
            {
              ...folderQuery,
              limit: 20,
              order,
              cursor: { startTime: shown.getStartTime(), isFolder: false, id: 'shown' },
            },
            undefined,
            { allowCached: false },
          );
        },
      );

      it('should continue from an item without a start time', async () => {
        const undated = createFolderMedia('b-undated');
        const olderUndated = createFolderMedia('a-undated');
        const foldersManager = mock<FoldersManager>();
        foldersManager.expandFolder.mockResolvedValue([olderUndated]);

        const result = await createRunner(mock<CameraManager>(), foldersManager).extend(
          new UnifiedQuery({ nodes: [folderQuery] }),
          [undated],
          'earlier',
          1,
        );

        expect(foldersManager.expandFolder).toHaveBeenCalledWith(
          expect.objectContaining({
            cursor: { startTime: null, isFolder: false, id: 'b-undated' },
          }),
          undefined,
          expect.anything(),
        );
        expect(result?.results).toEqual([olderUndated, undated]);
      });
    });
  });
});
