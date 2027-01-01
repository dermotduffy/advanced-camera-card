import type { ViewContext } from 'view';
import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { Capabilities } from '../../../src/camera-manager/capabilities';
import type { CameraManagerStore } from '../../../src/camera-manager/store';
import type { CardController } from '../../../src/card-controller/controller';
import type { ViewFactory } from '../../../src/card-controller/view/factory';
import { AddChunkViewModifier } from '../../../src/card-controller/view/modifiers/add-chunk';
import { MergeContextViewModifier } from '../../../src/card-controller/view/modifiers/merge-context';
import { SetQueryViewModifier } from '../../../src/card-controller/view/modifiers/set-query';
import {
  ViewDeferred,
  ViewIncompatible,
  type QueryExecutorOptions,
  type RejectionVerdict,
  type ViewModifier,
} from '../../../src/card-controller/view/types';
import { ViewManager } from '../../../src/card-controller/view/view-manager';
import type { ViewQueryExecutor } from '../../../src/card-controller/view/view-query-executor';
import type { ViewTransitionPolicy } from '../../../src/card-controller/view/view-transition-policy';
import type { ViewDisplayMode } from '../../../src/config/schema/common/display';
import type { QueryFailure } from '../../../src/query-source';
import { ViewMedia, ViewMediaType } from '../../../src/view/item';
import { QueryResults } from '../../../src/view/query-results';
import { createLastSpan, UnifiedQuery } from '../../../src/view/unified-query';
import type { View } from '../../../src/view/view';
import {
  createCameraManager,
  createCapabilities,
  createStore,
} from '../../camera-manager/test-utils';
import { createCardAPI } from '../../test-utils';
import { createPromiseWithResolvers } from '../../utils/test-utils';
import {
  createEventQuery,
  createFolderQuery,
  createQueryFailure,
  createQueryOutcome,
  createQuerySpan,
  createView,
  TestViewMedia,
} from '../../view/test-utils';
import { createPopulatedAPI } from './test-utils';

const createInitializedCardAPI = (initialized?: boolean): CardController => {
  const api = createCardAPI();
  vi.mocked(api.getInitializationManager().isInitialized).mockReturnValue(
    initialized ?? true,
  );
  return api;
};

const QUERY_FAILURE = createQueryFailure('camera.garden');

const createResults = (ids: string[], failures?: QueryFailure[]): QueryResults =>
  new QueryResults({ results: ids.map((id) => new TestViewMedia({ id })), failures });

const createResultsModifiers = (
  ids: string[],
  failures?: QueryFailure[],
): ViewModifier[] => [
  new SetQueryViewModifier({ queryResults: createResults(ids, failures) }),
];

describe('should act correctly when view is set', () => {
  it('should set basic view', () => {
    const view = createView({
      view: 'live',
      camera: 'camera',
      displayMode: 'grid',
    });

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(view);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory: factory });

    manager.setViewDefault();

    expect(manager.getView()).toBe(view);
    expect(manager.hasView()).toBeTruthy();
    expect(api.getMediaLoadedInfoManager().setSelected).toHaveBeenCalledWith('camera');
    expect(api.getCardElementManager().scrollReset).toHaveBeenCalled();
    expect(api.getStyleManager().setExpandedMode).toHaveBeenCalled();
    expect(api.getConditionStateManager()?.setState).toHaveBeenCalledWith({
      view: 'live',
      camera: 'camera',
      displayMode: 'grid',
      targetID: 'camera',
      substreamID: undefined,
    });
    expect(api.getCardElementManager().update).toHaveBeenCalled();
  });

  it('should set the engaged substream in condition state', () => {
    const view = createView({
      view: 'live',
      camera: 'camera',
      context: { live: { overrides: new Map([['camera', 'substream']]) } },
    });

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(view);

    const api = createInitializedCardAPI();
    new ViewManager(api, { viewFactory: factory }).setViewDefault();

    expect(api.getConditionStateManager()?.setState).toHaveBeenCalledWith(
      expect.objectContaining({ substreamID: 'substream' }),
    );
  });

  it('should set view with minor changes without scroll', () => {
    const view_1 = createView({
      view: 'live',
      camera: 'camera',
    });
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(view_1);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory: factory });

    manager.setViewDefault();

    vi.mocked(api.getCardElementManager().scrollReset).mockClear();

    const view_2 = createView({
      view: 'live',
      camera: 'camera',
      displayMode: 'single',
    });
    factory.getViewDefault.mockReturnValue(view_2);

    manager.setViewDefault();

    expect(manager.getView()).toBe(view_2);

    // Same view name, so scrolling should not happen.
    expect(api.getCardElementManager().scrollReset).not.toHaveBeenCalled();
  });
});

it('should set view with merged context', () => {
  const api = createInitializedCardAPI();
  const factory = mock<ViewFactory>();

  const manager = new ViewManager(api, { viewFactory: factory });
  const context: ViewContext = { timeline: {} };

  // Setting context with no existing view does nothing.
  manager.setViewWithMergedContext(context);
  expect(manager.getView()).toBeNull();

  const view = createView({
    view: 'live',
    camera: 'camera',
  });
  factory.getViewDefault.mockReturnValue(view);
  manager.setViewDefault();
  manager.setViewWithMergedContext(context);

  expect(manager.getView()?.camera).toBe('camera');
  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.context).toEqual(context);
});

it('should set view with modifiers', () => {
  const api = createInitializedCardAPI();
  const factory = mock<ViewFactory>();

  const manager = new ViewManager(api, { viewFactory: factory });
  const modifier = new MergeContextViewModifier({ timeline: {} });

  // Applying modifiers with no existing view does nothing.
  manager.setViewWithModifiers([modifier]);
  expect(manager.getView()).toBeNull();

  factory.getViewDefault.mockReturnValue(createView({ view: 'live', camera: 'camera' }));
  manager.setViewDefault();
  manager.setViewWithModifiers([modifier]);

  expect(manager.getView()?.camera).toBe('camera');
  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.context).toEqual({ timeline: {} });
});

it('should not set view when the modifiers do not change anything', () => {
  const api = createInitializedCardAPI();
  const factory = mock<ViewFactory>();

  const manager = new ViewManager(api, { viewFactory: factory });
  factory.getViewDefault.mockReturnValue(createView({ view: 'live', camera: 'camera' }));
  manager.setViewDefault();

  const view = manager.getView();
  const epoch = manager.getEpoch();
  const modifier = mock<ViewModifier>();
  modifier.modify.mockReturnValue(false);

  manager.setViewWithModifiers([modifier]);

  expect(modifier.modify).toHaveBeenCalled();

  expect(manager.getView()).toBe(view);
  expect(manager.getEpoch()).toBe(epoch);
});

it('should return epoch', () => {
  const factory = mock<ViewFactory>();
  const manager = new ViewManager(createCardAPI(), { viewFactory: factory });
  expect(manager.getEpoch()).toBeTruthy();
  expect(manager.getEpoch().manager).toBe(manager);
});

it('should reset view', () => {
  const factory = mock<ViewFactory>();
  const manager = new ViewManager(createInitializedCardAPI(), { viewFactory: factory });

  manager.reset();
  expect(manager.getView()).toBeNull();
  expect(manager.hasView()).toBeFalsy();

  factory.getViewDefault.mockReturnValue(createView());
  manager.setViewDefault();

  expect(manager.getView()).not.toBeNull();
  expect(manager.hasView()).toBeTruthy();

  manager.reset();

  expect(manager.getView()).toBeNull();
  expect(manager.hasView()).toBeFalsy();
});

it('should get the chunk size from the query executor', () => {
  const viewQueryExecutor = mock<ViewQueryExecutor>();
  viewQueryExecutor.getQueryChunkSize.mockReturnValue(42);

  const manager = new ViewManager(createCardAPI(), { viewQueryExecutor });

  expect(manager.getQueryChunkSize()).toBe(42);
});

describe('should not set view without cameras being initialized', () => {
  it('should ignore requests to set generic view without cameras being initialized', () => {
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView());

    const manager = new ViewManager(createInitializedCardAPI(false), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(manager.getView()).toBeNull();
  });

  it('should ignore requests to set view then modify without cameras being initialized', () => {
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView());

    const manager = new ViewManager(createInitializedCardAPI(false), {
      viewFactory: factory,
    });
    manager.setViewDefaultWithNewQuery();

    expect(manager.getView()).toBeNull();
  });

  it('should report whether a default view can be set', () => {
    expect(new ViewManager(createInitializedCardAPI()).canSetViewDefault()).toBe(true);
    expect(new ViewManager(createInitializedCardAPI(false)).canSetViewDefault()).toBe(
      false,
    );
  });

  it('should set the diagnostics view without cameras being initialized', () => {
    const view = createView({ view: 'diagnostics' });
    const factory = mock<ViewFactory>();
    factory.getViewByParameters.mockReturnValue(view);

    const manager = new ViewManager(createInitializedCardAPI(false), {
      viewFactory: factory,
    });
    manager.setViewByParameters({ params: { view: 'diagnostics' } });

    expect(manager.getView()).toBe(view);
  });
});

