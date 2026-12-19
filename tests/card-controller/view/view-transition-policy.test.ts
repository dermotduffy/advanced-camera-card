import type { ViewContext } from 'view';
import { afterAll, assert, beforeAll, describe, expect, it, vi } from 'vitest';

import { Capabilities } from '../../../src/camera-manager/capabilities';
import { QueryType } from '../../../src/camera-manager/types';
import type { CardController } from '../../../src/card-controller/controller';
import { applyViewModifiers } from '../../../src/card-controller/view/modifiers';
import type { QueryExecutorOptions } from '../../../src/card-controller/view/types';
import { ViewTransitionPolicy } from '../../../src/card-controller/view/view-transition-policy';
import type { PartialZoomSettings } from '../../../src/components-lib/zoom/types';
import type { AdvancedCameraCardView } from '../../../src/config/schema/common/const';
import { MEDIA_CHUNK_SIZE_DEFAULT } from '../../../src/const';
import { QuerySource, type QueryFailure } from '../../../src/query-source';
import { QueryResults } from '../../../src/view/query-results';
import { createLastSpan, UnifiedQuery } from '../../../src/view/unified-query';
import type { View } from '../../../src/view/view';
import {
  createCameraManager,
  createCapabilities,
  createStore,
} from '../../camera-manager/test-utils';
import { createCameraConfig, createConfig } from '../../config/test-utils';
import { createCardAPI } from '../../test-utils';
import {
  createEventQuery,
  createFolderQuery,
  createQueryFailure,
  createQuerySpan,
  createView,
  isEventQuery,
  TestViewMedia,
} from '../../view/test-utils';
import { createPopulatedAPI } from './test-utils';

const prepareNewQuery = (
  api: CardController,
  view: View,
  options?: { queryChunkSize?: number; folder?: string },
): QueryExecutorOptions | null =>
  new ViewTransitionPolicy(api).prepareQuery(null, view, {
    queryType: 'new',
    queryChunkSize: options?.queryChunkSize ?? MEDIA_CHUNK_SIZE_DEFAULT,
    folder: options?.folder,
  });

