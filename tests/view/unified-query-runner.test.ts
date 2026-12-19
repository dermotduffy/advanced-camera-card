import { describe, expect, it } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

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
  createQueryFailure,
  createQueryOutcome,
  createQuerySpan,
  TestViewMedia,
} from './test-utils';

const createCameraManager = (): MockProxy<CameraManager> => {
  const cameraManager = mock<CameraManager>();
  cameraManager.executeMediaQueries.mockResolvedValue(createQueryOutcome([]));
  return cameraManager;
};

const createFoldersManager = (): MockProxy<FoldersManager> => {
  const foldersManager = mock<FoldersManager>();
  foldersManager.expandFolder.mockResolvedValue(createQueryOutcome([]));
  return foldersManager;
};

describe('UnifiedQueryRunner', () => {
  describe('execute', () => {
    it('should aggregate results from camera and folder sources', async () => {
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();
      const conditionStateManager = mock<ConditionStateManagerReadonlyInterface>();

      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        conditionStateManager,
      );

      const cameraItem = mock<ViewMedia>();
      const folderItem = mock<ViewMedia>();

      cameraManager.executeMediaQueries.mockResolvedValue(
        createQueryOutcome([cameraItem]),
      );
      foldersManager.expandFolder.mockResolvedValue(createQueryOutcome([folderItem]));

      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera1'), createFolderQuery('f1')],
      });

      const { results } = await runner.execute(query);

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
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();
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
      cameraManager.executeMediaQueries.mockResolvedValue(createQueryOutcome([camera]));
      foldersManager.expandFolder
        .mockResolvedValueOnce(createQueryOutcome([f1Old, f1New]))
        .mockResolvedValueOnce(createQueryOutcome([f2Old, f2New]));

      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('camera1'),
          createFolderQuery('f1'),
          createFolderQuery('f2'),
        ],
      });

      const { results } = await runner.execute(query);

      expect(results).toEqual([f2Old, f1Old, f2New, camera, f1New]);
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
        const cameraManager = createCameraManager();
        cameraManager.executeMediaQueries.mockResolvedValue(
          createQueryOutcome([quietOld, busyOld, quietNew, busyNew]),
        );
        const foldersManager = createFoldersManager();
        foldersManager.expandFolder.mockResolvedValue(
          createQueryOutcome([folderOld, folderNew]),
        );

        const { results } = await new UnifiedQueryRunner(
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
        return results;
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
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();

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
        const cameraManager = createCameraManager();
        const foldersManager = createFoldersManager();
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
        const cameraManager = createCameraManager();
        cameraManager.executeMediaQueries.mockImplementation(async ([node]) =>
          createQueryOutcome(
            node.order === 'newest-first'
              ? [
                  createMedia('camera-older', '2026-12-01T09:30:00Z'),
                  createMedia('camera-oldest', '2026-12-01T08:00:00Z'),
                ]
              : [
                  createMedia('camera-newer', '2026-12-01T10:30:00Z'),
                  createMedia('camera-newest', '2026-12-01T12:00:00Z'),
                ],
          ),
        );
        const foldersManager = createFoldersManager();
        foldersManager.expandFolder.mockImplementation(async (node) =>
          createQueryOutcome(
            node.order === 'newest-first'
              ? [createFolderMedia('folder-older', '2026-12-01T09:00:00Z')]
              : [createFolderMedia('folder-newer', '2026-12-01T11:00:00Z')],
          ),
        );

        const { results } = await new UnifiedQueryRunner(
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
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const { results } = await runner.execute(new UnifiedQuery());
      expect(results).toHaveLength(0);
      expect(cameraManager.executeMediaQueries).not.toHaveBeenCalled();
      expect(foldersManager.expandFolder).not.toHaveBeenCalled();
    });

    it('should return no items when the managers have none', async () => {
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      cameraManager.executeMediaQueries.mockResolvedValue(createQueryOutcome([]));
      foldersManager.expandFolder.mockResolvedValue(createQueryOutcome([]));

      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera1'), createFolderQuery('f1')],
      });

      const { results } = await runner.execute(query);

      expect(results).toHaveLength(0);
    });

    describe('when a camera or folder fails', () => {
      const cameraFailure = createQueryFailure('camera1');
      const folderFailure = createQueryFailure('failing', {
        source: QuerySource.Folder,
      });
      const createFailingManagers = (): {
        cameraManager: CameraManager;
        foldersManager: FoldersManager;
        cameraItem: ViewMedia;
        folderItem: ViewMedia;
      } => {
        const cameraManager = createCameraManager();
        const foldersManager = createFoldersManager();
        const cameraItem = new TestViewMedia({ id: 'camera-item' });
        const folderItem = new TestViewMedia({ id: 'folder-item' });

        cameraManager.executeMediaQueries.mockResolvedValue(
          createQueryOutcome([cameraItem], [cameraFailure]),
        );
        foldersManager.expandFolder.mockImplementation(async ({ folder }) =>
          folder.id === 'failing'
            ? createQueryOutcome([], [folderFailure])
            : createQueryOutcome([folderItem]),
        );
        return { cameraManager, foldersManager, cameraItem, folderItem };
      };

      it('should return the items of the others, and what failed', async () => {
        const { cameraManager, foldersManager, cameraItem, folderItem } =
          createFailingManagers();
        const { results, failures } = await new UnifiedQueryRunner(
          cameraManager,
          foldersManager,
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(
          new UnifiedQuery({
            nodes: [
              createEventQuery('camera1'),
              createFolderQuery('failing'),
              createFolderQuery('working'),
            ],
          }),
        );

        expect(new Set(results)).toEqual(new Set([cameraItem, folderItem]));
        expect(failures).toEqual([cameraFailure, folderFailure]);
      });

      it('should return the failures from each side of a reference', async () => {
        const { cameraManager, foldersManager } = createFailingManagers();

        const { failures } = await new UnifiedQueryRunner(
          cameraManager,
          foldersManager,
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(
          new UnifiedQuery({
            nodes: [createEventQuery('camera1')],
            span: createQuerySpan(new Date('2026-12-01T10:00:00Z')),
          }),
        );

        expect(failures).toEqual([cameraFailure, cameraFailure]);
      });

      it('should fail every camera and folder of the query when a manager throws', async () => {
        const error = new Error('unexpected');
        const cameraManager = createCameraManager();
        cameraManager.executeMediaQueries.mockRejectedValue(error);

        const outcome = await new UnifiedQueryRunner(
          cameraManager,
          createFoldersManager(),
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(
          new UnifiedQuery({
            nodes: [
              createEventQuery('camera1'),
              createEventQuery('camera2'),
              createFolderQuery('f1'),
            ],
          }),
        );

        expect(outcome).toEqual({
          results: [],
          failures: [
            { error, source: QuerySource.Camera, ids: new Set(['camera1', 'camera2']) },
            { error, source: QuerySource.Folder, ids: new Set(['f1']) },
          ],
        });
      });

      it('should fail only the folders of a query without cameras when a manager throws', async () => {
        const error = new Error('unexpected');
        const foldersManager = createFoldersManager();
        foldersManager.expandFolder.mockRejectedValue(error);

        const outcome = await new UnifiedQueryRunner(
          createCameraManager(),
          foldersManager,
          mock<ConditionStateManagerReadonlyInterface>(),
        ).execute(new UnifiedQuery({ nodes: [createFolderQuery('f1')] }));

        expect(outcome).toEqual({
          results: [],
          failures: [{ error, source: QuerySource.Folder, ids: new Set(['f1']) }],
        });
      });
    });

    it('should pass options to managers', async () => {
      const cameraManager = createCameraManager();
      const runner = new UnifiedQueryRunner(
        cameraManager,
        createFoldersManager(),
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery({ nodes: [createEventQuery('camera1')] });

      await runner.execute(query, { allowCached: false });

      expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ allowCached: false }),
      );
    });
  });

  describe('areResultsFresh', () => {
    it('should return true if managers report fresh', () => {
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();
      cameraManager.areMediaQueriesResultsFresh.mockReturnValue(true);
      foldersManager.areResultsFresh.mockReturnValue(true);

      const runner = new UnifiedQueryRunner(
        cameraManager,
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera1'), createFolderQuery('f1')],
      });

      expect(runner.areResultsFresh(new Date(), query)).toBe(true);
    });

    it('should return false if any manager reports stale', () => {
      const cameraManager = createCameraManager();
      cameraManager.areMediaQueriesResultsFresh.mockReturnValue(false);

      const runner = new UnifiedQueryRunner(
        cameraManager,
        createFoldersManager(),
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery({ nodes: [createEventQuery('camera1')] });
      expect(runner.areResultsFresh(new Date(), query)).toBe(false);
    });

    it('should return false if folder manager reports stale', () => {
      const foldersManager = createFoldersManager();
      foldersManager.areResultsFresh.mockReturnValue(false);

      const runner = new UnifiedQueryRunner(
        createCameraManager(),
        foldersManager,
        mock<ConditionStateManagerReadonlyInterface>(),
      );

      const query = new UnifiedQuery({ nodes: [createFolderQuery('f1')] });
      expect(runner.areResultsFresh(new Date(), query)).toBe(false);
    });
  });

  describe('fetchChunk', () => {
    const createRunner = (
      cameraManager = createCameraManager(),
      foldersManager = createFoldersManager(),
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
      const cameraManager = createCameraManager();
      const foldersManager = createFoldersManager();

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
        const cameraManager = createCameraManager();
        const foldersManager = createFoldersManager();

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
        const cameraManager = createCameraManager();
        cameraManager.executeMediaQueries.mockResolvedValue(
          createQueryOutcome(cameraItems),
        );
        const foldersManager = createFoldersManager();
        foldersManager.expandFolder.mockResolvedValue(createQueryOutcome(folderItems));

        const chunk = await createRunner(cameraManager, foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [shown],
          2,
          direction,
        );

        expect(chunk?.results.map((item) => item.getID())).toEqual(expectedIDs);
      },
    );

    it('should return no items when there are none beyond the shown media', async () => {
      const foldersManager = createFoldersManager();
      foldersManager.expandFolder.mockResolvedValue(createQueryOutcome([]));

      expect(
        await createRunner(createCameraManager(), foldersManager).fetchChunk(
          createCameraAndFolderQuery(),
          [shown],
          1,
          'before',
        ),
      ).toEqual({ results: [], failures: [] });
    });

    it.each([
      ['before' as const, 'newest-first'],
      ['after' as const, 'oldest-first'],
    ])(
      'should fetch a chunk %s the furthest item from every source, %s',
      async (direction, order) => {
        const cameraManager = createCameraManager();
        const foldersManager = createFoldersManager();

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
      const cameraManager = createCameraManager();
      cameraManager.executeMediaQueries.mockResolvedValue(createQueryOutcome([]));
      const foldersManager = createFoldersManager();
      foldersManager.expandFolder.mockResolvedValue(createQueryOutcome([olderUndated]));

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
      expect(chunk?.results).toEqual([olderUndated]);
    });

    it('should fail only the cameras of a query without folders when a manager throws', async () => {
      const error = new Error('unexpected');
      const cameraManager = createCameraManager();
      cameraManager.executeMediaQueries.mockRejectedValue(error);

      expect(
        await createRunner(cameraManager).fetchChunk(
          new UnifiedQuery({ nodes: [createEventQuery('camera1')] }),
          [shown],
          1,
          'before',
        ),
      ).toEqual({
        results: [],
        failures: [{ error, source: QuerySource.Camera, ids: new Set(['camera1']) }],
      });
    });
  });
});