describe('should respect microphone navigation lock', () => {
  it('should ignore generic view changes when microphone is locking navigation', () => {
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView());

    const api = createInitializedCardAPI();
    vi.mocked(api.getLockManager().isLocked).mockReturnValue(true);

    const manager = new ViewManager(api, { viewFactory: factory });
    manager.setViewDefault();

    expect(manager.getView()).toBeNull();
  });

  it('should ignore async view changes when microphone is locking navigation', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());

    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

    const api = createInitializedCardAPI();
    vi.mocked(api.getLockManager().isLocked).mockReturnValue(true);

    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });
    await manager.setViewDefaultWithNewQuery();

    expect(manager.getView()).toBeNull();
  });

  it('should allow generic view changes when force is set', () => {
    const view = createView();
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(view);

    const api = createInitializedCardAPI();
    vi.mocked(api.getLockManager().isLocked).mockReturnValue(true);

    const manager = new ViewManager(api, { viewFactory: factory });
    manager.setViewDefault({ force: true });

    expect(manager.getView()).toBe(view);
  });

  it('should allow async view changes when force is set', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());

    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

    const api = createInitializedCardAPI();
    vi.mocked(api.getLockManager().isLocked).mockReturnValue(true);

    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });
    await manager.setViewDefaultWithNewQuery({ force: true });

    expect(manager.getView()?.view).toBe('live');
    expect(manager.getView()?.camera).toBe('camera');
  });
});

it('should set view default', () => {
  const factory = mock<ViewFactory>();
  factory.getViewDefault.mockReturnValue(createView());

  const manager = new ViewManager(createInitializedCardAPI(), { viewFactory: factory });
  manager.setViewDefault();

  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.camera).toBe('camera');
});

it('should set view by parameters', () => {
  const factory = mock<ViewFactory>();
  factory.getViewByParameters.mockReturnValue(createView());

  const manager = new ViewManager(createInitializedCardAPI(), { viewFactory: factory });
  manager.setViewByParameters();

  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.camera).toBe('camera');
});

it('should set view default with new query', async () => {
  const viewFactory = mock<ViewFactory>();
  viewFactory.getViewDefault.mockReturnValue(createView());

  const viewQueryExecutor = mock<ViewQueryExecutor>();
  viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

  const manager = new ViewManager(createInitializedCardAPI(), {
    viewFactory: viewFactory,
    viewQueryExecutor: viewQueryExecutor,
  });
  await manager.setViewDefaultWithNewQuery();

  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.camera).toBe('camera');
});

it('should set view by parameters with new query', async () => {
  const viewFactory = mock<ViewFactory>();
  viewFactory.getViewByParameters.mockReturnValue(createView());

  const viewQueryExecutor = mock<ViewQueryExecutor>();
  viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

  const manager = new ViewManager(createInitializedCardAPI(), {
    viewFactory: viewFactory,
    viewQueryExecutor: viewQueryExecutor,
  });
  await manager.setViewByParametersWithNewQuery();

  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.camera).toBe('camera');
});

it('should set view by parameters with existing query', async () => {
  const viewFactory = mock<ViewFactory>();
  viewFactory.getViewByParameters.mockReturnValue(createView());

  const viewQueryExecutor = mock<ViewQueryExecutor>();
  viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

  const manager = new ViewManager(createInitializedCardAPI(), {
    viewFactory: viewFactory,
    viewQueryExecutor: viewQueryExecutor,
  });

  await manager.setViewByParametersWithExistingQuery();

  expect(manager.getView()?.view).toBe('live');
  expect(manager.getView()?.camera).toBe('camera');
});

it('should set view by parameters with an explicitly provided existing query', async () => {
  const viewFactory = mock<ViewFactory>();
  viewFactory.getViewByParameters.mockReturnValue(createView());

  const viewQueryExecutor = mock<ViewQueryExecutor>();
  viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

  const manager = new ViewManager(createInitializedCardAPI(), {
    viewFactory: viewFactory,
    viewQueryExecutor: viewQueryExecutor,
  });

  const query = new UnifiedQuery();
  await manager.setViewByParametersWithExistingQuery({ params: { query } });

  // An explicitly-passed query is used as-is rather than the base view's.
  expect(viewFactory.getViewByParameters).toHaveBeenCalledWith(
    expect.objectContaining({ params: expect.objectContaining({ query }) }),
  );
});

it('should clear the query when an explicit null query is passed', async () => {
  const viewFactory = mock<ViewFactory>();
  viewFactory.getViewByParameters.mockReturnValue(createView());

  const viewQueryExecutor = mock<ViewQueryExecutor>();
  viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

  const manager = new ViewManager(createInitializedCardAPI(), {
    viewFactory: viewFactory,
    viewQueryExecutor: viewQueryExecutor,
  });

  await manager.setViewByParametersWithExistingQuery({ params: { query: null } });

  // An explicit `null` is respected (clears the query), not overridden by the
  // base view's query.
  expect(viewFactory.getViewByParameters).toHaveBeenCalledWith(
    expect.objectContaining({ params: expect.objectContaining({ query: null }) }),
  );
});

describe('should handle exceptions', () => {
  it('should retry with failSafe when no existing view in sync calls', () => {
    const viewFactory = mock<ViewFactory>();
    const failSafeView = createView();
    const error = new Error('message');
    viewFactory.getViewDefault
      .mockImplementationOnce(() => {
        throw error;
      })
      .mockReturnValueOnce(failSafeView);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory: viewFactory });
    manager.setViewDefault();

    expect(manager.hasView()).toBeTruthy();
    expect(manager.getView()).toBe(failSafeView);
    expect(viewFactory.getViewDefault).toHaveBeenCalledWith(
      expect.objectContaining({ baseView: null, failSafe: true }),
    );
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('view_incompatible', {
      error,
    });
    expect(api.getNotificationManager().setNotification).not.toHaveBeenCalled();
  });

  it('should not retry with failSafe when existing view in sync calls', () => {
    const viewFactory = mock<ViewFactory>();
    const existingView = createView();
    const error = new Error('message');
    viewFactory.getViewDefault
      .mockReturnValueOnce(existingView)
      .mockImplementationOnce(() => {
        throw error;
      });

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory: viewFactory });
    manager.setViewDefault();
    manager.setViewDefault();

    expect(manager.getView()).toBe(existingView);
    expect(viewFactory.getViewDefault).toHaveBeenCalledTimes(2);
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('view_incompatible', {
      error,
    });
  });

  it('should retry with failSafe when no existing view in async calls', async () => {
    const viewFactory = mock<ViewFactory>();
    const failSafeView = createView();
    const error = new Error('message');
    viewFactory.getViewDefault
      .mockImplementationOnce(() => {
        throw error;
      })
      .mockReturnValueOnce(failSafeView);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory: viewFactory });
    await manager.setViewDefaultWithNewQuery();

    expect(manager.hasView()).toBeTruthy();
    expect(viewFactory.getViewDefault).toHaveBeenCalledWith(
      expect.objectContaining({ baseView: null, failSafe: true }),
    );
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('view_incompatible', {
      error,
    });
    expect(api.getNotificationManager().setNotification).not.toHaveBeenCalled();
  });

  it('should not retry with failSafe when existing view in async calls', async () => {
    const viewFactory = mock<ViewFactory>();
    const existingView = createView();
    const error = new Error('message');
    viewFactory.getViewDefault
      .mockReturnValueOnce(existingView)
      .mockImplementationOnce(() => {
        throw error;
      });

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory: viewFactory });
    manager.setViewDefault();
    await manager.setViewDefaultWithNewQuery();

    expect(manager.getView()).not.toBeNull();
    expect(viewFactory.getViewDefault).toHaveBeenCalledTimes(2);
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('view_incompatible', {
      error,
    });
  });

  it('should reset view_incompatible on successful view set', () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory });
    manager.setViewDefault();

    expect(api.getIssueManager().reset).toHaveBeenCalledWith('view_incompatible');
  });

  it('should retain issues when the diagnostics view is requested', () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters.mockReturnValue(createView({ view: 'diagnostics' }));

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory });
    manager.setViewByParameters({ params: { view: 'diagnostics' } });

    expect(manager.getView()?.is('diagnostics')).toBeTruthy();
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('view_incompatible');
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');
  });

  it('should return null when failSafe view factory also throws', () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockImplementation(() => {
      throw new Error('message');
    });

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory });
    manager.setViewDefault();

    expect(manager.hasView()).toBeFalsy();
    expect(viewFactory.getViewDefault).toHaveBeenCalledTimes(2);
  });

  it('should trigger the issue and stop loading when a query fails', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue(
      createResultsModifiers([], [QUERY_FAILURE]),
    );

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });

    await manager.setViewDefaultWithNewQuery();

    // The initial view will have been set.
    expect(manager.hasView()).toBeTruthy();

    // But an error will also be generated.
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('media_query', {
      failures: [QUERY_FAILURE],
    });

    // The loading flag must be cleared on error -- otherwise gallery/viewer
    // components render "Awaiting media" indefinitely on top of the error
    // notification.
    expect(manager.getView()?.context?.loading?.query).toBeUndefined();
  });

  it('should stop loading when a query throws', async () => {
    const error = new Error('unexpected error');
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());
    const viewQueryExecutor = mock<ViewQueryExecutor>();

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });

    let wasLoadingDuringQuery = false;
    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      wasLoadingDuringQuery = manager.getView()?.context?.loading?.query !== undefined;
      throw error;
    });

    await expect(manager.setViewDefaultWithNewQuery()).rejects.toBe(error);

    expect(wasLoadingDuringQuery).toBe(true);
    expect(manager.getView()?.context?.loading?.query).toBeUndefined();
  });

  it('should reset media_query when navigating via the sync path', () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters.mockReturnValue(createView({ view: 'live' }));

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory });
    manager.setViewByParameters();

    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');
  });

  it('should not trigger the issue when the view is reset while a failing query runs', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());
    const viewQueryExecutor = mock<ViewQueryExecutor>();

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });

    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      manager.reset();
      return createResultsModifiers([], [QUERY_FAILURE]);
    });

    await manager.setViewDefaultWithNewQuery();

    expect(manager.getView()).toBeNull();
    expect(api.getIssueManager().trigger).not.toHaveBeenCalled();
  });

  it('should reset media_query at the start of a new async query', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    const query = createPromiseWithResolvers<ViewModifier[] | null>();
    viewQueryExecutor.getQueryModifiers.mockReturnValue(query.promise);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });

    const update = manager.setViewDefaultWithNewQuery();

    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');

    query.resolve(null);
    await update;
  });

  it.each([
    ['new' as const, 'setViewByParametersWithNewQuery' as const],
    ['existing' as const, 'setViewByParametersWithExistingQuery' as const],
  ])(
    'should keep the result selection for a retry when the %s query fails',
    async (_name, setView) => {
      const viewFactory = mock<ViewFactory>();
      viewFactory.getViewByParameters.mockReturnValue(createView());
      const viewQueryExecutor = mock<ViewQueryExecutor>();
      viewQueryExecutor.getQueryModifiers.mockResolvedValue(
        createResultsModifiers([], [QUERY_FAILURE]),
      );
      const api = createInitializedCardAPI();
      const manager = new ViewManager(api, { viewFactory, viewQueryExecutor });
      const selectResult = { id: 'id' };

      await manager[setView]({ queryExecutorOptions: { selectResult } });

      expect(api.getIssueManager().trigger).toHaveBeenCalledWith(
        'media_query',
        expect.objectContaining({ selectResult }),
      );
    },
  );
});

