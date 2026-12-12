import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManager } from '../../src/camera-manager/manager';
import type { FoldersManager } from '../../src/card-controller/folders/manager';
import type { ConditionStateManagerReadonlyInterface } from '../../src/condition-trigger/conditions/types';
import { QuerySource } from '../../src/query-source';
import type { ViewItem, ViewMedia } from '../../src/view/item';
import {
  createLastSpan,
  UnifiedQuery,
  type QuerySpan,
} from '../../src/view/unified-query';
import { UnifiedQueryRunner } from '../../src/view/unified-query-runner';
import { createFolder } from '../test-utils';
import {
  createEventQuery,
  createFolderQuery,
  createQuerySpan,
  TestViewMedia,
} from './test-utils';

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

      const execute = async (span?: QuerySpan): Promise<ViewItem[]> => {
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
            span,
          }),
        );
      };

      it('should keep the last camera and folder items that fit in the span', async () => {
        expect(await execute(createLastSpan(2))).toEqual([folderNew, busyNew]);
      });

      it('should keep every item without a span', async () => {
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
      ['with the span', createLastSpan(2), { limit: 2 }],
      ['without a span', undefined, {}],
    ])('should run every query %s', async (_name, span, expected) => {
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
          span,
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

    describe('with a span from a sort key', () => {
      const referenceTime = new Date('2026-12-01T10:00:00Z');
      const span = createQuerySpan(referenceTime, { before: 2, after: 2 });
      const createMedia = (id: string, startTime: string) =>
        new TestViewMedia({ id, startTime: new Date(startTime) });
      const createFolderMedia = (id: string, startTime: string) =>
        new TestViewMedia({
          id,
          folder: createFolderQuery('f1').folder,
          startTime: new Date(startTime),
        });

      it('should fetch the results before the reference, and those at or after it', async () => {
        const cameraManager = mock<CameraManager>();
        const foldersManager = mock<FoldersManager>();
        const span = createQuerySpan(referenceTime, { before: 2, after: 3 });

        await new UnifiedQueryRunner(
          cameraManager,
          foldersManager,
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(
          new UnifiedQuery({
            nodes: [createEventQuery('camera'), createFolderQuery('f1')],
            span,
          }),
          { allowCached: false },
        );

        const reference = { startTime: referenceTime, isFolder: false, id: null };
        for (const request of [
          { limit: 2, order: 'newest-first', cursor: reference },
          {
            limit: 3,
            order: 'oldest-first',
            cursor: { ...reference, inclusive: true },
          },
        ]) {
          expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
            [{ ...createEventQuery('camera'), ...request }],
            { allowCached: false },
          );
          expect(foldersManager.expandFolder).toHaveBeenCalledWith(
            { ...createFolderQuery('f1'), ...request },
            undefined,
            { allowCached: false },
          );
        }
      });

      it('should keep the camera and folder items nearest the reference on each side', async () => {
        const cameraManager = mock<CameraManager>();
        cameraManager.executeMediaQueries.mockImplementation(async ([node]) =>
          node.order === 'newest-first'
            ? [
                createMedia('camera-older', '2026-12-01T09:30:00Z'),
                createMedia('camera-oldest', '2026-12-01T08:00:00Z'),
              ]
            : [
                createMedia('camera-newer', '2026-12-01T10:30:00Z'),
                createMedia('camera-newest', '2026-12-01T12:00:00Z'),
              ],
        );
        const foldersManager = mock<FoldersManager>();
        foldersManager.expandFolder.mockImplementation(async (node) =>
          node.order === 'newest-first'
            ? [createFolderMedia('folder-older', '2026-12-01T09:00:00Z')]
            : [createFolderMedia('folder-newer', '2026-12-01T11:00:00Z')],
        );

        const results = await new UnifiedQueryRunner(
          cameraManager,
          foldersManager,
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(
          new UnifiedQuery({
            nodes: [createEventQuery('camera'), createFolderQuery('f1')],
            span,
          }),
        );

        expect(results.map((item) => item.getID())).toEqual([
          'folder-older',
          'camera-older',
          'camera-newer',
          'folder-newer',
        ]);
      });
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

  describe('fetchChunk', () => {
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

    it('should return null without results to continue from', async () => {
      const cameraManager = mock<CameraManager>();
      const foldersManager = mock<FoldersManager>();

      expect(
        await createRunner(cameraManager, foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [],
          1,
          'before',
        ),
      ).toBeNull();
      expect(cameraManager.executeMediaQueries).not.toHaveBeenCalled();
      expect(foldersManager.expandFolder).not.toHaveBeenCalled();
    });

    it.each([
      ['before' as const, 'folder-item'],
      ['after' as const, 'shown'],
    ])(
      'should fetch the items %s the furthest item of any source, %s',
      async (direction, furthestID) => {
        const folderItem = createFolderMedia('folder-item', '2026-11-30T09:00:00');
        const furthest = furthestID === 'shown' ? shown : folderItem;
        const cameraManager = mock<CameraManager>();
        const foldersManager = mock<FoldersManager>();

        await createRunner(cameraManager, foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [folderItem, shown],
          1,
          direction,
        );

        const cursor = {
          startTime: furthest.getStartTime(),
          isFolder: false,
          id: furthestID,
        };
        expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
          [expect.objectContaining({ cursor })],
          expect.anything(),
        );
        expect(foldersManager.expandFolder).toHaveBeenCalledWith(
          expect.objectContaining({ cursor }),
          undefined,
          expect.anything(),
        );
      },
    );

    it.each([
      [
        'before' as const,
        [createMedia('camera-older', '2026-11-30T09:30:00')],
        [
          createFolderMedia('folder-older', '2026-11-30T09:45:00'),
          createFolderMedia('folder-oldest', '2026-11-30T09:00:00'),
        ],
        ['folder-older', 'camera-older'],
      ],
      [
        'after' as const,
        [createMedia('camera-newer', '2026-11-30T10:30:00')],
        [
          createFolderMedia('folder-newer', '2026-11-30T10:15:00'),
          createFolderMedia('folder-newest', '2026-11-30T11:00:00'),
        ],
        ['folder-newer', 'camera-newer'],
      ],
    ])(
      'should fetch the nearest items %s the furthest item, across sources',
      async (direction, cameraItems, folderItems, expectedIDs) => {
        const cameraManager = mock<CameraManager>();
        cameraManager.executeMediaQueries.mockResolvedValue(cameraItems);
        const foldersManager = mock<FoldersManager>();
        foldersManager.expandFolder.mockResolvedValue(folderItems);

        const chunk = await createRunner(cameraManager, foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [shown],
          2,
          direction,
        );

        expect(chunk?.map((item) => item.getID())).toEqual(expectedIDs);
      },
    );

    it('should return null when nothing beyond the shown media is fetched', async () => {
      const cameraManager = mock<CameraManager>();
      cameraManager.executeMediaQueries.mockResolvedValue([]);
      const foldersManager = mock<FoldersManager>();
      foldersManager.expandFolder.mockResolvedValue([]);

      expect(
        await createRunner(cameraManager, foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [shown],
          1,
          'before',
        ),
      ).toBeNull();
    });

    it.each([
      ['camera manager', createEventQuery('camera1')],
      ['folders manager', folderQuery],
    ])('should return null if the %s fails', async (_name, node) => {
      const cameraManager = mock<CameraManager>();
      cameraManager.executeMediaQueries.mockResolvedValue(null);
      const foldersManager = mock<FoldersManager>();
      foldersManager.expandFolder.mockResolvedValue(null);

      expect(
        await createRunner(cameraManager, foldersManager).fetchChunk(
          new UnifiedQuery({ nodes: [node] }),
          [shown],
          1,
          'before',
        ),
      ).toBeNull();
    });

    it.each([
      ['before' as const, 'newest-first'],
      ['after' as const, 'oldest-first'],
    ])(
      'should fetch a chunk %s the furthest item from every source, %s',
      async (direction, order) => {
        const cameraManager = mock<CameraManager>();
        const foldersManager = mock<FoldersManager>();

        await createRunner(cameraManager, foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [shown],
          20,
          direction,
          { allowCached: false },
        );

        const cursor = { startTime: shown.getStartTime(), isFolder: false, id: 'shown' };
        expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
          [{ ...createEventQuery('camera1'), limit: 20, order, cursor }],
          { allowCached: false },
        );
        expect(foldersManager.expandFolder).toHaveBeenCalledWith(
          { ...folderQuery, limit: 20, order, cursor },
          undefined,
          { allowCached: false },
        );
      },
    );

    it('should continue from an item without a start time', async () => {
      const undated = createFolderMedia('b-undated');
      const olderUndated = createFolderMedia('a-undated');
      const cameraManager = mock<CameraManager>();
      cameraManager.executeMediaQueries.mockResolvedValue([]);
      const foldersManager = mock<FoldersManager>();
      foldersManager.expandFolder.mockResolvedValue([olderUndated]);

      const chunk = await createRunner(cameraManager, foldersManager).fetchChunk(
        createCameraAndFolderQuery(),
        [undated],
        1,
        'before',
      );

      const cursor = { startTime: null, isFolder: false, id: 'b-undated' };
      expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
        [expect.objectContaining({ cursor })],
        expect.anything(),
      );
      expect(foldersManager.expandFolder).toHaveBeenCalledWith(
        expect.objectContaining({ cursor }),
        undefined,
        expect.anything(),
      );
      expect(chunk).toEqual([olderUndated]);
    });
  });
});
