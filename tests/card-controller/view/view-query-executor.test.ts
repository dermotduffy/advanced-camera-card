import { describe, expect, it, vi } from 'vitest';

import { QueryType, type EventQuery } from '../../../src/camera-manager/types';
import { applyViewModifiers } from '../../../src/card-controller/view/modifiers';
import type { RejectionVerdict } from '../../../src/card-controller/view/types';
import { ViewQueryExecutor } from '../../../src/card-controller/view/view-query-executor';
import type { PerformanceConfig } from '../../../src/config/schema/performance';
import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../../src/const';
import { QuerySource, type QueryFailure } from '../../../src/query-source';
import { QueryResults } from '../../../src/view/query-results';
import {
  createLastSpan,
  UnifiedQuery,
  type QuerySpan,
} from '../../../src/view/unified-query';
import { View } from '../../../src/view/view';
import { createConfig, createPerformanceConfig } from '../../config/test-utils';
import { createCardAPI } from '../../test-utils';
import {
  createEventQuery,
  createQueryFailure,
  createQueryOutcome,
  createQuerySpan,
  createView,
  TestViewMedia,
} from '../../view/test-utils';
import { createPopulatedAPI } from './test-utils';

describe('ViewQueryExecutor', () => {
  describe('getQueryModifiers', () => {
    it('should return modifier with result when query present', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const query = new UnifiedQuery();
      const view = createView({
        query: query,
      });

      const options = { allowCached: true };
      const modifiers = await viewQueryExecutor.getQueryModifiers(view.query, options);

      applyViewModifiers(view, modifiers);

      expect(view.query).toBe(query);
      expect(view.queryResults).toBeDefined();
    });

    it('should not return modifier when query absent', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const view = createView();

      const options = {};
      const modifiers = await viewQueryExecutor.getQueryModifiers(view.query, options);

      expect(modifiers).toBeNull();

      applyViewModifiers(view, modifiers);

      expect(view.query).toBeNull();
      expect(view.queryResults).toBeNull();
    });

    it.each([true, false])(
      'should run the query with allowCached %s',
      async (allowCached: boolean) => {
        const api = createPopulatedAPI();
        vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
          createQueryOutcome([]),
        );
        const view = createView({
          query: new UnifiedQuery({ nodes: [createEventQuery('camera.office')] }),
        });

        await new ViewQueryExecutor(api).getQueryModifiers(view.query, { allowCached });

        expect(api.getCameraManager().executeMediaQueries).toHaveBeenCalledWith(
          expect.anything(),
          { allowCached },
        );
      },
    );

    describe('with a verdict on the results', () => {
      const failure = createQueryFailure('camera');

      const createViewWithVerdict = async (
        verdict: RejectionVerdict,
        failures: QueryFailure[],
      ): Promise<View> => {
        const api = createPopulatedAPI();
        vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
          createQueryOutcome([new TestViewMedia()], failures),
        );
        const view = createView({
          query: new UnifiedQuery({ nodes: [createEventQuery('camera')] }),
        });

        applyViewModifiers(
          view,
          await new ViewQueryExecutor(api).getQueryModifiers(view.query, {
            rejectResults: () => verdict,
          }),
        );
        return view;
      };

      it('should use accepted results', async () => {
        const view = await createViewWithVerdict('accept', [failure]);

        expect(view.queryResults?.getResults()).toHaveLength(1);
        expect(view.queryResults?.getFailures()).toEqual([failure]);
      });

      it('should use nothing from rejected results', async () => {
        const view = await createViewWithVerdict('reject', [failure]);

        expect(view.queryResults).toBeNull();
      });

      it('should keep only the failures of results to retry', async () => {
        const view = await createViewWithVerdict('retry', [failure]);

        expect(view.queryResults?.getResults()).toEqual([]);
        expect(view.queryResults?.getFailures()).toEqual([failure]);
      });

      it('should use nothing from results to retry without failures', async () => {
        const view = await createViewWithVerdict('retry', []);

        expect(view.queryResults).toBeNull();
      });
    });

    it('should select result by id', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const media = new TestViewMedia({ id: 'test-id' });

      // Mock the camera manager to return our test media when query is executed
      const cameraManager = api.getCameraManager();
      if (cameraManager) {
        vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue(
          createQueryOutcome([media]),
        );
      }

      const eventQuery: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
        hasClip: true,
      };
      const query = new UnifiedQuery({ nodes: [eventQuery] });

      const view = new View({
        view: 'clips',
        camera: 'camera.office',
        query,
      });

      const modifiers = await viewQueryExecutor.getQueryModifiers(view.query, {
        selectResult: { id: 'test-id' },
      });

      applyViewModifiers(view, modifiers);

      expect(view.queryResults).not.toBeNull();
      expect(view.queryResults?.getSelectedResult()?.getID()).toBe('test-id');
    });

    it('should select result by func', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const media = new TestViewMedia({ id: 'test-id' });

      const cameraManager = api.getCameraManager();
      if (cameraManager) {
        vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue(
          createQueryOutcome([media]),
        );
      }

      const eventQuery: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
        hasClip: true,
      };
      const query = new UnifiedQuery({ nodes: [eventQuery] });

      const view = new View({
        view: 'clips',
        camera: 'camera.office',
        query,
      });

      const modifiers = await viewQueryExecutor.getQueryModifiers(view.query, {
        selectResult: { func: (item) => item.getID() === 'test-id' },
      });

      applyViewModifiers(view, modifiers);

      expect(view.queryResults).not.toBeNull();
      expect(view.queryResults?.getSelectedResult()?.getID()).toBe('test-id');
    });

    it('should select result by time', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const now = new Date();
      const media = new TestViewMedia({ id: 'test-id', startTime: now });

      const cameraManager = api.getCameraManager();
      if (cameraManager) {
        vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue(
          createQueryOutcome([media]),
        );
      }

      const eventQuery: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
        hasClip: true,
      };
      const query = new UnifiedQuery({ nodes: [eventQuery] });

      const view = new View({
        view: 'clips',
        camera: 'camera.office',
        query,
      });

      const modifiers = await viewQueryExecutor.getQueryModifiers(view.query, {
        selectResult: { time: { time: now } },
      });

      applyViewModifiers(view, modifiers);

      expect(view.queryResults).not.toBeNull();
      expect(view.queryResults?.getSelectedResult()?.getID()).toBe('test-id');
    });
  });

  describe('default selection', () => {
    const older = new TestViewMedia({
      id: 'older',
      startTime: new Date('2024-07-21T13:00:00Z'),
    });
    const newer = new TestViewMedia({
      id: 'newer',
      startTime: new Date('2024-07-21T14:00:00Z'),
    });

    const getSelectedID = async (
      span: QuerySpan | null,
      selectResult?: { id: string },
    ): Promise<string | null | undefined> => {
      const api = createPopulatedAPI();
      vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
        createQueryOutcome([older, newer]),
      );
      const view = createView({
        query: new UnifiedQuery({
          nodes: [createEventQuery('camera.office')],
          span,
        }),
      });

      applyViewModifiers(
        view,
        await new ViewQueryExecutor(api).getQueryModifiers(view.query, { selectResult }),
      );
      return view.queryResults?.getSelectedResult()?.getID();
    };

    it('should select the newest media of a query without a span', async () => {
      expect(await getSelectedID(null)).toBe('newer');
    });

    it('should select the newest media of the last results of a query', async () => {
      expect(await getSelectedID(createLastSpan(10))).toBe('newer');
    });

    it('should select nothing in results around a sort key', async () => {
      expect(
        await getSelectedID(createQuerySpan(new Date('2024-07-21T13:30:00Z'))),
      ).toBeUndefined();
    });

    it('should select nothing in results around a sort key without the result asked for', async () => {
      expect(
        await getSelectedID(createQuerySpan(new Date('2024-07-21T13:30:00Z')), {
          id: 'missing',
        }),
      ).toBeUndefined();
    });

    it('should select the result asked for in results around a sort key', async () => {
      expect(
        await getSelectedID(createQuerySpan(new Date('2024-07-21T13:30:00Z')), {
          id: 'older',
        }),
      ).toBe('older');
    });
  });

  describe('getExtendedQueryModifiers', () => {
    const createMedia = (id: string, startTime: string): TestViewMedia =>
      new TestViewMedia({ id, startTime: new Date(startTime) });

    const createViewWithResults = (results: TestViewMedia[]): View =>
      createView({
        view: 'clips',
        query: new UnifiedQuery({
          nodes: [createEventQuery('camera')],
          span: createLastSpan(50),
        }),
        queryResults: new QueryResults({ results, selectedIndex: 0 }),
      });

    it('should return null without a query', async () => {
      const api = createPopulatedAPI();

      expect(
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(
          createView({ queryResults: new QueryResults({ results: [] }) }),
          'before',
        ),
      ).toBeNull();
      expect(api.getCameraManager().executeMediaQueries).not.toHaveBeenCalled();
    });

    it('should return null without results', async () => {
      const api = createPopulatedAPI();

      expect(
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(
          createView({ query: new UnifiedQuery() }),
          'before',
        ),
      ).toBeNull();
      expect(api.getCameraManager().executeMediaQueries).not.toHaveBeenCalled();
    });

    it('should return null when there is no more media', async () => {
      const api = createPopulatedAPI();
      vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
        createQueryOutcome([]),
      );

      expect(
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(
          createViewWithResults([createMedia('shown', '2026-11-30T10:00:00')]),
          'before',
        ),
      ).toBeNull();
    });

    it.each([
      ['the other cameras have media', [createMedia('older', '2026-11-30T09:00:00')]],
      ['there is no other media', []],
    ])('should record a failed camera when %s', async (_name, media) => {
      const api = createPopulatedAPI();
      const shown = createMedia('shown', '2026-11-30T10:00:00');
      const failure = createQueryFailure('camera');
      vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
        createQueryOutcome(media, [failure]),
      );
      const view = createViewWithResults([shown]);

      applyViewModifiers(
        view,
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(view, 'before'),
      );

      expect(view.queryResults?.getResults()).toEqual([...media, shown]);
      expect(view.queryResults?.getFailures()).toEqual([failure]);
    });

    it('should return modifiers that set the extended query and results', async () => {
      const api = createPopulatedAPI();
      const shown = createMedia('shown', '2026-11-30T10:00:00');
      const newer = createMedia('newer', '2026-11-30T11:00:00');
      vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
        createQueryOutcome([newer]),
      );
      const view = createViewWithResults([shown]);

      const modifiers = await new ViewQueryExecutor(api).getExtendedQueryModifiers(
        view,
        'after',
      );
      applyViewModifiers(view, modifiers);

      expect(view.query?.getMediaQueries()).toEqual([createEventQuery('camera')]);
      expect(view.query?.getSpan()).toEqual(
        createLastSpan(50 + MEDIA_CHUNK_SIZE_DEFAULT),
      );
      expect(view.queryResults?.getResults()).toEqual([shown, newer]);

      // The selection stays on the media that was selected, not the newest.
      expect(view.queryResults?.getSelectedResult()).toBe(shown);
    });

    it.each([
      ['before' as const, true],
      ['after' as const, false],
    ])('should fetch %s media with allowCached %s', async (direction, allowCached) => {
      const api = createPopulatedAPI();
      vi.mocked(api.getCameraManager().executeMediaQueries).mockResolvedValue(
        createQueryOutcome([]),
      );
      const shown = createMedia('shown', '2026-11-30T10:00:00');
      const results = [shown];

      await new ViewQueryExecutor(api).getExtendedQueryModifiers(
        createViewWithResults(results),
        direction,
      );

      expect(api.getCameraManager().executeMediaQueries).toHaveBeenCalledWith(
        [expect.objectContaining({ limit: MEDIA_CHUNK_SIZE_DEFAULT })],
        { allowCached },
      );
    });
  });

  describe('getQueryChunkSize', () => {
    it('should use the configured media chunk size', () => {
      const api = createCardAPI();
      vi.mocked(api.getConfigManager().getConfig).mockReturnValue({
        ...createConfig(),
        performance: createPerformanceConfig({ features: { media_chunk_size: 42 } }),
      });

      expect(new ViewQueryExecutor(api).getQueryChunkSize()).toBe(42);
    });

    it('should use the default chunk size without a performance config', () => {
      const api = createCardAPI();
      vi.mocked(api.getConfigManager().getConfig).mockReturnValue({
        ...createConfig(),
        performance: undefined as unknown as PerformanceConfig,
      });

      expect(new ViewQueryExecutor(api).getQueryChunkSize()).toBe(
        MEDIA_CHUNK_SIZE_DEFAULT,
      );
    });
  });
});