describe('should extend the query', () => {
  const createMedia = (count: number): ViewMedia[] =>
    Array.from(
      { length: count },
      () => new ViewMedia(ViewMediaType.Clip, { cameraID: 'camera' }),
    );

  // Create a view manager that is showing two media items in a gallery.
  const createManagerWithResults = (): {
    api: CardController;
    manager: ViewManager;
    viewFactory: ReturnType<typeof mock<ViewFactory>>;
    viewQueryExecutor: ReturnType<typeof mock<ViewQueryExecutor>>;
    results: ViewMedia[];
  } => {
    const results = createMedia(2);
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(
      createView({
        view: 'clips',
        query: new UnifiedQuery(),
        queryResults: new QueryResults({ results, selectedIndex: 1 }),
      }),
    );
    const viewQueryExecutor = mock<ViewQueryExecutor>();

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory, viewQueryExecutor });
    manager.setViewDefault();
    vi.mocked(api.getIssueManager().reset).mockClear();

    return { api, manager, viewFactory, viewQueryExecutor, results };
  };

  it('should not extend without a view', async () => {
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    const manager = new ViewManager(createInitializedCardAPI(), { viewQueryExecutor });

    await manager.setViewWithExtendedQuery('before');

    expect(viewQueryExecutor.getExtendedQueryModifiers).not.toHaveBeenCalled();
  });

  it('should not extend a view without results', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(
      createView({ view: 'clips', query: new UnifiedQuery() }),
    );
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory,
      viewQueryExecutor,
    });
    manager.setViewDefault();

    await manager.setViewWithExtendedQuery('before');

    expect(viewQueryExecutor.getExtendedQueryModifiers).not.toHaveBeenCalled();
  });

  it('should show the extended query and results', async () => {
    const { api, manager, viewQueryExecutor } = createManagerWithResults();
    const query = new UnifiedQuery();
    const queryResults = new QueryResults({ results: createMedia(4) });
    viewQueryExecutor.getExtendedQueryModifiers.mockResolvedValue([
      new SetQueryViewModifier({ query, queryResults }),
    ]);

    await manager.setViewWithExtendedQuery('before');

    expect(viewQueryExecutor.getExtendedQueryModifiers).toHaveBeenCalledWith(
      expect.anything(),
      'before',
    );
    expect(manager.getView()?.query).toBe(query);
    expect(manager.getView()?.queryResults).toBe(queryResults);
    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');
  });

  it('should keep the results and clear the issue when there is no more media', async () => {
    const { api, manager, viewQueryExecutor, results } = createManagerWithResults();
    viewQueryExecutor.getExtendedQueryModifiers.mockResolvedValue(null);

    await manager.setViewWithExtendedQuery('after');

    expect(manager.getView()?.queryResults?.getResults()).toBe(results);
    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');
  });

  it('should keep the results and trigger the issue when the extension fails', async () => {
    const { api, manager, viewQueryExecutor, results } = createManagerWithResults();
    viewQueryExecutor.getExtendedQueryModifiers.mockResolvedValue([
      new AddChunkViewModifier(createQueryOutcome([], [QUERY_FAILURE]), 50, 'after'),
    ]);

    await manager.setViewWithExtendedQuery('after');

    expect(manager.getView()?.queryResults?.getResults()).toEqual(results);
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('media_query', {
      failures: [QUERY_FAILURE],
    });
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');
  });

  it('should keep the issue when the results were already missing media', async () => {
    const { api, manager, viewQueryExecutor, results } = createManagerWithResults();
    manager.setViewWithModifiers([
      new SetQueryViewModifier({
        queryResults: new QueryResults({ results, failures: [QUERY_FAILURE] }),
      }),
    ]);
    viewQueryExecutor.getExtendedQueryModifiers.mockResolvedValue([
      new AddChunkViewModifier(createQueryOutcome(createMedia(1)), 50, 'after'),
    ]);

    await manager.setViewWithExtendedQuery('after');

    expect(manager.getView()?.queryResults?.getResultsCount()).toBe(3);
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');
  });

  describe('when other results replace the extended ones during the fetch', () => {
    // Replace the results being shown, as a change of view would.
    const replaceResults = (
      manager: ViewManager,
      viewFactory: ReturnType<typeof mock<ViewFactory>>,
    ): QueryResults => {
      const queryResults = new QueryResults({ results: createMedia(1) });
      viewFactory.getViewByParameters.mockReturnValue(
        createView({ view: 'clips', query: new UnifiedQuery(), queryResults }),
      );
      manager.setViewByParameters();
      return queryResults;
    };

    it('should not show the extended results', async () => {
      const { api, manager, viewFactory, viewQueryExecutor } =
        createManagerWithResults();
      let otherResults: QueryResults | null = null;
      viewQueryExecutor.getExtendedQueryModifiers.mockImplementation(async () => {
        otherResults = replaceResults(manager, viewFactory);
        vi.mocked(api.getIssueManager().reset).mockClear();
        return [
          new SetQueryViewModifier({
            queryResults: new QueryResults({ results: createMedia(4) }),
          }),
        ];
      });

      await manager.setViewWithExtendedQuery('before');

      expect(manager.getView()?.queryResults).toBe(otherResults);
      expect(api.getIssueManager().reset).not.toHaveBeenCalled();
    });

    it('should not trigger the issue when the extension fails', async () => {
      const { api, manager, viewFactory, viewQueryExecutor } =
        createManagerWithResults();
      viewQueryExecutor.getExtendedQueryModifiers.mockImplementation(async () => {
        replaceResults(manager, viewFactory);
        return [
          new AddChunkViewModifier(
            createQueryOutcome([], [QUERY_FAILURE]),
            50,
            'before',
          ),
        ];
      });

      await manager.setViewWithExtendedQuery('before');

      expect(api.getIssueManager().trigger).not.toHaveBeenCalled();
    });

    it('should not show the extended results when a result is removed', async () => {
      const { manager, viewQueryExecutor, results } = createManagerWithResults();
      const remaining = new QueryResults({ results: results.slice(1) });
      viewQueryExecutor.getExtendedQueryModifiers.mockImplementation(async () => {
        manager.setViewWithModifiers([
          new SetQueryViewModifier({ queryResults: remaining }),
        ]);
        return [
          new SetQueryViewModifier({
            queryResults: new QueryResults({ results: createMedia(4) }),
          }),
        ];
      });

      await manager.setViewWithExtendedQuery('before');

      expect(manager.getView()?.queryResults).toBe(remaining);
    });
  });

  describe('when another extension adds to the results during the fetch', () => {
    // Show the results with one more item, as different extension would.
    const addToResults = (manager: ViewManager, results: ViewMedia[]): void =>
      manager.setViewWithModifiers([
        new SetQueryViewModifier({
          queryResults: new QueryResults({ results: [...results, ...createMedia(1)] }),
        }),
      ]);

    it('should show the extended results', async () => {
      const { manager, viewQueryExecutor, results } = createManagerWithResults();
      const queryResults = new QueryResults({ results: createMedia(4) });
      viewQueryExecutor.getExtendedQueryModifiers.mockImplementation(async () => {
        addToResults(manager, results);
        return [new SetQueryViewModifier({ queryResults })];
      });

      await manager.setViewWithExtendedQuery('before');

      expect(manager.getView()?.queryResults).toBe(queryResults);
    });

    it('should trigger the issue when the extension fails', async () => {
      const { api, manager, viewQueryExecutor, results } = createManagerWithResults();
      viewQueryExecutor.getExtendedQueryModifiers.mockImplementation(async () => {
        addToResults(manager, results);
        return [
          new AddChunkViewModifier(
            createQueryOutcome([], [QUERY_FAILURE]),
            50,
            'before',
          ),
        ];
      });

      await manager.setViewWithExtendedQuery('before');

      expect(api.getIssueManager().trigger).toHaveBeenCalledWith(
        'media_query',
        expect.objectContaining({ failures: [QUERY_FAILURE] }),
      );
    });
  });
});

