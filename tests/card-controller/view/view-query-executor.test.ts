import { afterAll, assert, beforeAll, describe, expect, it, vi } from 'vitest';

import { Capabilities } from '../../../src/camera-manager/capabilities';
import { QueryType, type EventQuery } from '../../../src/camera-manager/types';
import type { CardController } from '../../../src/card-controller/controller';
import { applyViewModifiers } from '../../../src/card-controller/view/modifiers';
import { ViewQueryExecutor } from '../../../src/card-controller/view/view-query-executor';
import type { AdvancedCameraCardView } from '../../../src/config/schema/common/const';
import type { PerformanceConfig } from '../../../src/config/schema/performance';
import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../../src/const';
import { QuerySource } from '../../../src/query-source';
import { QueryResults } from '../../../src/view/query-results';
import { UnifiedQuery } from '../../../src/view/unified-query';
import { View } from '../../../src/view/view';
import {
  createCameraManager,
  createCapabilities,
  createStore,
} from '../../camera-manager/test-utils';
import {
  createCameraConfig,
  createConfig,
  createPerformanceConfig,
} from '../../config/test-utils';
import { createCardAPI } from '../../test-utils';
import {
  createEventQuery,
  createFolderQuery,
  createView,
  isEventQuery,
  TestViewMedia,
} from '../../view/test-utils';
import { createPopulatedAPI } from './test-utils';

