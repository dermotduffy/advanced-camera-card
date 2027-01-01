import { assert, describe, expect, it } from 'vitest';

import { QueryType } from '../../src/camera-manager/types';
import {
  createExtendedSpan,
  createLastSpan,
  UnifiedQuery,
} from '../../src/view/unified-query';
import {
  createEventQuery,
  createFolderQuery,
  createQuerySpan,
  createRecordingQuery,
  createReviewQuery,
  isEventQuery,
  isFolderQuery,
} from './test-utils';

describe('createLastSpan', () => {
  it('should count back from the last result', () => {
    expect(createLastSpan(50)).toEqual({ reference: 'last', before: 50 });
  });
});

describe('createExtendedSpan', () => {
  const referenceTime = new Date('2026-12-08T10:00:00');

  it.each([
    ['the last result', 'before' as const, createLastSpan(50), createLastSpan(70)],
    ['the last result', 'after' as const, createLastSpan(50), createLastSpan(70)],
    [
      'a sort key',
      'before' as const,
      createQuerySpan(referenceTime, { before: 50, after: 50 }),
      createQuerySpan(referenceTime, { before: 70, after: 50 }),
    ],
    [
      'a sort key',
      'after' as const,
      createQuerySpan(referenceTime, { before: 50, after: 50 }),
      createQuerySpan(referenceTime, { before: 50, after: 70 }),
    ],
  ])(
    'should grow a span from %s by the count when extended %s',
    (_from, direction, span, expected) => {
      expect(createExtendedSpan(span, 20, direction)).toEqual(expected);
    },
  );
});