describe('should retry a query whose results are missing media', () => {
  const query = new UnifiedQuery({ nodes: [createEventQuery('camera.office')] });

  // Create a view manager that shows the given items from a query that failed for
  // one camera.
  const createManagerWithFailure = async (
    ids: string[],
  ): Promise<{
    api: CardController;
    manager: ViewManager;
    viewFactory: ReturnType<typeof mock<ViewFactory>>;
    viewQueryExecutor: ReturnType<typeof mock<ViewQueryExecutor>>;
  }> => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters.mockImplementation((options) =>
      createView({
        view: 'clips',
        query: options?.params?.query,
        queryResults: options?.params?.queryResults,
      }),
    );
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValueOnce(
      createResultsModifiers(ids, [QUERY_FAILURE]),
    );
    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, { viewFactory, viewQueryExecutor });
    await manager.setViewByParametersWithExistingQuery({ params: { query } });

    vi.mocked(api.getIssueManager().trigger).mockClear();
    vi.mocked(api.getIssueManager().reset).mockClear();
    return { api, manager, viewFactory, viewQueryExecutor };
  };

  const getSelectedID = (manager: ViewManager): string | null =>
    manager.getView()?.queryResults?.getSelectedResult()?.getID() ?? null;

  it('should leave the view and the issue untouched when the retry fails', async () => {
    const { api, manager, viewQueryExecutor } = await createManagerWithFailure(['a']);
    const view = manager.getView();
    const selectResult = { id: 'id' };
    let viewDuringRetry: View | null = null;
    viewQueryExecutor.getQueryModifiers.mockImplementationOnce(async () => {
      viewDuringRetry = manager.getView();
      return createResultsModifiers(['a'], [QUERY_FAILURE]);
    });

    await manager.setViewWithRetriedQuery(selectResult);

    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenLastCalledWith(query, {
      selectResult,
    });
    expect(viewDuringRetry).toBe(view);
    expect(manager.getView()).toBe(view);
    expect(api.getIssueManager().trigger).not.toHaveBeenCalled();
    expect(api.getIssueManager().reset).not.toHaveBeenCalled();
  });

  it('should show the missing media, and keep the selected item, when the retry succeeds', async () => {
    const { api, manager, viewQueryExecutor } = await createManagerWithFailure([
      'a',
      'b',
    ]);
    viewQueryExecutor.getQueryModifiers.mockResolvedValueOnce(
      createResultsModifiers(['a', 'b', 'c']),
    );

    await manager.setViewWithRetriedQuery();

    expect(manager.getView()?.queryResults?.getResultsCount()).toBe(3);
    expect(getSelectedID(manager)).toBe('b');
    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');
  });

  it('should select the requested result when the view had no selected result', async () => {
    const { manager, viewQueryExecutor } = await createManagerWithFailure([]);
    const queryResults = createResults(['a', 'b']).selectIndex(0);
    viewQueryExecutor.getQueryModifiers.mockResolvedValueOnce([
      new SetQueryViewModifier({ queryResults }),
    ]);

    await manager.setViewWithRetriedQuery({ id: 'a' });

    expect(getSelectedID(manager)).toBe('a');
  });

  it('should show the media of a camera that recovers while another still fails', async () => {
    const { api, manager, viewQueryExecutor } = await createManagerWithFailure(['a']);
    const otherFailure = createQueryFailure('camera.hall');
    manager.setViewWithModifiers(
      createResultsModifiers(['a'], [QUERY_FAILURE, otherFailure]),
    );
    viewQueryExecutor.getQueryModifiers.mockResolvedValueOnce(
      createResultsModifiers(['a', 'b'], [otherFailure]),
    );

    await manager.setViewWithRetriedQuery();

    expect(manager.getView()?.queryResults?.getResultsCount()).toBe(2);
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith(
      'media_query',
      expect.objectContaining({ failures: [otherFailure] }),
    );
  });

  it('should drop the results when the query changes while the retry runs', async () => {
    const { api, manager, viewQueryExecutor } = await createManagerWithFailure(['a']);
    viewQueryExecutor.getQueryModifiers.mockImplementationOnce(async () => {
      manager.setViewWithModifiers([
        new SetQueryViewModifier({
          query: new UnifiedQuery({ nodes: [createEventQuery('camera.hall')] }),
        }),
      ]);
      return createResultsModifiers(['a', 'b']);
    });

    await manager.setViewWithRetriedQuery();

    expect(manager.getView()?.queryResults?.getResultsCount()).toBe(1);
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');
  });

  it('should run no query without a view', async () => {
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    const manager = new ViewManager(createInitializedCardAPI(), { viewQueryExecutor });

    await manager.setViewWithRetriedQuery();

    expect(viewQueryExecutor.getQueryModifiers).not.toHaveBeenCalled();
  });

  it('should keep the issue when the user selects another result', async () => {
    const { api, manager } = await createManagerWithFailure(['a', 'b']);

    manager.setViewByParameters({
      params: {
        query,
        queryResults: manager.getView()?.queryResults?.clone().selectIndex(0),
      },
    });

    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');

    // A trigger tells the `media_query` issue that its running retry has ended,
    // which would let the issue manager start another retry before it has.
    expect(api.getIssueManager().trigger).not.toHaveBeenCalled();
  });

  it('should trigger the issue when the view changes to results of another query that failed', async () => {
    const { api, manager } = await createManagerWithFailure(['a']);
    const otherFailure = createQueryFailure('camera.hall');

    manager.setViewByParameters({
      params: {
        query: new UnifiedQuery(),
        queryResults: new QueryResults({ failures: [otherFailure] }),
      },
    });

    expect(api.getIssueManager().trigger).toHaveBeenCalledWith('media_query', {
      failures: [otherFailure],
    });
  });

  it('should keep the issue when the card refuses the view', async () => {
    const { api, manager } = await createManagerWithFailure(['a']);
    const queryResults = manager.getView()?.queryResults;
    vi.mocked(api.getLockManager().isLocked).mockReturnValue(true);

    manager.setViewByParameters({
      params: { query, queryResults: new QueryResults() },
    });

    expect(manager.getView()?.queryResults).toBe(queryResults);
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');
  });

  it('should keep the issue when no view is made', async () => {
    const { api, manager, viewFactory } = await createManagerWithFailure(['a']);
    viewFactory.getViewByParameters.mockReturnValue(null);

    manager.setViewByParameters();

    expect(manager.getView()?.queryResults?.getFailures()).toEqual([QUERY_FAILURE]);
    expect(api.getIssueManager().reset).not.toHaveBeenCalledWith('media_query');
  });
});

describe('hasMajorMediaChange', () => {
  it('should consider undefined views as major', () => {
    const manager = new ViewManager(createCardAPI());

    expect(manager.hasMajorMediaChange(undefined)).toBeFalsy();
    expect(manager.hasMajorMediaChange(createView())).toBeTruthy();
    expect(manager.hasMajorMediaChange()).toBeFalsy();
  });

  it('should consider view change as major', () => {
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView({ view: 'live' }));

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(manager.hasMajorMediaChange(createView({ view: 'clips' }))).toBeTruthy();
  });

  it('should consider camera change as major', () => {
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView({ camera: 'camera-1' }));

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(manager.hasMajorMediaChange(createView({ camera: 'camera-2' }))).toBeTruthy();
  });

  it('should consider live substream change as major in live view', () => {
    const overrides_1: Map<string, string> = new Map();
    overrides_1.set('camera', 'camera-2');

    const overrides_2: Map<string, string> = new Map();
    overrides_2.set('camera', 'camera-3');

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(
      createView({ context: { live: { overrides: overrides_1 } } }),
    );

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(
      manager.hasMajorMediaChange(
        createView({ context: { live: { overrides: overrides_2 } } }),
      ),
    ).toBeTruthy();
  });

  it('should not consider live substream change as major in other view', () => {
    const overrides_1: Map<string, string> = new Map();
    overrides_1.set('camera', 'camera-2');

    const overrides_2: Map<string, string> = new Map();
    overrides_2.set('camera', 'camera-3');

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(
      createView({ view: 'clips', context: { live: { overrides: overrides_1 } } }),
    );

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(
      manager.hasMajorMediaChange(
        createView({ view: 'clips', context: { live: { overrides: overrides_2 } } }),
      ),
    ).toBeFalsy();
  });

  it('should consider result change as major in other view', () => {
    const media = [
      new ViewMedia(ViewMediaType.Clip, {
        cameraID: 'camera-1',
      }),
      new ViewMedia(ViewMediaType.Clip, {
        cameraID: 'camera-2',
      }),
    ];
    const queryResults_1 = new QueryResults({ results: media, selectedIndex: 0 });
    const queryResults_2 = new QueryResults({ results: media, selectedIndex: 1 });

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(
      createView({ view: 'media', queryResults: queryResults_1 }),
    );

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(
      manager.hasMajorMediaChange(
        createView({ view: 'media', queryResults: queryResults_2 }),
      ),
    ).toBeTruthy();
  });

  it('should not consider selected result change as major in live view', () => {
    const media = [
      new ViewMedia(ViewMediaType.Clip, {
        cameraID: 'camera-1',
      }),
      new ViewMedia(ViewMediaType.Clip, {
        cameraID: 'camera-2',
      }),
    ];
    const queryResults_1 = new QueryResults({ results: media, selectedIndex: 0 });
    const queryResults_2 = new QueryResults({ results: media, selectedIndex: 1 });

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView({ queryResults: queryResults_1 }));

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: factory,
    });
    manager.setViewDefault();

    expect(
      manager.hasMajorMediaChange(createView({ queryResults: queryResults_2 })),
    ).toBeFalsy();
  });
});