describe('ViewTransitionPolicy', () => {
  describe('getTransitionModifiers', () => {
    const createMediaContext = (
      requested: PartialZoomSettings,
      epoch: number,
    ): ViewContext => ({
      zoom: { camera: { requested } },
      mediaRetry: { camera: { epoch, retrying: false } },
    });
    const modify = (previousView: View | null, view: View): void => {
      applyViewModifiers(
        view,
        new ViewTransitionPolicy(createCardAPI()).getTransitionModifiers(previousView),
      );
    };

    it('should take the zoom and media retries from the previous view', () => {
      const view = createView({ context: createMediaContext({ zoom: 2 }, 1) });

      modify(createView({ context: createMediaContext({ zoom: 3 }, 4) }), view);

      expect(view.context).toEqual(createMediaContext({ zoom: 3 }, 4));
    });

    it('should take a zoom reset from the previous view', () => {
      const view = createView({ context: createMediaContext({ zoom: 2 }, 1) });

      modify(createView({ context: createMediaContext({}, 1) }), view);

      expect(view.context).toEqual(createMediaContext({}, 1));
    });

    it('should drop the zoom and media retries when the previous view has none', () => {
      const view = createView({ context: createMediaContext({ zoom: 2 }, 1) });

      modify(createView(), view);

      expect(view.context).toEqual({});
    });

    it('should drop the zoom and media retries without a previous view', () => {
      const view = createView({ context: createMediaContext({ zoom: 2 }, 1) });

      modify(null, view);

      expect(view.context).toEqual({});
    });

    it('should keep the other context of the view', () => {
      const timeline = {
        window: {
          start: new Date('2026-12-16T10:00:00'),
          end: new Date('2026-12-16T11:00:00'),
        },
      };
      const view = createView({ context: { timeline } });

      modify(
        createView({
          context: { mediaViewer: { seek: new Date('2026-12-16T12:00:00') } },
        }),
        view,
      );

      expect(view.context).toEqual({ timeline });
    });
  });

  describe('prepareQuery with a new query', () => {
    it('should not set a query without a config', () => {
      const view = createView();

      prepareNewQuery(createCardAPI(), view);

      expect(view.query).toBeNull();
    });

    it('should return no options without a previous view', () => {
      expect(prepareNewQuery(createPopulatedAPI(), createView())).toBeNull();
    });

    describe('with a live view', () => {
      beforeAll(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2024-07-21T13:22:06Z'));
      });

      afterAll(() => {
        vi.useRealTimers();
      });

      it('should query all cameras in live view grid mode', () => {
        const view = createView({
          view: 'live',
          camera: 'camera.office',
          displayMode: 'grid',
        });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.query?.getAllCameraIDs().size).toBeGreaterThan(1);
      });

      it('should not set a query if configured for no thumbnails', () => {
        const api = createPopulatedAPI({
          live: { controls: { thumbnails: { mode: 'none' as const } } },
        });
        const view = createView({ view: 'live', camera: 'camera.office' });

        prepareNewQuery(api, view);

        expect(view.query).toBeNull();
      });

      describe('media type resolution', () => {
        it.each([
          ['snapshots' as const, QueryType.Event],
          ['clips' as const, QueryType.Event],
          ['reviews' as const, QueryType.Review],
        ])(
          'should resolve camera media config to type %s',
          (mode: 'snapshots' | 'clips' | 'reviews', queryType: QueryType) => {
            const api = createPopulatedAPI();
            const cameraManager = api.getCameraManager();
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
            const view = createView({ view: 'live', camera: 'camera.office' });

            prepareNewQuery(api, view);

            const query = view.query?.getMediaQueries({ type: queryType })[0];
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

        it('should not set a query for a camera that shows an unknown folder', () => {
          const api = createPopulatedAPI();
          vi.mocked(api.getCameraManager().getStore).mockReturnValue(
            createStore([
              {
                cameraID: 'camera.office',
                capabilities: createCapabilities({}),
                config: createCameraConfig({
                  media: { type: 'folder', folders: ['folder-1'] },
                }),
              },
            ]),
          );
          const view = createView({ view: 'live', camera: 'camera.office' });

          prepareNewQuery(api, view);

          expect(view.query).toBeNull();
        });
      });

      describe('auto-resolution', () => {
        it.each([
          ['reviews', new Capabilities({ reviews: true }), QueryType.Review],
          [
            'events',
            new Capabilities({ clips: true, snapshots: true }),
            QueryType.Event,
          ],
          ['recordings', new Capabilities({ recordings: true }), QueryType.Recording],
          [
            'events without reviews',
            new Capabilities({ clips: true, reviews: false }),
            QueryType.Event,
          ],
        ])(
          'should auto-resolve to %s',
          (_name: string, capabilities: Capabilities, queryType: QueryType) => {
            const api = createPopulatedAPI();
            vi.mocked(api.getCameraManager().getCameraCapabilities).mockReturnValue(
              capabilities,
            );
            const view = createView({ view: 'live', camera: 'camera.office' });

            prepareNewQuery(api, view);

            const queries = view.query?.getMediaQueries({ type: queryType });
            expect(queries?.length).toBeGreaterThan(0);
            expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
          },
        );

        it('should not set a query if no capabilities match', () => {
          const api = createPopulatedAPI();
          vi.mocked(api.getCameraManager().getCameraCapabilities).mockReturnValue(
            new Capabilities({}),
          );
          const view = createView({ view: 'live', camera: 'camera.office' });

          prepareNewQuery(api, view);

          expect(view.query).toBeNull();
        });
      });

      it('should remove the seek time', () => {
        const view = createView({
          view: 'clip',
          camera: 'camera.office',
          context: { mediaViewer: { seek: new Date() } },
        });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.context?.mediaViewer?.seek).toBeUndefined();
      });

      it('should set the timeline window to end now', () => {
        const view = createView({ view: 'live', camera: 'camera.office' });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.context).toEqual({
          timeline: {
            window: {
              start: new Date('2024-07-21T12:22:06.000Z'),
              end: new Date('2024-07-21T13:22:06.000Z'),
            },
          },
        });
      });

      it('should remove the timeline window for views without a timeline', () => {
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

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.context).toEqual({ timeline: {} });
      });

      it.each(['live' as const, 'diagnostics' as const])(
        'should not set a query for a %s view without a camera',
        (viewName: AdvancedCameraCardView) => {
          const view = createView({ view: viewName, camera: null });

          prepareNewQuery(createPopulatedAPI(), view);

          expect(view.query).toBeNull();
        },
      );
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

      it('should open on now, whether or not there is media then', () => {
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        prepareNewQuery(createFolderTimelineAPI(), view);

        expect(view.context?.timeline?.window).toEqual({
          start: new Date('2026-11-12T10:00:00'),
          end: new Date('2026-11-12T12:00:00'),
        });
      });

      it('should query folders for the range the timeline fetches', () => {
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        prepareNewQuery(createFolderTimelineAPI(), view);

        expect(view.query?.getNodes()).toEqual([{ ...params, ...queryRange }]);
      });

      it('should query cameras for the range the timeline fetches', () => {
        const api = createPopulatedAPI({ timeline: { window_seconds: 7200 } });
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        prepareNewQuery(api, view);

        const queries = view.query?.getMediaQueries();
        expect(queries?.length).toBeGreaterThan(0);
        for (const query of queries ?? []) {
          expect(query).toEqual(expect.objectContaining(queryRange));
        }
      });

      it('should not set a query when there is no media to query', () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getCameraManager).mockReturnValue(
          createCameraManager(createStore([{ cameraID: 'camera.office' }])),
        );
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        prepareNewQuery(api, view);

        expect(view.query).toBeNull();
      });

      it('should query all cameras', () => {
        const view = createView({ view: 'timeline', camera: 'camera.office' });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.query?.getAllCameraIDs().size).toBeGreaterThan(1);
      });
    });

    describe('with a media or gallery view', () => {
      it.each(['media' as const, 'gallery' as const])(
        'should query events with %s view',
        (viewName) => {
          const api = createPopulatedAPI();
          vi.mocked(api.getCameraManager().getCameraCapabilities).mockReturnValue(
            new Capabilities({ clips: true }),
          );
          const view = createView({ view: viewName, camera: 'camera.office' });

          prepareNewQuery(api, view);

          const queries = view.query?.getMediaQueries({ type: QueryType.Event });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
        },
      );

      it.each(['media' as const, 'gallery' as const])(
        'should query only the selected camera and its dependencies in %s view',
        (viewName) => {
          const view = createView({ view: viewName, camera: 'camera.office' });

          prepareNewQuery(createPopulatedAPI(), view);

          expect(view.query?.getAllCameraIDs()).toEqual(new Set(['camera.office']));
        },
      );

      it.each(['media' as const, 'gallery' as const])(
        'should query all cameras in %s view grid mode',
        (viewName) => {
          const view = createView({
            view: viewName,
            camera: 'camera.office',
            displayMode: 'grid',
          });

          prepareNewQuery(createPopulatedAPI(), view);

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
      ])('should query events with %s view', (viewName: AdvancedCameraCardView) => {
        const api = createPopulatedAPI();
        vi.mocked(api.getCameraManager().getCameraCapabilities).mockReturnValue(
          new Capabilities({ clips: true, snapshots: true }),
        );
        const view = createView({ view: viewName, camera: 'camera.office' });

        prepareNewQuery(api, view);

        const queries = view.query?.getMediaQueries({ type: QueryType.Event });
        expect(queries?.length).toBeGreaterThan(0);
        expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
      });

      it('should not set a query when no cameras have the capability', () => {
        const api = createCardAPI();
        vi.mocked(api.getCameraManager).mockReturnValue(
          createCameraManager(
            createStore([
              {
                cameraID: 'camera.office',

                // No clips/snapshots
                capabilities: createCapabilities({ live: true }),
              },
            ]),
          ),
        );
        vi.mocked(api.getConfigManager().getConfig).mockReturnValue(createConfig());
        const view = createView({ view: 'clips', camera: 'camera.office' });

        prepareNewQuery(api, view);

        expect(view.query).toBeNull();
      });

      it('should query all cameras when in grid mode', () => {
        const view = createView({
          view: 'clips',
          camera: 'camera.office',
          displayMode: 'grid',
        });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.query?.getAllCameraIDs().size).toBeGreaterThan(0);
      });

      it('should query the last chunk of results', () => {
        const view = createView({ view: 'clips', camera: 'camera.office' });

        prepareNewQuery(createPopulatedAPI(), view, { queryChunkSize: 42 });

        expect(view.query?.getSpan()).toEqual(createLastSpan(42));
      });

      it('should mark the query as the default for the view and camera', () => {
        const view = createView({ view: 'clips', camera: 'camera.office' });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(
          view.query?.isDefaultFor({ view: 'clips', camera: 'camera.office' }),
        ).toBe(true);
      });

      it('should mark the query as the default for no single camera in a grid', () => {
        const view = createView({
          view: 'clips',
          camera: 'camera.office',
          displayMode: 'grid',
        });

        prepareNewQuery(createPopulatedAPI(), view);

        expect(view.query?.isDefaultFor({ view: 'clips', camera: null })).toBe(true);
      });
    });

    describe('with a recordings-based view', () => {
      it.each([['recording' as const], ['recordings' as const]])(
        'should query recordings with %s view',
        (viewName: AdvancedCameraCardView) => {
          const api = createPopulatedAPI();
          vi.mocked(api.getCameraManager().getCameraCapabilities).mockReturnValue(
            new Capabilities({ recordings: true }),
          );
          const view = createView({ view: viewName, camera: 'camera.office' });

          prepareNewQuery(api, view);

          const queries = view.query?.getMediaQueries({ type: QueryType.Recording });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
        },
      );
    });

    describe('with a reviews-based view', () => {
      it.each([['review' as const], ['reviews' as const]])(
        'should query reviews with %s view',
        (viewName: AdvancedCameraCardView) => {
          const api = createPopulatedAPI();
          vi.mocked(api.getCameraManager().getCameraCapabilities).mockReturnValue(
            new Capabilities({ reviews: true }),
          );
          const view = createView({ view: viewName, camera: 'camera.office' });

          prepareNewQuery(api, view);

          const queries = view.query?.getMediaQueries({ type: QueryType.Review });
          expect(queries?.length).toBeGreaterThan(0);
          expect(queries?.[0].cameraIDs.has('camera.office')).toBe(true);
        },
      );
    });

    describe('with a folder view', () => {
      const folder = {
        type: 'ha' as const,
        id: 'office',
        title: 'Office',
        navigation: 'restricted' as const,
      };

      it.each([['folder' as const], ['folders' as const]])(
        'should query the default folder with %s view',
        (viewName: AdvancedCameraCardView) => {
          const api = createPopulatedAPI();
          vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
          vi.mocked(api.getFoldersManager().getFolder).mockReturnValue(folder);
          vi.mocked(api.getFoldersManager().getDefaultQueryParameters).mockReturnValue({
            source: QuerySource.Folder,
            folder,
            path: [{}],
          });
          const view = createView({ view: viewName, camera: 'camera.office' });

          prepareNewQuery(api, view);

          expect(view.query?.getFolderQueries().length).toBeGreaterThan(0);
          expect(view.query?.getSpan()).toEqual(
            createLastSpan(MEDIA_CHUNK_SIZE_DEFAULT),
          );
        },
      );

      it('should not set a query without a folder', () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
        vi.mocked(api.getFoldersManager().getFolder).mockReturnValue(null);
        const view = createView({ view: 'folder', camera: 'camera.office' });

        prepareNewQuery(api, view);

        expect(view.query).toBeNull();
      });

      it('should not set a query without default folder query parameters', () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);
        vi.mocked(api.getFoldersManager().getFolder).mockReturnValue(folder);
        vi.mocked(api.getFoldersManager().getDefaultQueryParameters).mockReturnValue(
          null,
        );
        const view = createView({ view: 'folder', camera: 'camera.office' });

        prepareNewQuery(api, view);

        expect(view.query).toBeNull();
      });

      it('should show the first folder when no folder is requested', () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);

        prepareNewQuery(api, createView({ view: 'folders' }));

        expect(api.getFoldersManager().getFolder).toHaveBeenCalledWith(undefined);
      });

      it('should show the folder requested', () => {
        const api = createPopulatedAPI();
        vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);

        prepareNewQuery(api, createView({ view: 'folders' }), { folder: 'office' });

        expect(api.getFoldersManager().getFolder).toHaveBeenCalledWith('office');
      });
    });
  });

  describe('isDefaultQuery', () => {
    const clips = { view: 'clips' as const, camera: 'camera.office' };

    it.each([
      ['should accept a query for the view and camera shown', clips, clips, true],
      [
        'should reject a query for another view',
        clips,
        { ...clips, view: 'media' as const },
        false,
      ],
      [
        'should reject a query for another camera',
        clips,
        { ...clips, camera: 'camera.kitchen' },
        false,
      ],
      [
        'another camera in a grid',
        { ...clips, displayMode: 'grid' as const },
        { ...clips, displayMode: 'grid' as const, camera: 'camera.kitchen' },
        true,
      ],
      [
        'a grid of the same view',
        clips,
        { ...clips, displayMode: 'grid' as const },
        false,
      ],
    ])('%s', (_name, queriedView, shownView, expected) => {
      const policy = new ViewTransitionPolicy(createPopulatedAPI());
      const query = policy.getDefaultQuery(createView(queriedView), createLastSpan(42));
      assert(query);

      expect(policy.isDefaultQuery(createView(shownView), query)).toBe(expected);
    });
  });

  describe('shouldUseRetriedResults', () => {
    const createResults = (ids: string[], failures?: QueryFailure[]): QueryResults =>
      new QueryResults({
        results: ids.map((id) => new TestViewMedia({ id })),
        failures,
      });
    const office = createQueryFailure('office');
    const hall = createQueryFailure('hall');
    const folderNamedOffice = createQueryFailure('office', {
      source: QuerySource.Folder,
    });

    it.each([
      ['a camera recovered without media', ['a'], []],
      ['a camera recovered and its media replaced older media', ['b'], []],
      ['a camera that still fails has some new media', ['a', 'b'], [office]],
    ])('should use the retried results when %s', (_name, ids, failures) => {
      expect(
        new ViewTransitionPolicy(createCardAPI()).shouldUseRetriedResults(
          createResults(['a'], [office]),
          createResults(ids, failures),
        ),
      ).toBe(true);
    });

    it.each([
      ['nothing changed', ['a'], [office], ['a'], [office]],
      ['there was and is no media', [], [office], [], [office]],
      [
        'the same camera failed in fewer requests',
        ['a'],
        [office],
        ['a'],
        [office, office],
      ],
      ['another camera failed', ['a', 'b'], [hall], ['a'], [office, folderNamedOffice]],
      [
        'a folder with the ID of the camera failed',
        ['b'],
        [folderNamedOffice],
        ['a'],
        [office],
      ],
    ])(
      'should not use the retried results when %s',
      (_name, ids, failures, currentIDs, currentFailures) => {
        expect(
          new ViewTransitionPolicy(createCardAPI()).shouldUseRetriedResults(
            createResults(currentIDs, currentFailures),
            createResults(ids, failures),
          ),
        ).toBe(false);
      },
    );
  });

  describe('getDefaultQuery', () => {
    it('should return no query without a config', () => {
      const policy = new ViewTransitionPolicy(createCardAPI());

      expect(policy.getDefaultQuery(createView(), createLastSpan(42))).toBeNull();
    });

    it('should return no query for a live view configured for no thumbnails', () => {
      const api = createPopulatedAPI({
        live: { controls: { thumbnails: { mode: 'none' as const } } },
      });
      const view = createView({ view: 'live', camera: 'camera.office' });

      expect(
        new ViewTransitionPolicy(api).getDefaultQuery(view, createLastSpan(42)),
      ).toBeNull();
    });

    it('should query the cameras of the view', () => {
      const view = createView({ view: 'clips', camera: 'camera.office' });

      const query = new ViewTransitionPolicy(createPopulatedAPI()).getDefaultQuery(
        view,
        createLastSpan(42),
      );

      expect(query?.getAllCameraIDs()).toEqual(new Set(['camera.office']));
      expect(query?.isDefaultFor({ view: 'clips', camera: 'camera.office' })).toBe(true);
    });

    it('should query the span requested', () => {
      const span = createQuerySpan(new Date('2024-07-21T13:22:06Z'));

      const query = new ViewTransitionPolicy(createPopulatedAPI()).getDefaultQuery(
        createView({ view: 'clips', camera: 'camera.office' }),
        span,
      );

      expect(query?.getSpan()).toEqual(span);
    });

    it('should query the folder requested', () => {
      const api = createPopulatedAPI();
      vi.mocked(api.getFoldersManager().hasFolders).mockReturnValue(true);

      new ViewTransitionPolicy(api).getDefaultQuery(
        createView({ view: 'folders', camera: 'camera.office' }),
        createLastSpan(42),
        'office',
      );

      expect(api.getFoldersManager().getFolder).toHaveBeenCalledWith('office');
    });

    it('should return the default query for a view with another query', () => {
      const view = createView({
        view: 'clips',
        camera: 'camera.office',
        query: new UnifiedQuery(),
      });

      const query = new ViewTransitionPolicy(createPopulatedAPI()).getDefaultQuery(
        view,
        createLastSpan(42),
      );

      expect(query?.isDefaultFor({ view: 'clips', camera: 'camera.office' })).toBe(true);
    });

    it('should query a timeline for the window it shows', () => {
      const view = createView({
        view: 'timeline',
        camera: 'camera.office',
        context: {
          timeline: {
            window: {
              start: new Date('2024-07-21T12:00:00'),
              end: new Date('2024-07-21T13:00:00'),
            },
          },
        },
      });

      const query = new ViewTransitionPolicy(createPopulatedAPI()).getDefaultQuery(
        view,
        createLastSpan(42),
      );

      // The timeline queries another hour on each side of its window (11:00 to
      // 14:00), and rounds that out to the whole day.
      const queries = query?.getMediaQueries();
      expect(queries?.length).toBeGreaterThan(0);
      for (const mediaQuery of queries ?? []) {
        expect(mediaQuery).toEqual(
          expect.objectContaining({
            start: new Date('2024-07-21T00:00:00'),
            end: new Date('2024-07-21T23:59:59.999'),
          }),
        );
      }
    });

    it('should return no query for a timeline without a window', () => {
      const view = createView({ view: 'timeline', camera: 'camera.office' });

      expect(
        new ViewTransitionPolicy(createPopulatedAPI()).getDefaultQuery(
          view,
          createLastSpan(42),
        ),
      ).toBeNull();
    });

    it('should not change the view when getting its default query', () => {
      const view = createView({
        view: 'clips',
        camera: 'camera.office',
        context: {
          mediaViewer: { seek: new Date('2024-07-21T13:22:06Z') },
          timeline: {
            window: {
              start: new Date('2024-07-21T12:22:06Z'),
              end: new Date('2024-07-21T13:22:06Z'),
            },
          },
        },
      });
      const viewBefore = view.clone();

      new ViewTransitionPolicy(createPopulatedAPI()).getDefaultQuery(
        view,
        createLastSpan(42),
      );

      expect(view).toEqual(viewBefore);
    });
  });

  describe('prepareQuery when the user goes back from the viewer to a gallery', () => {
    const createViewer = (
      galleryView: AdvancedCameraCardView,
      galleryQuery: UnifiedQuery,
    ): View =>
      createView({
        view: 'media',
        context: {
          viewTransition: { galleryOrigin: { view: galleryView, query: galleryQuery } },
        },
      });

    const prepare = (
      previousView: View,
      view: View,
      options?: { queryType?: 'new' | 'existing'; folder?: string },
    ): QueryExecutorOptions | null =>
      new ViewTransitionPolicy(createPopulatedAPI()).prepareQuery(previousView, view, {
        queryType: options?.queryType ?? 'new',
        queryChunkSize: MEDIA_CHUNK_SIZE_DEFAULT,
        folder: options?.folder,
      });

    it('should run the gallery query again', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const gallery = createView({ view: 'clips' });

      prepare(createViewer('clips', galleryQuery), gallery);

      expect(gallery.query).toBe(galleryQuery);
    });

    it('should run the default query for a different gallery', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const gallery = createView({ view: 'snapshots' });

      prepare(createViewer('clips', galleryQuery), gallery);

      expect(gallery.query).not.toBe(galleryQuery);
    });

    it('should run the default query when the previous view is not the viewer', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const previousView = createViewer('clips', galleryQuery);
      previousView.view = 'live';
      const gallery = createView({ view: 'clips' });

      prepare(previousView, gallery);

      expect(gallery.query).not.toBe(galleryQuery);
    });

    it('should run the default query when the next view is not a gallery', () => {
      const savedQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const live = createView({ view: 'live' });

      prepare(createViewer('live', savedQuery), live);

      expect(live.query).not.toBe(savedQuery);
    });

    it('should run the gallery query again for the folder picked', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createFolderQuery('office')] });
      const gallery = createView({ view: 'folders' });

      prepare(createViewer('folders', galleryQuery), gallery, { folder: 'office' });

      expect(gallery.query).toBe(galleryQuery);
    });

    it('should run the default query for a different folder', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createFolderQuery('office')] });
      const gallery = createView({ view: 'folders' });

      prepare(createViewer('folders', galleryQuery), gallery, { folder: 'garden' });

      expect(gallery.query).not.toBe(galleryQuery);
    });

    it('should run the gallery query again when no folder is picked', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createFolderQuery('office')] });
      const gallery = createView({ view: 'folders' });

      prepare(createViewer('folders', galleryQuery), gallery);

      expect(gallery.query).toBe(galleryQuery);
    });

    it('should run the query given for an existing query', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const query = new UnifiedQuery({ nodes: [createEventQuery('other')] });
      const gallery = createView({ view: 'clips', camera: 'camera.office', query });

      expect(
        prepare(createViewer('clips', galleryQuery), gallery, {
          queryType: 'existing',
        }),
      ).toBeNull();
      expect(gallery.query).toBe(query);
    });

    it('should forget the gallery when a new query runs in the viewer', () => {
      const viewer = createViewer('clips', new UnifiedQuery());

      prepare(createView({ view: 'media' }), viewer);

      expect(viewer.context?.viewTransition?.galleryOrigin).toBeUndefined();
    });

    it('should keep the gallery when an existing query runs in the viewer', () => {
      const viewer = createViewer('clips', new UnifiedQuery());

      prepare(createView({ view: 'media' }), viewer, { queryType: 'existing' });

      expect(viewer.context?.viewTransition?.galleryOrigin).toBeDefined();
    });

    it('should forget the gallery when an existing query runs outside the viewer', () => {
      const view = createViewer('clips', new UnifiedQuery());
      view.view = 'live';

      prepare(createView({ view: 'media' }), view, { queryType: 'existing' });

      expect(view.context?.viewTransition?.galleryOrigin).toBeUndefined();
    });
  });

  describe('prepareQuery when the user opens a gallery from the viewer', () => {
    const startTime = new Date('2024-07-21T13:22:06Z');
    const chunkSize = 42;

    const createViewer = (options?: {
      id?: string | null;
      galleryQuery?: UnifiedQuery;
    }): View =>
      createView({
        view: 'media',
        camera: 'camera.office',
        queryResults: new QueryResults({
          results: [new TestViewMedia({ id: options?.id, startTime })],
          selectedIndex: 0,
        }),
        ...(options?.galleryQuery && {
          context: {
            viewTransition: {
              galleryOrigin: { view: 'clips', query: options.galleryQuery },
            },
          },
        }),
      });

    const prepare = (previousView: View, view: View): QueryExecutorOptions | null =>
      new ViewTransitionPolicy(createPopulatedAPI()).prepareQuery(previousView, view, {
        queryType: 'new',
        queryChunkSize: chunkSize,
      });

    it('should query a chunk either side of the media shown by the viewer', () => {
      const gallery = createView({ view: 'clips', camera: 'camera.office' });

      prepare(createViewer({ id: 'id' }), gallery);

      expect(gallery.query?.getSpan()).toEqual(
        createQuerySpan(startTime, { id: 'id', before: chunkSize, after: chunkSize }),
      );
    });

    it('should select the media shown by the viewer', () => {
      const gallery = createView({ view: 'clips', camera: 'camera.office' });

      expect(prepare(createViewer({ id: 'id' }), gallery)).toEqual({
        selectResult: { id: 'id' },
      });
    });

    it('should select nothing when the media shown by the viewer has no ID', () => {
      const gallery = createView({ view: 'clips', camera: 'camera.office' });

      expect(prepare(createViewer({ id: null }), gallery)).toBeNull();
      expect(gallery.query?.getSpan()).toEqual(
        createQuerySpan(startTime, { before: chunkSize, after: chunkSize }),
      );
    });

    it('should query a chunk either side of the media with a copy of the saved gallery query', () => {
      const galleryQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const gallery = createView({ view: 'clips', camera: 'camera.office' });

      prepare(createViewer({ id: 'id', galleryQuery }), gallery);

      expect(gallery.query?.getNodes()).toEqual(galleryQuery.getNodes());
      expect(gallery.query?.getSpan()).toEqual(
        createQuerySpan(startTime, { id: 'id', before: chunkSize, after: chunkSize }),
      );
      expect(galleryQuery.getSpan()).toBeNull();
    });

    it('should query the last chunk when the viewer shows no media', () => {
      const viewer = createView({ view: 'media', camera: 'camera.office' });
      const gallery = createView({ view: 'clips', camera: 'camera.office' });

      expect(prepare(viewer, gallery)).toBeNull();
      expect(gallery.query?.getSpan()).toEqual(createLastSpan(chunkSize));
    });

    it('should query the last chunk when a gallery is opened from a gallery', () => {
      const previousGallery = createViewer();
      previousGallery.view = 'clips';
      const gallery = createView({ view: 'clips', camera: 'camera.office' });

      expect(prepare(previousGallery, gallery)).toBeNull();
      expect(gallery.query?.getSpan()).toEqual(createLastSpan(chunkSize));
    });

    it('should query the last chunk when the viewer opens a view other than a gallery', () => {
      const viewer = createView({ view: 'media', camera: 'camera.office' });

      expect(prepare(createViewer(), viewer)).toBeNull();
      expect(viewer.query?.getSpan()).toEqual(createLastSpan(chunkSize));
    });
  });

  describe('prepareView', () => {
    const prepare = (previousView: View | null, view: View): void =>
      new ViewTransitionPolicy(createCardAPI()).prepareView(previousView, view);

    it('should remember the gallery that opened the viewer', () => {
      const query = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
      const viewer = createView({ view: 'media' });

      prepare(createView({ view: 'clips', query }), viewer);

      const origin = viewer.context?.viewTransition?.galleryOrigin;
      expect(origin?.view).toBe('clips');
      expect(origin?.query.isEqual(query)).toBe(true);

      // The viewer keeps a copy, so that a later change to the gallery's query
      // does not change it.
      expect(origin?.query).not.toBe(query);
    });

    it('should not remember a gallery without a query', () => {
      const viewer = createView({ view: 'media' });

      prepare(createView({ view: 'clips' }), viewer);

      expect(viewer.context?.viewTransition?.galleryOrigin).toBeUndefined();
    });

    it('should keep the gallery while the user stays in the viewer', () => {
      const viewer = createView({
        view: 'media',
        context: {
          viewTransition: {
            galleryOrigin: { view: 'clips', query: new UnifiedQuery() },
          },
        },
      });

      prepare(
        createView({
          view: 'media',
          query: new UnifiedQuery({ nodes: [createEventQuery('camera')] }),
        }),
        viewer,
      );

      expect(viewer.context?.viewTransition?.galleryOrigin?.view).toBe('clips');
    });

    it('should not remember a gallery that opens a view other than the viewer', () => {
      const view = createView({ view: 'live' });

      prepare(
        createView({
          view: 'clips',
          query: new UnifiedQuery({ nodes: [createEventQuery('camera')] }),
        }),
        view,
      );

      expect(view.context?.viewTransition?.galleryOrigin).toBeUndefined();
    });

    it('should forget the gallery when the user leaves the viewer', () => {
      const view = createView({
        view: 'live',
        context: {
          viewTransition: {
            galleryOrigin: { view: 'clips', query: new UnifiedQuery() },
          },
        },
      });

      prepare(createView({ view: 'media' }), view);

      expect(view.context?.viewTransition?.galleryOrigin).toBeUndefined();
    });
  });
});