describe('UnifiedQuery', () => {
  const referenceTime = new Date('2026-12-08T02:36:50Z');

  describe('node management', () => {
    it('should construct empty', () => {
      const query = new UnifiedQuery();
      expect(query.hasNodes()).toBe(false);
    });

    it('should construct with initial nodes', () => {
      const nodes = [createEventQuery('front')];
      const query = new UnifiedQuery({ nodes });
      expect(query.hasNodes()).toBe(true);
    });

    it('should keep its nodes when the array it was given changes', () => {
      const nodes = [createEventQuery('front')];
      const query = new UnifiedQuery({ nodes });

      nodes.push(createEventQuery('back'));

      expect(query.getNodes()).toEqual([createEventQuery('front')]);
    });

    it('should allow multiple nodes for same camera', () => {
      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('front'),
          createReviewQuery('front'),
          createRecordingQuery('front'),
        ],
      });
      expect(query.getMediaQueries()).toHaveLength(3);
    });
  });

  describe('lookup methods', () => {
    it('should get queries by folder', () => {
      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('front'),
          createFolderQuery('clips'),
          createFolderQuery('recordings'),
        ],
      });

      const clipsQueries = query.getFolderQueries('clips');
      expect(clipsQueries).toHaveLength(1);
    });

    it('should return true when a folder query matches the folder ID', () => {
      const query = new UnifiedQuery({ nodes: [createFolderQuery('clips')] });

      expect(query.hasFolderQueries('clips')).toBe(true);
    });

    it('should return false when no folder query matches the folder ID', () => {
      const query = new UnifiedQuery({ nodes: [createFolderQuery('clips')] });

      expect(query.hasFolderQueries('recordings')).toBe(false);
    });

    it('should return true when any folder query exists and no folder ID is given', () => {
      const query = new UnifiedQuery({ nodes: [createFolderQuery('clips')] });

      expect(query.hasFolderQueries()).toBe(true);
    });

    it('should get all media types', () => {
      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('front', { hasClip: true }),
          createEventQuery('back', { hasSnapshot: true }),
          createRecordingQuery('garage'),
          createReviewQuery('office'),
        ],
      });

      const types = query.getAllMediaTypes();
      expect(types.size).toBe(4);
      expect(types.has('clips')).toBe(true);
      expect(types.has('snapshots')).toBe(true);
      expect(types.has('recordings')).toBe(true);
      expect(types.has('reviews')).toBe(true);
    });

    it('should ignore non-media nodes in getAllMediaTypes', () => {
      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('front', { hasClip: true }),
          createFolderQuery('clips'),
        ],
      });

      const types = query.getAllMediaTypes();
      expect(types.size).toBe(1);
      expect(types.has('clips')).toBe(true);
    });

    it('should filter media queries by camera ID', () => {
      const query = new UnifiedQuery({
        nodes: [createEventQuery('front'), createEventQuery('back')],
      });

      expect(query.getMediaQueries({ cameraID: 'front' })).toHaveLength(1);
      expect(query.getMediaQueries({ cameraID: 'garage' })).toHaveLength(0);
    });

    it('should filter media queries by type', () => {
      const query = new UnifiedQuery({
        nodes: [createEventQuery('front'), createRecordingQuery('front')],
      });

      expect(query.getMediaQueries({ type: QueryType.Event })).toHaveLength(1);
      expect(query.getMediaQueries({ type: QueryType.Recording })).toHaveLength(1);
    });

    it('should check hasMediaQueriesOfType', () => {
      const query = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(query.hasMediaQueriesOfType(QueryType.Event)).toBe(true);
      expect(query.hasMediaQueriesOfType(QueryType.Review)).toBe(false);
    });
  });

  describe('span', () => {
    it('should have no span by default', () => {
      expect(
        new UnifiedQuery({ nodes: [createEventQuery('front')] }).getSpan(),
      ).toBeNull();
    });

    it('should construct with a span', () => {
      expect(
        new UnifiedQuery({
          nodes: [createEventQuery('front')],
          span: createLastSpan(50),
        }).getSpan(),
      ).toEqual(createLastSpan(50));
    });

    it('should clone with another span and copies of the nodes', () => {
      const query = new UnifiedQuery({
        nodes: [createEventQuery('front'), createFolderQuery('clips')],
        span: createLastSpan(50),
      });

      const cloned = query.clone({ span: createQuerySpan(referenceTime) });

      expect(cloned.getSpan()).toEqual(createQuerySpan(referenceTime));
      expect(cloned.getNodes()).toEqual(query.getNodes());
      expect(cloned.getNodes()[0]).not.toBe(query.getNodes()[0]);
      expect(query.getSpan()).toEqual(createLastSpan(50));
    });

    it('should clone without a span', () => {
      expect(
        new UnifiedQuery({ span: createLastSpan(50) }).clone({ span: null }).getSpan(),
      ).toBeNull();
    });
  });

  describe('default query target', () => {
    const target = { view: 'clips' as const, camera: 'camera.office' };

    it('should not be a default query unless given a target', () => {
      expect(new UnifiedQuery().isDefaultFor(target)).toBe(false);
    });

    it('should be the default query for the target given on construction', () => {
      expect(new UnifiedQuery({ defaultFor: target }).isDefaultFor(target)).toBe(true);
    });

    it('should not be the default query for another target', () => {
      const query = new UnifiedQuery({ defaultFor: target });

      expect(query.isDefaultFor({ ...target, camera: 'camera.kitchen' })).toBe(false);
    });

    it('should be the default query for the target it is cloned with', () => {
      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera.office')],
        span: createLastSpan(50),
      });

      const cloned = query.clone({ defaultFor: target });

      expect(cloned.isDefaultFor(target)).toBe(true);
      expect(cloned.isEqual(query)).toBe(true);
      expect(query.isDefaultFor(target)).toBe(false);
    });

    it('should stay the default query when cloned', () => {
      const query = new UnifiedQuery({ defaultFor: target });

      expect(query.clone().isDefaultFor(target)).toBe(true);
      expect(query.clone({ span: createLastSpan(50) }).isDefaultFor(target)).toBe(true);
    });

    it('should no longer be the default query when its nodes are transformed', () => {
      const query = new UnifiedQuery({
        nodes: [createEventQuery('camera.office')],
        defaultFor: target,
      });

      expect(query.mapNodes((node) => node).isDefaultFor(target)).toBe(false);
    });

    it('should return the target given on construction', () => {
      expect(new UnifiedQuery({ defaultFor: target }).getDefaultFor()).toEqual(target);
    });

    it('should return no target when none is given', () => {
      expect(new UnifiedQuery().getDefaultFor()).toBeNull();
    });
  });

  describe('mapNodes', () => {
    it('should transform every node and keep the span', () => {
      const start = new Date('2026-12-01T00:00:00Z');
      const query = new UnifiedQuery({
        nodes: [createEventQuery('front'), createFolderQuery('clips')],
        span: createLastSpan(50),
      });

      const mapped = query.mapNodes((node) => ({ ...node, start }));

      expect(mapped.getNodes()).toEqual([
        { ...createEventQuery('front'), start },
        { ...createFolderQuery('clips'), start },
      ]);
      expect(mapped.getSpan()).toEqual(createLastSpan(50));
      expect(query.getNodes()).toEqual([
        createEventQuery('front'),
        createFolderQuery('clips'),
      ]);
    });
  });

  describe('camera operations', () => {
    it('should get all camera IDs', () => {
      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('front'),
          createReviewQuery('back'),
          createFolderQuery('clips'),
        ],
      });

      const cameraIDs = query.getAllCameraIDs();
      expect(cameraIDs.size).toBe(2);
      expect(cameraIDs.has('front')).toBe(true);
      expect(cameraIDs.has('back')).toBe(true);
    });
  });

  describe('clone', () => {
    it('should create deep clone', () => {
      const query = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            what: new Set(['person']),
            where: new Set(['driveway']),
          }),
        ],
      });

      const cloned = query.clone();

      // Modify original
      const originalEvent = query.getMediaQueries()[0];
      assert(isEventQuery(originalEvent));
      originalEvent.what?.add('car');

      // Clone should be unchanged
      const clonedEvent = cloned.getMediaQueries()[0];
      assert(isEventQuery(clonedEvent));
      expect(clonedEvent.what?.has('car')).toBe(false);
      expect(clonedEvent.what?.has('person')).toBe(true);
    });

    it('should keep the span', () => {
      expect(
        new UnifiedQuery({
          nodes: [createEventQuery('front')],
          span: createQuerySpan(referenceTime),
        })
          .clone()
          .getSpan(),
      ).toEqual(createQuerySpan(referenceTime));
    });

    it('should clone path arrays', () => {
      const query = new UnifiedQuery({ nodes: [createFolderQuery('clips')] });

      const cloned = query.clone();

      // Modify original
      const originalFolder = query.getFolderQueries()[0];
      assert(isFolderQuery(originalFolder));

      // We need to bypass readonly for testing the clone's independence
      (originalFolder as { path: unknown }).path = [
        ...originalFolder.path,
        { ha: { id: 'Child' } },
      ];

      // Clone should be unchanged
      const clonedFolder = cloned.getFolderQueries()[0];
      assert(isFolderQuery(clonedFolder));
      expect(clonedFolder.path).toHaveLength(1);
    });
  });

  describe('equality', () => {
    it('should return true for equal queries', () => {
      const query1 = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            what: new Set(['person']),
          }),
        ],
      });

      const query2 = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            what: new Set(['person']),
          }),
        ],
      });

      expect(query1.isEqual(query2)).toBe(true);
    });

    it('should return false for different node counts', () => {
      const query1 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front'), createEventQuery('back')],
      });

      expect(query1.isEqual(query2)).toBe(false);
    });

    it('should return false for different node values', () => {
      const query1 = new UnifiedQuery({
        nodes: [createEventQuery('front', { hasClip: true })],
      });

      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front', { hasClip: false })],
      });

      expect(query1.isEqual(query2)).toBe(false);
    });

    it('should return true for equal spans', () => {
      const query1 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createQuerySpan(referenceTime),
      });
      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createQuerySpan(referenceTime),
      });

      expect(query1.isEqual(query2)).toBe(true);
    });

    it('should return false for different spans', () => {
      const query1 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createLastSpan(50),
      });
      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createLastSpan(100),
      });

      expect(query1.isEqual(query2)).toBe(false);
    });

    it('should handle Set comparison correctly', () => {
      const query1 = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            what: new Set(['person', 'car']),
          }),
        ],
      });

      const query2 = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            what: new Set(['car', 'person']), // Same values, different order
          }),
        ],
      });

      expect(query1.isEqual(query2)).toBe(true);
    });
  });

  describe('isSupersetOf', () => {
    it('should return true for identical queries', () => {
      const query1 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      const query2 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(query1.isSupersetOf(query2)).toBe(true);
    });

    it('should return true for equal spans', () => {
      const query1 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createQuerySpan(referenceTime),
      });
      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createQuerySpan(referenceTime),
      });

      expect(query1.isSupersetOf(query2)).toBe(true);
    });

    it('should return false for different spans', () => {
      const query1 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createLastSpan(100),
      });
      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front')],
        span: createLastSpan(50),
      });

      expect(query1.isSupersetOf(query2)).toBe(false);
    });

    it('should return false for a wider time range with a span', () => {
      const wider = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-01'),
            end: new Date('2024-01-31'),
          }),
        ],
        span: createLastSpan(50),
      });
      const narrower = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-10'),
            end: new Date('2024-01-20'),
          }),
        ],
        span: createLastSpan(50),
      });

      expect(wider.isSupersetOf(narrower)).toBe(false);
    });

    it('should return true for a wider time range without a span, even if the other query has one', () => {
      const wider = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-01'),
            end: new Date('2024-01-31'),
          }),
        ],
      });
      const narrower = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-10'),
            end: new Date('2024-01-20'),
          }),
        ],
        span: createLastSpan(50),
      });

      expect(wider.isSupersetOf(narrower)).toBe(true);
    });

    it('should return true when superset contains all nodes', () => {
      const superset = new UnifiedQuery({
        nodes: [createEventQuery('front'), createEventQuery('back')],
      });

      const subset = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(superset.isSupersetOf(subset)).toBe(true);
    });

    it('should return true when a node has a subset of the cameras of the other', () => {
      const superset = new UnifiedQuery({
        nodes: [createEventQuery('front', { cameraIDs: new Set(['front', 'back']) })],
      });
      const subset = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(superset.isSupersetOf(subset)).toBe(true);
      expect(subset.isSupersetOf(superset)).toBe(false);
    });

    it('should return false when a node with more cameras has another filter', () => {
      const query1 = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            cameraIDs: new Set(['front', 'back']),
            hasClip: true,
          }),
        ],
      });
      const query2 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(query1.isSupersetOf(query2)).toBe(false);
    });

    it('should return true when a folder node is added to a camera node', () => {
      const superset = new UnifiedQuery({
        nodes: [createFolderQuery('folder'), createEventQuery('front')],
      });
      const subset = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(superset.isSupersetOf(subset)).toBe(true);
      expect(subset.isSupersetOf(superset)).toBe(false);
    });

    it('should return false when target has node not in source', () => {
      const query1 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      const query2 = new UnifiedQuery({
        nodes: [createEventQuery('front'), createEventQuery('back')],
      });

      expect(query1.isSupersetOf(query2)).toBe(false);
    });

    it('should return true when time range is wider', () => {
      const superset = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-01'),
            end: new Date('2024-01-31'),
          }),
        ],
      });

      const subset = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-10'),
            end: new Date('2024-01-20'),
          }),
        ],
      });

      expect(superset.isSupersetOf(subset)).toBe(true);
    });

    it('should return false when superset time range is narrower', () => {
      const narrower = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-10'),
            end: new Date('2024-01-20'),
          }),
        ],
      });

      const wider = new UnifiedQuery({
        nodes: [
          createEventQuery('front', {
            start: new Date('2024-01-01'),
            end: new Date('2024-01-31'),
          }),
        ],
      });

      expect(narrower.isSupersetOf(wider)).toBe(false);
    });

    it('should handle null times correctly', () => {
      const query1 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      const query2 = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      expect(query1.isSupersetOf(query2)).toBe(true);
    });

    it('should return true for empty target query', () => {
      const superset = new UnifiedQuery({ nodes: [createEventQuery('front')] });

      const empty = new UnifiedQuery();

      expect(superset.isSupersetOf(empty)).toBe(true);
    });

    it('should support folder nodes', () => {
      const superset = new UnifiedQuery({ nodes: [createFolderQuery('f1')] });

      const subset = new UnifiedQuery({ nodes: [createFolderQuery('f1')] });

      expect(superset.isSupersetOf(subset)).toBe(true);

      const nonSubset = new UnifiedQuery({ nodes: [createFolderQuery('f2')] });
      expect(superset.isSupersetOf(nonSubset)).toBe(false);
    });

    it("should treat a folder query as included in another only if the other's time range spans it", () => {
      const unbounded = new UnifiedQuery({ nodes: [createFolderQuery('f1')] });
      const wider = new UnifiedQuery({
        nodes: [
          {
            ...createFolderQuery('f1'),
            start: new Date('2024-01-01'),
            end: new Date('2024-01-31'),
          },
        ],
      });
      const narrower = new UnifiedQuery({
        nodes: [
          {
            ...createFolderQuery('f1'),
            start: new Date('2024-01-10'),
            end: new Date('2024-01-20'),
          },
        ],
      });

      expect(unbounded.isSupersetOf(wider)).toBe(true);
      expect(wider.isSupersetOf(narrower)).toBe(true);
      expect(narrower.isSupersetOf(wider)).toBe(false);
      expect(wider.isSupersetOf(unbounded)).toBe(false);
    });
  });
});