describe('should initialize', () => {
  it('should initialize without querystring', async () => {
    const view = createView({
      view: 'live',
      camera: 'camera',
    });

    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(view);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
    });

    const initialized = manager.initialize();

    expect(manager.getView()).toBe(view);
    expect(await initialized).toBe(true);
  });

  it('should initialize with querystring', async () => {
    const api = createCardAPI();
    const factory = mock<ViewFactory>();
    const manager = new ViewManager(api, { viewFactory: factory });
    vi.mocked(api.getQueryStringManager().hasViewRelatedActionsToRun).mockReturnValue(
      true,
    );

    expect(await manager.initialize()).toBe(true);

    expect(manager.hasView()).toBeFalsy();
  });

  it('should report failure when no view could be set', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView());

    // Cameras not being initialized causes the default view set to decline to
    // run, so initialization must report failure to allow a later retry.
    const api = createInitializedCardAPI(false);
    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
    });

    expect(await manager.initialize()).toBe(false);

    expect(manager.hasView()).toBeFalsy();
  });
});

describe('should apply async view modifications', () => {
  it('should apply modifications successfully', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView({ view: 'live' }));

    const query = new UnifiedQuery();
    const queryResults = new QueryResults();

    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([
      new SetQueryViewModifier({
        query: query,
        queryResults: queryResults,
      }),
    ]);

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });

    await manager.setViewDefaultWithNewQuery();

    expect(manager.getView()?.query).toBe(query);
    expect(manager.getView()?.queryResults).toBe(queryResults);
    expect(manager.getView()?.context?.loading?.query).toBeUndefined();
    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');
  });

  it('should not apply modifications if there is a major media change', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValueOnce(createView({ view: 'live' }));

    const query = new UnifiedQuery();
    const queryResults = new QueryResults();

    const viewQueryExecutor = mock<ViewQueryExecutor>();

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory: viewFactory,
      viewQueryExecutor: viewQueryExecutor,
    });

    viewQueryExecutor.getQueryModifiers.mockImplementation(
      async (
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _query: UnifiedQuery | null,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _executorqueryExecutorOptions?: QueryExecutorOptions,
      ): Promise<ViewModifier[] | null> => {
        // Simulate a major media change while the async operation is running.
        viewFactory.getViewDefault.mockReturnValueOnce(
          createView({ view: 'clips', context: { loading: { query: 1 } } }),
        );
        manager.setViewDefault();

        // Now return the modifiers (which should be ignored since there has
        // been a major change in the meantime).
        return [
          new SetQueryViewModifier({
            query: query,
            queryResults: queryResults,
          }),
        ];
      },
    );

    await manager.setViewDefaultWithNewQuery();

    // View set during the async operation should not be touched.
    expect(manager.getView()?.is('clips')).toBeTruthy();
    expect(manager.getView()?.query).toBeNull();
    expect(manager.getView()?.queryResults).toBeNull();
    expect(manager.getView()?.context?.loading?.query).toBeUndefined();
  });

  it('should ignore results when another query replaced theirs', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(
      createView({
        view: 'live',
        query: new UnifiedQuery({ nodes: [createEventQuery('camera.office')] }),
      }),
    );
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory,
      viewQueryExecutor,
      viewTransitionPolicy: mock<ViewTransitionPolicy>(),
    });

    const replacementQuery = new UnifiedQuery({
      nodes: [createEventQuery('camera.office'), createEventQuery('camera.kitchen')],
    });
    const replacementResults = new QueryResults();
    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      manager.setViewWithModifiers([
        new SetQueryViewModifier({
          query: replacementQuery,
          queryResults: replacementResults,
        }),
      ]);
      return [new SetQueryViewModifier({ queryResults: new QueryResults() })];
    });

    await manager.setViewDefaultWithNewQuery();

    expect(manager.getView()?.query).toEqual(replacementQuery);
    expect(manager.getView()?.queryResults?.getResults()).toBe(
      replacementResults.getResults(),
    );
    expect(manager.getView()?.context?.loading?.query).toBeUndefined();
  });

  describe('should manage loading state correctly', () => {
    it('should mark as not loading when with major media change', async () => {
      const viewFactory = mock<ViewFactory>();
      viewFactory.getViewDefault.mockReturnValueOnce(createView({ view: 'live' }));
      const viewQueryExecutor = mock<ViewQueryExecutor>();

      const manager = new ViewManager(createInitializedCardAPI(), {
        viewFactory: viewFactory,
        viewQueryExecutor: viewQueryExecutor,
      });

      viewQueryExecutor.getQueryModifiers.mockImplementation(
        async (
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _query: UnifiedQuery | null,
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _executorqueryExecutorOptions?: QueryExecutorOptions,
        ): Promise<ViewModifier[] | null> => {
          expect(manager.getView()?.context?.loading?.query).not.toBeUndefined();

          // Simulate a major media change while the async operation is running.
          viewFactory.getViewDefault.mockReturnValueOnce(
            createView({ view: 'clips', context: { loading: { query: 1 } } }),
          );
          manager.setViewDefault();

          // Now return the modifiers (which should be ignored since there has
          // been a major change in the meantime).
          return [];
        },
      );

      await manager.setViewDefaultWithNewQuery();

      expect(manager.getView()?.context?.loading?.query).toBeUndefined();
    });

    it('should not change loading status if something else is being loaded', async () => {
      const viewFactory = mock<ViewFactory>();
      viewFactory.getViewDefault.mockReturnValueOnce(createView({ view: 'live' }));
      const viewQueryExecutor = mock<ViewQueryExecutor>();

      const manager = new ViewManager(createInitializedCardAPI(), {
        viewFactory: viewFactory,
        viewQueryExecutor: viewQueryExecutor,
      });

      viewQueryExecutor.getQueryModifiers.mockImplementation(
        async (
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _query: UnifiedQuery | null,
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _executorqueryExecutorOptions?: QueryExecutorOptions,
        ): Promise<ViewModifier[] | null> => {
          expect(manager.getView()?.context?.loading?.query).not.toBeUndefined();

          // Simulate a major media change while the async operation is running.
          viewFactory.getViewDefault.mockReturnValueOnce(
            createView({ view: 'clips', context: { loading: { query: 2 } } }),
          );
          manager.setViewDefault();

          // Now return the modifiers (which should be ignored since there has
          // been a major change in the meantime).
          return [];
        },
      );

      await manager.setViewDefaultWithNewQuery();

      expect(manager.getView()?.context?.loading?.query).toBe(2);
    });

    it('should not change loading status if it is unexpected', async () => {
      const viewFactory = mock<ViewFactory>();
      viewFactory.getViewDefault.mockReturnValueOnce(createView({ view: 'live' }));
      const viewQueryExecutor = mock<ViewQueryExecutor>();

      const manager = new ViewManager(createInitializedCardAPI(), {
        viewFactory: viewFactory,
        viewQueryExecutor: viewQueryExecutor,
      });

      viewQueryExecutor.getQueryModifiers.mockImplementation(
        async (
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _query: UnifiedQuery | null,
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _executorqueryExecutorOptions?: QueryExecutorOptions,
        ): Promise<ViewModifier[] | null> => {
          expect(manager.getView()?.context?.loading?.query).not.toBeUndefined();

          // Simulate another view update (without a major media change)
          viewFactory.getViewDefault.mockReturnValueOnce(
            createView({ context: { loading: { query: 100 } } }),
          );
          manager.setViewDefault();

          // Now return the modifiers (which should be ignored since there has
          // been a major change in the meantime).
          return [];
        },
      );

      await manager.setViewDefaultWithNewQuery();

      expect(manager.getView()?.context?.loading?.query).toBe(100);
    });
  });
});