describe('ViewQueryExecutor', () => {
  describe('getExistingQueryModifiers', () => {
    it('should return modifier with result when query present', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const query = new UnifiedQuery();
      const view = createView({
        query: query,
      });

      const options = { allowCached: true };
      const modifiers = await viewQueryExecutor.getExistingQueryModifiers(view, options);

      applyViewModifiers(view, modifiers);

      expect(view.query).toBe(query);
      expect(view.queryResults).toBeDefined();
    });

    it('should not return modifier when query absent', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const view = createView();

      const options = {};
      const modifiers = await viewQueryExecutor.getExistingQueryModifiers(view, options);

      expect(modifiers).toBeNull();

      applyViewModifiers(view, modifiers);

      expect(view.query).toBeNull();
      expect(view.queryResults).toBeNull();
    });

    it('should return null when rejectResults returns true', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const query = new UnifiedQuery();
      const view = createView({ query });

      const modifiers = await viewQueryExecutor.getExistingQueryModifiers(view, {
        rejectResults: () => true,
      });

      expect(modifiers).toBeNull();
    });

    it('should select result by id', async () => {
      const api = createPopulatedAPI();
      const viewQueryExecutor = new ViewQueryExecutor(api);

      const media = new TestViewMedia({ id: 'test-id' });

      // Mock the camera manager to return our test media when query is executed
      const cameraManager = api.getCameraManager();
      if (cameraManager) {
        vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue([media]);
      }

      const query = new UnifiedQuery();
      const eventQuery: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
        hasClip: true,
      };
      query.addNode(eventQuery);

      const view = new View({
        view: 'clips',
        camera: 'camera.office',
        query,
      });

      const modifiers = await viewQueryExecutor.getExistingQueryModifiers(view, {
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
        vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue([media]);
      }

      const query = new UnifiedQuery();
      const eventQuery: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
        hasClip: true,
      };
      query.addNode(eventQuery);

      const view = new View({
        view: 'clips',
        camera: 'camera.office',
        query,
      });

      const modifiers = await viewQueryExecutor.getExistingQueryModifiers(view, {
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
        vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue([media]);
      }

      const query = new UnifiedQuery();
      const eventQuery: EventQuery = {
        source: QuerySource.Camera,
        type: QueryType.Event,
        cameraIDs: new Set(['camera.office']),
        hasClip: true,
      };
      query.addNode(eventQuery);

      const view = new View({
        view: 'clips',
        camera: 'camera.office',
        query,
      });

      const modifiers = await viewQueryExecutor.getExistingQueryModifiers(view, {
        selectResult: { time: { time: now } },
      });

      applyViewModifiers(view, modifiers);

      expect(view.queryResults).not.toBeNull();
      expect(view.queryResults?.getSelectedResult()?.getID()).toBe('test-id');
    });
  });

  describe('getExtendedQueryModifiers', () => {
    const createMedia = (id: string, startTime: string): TestViewMedia =>
      new TestViewMedia({ id, startTime: new Date(startTime) });

    const createViewWithResults = (results: TestViewMedia[]): View =>
      createView({
        view: 'clips',
        query: new UnifiedQuery([createEventQuery('camera')]),
        queryResults: new QueryResults({ results, selectedIndex: 0 }),
      });

    it('should return null without a query', async () => {
      const api = createPopulatedAPI();

      expect(
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(
          createView({ queryResults: new QueryResults({ results: [] }) }),
          'earlier',
        ),
      ).toBeNull();
      expect(api.getCameraManager().extendMediaQueries).not.toHaveBeenCalled();
    });

    it('should return null without results', async () => {
      const api = createPopulatedAPI();

      expect(
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(
          createView({ query: new UnifiedQuery() }),
          'earlier',
        ),
      ).toBeNull();
      expect(api.getCameraManager().extendMediaQueries).not.toHaveBeenCalled();
    });

    it('should return null when there is no more media', async () => {
      const api = createPopulatedAPI();
      vi.mocked(api.getCameraManager().extendMediaQueries).mockResolvedValue(null);

      expect(
        await new ViewQueryExecutor(api).getExtendedQueryModifiers(
          createViewWithResults([createMedia('shown', '2026-11-30T10:00:00')]),
          'earlier',
        ),
      ).toBeNull();
    });

    it('should return modifiers that set the extended query and results', async () => {
      const api = createPopulatedAPI();
      const shown = createMedia('shown', '2026-11-30T10:00:00');
      const newer = createMedia('newer', '2026-11-30T11:00:00');
      const extendedQuery = createEventQuery('camera');
      vi.mocked(api.getCameraManager().extendMediaQueries).mockResolvedValue({
        queries: [extendedQuery],
        media: [newer],
      });
      const view = createViewWithResults([shown]);

      const modifiers = await new ViewQueryExecutor(api).getExtendedQueryModifiers(
        view,
        'later',
      );
      applyViewModifiers(view, modifiers);

      expect(view.query?.getMediaQueries()).toEqual([extendedQuery]);
      expect(view.queryResults?.getResults()).toEqual([shown, newer]);

      // The selection stays on the media that was selected, not the newest.
      expect(view.queryResults?.getSelectedResult()).toBe(shown);
    });

    it.each([
      ['earlier' as const, true],
      ['later' as const, false],
    ])('should fetch %s media with allowCached %s', async (direction, allowCached) => {
      const api = createPopulatedAPI();
      vi.mocked(api.getCameraManager().extendMediaQueries).mockResolvedValue(null);
      const shown = createMedia('shown', '2026-11-30T10:00:00');
      const results = [shown];

      await new ViewQueryExecutor(api).getExtendedQueryModifiers(
        createViewWithResults(results),
        direction,
      );

      expect(api.getCameraManager().extendMediaQueries).toHaveBeenCalledWith(
        expect.anything(),
        results,
        direction,
        shown.getStartTime(),
        MEDIA_CHUNK_SIZE_DEFAULT,
        { allowCached },
      );
    });
  });

  describe('getNewQueryModifiers', () => {
    it('should return null without config', async () => {
      const factory = new ViewQueryExecutor(createCardAPI());
      expect(await factory.getNewQueryModifiers(createView())).toBeNull();
    });

    it('should not allow cached results for a new query', async () => {
      const api = createPopulatedAPI();
      const cameraManager = api.getCameraManager();
      assert(cameraManager);
      vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue([]);
      vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
        new Capabilities({ recordings: true }),
      );

      await new ViewQueryExecutor(api).getNewQueryModifiers(
        new View({ view: 'recordings', camera: 'camera.office' }),
      );

      expect(cameraManager.executeMediaQueries).toHaveBeenCalledWith(expect.anything(), {
        allowCached: false,
      });
    });

    describe('with a live view', () => {
      beforeAll(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2024-07-21T13:22:06Z'));
      });

      afterAll(() => {
        vi.useRealTimers();
      });

      it('should query all cameras in live view grid mode', async () => {
        const api = createPopulatedAPI();
        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = createView({
          view: 'live',
          camera: 'camera.office',
          displayMode: 'grid',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeInstanceOf(UnifiedQuery);
        const allCameraIDs = view.query?.getAllCameraIDs();
        expect(allCameraIDs?.size).toBeGreaterThan(1);
      });

      it('should not fetch anything if configured for no thumbnails', async () => {
        const viewQueryExecutor = new ViewQueryExecutor(
          createPopulatedAPI({
            live: {
              controls: {
                thumbnails: {
                  mode: 'none' as const,
                },
              },
            },
          }),
        );

        const view = createView({
          view: 'live',
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
        expect(view.queryResults).toBeNull();
      });

      describe('media type resolution', () => {
        it.each([
          ['snapshots' as const, QueryType.Event],
          ['clips' as const, QueryType.Event],
          ['reviews' as const, QueryType.Review],
        ])(
          'should resolve camera media config to type %s',
          async (mode: 'snapshots' | 'clips' | 'reviews', queryType: QueryType) => {
            const api = createPopulatedAPI();
            const cameraManager = api.getCameraManager();
            if (cameraManager) {
              // Set up camera config with media type using createCameraConfig for defaults
              const store = createStore([
                {
                  cameraID: 'camera.office',
                  capabilities: createCapabilities({ live: true, [mode]: true }),
                  config: createCameraConfig({
                    media: {
                      type: mode === 'reviews' ? 'reviews' : 'events',
                      ...(mode === 'clips' || mode === 'snapshots'
                        ? { events_type: mode }
                        : {}),
                    },
                  }),
                },
              ]);
              vi.mocked(cameraManager.getStore).mockReturnValue(store);
              vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
                new Capabilities({ [mode]: true }),
              );
            }

            const viewQueryExecutor = new ViewQueryExecutor(api);
            const view = createView({ view: 'live', camera: 'camera.office' });

            const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
            applyViewModifiers(view, modifiers);

            expect(view.query).toBeDefined();
            const queries = view.query?.getMediaQueries({ type: queryType });
            const query = queries?.[0];
            assert(query);

            if (mode === 'snapshots') {
              assert(isEventQuery(query));
              expect(query.hasSnapshot).toBe(true);
            } else if (mode === 'clips') {
              assert(isEventQuery(query));
              expect(query.hasClip).toBe(true);
            }
          },
        );

        it('should handle folder type by returning null (folders handled separately)', async () => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            const store = createStore([
              {
                cameraID: 'camera.office',
                capabilities: createCapabilities({}),
                config: createCameraConfig({
                  media: {
                    type: 'folder',
                    folders: ['folder-1'],
                  },
                }),
              },
            ]);
            vi.mocked(cameraManager.getStore).mockReturnValue(store);
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          // Folder type returns null and is handled separately
          expect(view.query).toBeNull();
        });
      });

      describe('auto-resolution', () => {
        it('should auto-resolve to reviews if available', async () => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ reviews: true }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getMediaQueries({ type: QueryType.Review });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
          expect(view.queryResults).toBeDefined();
        });

        it('should auto-resolve to events if clips/snapshots are available', async () => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ clips: true, snapshots: true }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getMediaQueries({ type: QueryType.Event });
          expect(queries?.length).toBeGreaterThan(0);
        });

        it('should auto-resolve to recordings if only recordings is available', async () => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ recordings: true }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          // Recordings-only cameras auto-resolve to recordings
          expect(view.query).toBeDefined();
          const queries = view.query?.getMediaQueries({ type: QueryType.Recording });
          expect(queries?.length).toBeGreaterThan(0);
        });

        it('should auto-resolve to null if no capabilities match', async () => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({}),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

          applyViewModifiers(view, modifiers);
          expect(view.query).toBeNull();
        });

        it('should use events_media_type when camera does not have reviews capability', async () => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ clips: true, reviews: false }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getMediaQueries({ type: QueryType.Event });
          expect(queries?.length).toBeGreaterThan(0);
        });
      });

      describe('when setting or removing seek time', () => {
        it('should set seek time when results are selected based on time', async () => {
          const now = new Date();
          const viewQueryExecutor = new ViewQueryExecutor(createPopulatedAPI());

          const view = new View({
            view: 'clip',
            camera: 'camera.office',
          });

          const queryExecutorOptions = {
            selectResult: {
              time: {
                time: now,
              },
            },
          };

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(
            view,
            queryExecutorOptions,
          );
          applyViewModifiers(view, modifiers);

          expect(view.context).toEqual({
            mediaViewer: {
              seek: now,
            },
          });
        });

        it('should remove seek time when results are not selected based on time', async () => {
          const viewQueryExecutor = new ViewQueryExecutor(createPopulatedAPI());

          const view = new View({
            view: 'clip',
            camera: 'camera.office',
            context: {
              mediaViewer: {
                seek: new Date(),
              },
            },
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.context?.mediaViewer?.seek).toBeUndefined();
        });
      });

      describe('timeline window', async () => {
        it('should set timeline to now for live views', async () => {
          const viewQueryExecutor = new ViewQueryExecutor(createPopulatedAPI());
          const view = createView({ view: 'live', camera: 'camera.office' });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.context).toEqual({
            timeline: {
              window: {
                start: new Date('2024-07-21T12:22:06.000Z'),
                end: new Date('2024-07-21T13:22:06.000Z'),
              },
            },
          });
        });

        it('should unset the timeline window for views without a timeline', async () => {
          const viewQueryExecutor = new ViewQueryExecutor(createPopulatedAPI());
          const view = createView({
            view: 'clips',
            camera: 'camera.office',
            context: {
              timeline: {
                window: {
                  start: new Date('2024-07-21T12:22:06.000Z'),
                  end: new Date('2024-07-21T13:22:06.000Z'),
                },
              },
            },
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.context).toEqual({ timeline: {} });
        });
      });

      it('should not fetch anything if configured for no thumbnails', async () => {
        const viewQueryExecutor = new ViewQueryExecutor(
          createPopulatedAPI({
            live: {
              controls: {
                thumbnails: {
                  mode: 'none' as const,
                },
              },
            },
          }),
        );

        const view = createView({
          view: 'live',
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
        expect(view.queryResults).toBeNull();
      });

      it('should handle non-grid view without a camera', async () => {
        const api = createPopulatedAPI();
        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = createView({
          view: 'live',
          camera: null,
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
      });

      it('should handle diagnostics view without a camera', async () => {
        const api = createPopulatedAPI();
        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = createView({
          view: 'diagnostics',
          camera: null,
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
      });
    });

    describe('with a timeline view', () => {
      beforeAll(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-12T12:00:00'));
      });

      afterAll(() => {
        vi.useRealTimers();
      });

      const params = createFolderQuery('folder');

      // Create an API with a camera that shows folder media.
      const createFolderTimelineAPI = (): CardController => {
        const api = createPopulatedAPI({ timeline: { window_seconds: 7200 } });
        vi.mocked(api.getCameraManager).mockReturnValue(
          createCameraManager(
            createStore([
              {
                cameraID: 'camera.office',
                config: createCameraConfig({ media: { type: 'folder' } }),
              },
            ]),
          ),
        );
        const foldersManager = api.getFoldersManager();
        vi.mocked(foldersManager.hasFolders).mockReturnValue(true);
        vi.mocked(foldersManager.getFolder).mockReturnValue(params.folder);
        vi.mocked(foldersManager.getDefaultQueryParameters).mockReturnValue(params);
        return api;
      };

      // The timeline opens on 10:00 to 12:00 (its 2 hour window, ending now).
      // Its query covers that window widened by 2 hours on each side, 08:00 to
      // 14:00, rounded out to the whole day.
      const queryRange = {
        start: new Date('2026-11-12T00:00:00'),
        end: new Date('2026-11-12T23:59:59.999'),
      };

      it('should open on now, whether or not there is media then', async () => {
        const api = createFolderTimelineAPI();
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        applyViewModifiers(
          view,
          await new ViewQueryExecutor(api).getNewQueryModifiers(view),
        );

        expect(view.context?.timeline?.window).toEqual({
          start: new Date('2026-11-12T10:00:00'),
          end: new Date('2026-11-12T12:00:00'),
        });
      });

      it('should query folders for the range the timeline fetches', async () => {
        const api = createFolderTimelineAPI();
        const media = new TestViewMedia({ startTime: new Date('2026-11-12T11:30:00') });
        vi.mocked(api.getFoldersManager().expandFolder).mockResolvedValue([media]);
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        applyViewModifiers(
          view,
          await new ViewQueryExecutor(api).getNewQueryModifiers(view),
        );

        const calls = vi.mocked(api.getFoldersManager().expandFolder).mock.calls;
        expect(calls.map(([query, , engineOptions]) => [query, engineOptions])).toEqual([
          [{ ...params, ...queryRange }, { allowCached: false }],
        ]);
        expect(view.query?.getNodes()).toEqual([{ ...params, ...queryRange }]);
        expect(view.queryResults?.getResults()).toEqual([media]);
      });

      it('should query cameras for the range the timeline fetches', async () => {
        const api = createPopulatedAPI({ timeline: { window_seconds: 7200 } });
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        applyViewModifiers(
          view,
          await new ViewQueryExecutor(api).getNewQueryModifiers(view),
        );

        const queries = view.query?.getMediaQueries();
        expect(queries?.length).toBeGreaterThan(0);
        for (const query of queries ?? []) {
          expect(query).toEqual(expect.objectContaining(queryRange));
        }
      });

      it('should not set a query when there is no media to query', async () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getCameraManager).mockReturnValue(
          createCameraManager(createStore([{ cameraID: 'camera.office' }])),
        );
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        applyViewModifiers(
          view,
          await new ViewQueryExecutor(api).getNewQueryModifiers(view),
        );

        expect(view.query).toBeNull();
      });

      it('should query all cameras for timeline view', async () => {
        const api = createPopulatedAPI();
        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = createView({
          view: 'timeline',
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeInstanceOf(UnifiedQuery);

        // Timeline view should query all cameras, not just the current camera.
        const allCameraIDs = view.query?.getAllCameraIDs();
        expect(allCameraIDs?.size).toBeGreaterThan(1);
      });
    });

    describe('with a media or gallery view', () => {
      it.each(['media' as const, 'gallery' as const])(
        'should set query and queryResults for events with %s view',
        async (viewName) => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ clips: true }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = new View({
            view: viewName,
            camera: 'camera.office',
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getMediaQueries({ type: QueryType.Event });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
          expect(view.queryResults).toBeDefined();
        },
      );

      it.each(['media' as const, 'gallery' as const])(
        'should query only the selected camera and its dependencies in %s view',
        async (viewName) => {
          const api = createPopulatedAPI();
          const view = createView({ view: viewName, camera: 'camera.office' });

          applyViewModifiers(
            view,
            await new ViewQueryExecutor(api).getNewQueryModifiers(view),
          );

          expect(view.query?.getAllCameraIDs()).toEqual(new Set(['camera.office']));
        },
      );

      it.each(['media' as const, 'gallery' as const])(
        'should query all cameras in %s view grid mode',
        async (viewName) => {
          const api = createPopulatedAPI();
          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({
            view: viewName,
            camera: 'camera.office',
            displayMode: 'grid',
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.query?.getAllCameraIDs()).toEqual(
            new Set(['camera.office', 'camera.kitchen']),
          );
        },
      );
    });

    describe('with an events-based view', () => {
      it.each([
        'clip' as const,
        'clips' as const,
        'snapshot' as const,
        'snapshots' as const,
      ])('%s', async (viewName: AdvancedCameraCardView) => {
        const api = createPopulatedAPI();
        const cameraManager = api.getCameraManager();
        if (cameraManager) {
          vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
            new Capabilities({ clips: true, snapshots: true }),
          );
        }

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = new View({
          view: viewName,
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

        applyViewModifiers(view, modifiers);

        expect(view.query).toBeInstanceOf(UnifiedQuery);
        const queries = view.query?.getMediaQueries({ type: QueryType.Event });

        expect(queries?.length).toBeGreaterThan(0);
        expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
      });

      it('should return empty modifiers when no cameras have capability', async () => {
        const api = createCardAPI();
        const store = createStore([
          {
            cameraID: 'camera.office',

            // No clips/snapshots
            capabilities: createCapabilities({ live: true }),
          },
        ]);
        vi.mocked(api.getCameraManager).mockReturnValue(createCameraManager(store));
        vi.mocked(api.getConfigManager().getConfig).mockReturnValue(createConfig());

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = new View({
          view: 'clips',
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
      });

      it('should query all cameras when in grid mode', async () => {
        const api = createPopulatedAPI();

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = new View({
          view: 'clips',
          camera: 'camera.office',
          displayMode: 'grid',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

        applyViewModifiers(view, modifiers);

        expect(view.query).toBeInstanceOf(UnifiedQuery);

        const allCameraIDs = view.query?.getAllCameraIDs();
        expect(allCameraIDs?.size).toBeGreaterThan(0);
      });

      it('should apply media_chunk_size to query limit', async () => {
        const api = createCardAPI();
        const store = createStore([
          {
            cameraID: 'camera.office',
            capabilities: createCapabilities({ clips: true }),
          },
        ]);
        vi.mocked(api.getCameraManager).mockReturnValue(createCameraManager(store));
        vi.mocked(api.getConfigManager().getConfig).mockReturnValue({
          ...createConfig(),
          performance: createPerformanceConfig({
            features: {
              media_chunk_size: 42,
            },
          }),
        });

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = new View({
          view: 'clips',
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

        applyViewModifiers(view, modifiers);

        expect(view.query).toBeInstanceOf(UnifiedQuery);
        const queries = view.query?.getMediaQueries({ type: QueryType.Event });
        expect(queries?.length).toBeGreaterThan(0);
        expect(queries?.[0].limit).toBe(42);
      });

      it('should use default chunk size when config is missing', async () => {
        const api = createCardAPI();
        const store = createStore([
          {
            cameraID: 'camera.office',
            capabilities: createCapabilities({ clips: true }),
          },
        ]);
        vi.mocked(api.getCameraManager).mockReturnValue(createCameraManager(store));

        vi.mocked(api.getConfigManager().getConfig).mockReturnValue({
          ...createConfig(),
          performance: undefined as unknown as PerformanceConfig,
        });

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = new View({
          view: 'clips',
          camera: 'camera.office',
        });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

        applyViewModifiers(view, modifiers);

        // Should use default limit (MEDIA_CHUNK_SIZE_DEFAULT = 50)
        expect(view.query).toBeInstanceOf(UnifiedQuery);
        const queries = view.query?.getMediaQueries({ type: QueryType.Event });
        expect(queries?.length).toBeGreaterThan(0);
        expect(queries?.[0].limit).toBe(50);
      });
    });

    describe('with a recordings-based view', () => {
      it.each([['recording' as const], ['recordings' as const]])(
        '%s',
        async (viewName: AdvancedCameraCardView) => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue([]);
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ recordings: true }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = new View({
            view: viewName,
            camera: 'camera.office',
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getMediaQueries({ type: QueryType.Recording });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
          expect(view.queryResults).toBeDefined();
        },
      );
    });

    describe('with a folder view', () => {
      it.each([['folder' as const], ['folders' as const]])(
        'should execute default folder query with %s view',
        async (viewName: AdvancedCameraCardView) => {
          const api = createPopulatedAPI();
          vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
          vi.mocked(api.getFoldersManager().getFolder).mockReturnValue({
            type: 'ha',
            id: 'office',
            title: 'Office',
            navigation: 'restricted',
          });
          vi.mocked(api.getFoldersManager().getDefaultQueryParameters).mockReturnValue({
            source: QuerySource.Folder,
            folder: {
              type: 'ha',
              id: 'office',
              title: 'Office',
              navigation: 'restricted',
            },
            path: [{}],
          });

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = createView({
            view: viewName,
            camera: 'camera.office',
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getFolderQueries();
          expect(queries?.length).toBeGreaterThan(0);
        },
      );

      it('should execute default folder query with folder view and handle null results', async () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
        vi.mocked(api.getFoldersManager().getFolder).mockReturnValue(null);
        vi.mocked(api.getFoldersManager().getDefaultQueryParameters).mockReturnValue(
          null,
        );

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = createView({ view: 'folder', camera: 'camera.office' });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);

        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
      });

      it('should show the first folder when no folder is requested', async () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);

        await new ViewQueryExecutor(api).getNewQueryModifiers(
          createView({ view: 'folders' }),
        );

        expect(api.getFoldersManager().getFolder).toHaveBeenCalledWith(undefined);
      });

      it('should show the folder requested', async () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);

        await new ViewQueryExecutor(api).getNewQueryModifiers(
          createView({ view: 'folders' }),
          { folder: 'office' },
        );

        expect(api.getFoldersManager().getFolder).toHaveBeenCalledWith('office');
      });

      it('should return empty when getDefaultQueryParameters returns null', async () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().getFolder).mockReturnValue({
          type: 'ha',
          id: 'office',
          title: 'Office',
          navigation: 'restricted',
        });
        vi.mocked(api.getFoldersManager().getDefaultQueryParameters).mockReturnValue(
          null,
        );

        const viewQueryExecutor = new ViewQueryExecutor(api);
        const view = createView({ view: 'folder', camera: 'camera.office' });

        const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
        applyViewModifiers(view, modifiers);

        expect(view.query).toBeNull();
      });
    });

    describe('with a reviews-based view', () => {
      it.each([['review' as const], ['reviews' as const]])(
        '%s',
        async (viewName: AdvancedCameraCardView) => {
          const api = createPopulatedAPI();
          const cameraManager = api.getCameraManager();
          if (cameraManager) {
            vi.mocked(cameraManager.getCameraCapabilities).mockReturnValue(
              new Capabilities({ reviews: true }),
            );
          }

          const viewQueryExecutor = new ViewQueryExecutor(api);
          const view = new View({
            view: viewName,
            camera: 'camera.office',
          });

          const modifiers = await viewQueryExecutor.getNewQueryModifiers(view);
          applyViewModifiers(view, modifiers);

          expect(view.query).toBeInstanceOf(UnifiedQuery);
          const queries = view.query?.getMediaQueries({ type: QueryType.Review });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
          expect(view.queryResults).toBeDefined();
        },
      );
    });
  });
});