describe('should prepare views with the view transition policy', () => {
  const createViewTransitionPolicy = () => {
    const viewTransitionPolicy = mock<ViewTransitionPolicy>();
    viewTransitionPolicy.getTransitionModifiers.mockReturnValue([]);
    return viewTransitionPolicy;
  };

  it('should prepare a view set without a query', () => {
    const previousView = createView({ view: 'clips' });
    const view = createView({ view: 'media' });
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters
      .mockReturnValueOnce(previousView)
      .mockReturnValueOnce(view);
    const viewTransitionPolicy = createViewTransitionPolicy();

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory,
      viewTransitionPolicy,
    });
    manager.setViewByParameters();
    manager.setViewByParameters();

    expect(viewTransitionPolicy.prepareView).toHaveBeenLastCalledWith(
      previousView,
      view,
    );
  });

  it.each([
    ['setViewByParameters' as const],
    ['setViewByParametersWithNewQuery' as const],
  ])(
    'should run the modifiers given to %s after those of the policy',
    async (method) => {
      const previousView = createView();
      const viewFactory = mock<ViewFactory>();
      viewFactory.getViewByParameters.mockReturnValue(previousView);
      const policyModifier = mock<ViewModifier>();
      const viewTransitionPolicy = createViewTransitionPolicy();
      viewTransitionPolicy.getTransitionModifiers.mockReturnValue([policyModifier]);

      const manager = new ViewManager(createInitializedCardAPI(), {
        viewFactory,
        viewQueryExecutor: mock<ViewQueryExecutor>(),
        viewTransitionPolicy,
      });
      manager.setViewByParameters();
      const modifier = mock<ViewModifier>();
      await manager[method]({ modifiers: [modifier] });

      expect(viewTransitionPolicy.getTransitionModifiers).toHaveBeenLastCalledWith(
        previousView,
      );
      const modifiers = viewFactory.getViewByParameters.mock.lastCall?.[0]?.modifiers;
      expect(modifiers).toHaveLength(2);
      expect(modifiers?.[0]).toBe(policyModifier);
      expect(modifiers?.[1]).toBe(modifier);
    },
  );

  it('should prepare a query with the chunk size and the folder given', async () => {
    const view = createView();
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters.mockReturnValue(view);
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryChunkSize.mockReturnValue(42);
    viewQueryExecutor.getQueryModifiers.mockResolvedValue(null);
    const viewTransitionPolicy = createViewTransitionPolicy();
    viewTransitionPolicy.prepareQuery.mockReturnValue(null);

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory,
      viewQueryExecutor,
      viewTransitionPolicy,
    });
    await manager.setViewByParametersWithNewQuery({ folder: 'office' });

    expect(viewTransitionPolicy.prepareQuery).toHaveBeenCalledWith(null, view, {
      queryType: 'new',
      queryChunkSize: 42,
      folder: 'office',
    });
  });

  it('should skip the cache for a new query', async () => {
    const query = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
    const view = createView({ query });
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(view);
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue(null);

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory,
      viewQueryExecutor,
    });
    await manager.setViewDefaultWithNewQuery();

    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledWith(query, {
      allowCached: false,
    });
  });

  it('should run and retry a new query with options added by the policy', async () => {
    const query = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
    const view = createView({ query });
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters.mockReturnValue(view);
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue(
      createResultsModifiers([], [QUERY_FAILURE]),
    );
    const viewTransitionPolicy = createViewTransitionPolicy();
    viewTransitionPolicy.prepareQuery.mockReturnValue({ selectResult: { id: 'id' } });

    const api = createInitializedCardAPI();
    const manager = new ViewManager(api, {
      viewFactory,
      viewQueryExecutor,
      viewTransitionPolicy,
    });
    const rejectResults = (): RejectionVerdict => 'accept';
    await manager.setViewByParametersWithNewQuery({
      queryExecutorOptions: { rejectResults },
    });

    const selectResult = { id: 'id' };
    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledWith(query, {
      allowCached: false,
      rejectResults,
      selectResult,
    });
    expect(api.getIssueManager().trigger).toHaveBeenCalledWith(
      'media_query',
      expect.objectContaining({ selectResult }),
    );
  });

  it('should run the query of the gallery that opened the viewer again when the user goes back to it', async () => {
    const galleryQuery = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewByParameters
      .mockReturnValueOnce(createView({ view: 'clips', query: galleryQuery }))
      .mockReturnValueOnce(createView({ view: 'media' }))
      .mockReturnValueOnce(createView({ view: 'clips' }));
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockResolvedValue(null);

    const manager = new ViewManager(createInitializedCardAPI(), {
      viewFactory,
      viewQueryExecutor,
    });
    manager.setViewByParameters();
    manager.setViewByParameters();
    await manager.setViewByParametersWithNewQuery();

    const [query] = vi.mocked(viewQueryExecutor.getQueryModifiers).mock.calls[0];
    expect(query?.isEqual(galleryQuery)).toBe(true);
  });
});

describe('requestDefaultQueryRebuild', () => {
  // Replace the camera manager's epoch (as happens when a camera becomes ready).
  const replaceCameraManagerEpoch = (api: CardController): void => {
    const cameraManager = api.getCameraManager();
    vi.mocked(cameraManager.getEpoch).mockReturnValue({ manager: cameraManager });
  };

  const createRebuildAPI = (): CardController => {
    const api = createInitializedCardAPI();
    vi.mocked(api.getCameraManager).mockReturnValue(createCameraManager());
    replaceCameraManagerEpoch(api);
    return api;
  };

  const createDefaultQuery = (): UnifiedQuery =>
    new UnifiedQuery({ nodes: [createEventQuery('camera.office')] });

  const createLifecycleManager = (
    view: View,
    defaultQuery: UnifiedQuery | null,
  ): {
    api: CardController;
    manager: ViewManager;
    viewFactory: ReturnType<typeof mock<ViewFactory>>;
    viewQueryExecutor: ReturnType<typeof mock<ViewQueryExecutor>>;
    viewTransitionPolicy: ReturnType<typeof mock<ViewTransitionPolicy>>;
  } => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(view);
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryChunkSize.mockReturnValue(42);
    const viewTransitionPolicy = mock<ViewTransitionPolicy>();
    viewTransitionPolicy.getTransitionModifiers.mockReturnValue([]);
    viewTransitionPolicy.getDefaultQuery.mockReturnValue(defaultQuery);
    viewTransitionPolicy.isDefaultQuery.mockImplementation(
      (currentView) =>
        currentView.view === view.view && currentView.camera === view.camera,
    );

    const api = createRebuildAPI();
    const manager = new ViewManager(api, {
      viewFactory,
      viewQueryExecutor,
      viewTransitionPolicy,
    });
    manager.setViewDefault();
    return { api, manager, viewFactory, viewQueryExecutor, viewTransitionPolicy };
  };

  it('should set the default view when there is no view', async () => {
    const api = createRebuildAPI();
    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockReturnValue(createView());
    const viewQueryExecutor = mock<ViewQueryExecutor>();

    const manager = new ViewManager(api, {
      viewFactory: factory,
      viewQueryExecutor,
    });

    await manager.requestDefaultQueryRebuild();

    expect(factory.getViewDefault).toHaveBeenCalled();
  });

  it('should rebuild for a camera that becomes ready while the default view loads', async () => {
    const viewFactory = mock<ViewFactory>();
    viewFactory.getViewDefault.mockReturnValue(createView({ view: 'clips' }));
    const viewTransitionPolicy = mock<ViewTransitionPolicy>();
    viewTransitionPolicy.getTransitionModifiers.mockReturnValue([]);
    const query = createDefaultQuery();
    viewTransitionPolicy.getDefaultQuery.mockReturnValue(query);
    viewTransitionPolicy.isDefaultQuery.mockReturnValue(true);

    const api = createRebuildAPI();
    const viewQueryExecutor = mock<ViewQueryExecutor>();
    viewQueryExecutor.getQueryModifiers.mockImplementationOnce(async () => {
      replaceCameraManagerEpoch(api);
      return null;
    });
    const manager = new ViewManager(api, {
      viewFactory,
      viewQueryExecutor,
      viewTransitionPolicy,
    });

    await manager.requestDefaultQueryRebuild();

    expect(viewFactory.getViewDefault).toHaveBeenCalledTimes(1);
    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenLastCalledWith(query, {
      allowCached: false,
    });
  });

  it('should rebuild the default query when it gains cameras', async () => {
    const view = createView({
      query: new UnifiedQuery(),
      queryResults: new QueryResults(),
    });
    const newQuery = createDefaultQuery();
    const newResults = new QueryResults({
      results: [new TestViewMedia({ cameraID: 'camera.office' })],
    });
    const { manager, viewQueryExecutor, viewTransitionPolicy } = createLifecycleManager(
      view,
      newQuery,
    );
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([
      new SetQueryViewModifier({ queryResults: newResults }),
    ]);

    await manager.requestDefaultQueryRebuild();

    expect(viewTransitionPolicy.getDefaultQuery).toHaveBeenCalledWith(
      view,
      createLastSpan(42),
      undefined,
    );
    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledWith(newQuery, {
      allowCached: false,
    });
    expect(manager.getView()?.query).toBe(newQuery);
    expect(manager.getView()?.queryResults).toBe(newResults);
  });

  it('should add a query to a view that had none', async () => {
    const query = createDefaultQuery();
    const queryResults = new QueryResults({
      results: [new TestViewMedia({ cameraID: 'camera.office' })],
    });
    const { manager, viewQueryExecutor } = createLifecycleManager(createView(), query);
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([
      new SetQueryViewModifier({ queryResults }),
    ]);

    await manager.requestDefaultQueryRebuild();

    expect(manager.getView()?.query).toBe(query);
    expect(manager.getView()?.queryResults).toBe(queryResults);
  });

  it.each([
    ['without a query', createView()],
    ['with a query', createView({ query: new UnifiedQuery() })],
  ])('should keep a view %s when it has no default query', async (_name, view) => {
    const { manager, viewQueryExecutor } = createLifecycleManager(view, null);

    const viewBefore = manager.getView();
    await manager.requestDefaultQueryRebuild();

    expect(viewQueryExecutor.getQueryModifiers).not.toHaveBeenCalled();
    expect(manager.getView()).toBe(viewBefore);
  });

  it('should keep a query that is not the default for the view', async () => {
    const { manager, viewQueryExecutor, viewTransitionPolicy } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      createDefaultQuery(),
    );
    viewTransitionPolicy.isDefaultQuery.mockReturnValueOnce(false);

    const viewBefore = manager.getView();
    await manager.requestDefaultQueryRebuild();

    expect(viewQueryExecutor.getQueryModifiers).not.toHaveBeenCalled();
    expect(manager.getView()).toBe(viewBefore);
  });

  it('should keep the span and folder of the query the view has', async () => {
    const span = createQuerySpan(new Date('2024-07-21T13:22:06Z'));
    const folderQuery = createFolderQuery('office');
    const view = createView({
      view: 'folders',
      query: new UnifiedQuery({ nodes: [folderQuery], span }),
    });
    const { manager, viewTransitionPolicy } = createLifecycleManager(view, null);

    await manager.requestDefaultQueryRebuild();

    expect(viewTransitionPolicy.getDefaultQuery).toHaveBeenCalledWith(
      view,
      span,
      'office',
    );
  });

  it('should preserve the selected item by ID across a rebuild', async () => {
    const results = new QueryResults({
      results: [new TestViewMedia({ cameraID: 'camera.office', id: 'item-42' })],
    });
    results.selectResultIfFound((item) => item.getID() === 'item-42');

    const newSelectedMedia = new TestViewMedia({
      cameraID: 'camera.office',
      id: 'item-42',
    });
    const newResults = new QueryResults({
      results: [
        new TestViewMedia({ cameraID: 'camera.kitchen', id: 'item-99' }),
        newSelectedMedia,
      ],
    });
    const { manager, viewQueryExecutor } = createLifecycleManager(
      createView({
        query: new UnifiedQuery(),
        queryResults: results,
      }),
      createDefaultQuery(),
    );
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([
      new SetQueryViewModifier({ queryResults: newResults }),
    ]);

    await manager.requestDefaultQueryRebuild();

    expect(manager.getView()?.queryResults?.getSelectedResult()).toBe(newSelectedMedia);
  });

  it('should not rebuild when the query executor returns null', async () => {
    const { manager, viewQueryExecutor } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      createDefaultQuery(),
    );
    viewQueryExecutor.getQueryModifiers.mockResolvedValue(null);

    const viewBefore = manager.getView();
    await manager.requestDefaultQueryRebuild();

    expect(manager.getView()).toBe(viewBefore);
  });

  it('should discard the results of a rebuild when the view changes while it runs', async () => {
    const query = new UnifiedQuery();
    const { manager, viewFactory, viewQueryExecutor, viewTransitionPolicy } =
      createLifecycleManager(createView({ query }), null);
    viewTransitionPolicy.getDefaultQuery.mockReturnValueOnce(createDefaultQuery());

    // The view changes while the rebuild's query runs.
    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      viewFactory.getViewDefault.mockReturnValue(createView({ view: 'clips', query }));
      manager.setViewDefault();
      return [new SetQueryViewModifier({ queryResults: new QueryResults() })];
    });

    await manager.requestDefaultQueryRebuild();

    expect(manager.getView()?.view).toBe('clips');
    expect(manager.getView()?.query).toBe(query);
  });

  it('should check the default query of the new view when the view changes during a rebuild', async () => {
    const { manager, viewFactory, viewQueryExecutor, viewTransitionPolicy } =
      createLifecycleManager(createView({ query: new UnifiedQuery() }), null);
    viewTransitionPolicy.getDefaultQuery.mockReturnValueOnce(createDefaultQuery());

    const clipsView = createView({ view: 'clips' });
    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      viewFactory.getViewDefault.mockReturnValue(clipsView);
      manager.setViewDefault();
      return [];
    });

    await manager.requestDefaultQueryRebuild();

    expect(viewTransitionPolicy.getDefaultQuery).toHaveBeenLastCalledWith(
      clipsView,
      createLastSpan(42),
      undefined,
    );
  });

  it('should clear a media query issue when a rebuild succeeds', async () => {
    const { api, manager, viewQueryExecutor } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      createDefaultQuery(),
    );
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);
    vi.mocked(api.getIssueManager().reset).mockClear();

    await manager.requestDefaultQueryRebuild();

    expect(api.getIssueManager().reset).toHaveBeenCalledWith('media_query');
  });

  describe('when cameras become ready while a rebuild runs', () => {
    const queries = [
      createDefaultQuery(),
      new UnifiedQuery({
        nodes: [createEventQuery('camera.office'), createEventQuery('camera.kitchen')],
      }),
    ];

    // Start a rebuild whose query is left running. A camera becomes ready as that
    // query finishes, which changes the default query.
    const startRebuild = (): {
      manager: ViewManager;
      viewQueryExecutor: ReturnType<typeof mock<ViewQueryExecutor>>;
      viewTransitionPolicy: ReturnType<typeof mock<ViewTransitionPolicy>>;
      rebuild: Promise<void>;
      firstResults: QueryResults;
      finishFirstQuery: () => void;
    } => {
      const firstResults = new QueryResults();
      const firstQuery = createPromiseWithResolvers<ViewModifier[]>();

      const { api, manager, viewQueryExecutor, viewTransitionPolicy } =
        createLifecycleManager(
          createView({ view: 'clips', query: new UnifiedQuery() }),
          null,
        );
      viewTransitionPolicy.getDefaultQuery
        .mockReturnValueOnce(queries[0])
        .mockReturnValueOnce(queries[1]);
      viewQueryExecutor.getQueryModifiers.mockReturnValueOnce(firstQuery.promise);

      return {
        manager,
        viewQueryExecutor,
        viewTransitionPolicy,
        rebuild: manager.requestDefaultQueryRebuild(),
        firstResults,
        finishFirstQuery: () => {
          replaceCameraManagerEpoch(api);
          firstQuery.resolve([new SetQueryViewModifier({ queryResults: firstResults })]);
        },
      };
    };

    it('should run no other query until the rebuild finishes', async () => {
      const { manager, viewQueryExecutor } = startRebuild();

      await manager.requestDefaultQueryRebuild();
      await manager.requestDefaultQueryRebuild();

      expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledTimes(1);
    });

    it('should rebuild once more for those cameras', async () => {
      const secondResults = new QueryResults();
      const { manager, viewQueryExecutor, rebuild, finishFirstQuery } = startRebuild();
      viewQueryExecutor.getQueryModifiers.mockResolvedValueOnce([
        new SetQueryViewModifier({ queryResults: secondResults }),
      ]);

      finishFirstQuery();
      await rebuild;

      expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledTimes(2);
      expect(viewQueryExecutor.getQueryModifiers).toHaveBeenLastCalledWith(queries[1], {
        allowCached: false,
      });
      expect(manager.getView()?.query).toBe(queries[1]);
      expect(manager.getView()?.queryResults).toBe(secondResults);
    });

    it('should show the results of the rebuild before it rebuilds again', async () => {
      const { manager, viewQueryExecutor, rebuild, firstResults, finishFirstQuery } =
        startRebuild();
      let resultsShown: QueryResults | null = null;
      viewQueryExecutor.getQueryModifiers.mockImplementationOnce(async () => {
        resultsShown = manager.getView()?.queryResults ?? null;
        return [];
      });

      finishFirstQuery();
      await rebuild;

      expect(resultsShown).toBe(firstResults);
    });

    it('should run a query for a request made after the rebuild finishes', async () => {
      const {
        manager,
        viewQueryExecutor,
        viewTransitionPolicy,
        rebuild,
        finishFirstQuery,
      } = startRebuild();
      viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);
      finishFirstQuery();
      await rebuild;
      viewQueryExecutor.getQueryModifiers.mockClear();
      viewTransitionPolicy.getDefaultQuery.mockReturnValueOnce(
        new UnifiedQuery({ nodes: [createEventQuery('camera.garden')] }),
      );

      await manager.requestDefaultQueryRebuild();

      expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledTimes(1);
    });
  });

  describe('when another camera becomes ready after the first query', () => {
    // Open a view of one ready camera, then make a second camera ready.
    const getQueriedCameraIDs = async (
      displayMode: ViewDisplayMode,
      onRebuildQuery?: (manager: ViewManager) => void,
    ): Promise<Set<string>[]> => {
      const createCameras = (kitchenCapabilities: Capabilities): CameraManagerStore =>
        createStore([
          {
            cameraID: 'camera.office',
            capabilities: createCapabilities({ live: true, clips: true }),
          },
          { cameraID: 'camera.kitchen', capabilities: kitchenCapabilities },
        ]);

      const api = createPopulatedAPI();
      vi.mocked(api.getInitializationManager().isInitialized).mockReturnValue(true);
      const cameraManager = api.getCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createCameras(createCapabilities({ live: true })),
      );
      vi.mocked(cameraManager.getCameraCapabilities).mockImplementation(
        (cameraID) =>
          cameraManager.getStore().getCamera(cameraID)?.getCapabilities() ?? null,
      );
      replaceCameraManagerEpoch(api);

      const viewQueryExecutor = mock<ViewQueryExecutor>();
      viewQueryExecutor.getQueryChunkSize.mockReturnValue(42);
      viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);
      const manager = new ViewManager(api, { viewQueryExecutor });
      await manager.setViewByParametersWithNewQuery({
        params: { view: 'clips', camera: 'camera.office', displayMode },
      });

      vi.mocked(cameraManager.getStore).mockReturnValue(
        createCameras(createCapabilities({ live: true, clips: true })),
      );
      replaceCameraManagerEpoch(api);
      viewQueryExecutor.getQueryModifiers.mockImplementationOnce(async () => {
        onRebuildQuery?.(manager);
        return [];
      });
      await manager.requestDefaultQueryRebuild();

      return viewQueryExecutor.getQueryModifiers.mock.calls.map(
        ([query]) => query?.getAllCameraIDs() ?? new Set(),
      );
    };

    it('should run no other query for a view of a single camera', async () => {
      expect(await getQueriedCameraIDs('single')).toEqual([new Set(['camera.office'])]);
    });

    it('should query both cameras for a grid', async () => {
      expect(await getQueriedCameraIDs('grid')).toEqual([
        new Set(['camera.office']),
        new Set(['camera.office', 'camera.kitchen']),
      ]);
    });

    it('should not repeat the query when the user selects another camera in a grid', async () => {
      expect(
        await getQueriedCameraIDs('grid', (manager) =>
          manager.setViewByParameters({
            params: { camera: 'camera.kitchen', query: manager.getView()?.query },
          }),
        ),
      ).toEqual([
        new Set(['camera.office']),
        new Set(['camera.office', 'camera.kitchen']),
      ]);
    });
  });

  it('should build only once when no camera becomes ready while it runs', async () => {
    const { manager, viewQueryExecutor, viewTransitionPolicy } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      null,
    );
    viewTransitionPolicy.getDefaultQuery
      .mockReturnValueOnce(createDefaultQuery())
      .mockReturnValueOnce(
        new UnifiedQuery({ nodes: [createEventQuery('camera.kitchen')] }),
      );
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

    await manager.requestDefaultQueryRebuild();

    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledTimes(1);
  });

  it('should not run a query that the view already has', async () => {
    const query = createDefaultQuery();
    const { manager, viewQueryExecutor } = createLifecycleManager(
      createView({ query }),
      createDefaultQuery(),
    );

    const viewBefore = manager.getView();
    await manager.requestDefaultQueryRebuild();

    expect(viewQueryExecutor.getQueryModifiers).not.toHaveBeenCalled();
    expect(manager.getView()).toBe(viewBefore);
  });

  it('should discard the results of a rebuild when the camera changes while it runs', async () => {
    const query = new UnifiedQuery();
    const { manager, viewFactory, viewQueryExecutor, viewTransitionPolicy } =
      createLifecycleManager(createView({ query }), null);
    viewTransitionPolicy.getDefaultQuery.mockReturnValueOnce(createDefaultQuery());

    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      viewFactory.getViewDefault.mockReturnValue(createView({ camera: 'other', query }));
      manager.setViewDefault();
      return [new SetQueryViewModifier({ queryResults: new QueryResults() })];
    });

    await manager.requestDefaultQueryRebuild();

    expect(manager.getView()?.camera).toBe('other');
    expect(manager.getView()?.query).toBe(query);
  });

  it('should apply a rebuild when results for the previous query arrive while it runs', async () => {
    const newQuery = createDefaultQuery();
    const newResults = new QueryResults();
    const { manager, viewQueryExecutor } = createLifecycleManager(
      createView({ view: 'clips', query: new UnifiedQuery() }),
      newQuery,
    );

    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      manager.setViewWithModifiers([
        new SetQueryViewModifier({ queryResults: new QueryResults() }),
      ]);
      return [new SetQueryViewModifier({ queryResults: newResults })];
    });

    await manager.requestDefaultQueryRebuild();

    expect(manager.getView()?.query).toBe(newQuery);
    expect(manager.getView()?.queryResults).toBe(newResults);
  });

  describe('when the query changes while a rebuild runs', () => {
    const interimQuery = new UnifiedQuery({
      nodes: [createEventQuery('camera.garden')],
    });

    // Rebuild a view whose query changes to `interimQuery` while the rebuild's
    // query runs, after which the view's default query is `laterQuery`.
    const rebuildWithInterimQuery = async (
      view: View,
      laterQuery: UnifiedQuery | null,
    ): Promise<{
      manager: ViewManager;
      laterResults: QueryResults;
      viewTransitionPolicy: ReturnType<typeof mock<ViewTransitionPolicy>>;
    }> => {
      const laterResults = new QueryResults();

      const { manager, viewQueryExecutor, viewTransitionPolicy } =
        createLifecycleManager(view, null);
      viewTransitionPolicy.getDefaultQuery
        .mockReturnValueOnce(createDefaultQuery())
        .mockReturnValueOnce(laterQuery);
      viewQueryExecutor.getQueryModifiers
        .mockImplementationOnce(async () => {
          manager.setViewWithModifiers([
            new SetQueryViewModifier({ query: interimQuery }),
          ]);
          return [new SetQueryViewModifier({ queryResults: new QueryResults() })];
        })
        .mockResolvedValueOnce([
          new SetQueryViewModifier({ queryResults: laterResults }),
        ]);

      await manager.requestDefaultQueryRebuild();

      return { manager, laterResults, viewTransitionPolicy };
    };

    const laterQuery = new UnifiedQuery({
      nodes: [createEventQuery('camera.office'), createEventQuery('camera.kitchen')],
    });

    it.each([
      ['had another query', createView({ query: new UnifiedQuery() })],
      ['had no query', createView()],
    ])('should get the default query again for a view that %s', async (_name, view) => {
      const { manager, laterResults, viewTransitionPolicy } =
        await rebuildWithInterimQuery(view, laterQuery);

      expect(viewTransitionPolicy.getDefaultQuery).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ query: interimQuery }),
        createLastSpan(42),
        undefined,
      );
      expect(manager.getView()?.query).toBe(laterQuery);
      expect(manager.getView()?.queryResults).toBe(laterResults);
    });

    it('should keep the new query when the view has no default query', async () => {
      const { manager, viewTransitionPolicy } = await rebuildWithInterimQuery(
        createView({ query: new UnifiedQuery() }),
        null,
      );

      expect(viewTransitionPolicy.getDefaultQuery).toHaveBeenCalledTimes(2);
      expect(manager.getView()?.query).toBe(interimQuery);
    });
  });

  describe('when a rebuild fails for a camera', () => {
    it('should show the rebuilt query and trigger the issue', async () => {
      const query = createDefaultQuery();
      const { api, manager, viewQueryExecutor } = createLifecycleManager(
        createView({ query: new UnifiedQuery(), queryResults: createResults(['a']) }),
        query,
      );
      viewQueryExecutor.getQueryModifiers.mockResolvedValue(
        createResultsModifiers(['a', 'b'], [QUERY_FAILURE]),
      );

      await manager.requestDefaultQueryRebuild();

      expect(manager.getView()?.query).toBe(query);
      expect(manager.getView()?.queryResults?.getResultsCount()).toBe(2);
      expect(api.getIssueManager().trigger).toHaveBeenCalledWith('media_query', {
        failures: [QUERY_FAILURE],
      });
    });

    it('should not trigger an issue when the view changed while it ran', async () => {
      const { api, manager, viewFactory, viewQueryExecutor, viewTransitionPolicy } =
        createLifecycleManager(createView({ query: new UnifiedQuery() }), null);
      viewTransitionPolicy.getDefaultQuery.mockReturnValueOnce(createDefaultQuery());
      viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
        viewFactory.getViewDefault.mockReturnValue(createView({ view: 'clips' }));
        manager.setViewDefault();
        return createResultsModifiers([], [QUERY_FAILURE]);
      });

      await manager.requestDefaultQueryRebuild();

      expect(api.getIssueManager().trigger).not.toHaveBeenCalledWith(
        'media_query',
        expect.anything(),
      );
    });
  });

  it('should rebuild on a later request after a rebuild throws', async () => {
    const { manager, viewQueryExecutor, viewTransitionPolicy } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      createDefaultQuery(),
    );
    viewTransitionPolicy.getDefaultQuery.mockImplementationOnce(() => {
      throw new Error();
    });
    viewQueryExecutor.getQueryModifiers.mockResolvedValue([]);

    await expect(manager.requestDefaultQueryRebuild()).rejects.toThrow();
    await manager.requestDefaultQueryRebuild();

    expect(viewQueryExecutor.getQueryModifiers).toHaveBeenCalledTimes(1);
  });

  it('should set no view when the view is reset while a rebuild runs', async () => {
    const { manager, viewQueryExecutor } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      createDefaultQuery(),
    );

    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      manager.reset();
      return [new SetQueryViewModifier({ queryResults: new QueryResults() })];
    });

    await manager.requestDefaultQueryRebuild();

    expect(manager.hasView()).toBe(false);
  });

  it('should set no view while new cameras replace the old during a rebuild', async () => {
    const { api, manager, viewQueryExecutor } = createLifecycleManager(
      createView({ query: new UnifiedQuery() }),
      createDefaultQuery(),
    );

    viewQueryExecutor.getQueryModifiers.mockImplementation(async () => {
      vi.mocked(api.getInitializationManager().isInitialized).mockReturnValue(false);
      replaceCameraManagerEpoch(api);
      manager.reset();
      return [];
    });

    await manager.requestDefaultQueryRebuild();

    expect(manager.hasView()).toBe(false);
  });
});

describe('should defer a view that a camera may serve once it is ready', () => {
  const createThrowingManager = (
    error: Error,
  ): { manager: ViewManager; api: CardController } => {
    const api = createInitializedCardAPI();

    const factory = mock<ViewFactory>();
    factory.getViewDefault.mockImplementation(() => {
      throw error;
    });
    const viewQueryExecutor = mock<ViewQueryExecutor>();

    const manager = new ViewManager(api, {
      viewFactory: factory,
      viewQueryExecutor,
    });
    return { manager, api };
  };

  it('should set no view and trigger no issue when deferred', async () => {
    const { manager, api } = createThrowingManager(new ViewDeferred());

    await manager.setViewDefaultWithNewQuery();

    expect(manager.hasView()).toBe(false);
    expect(api.getIssueManager().trigger).not.toHaveBeenCalledWith(
      'view_incompatible',
      expect.anything(),
    );
  });

  it('should set no view and trigger no issue when deferred without a new query', () => {
    const { manager, api } = createThrowingManager(new ViewDeferred());

    manager.setViewDefault();

    expect(manager.hasView()).toBe(false);
    expect(api.getIssueManager().trigger).not.toHaveBeenCalledWith(
      'view_incompatible',
      expect.anything(),
    );
  });

  it('should trigger an issue when no camera can ever serve the view', async () => {
    const { manager, api } = createThrowingManager(new ViewIncompatible());

    await manager.setViewDefaultWithNewQuery();

    expect(api.getIssueManager().trigger).toHaveBeenCalledWith(
      'view_incompatible',
      expect.anything(),
    );
  });
});
