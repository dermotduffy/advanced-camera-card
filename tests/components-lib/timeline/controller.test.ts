import { add, format } from 'date-fns';
import { LitElement } from 'lit';
import moment from 'moment';
import { DataSet } from 'vis-data';
import type {
  TimelineEventPropertiesResult,
  TimelineFormatOption,
  TimelineWindow,
} from 'vis-timeline';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManager } from '../../../src/camera-manager/manager';
import type { ConfigManager } from '../../../src/card-controller/config/config-manager';
import type { FoldersManager } from '../../../src/card-controller/folders/manager';
import type {
  ViewManagerEpoch,
  ViewManagerInterface,
} from '../../../src/card-controller/view/types';
import {
  TimelineController,
  type TimelineControllerOptions,
} from '../../../src/components-lib/timeline/controller';
import type { AdvancedCameraCardTimelineItem } from '../../../src/components-lib/timeline/source';
import type {
  ExtendedTimeline,
  TimelineRangeChange,
} from '../../../src/components-lib/timeline/types';
import type { ConditionStateManagerReadonlyInterface } from '../../../src/condition-trigger/conditions/types';
import type {
  TimelineCoreComponentConfig,
  TimelinePanMode,
} from '../../../src/config/schema/common/controls/timeline';
import type { QueryOutcome } from '../../../src/query-source';
import { ViewMediaType, type ViewMedia } from '../../../src/view/item';
import { QueryResults } from '../../../src/view/query-results';
import {
  createLastSpan,
  UnifiedQuery,
  type DefaultQueryTarget,
  type QuerySpan,
} from '../../../src/view/unified-query';
import { UnifiedQueryBuilder } from '../../../src/view/unified-query-builder';
import type { View } from '../../../src/view/view';
import { createCameraManager, createStore } from '../../camera-manager/test-utils';
import { createHASS, stubDateTimeLocale, stubMatchMedia } from '../../test-utils';
import {
  createPromiseWithResolvers,
  type PromiseWithResolvers,
} from '../../utils/test-utils';
import {
  createEventQuery,
  createQueryFailure,
  createQueryOutcome,
  createReviewQuery,
  createView,
  TestViewMedia,
} from '../../view/test-utils';

// Vitest hoists vi.mock above this, so its factory can only reach a vi.hoisted value.
const { timelineConstructor } = vi.hoisted(() => ({
  timelineConstructor: vi.fn(),
}));
vi.mock('vis-timeline', () => ({
  Timeline: timelineConstructor,
}));

const CAMERA_ID = 'camera-1';

// The window the mocked timeline reports for the duration of every test.
const WINDOW: TimelineWindow = {
  start: new Date('2026-09-01T12:00:00Z'),
  end: new Date('2026-09-01T13:00:00Z'),
};

const TWO_CAMERA_QUERY = new UnifiedQuery({
  nodes: [createReviewQuery(CAMERA_ID, { cameraIDs: new Set([CAMERA_ID, 'camera-2']) })],
});

// A window that the timeline has not fetched when a test begins.
const UNFETCHED_WINDOW: TimelineWindow = {
  start: add(WINDOW.start, { days: -3 }),
  end: add(WINDOW.end, { days: -3 }),
};

class TimelineControllerTestHost extends LitElement {}
customElements.define(
  'advanced-camera-card-timeline-controller-test-host',
  TimelineControllerTestHost,
);

const createTimelineConfig = (
  panMode: TimelinePanMode,
  style: 'ribbon' | 'stack' = 'ribbon',
): TimelineCoreComponentConfig => ({
  clustering_threshold: 3,
  window_seconds: 60 * 60,
  show_recordings: false,
  style,
  pan_mode: panMode,
});

interface TestHarness {
  cameraManager: CameraManager;
  controller: TimelineController;
  controllerOptions: TimelineControllerOptions;
  host: TimelineControllerTestHost;
  timeline: ExtendedTimeline;
  timelineElement: HTMLElement;
  manager: ViewManagerInterface;
  view: View;
  viewManagerEpoch: ViewManagerEpoch;
  trigger: (event: string, ...args: unknown[]) => unknown;
}

const createHarness = async (options?: {
  panMode?: TimelinePanMode;
  media?: ViewMedia[];
  mini?: boolean;
  style?: 'ribbon' | 'stack';
  span?: QuerySpan;
  loading?: boolean;
  window?: TimelineWindow;
  defaultFor?: DefaultQueryTarget;

  // What the timeline's own query returns.
  timelineOutcome?: QueryOutcome<ViewMedia[]>;
}): Promise<TestHarness> => {
  stubMatchMedia().mockReturnValue({ matches: true });

  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const selection: string[] = [];

  const timeline = mock<ExtendedTimeline>();
  timeline.on.mockImplementation((event?: string, callback?): void => {
    if (event && callback) {
      handlers.set(event, callback);
    }
  });
  timeline.getWindow.mockReturnValue(WINDOW);
  timeline.getSelection.mockReturnValue(selection);
  timeline.setSelection.mockImplementation((ids): void => {
    selection.length = 0;
    selection.push(...(Array.isArray(ids) ? ids.map(String) : [String(ids)]));
  });
  timelineConstructor.mockImplementation(function () {
    return timeline;
  });

  const cameraManager = createCameraManager(createStore([{ cameraID: CAMERA_ID }]));
  vi.mocked(cameraManager.getCameraMetadata).mockReturnValue({
    title: 'Camera Title',
    icon: { icon: 'mdi:camera' },
  });
  vi.mocked(cameraManager.executeMediaQueries).mockResolvedValue(
    options?.timelineOutcome ?? createQueryOutcome([]),
  );

  const query = new UnifiedQuery({
    nodes: [createReviewQuery(CAMERA_ID)],
    defaultFor: options?.defaultFor,
    span: options?.span,
  });

  // Lit tells a controller when its host joins or leaves the page.
  const host = new TimelineControllerTestHost();
  document.body.append(host);

  const controller = new TimelineController(host);
  controller.setHass(createHASS());
  const foldersManager = mock<FoldersManager>();
  const queryBuilder = new UnifiedQueryBuilder({
    getCameraManager: () => cameraManager,
    getFoldersManager: () => foldersManager,
    getConfigManager: () => mock<ConfigManager>(),
  });
  const controllerOptions: TimelineControllerOptions = {
    cameraManagerEpoch: { manager: cameraManager },
    foldersManager,
    queryBuilder,
    conditionStateManager: mock<ConditionStateManagerReadonlyInterface>(),
    timelineConfig: createTimelineConfig(options?.panMode ?? 'pan', options?.style),
    mini: options?.mini ?? true,
    query,
  };
  controller.setOptions(controllerOptions);

  const view = createView({
    view: 'live',
    camera: CAMERA_ID,
    query: query,
    queryResults: new QueryResults({
      results: options?.media ?? [],
      selectedIndex: 0,
    }),
    context: {
      ...(options?.loading && { loading: { query: 1 } }),
      ...(options?.window && { timeline: { window: options.window } }),
    },
  });
  const timelineElement = document.createElement('div');
  controller.createTimelineIfNecessary(timelineElement, view);

  const manager = mock<ViewManagerInterface>();
  manager.getView.mockReturnValue(view);
  const viewManagerEpoch = mock<ViewManagerEpoch>({ manager: manager });
  await controller.setView(viewManagerEpoch);

  return {
    cameraManager,
    controller,
    controllerOptions,
    host,
    timeline,
    timelineElement,
    manager,
    view,
    viewManagerEpoch,
    trigger: (event: string, ...args: unknown[]): unknown =>
      handlers.get(event)?.(...args),
  };
};

const createEventMedia = (options?: { id?: string }): TestViewMedia =>
  new TestViewMedia({
    mediaType: ViewMediaType.Clip,
    cameraID: CAMERA_ID,
    id: options?.id ?? 'event-1',
    startTime: add(WINDOW.start, { minutes: 29 }),
    endTime: add(WINDOW.start, { minutes: 31 }),
  });

const createReviewMedia = (options?: {
  id?: string;
  startTime?: Date;
  endTime?: Date;
}): TestViewMedia =>
  new TestViewMedia({
    mediaType: ViewMediaType.Review,
    cameraID: CAMERA_ID,
    id: options?.id ?? 'review-1',
    startTime: options?.startTime ?? add(WINDOW.start, { minutes: 29 }),
    endTime: options?.endTime ?? add(WINDOW.start, { minutes: 31 }),
  });

// The items and groups that the controller created its newest timeline with.
const getTimelineData = (): {
  dataset: DataSet<AdvancedCameraCardTimelineItem>;
  groups: DataSet<{ id: string }> | null;
} => {
  const args: unknown[] = timelineConstructor.mock.lastCall ?? [];
  const [, dataset, groups] = args;
  assert(dataset instanceof DataSet);
  return { dataset, groups: groups instanceof DataSet ? groups : null };
};

// The window that the controller created its newest timeline with.
const getTimelineStartWindow = (): TimelineWindow => {
  const { start, end } = timelineConstructor.mock.lastCall?.at(-1);
  return { start, end };
};

// Make the camera manager hold its next fetch until the test resolves it.
const holdNextFetch = (
  harness: TestHarness,
): PromiseWithResolvers<QueryOutcome<ViewMedia[]>> => {
  const fetch = createPromiseWithResolvers<QueryOutcome<ViewMedia[]>>();
  vi.mocked(harness.cameraManager.executeMediaQueries).mockReturnValueOnce(
    fetch.promise,
  );
  return fetch;
};

const dragTimeline = (harness: TestHarness, pointerTime: Date): void => {
  harness.trigger(
    'mouseDown',
    mock<TimelineEventPropertiesResult>({ time: pointerTime }),
  );

  const rangeChange: TimelineRangeChange = {
    start: WINDOW.start,
    end: WINDOW.end,
    byUser: true,
    event: new Event('pointermove'),
  };
  harness.trigger('rangechange', rangeChange);
};

// @vitest-environment jsdom
describe('TimelineController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('should render the item severity as a data attribute', async () => {
    await createHarness();

    const options = timelineConstructor.mock.calls[0]?.at(-1);

    expect(options).toEqual(expect.objectContaining({ dataAttributes: ['severity'] }));
  });

  describe('should handle a camera manager change', () => {
    it('should keep the timeline when the same camera manager arrives in a new epoch', async () => {
      const harness = await createHarness();

      harness.controller.setOptions({
        ...harness.controllerOptions,
        cameraManagerEpoch: { manager: harness.cameraManager },
      });

      expect(harness.timeline.destroy).not.toHaveBeenCalled();
    });

    it('should rebuild the timeline for a different camera manager', async () => {
      const harness = await createHarness();

      harness.controller.setOptions({
        ...harness.controllerOptions,
        cameraManagerEpoch: { manager: createCameraManager() },
      });

      expect(harness.timeline.destroy).toHaveBeenCalled();
    });
  });

  describe("should label the axis in the user's settings", () => {
    // vis-timeline's TypeScript types say it calls the label functions with a
    // `Date`, but it actually passes a moment.js object, so the test passes one
    // too. The date is in a past year, so every date label includes the year.
    const date = moment(new Date(2025, 10, 23, 22, 43, 7, 45)) as unknown as Date;

    const getFormat = async (): Promise<TimelineFormatOption> => {
      stubDateTimeLocale({ language: 'en-US', time_format: '12' });
      await createHarness();
      return timelineConstructor.mock.calls[0]?.at(-1).format;
    };

    it.each([
      ['millisecond', '045'],
      ['second', '7'],
      ['minute', '10:43 PM'],
      ['hour', '10:43 PM'],
      ['day', 'Nov 23, 2025'],
    ])('should label the minor %s scale', async (scale, label) => {
      const minorLabels = (await getFormat()).minorLabels;
      assert(typeof minorLabels === 'function');

      expect(minorLabels(date, scale, 1).replace(/\s/g, ' ')).toBe(label);
    });

    it.each([
      ['millisecond', '10:43:07 PM'],
      ['second', 'Nov 23, 2025, 10:43 PM'],
      ['minute', 'Nov 23, 2025'],
      ['hour', 'Nov 23, 2025'],
      ['day', 'November 2025'],
    ])('should label the major %s scale', async (scale, label) => {
      const majorLabels = (await getFormat()).majorLabels;
      assert(typeof majorLabels === 'function');

      expect(majorLabels(date, scale, 1).replace(/\s/g, ' ')).toBe(label);
    });
  });

  describe('should decide what can be clustered', () => {
    const createItem = (
      media: ViewMedia,
      type: 'range' | 'background' = 'range',
    ): AdvancedCameraCardTimelineItem => ({
      id: media.getID() ?? '',
      group: CAMERA_ID,
      content: '',
      start: WINDOW.start.getTime(),
      type,
      media,
      query: new UnifiedQuery(),
      queryResults: new QueryResults(),
    });

    const getCriteria = async (
      media?: ViewMedia[],
    ): Promise<
      (
        first: AdvancedCameraCardTimelineItem,
        second: AdvancedCameraCardTimelineItem,
      ) => boolean
    > => {
      await createHarness({ style: 'stack', media });
      return timelineConstructor.mock.calls[0]?.at(-1).cluster.clusterCriteria;
    };

    it('should cluster two reviews', async () => {
      const criteria = await getCriteria();

      expect(
        criteria(
          createItem(createReviewMedia({ id: 'review-1' })),
          createItem(createReviewMedia({ id: 'review-2' })),
        ),
      ).toBe(true);
    });

    it('should not cluster a review with an event', async () => {
      const criteria = await getCriteria();

      expect(
        criteria(createItem(createReviewMedia()), createItem(createEventMedia())),
      ).toBe(false);
    });

    it('should cluster two events', async () => {
      const criteria = await getCriteria();

      expect(
        criteria(
          createItem(createEventMedia({ id: 'event-1' })),
          createItem(createEventMedia({ id: 'event-2' })),
        ),
      ).toBe(true);
    });

    it('should not cluster a recording', async () => {
      const criteria = await getCriteria();

      expect(
        criteria(
          createItem(createReviewMedia({ id: 'review-1' }), 'background'),
          createItem(createReviewMedia({ id: 'review-2' }), 'background'),
        ),
      ).toBe(false);
    });

    it('should not cluster an item with a recording', async () => {
      const criteria = await getCriteria();

      expect(
        criteria(
          createItem(createReviewMedia({ id: 'review-1' })),
          createItem(createReviewMedia({ id: 'review-2' }), 'background'),
        ),
      ).toBe(false);
    });

    it('should not cluster the selected item', async () => {
      const selected = createReviewMedia({ id: 'review-1' });
      const criteria = await getCriteria([selected]);

      expect(
        criteria(
          createItem(selected),
          createItem(createReviewMedia({ id: 'review-2' })),
        ),
      ).toBe(false);
    });

    it('should not cluster an item that carries no media', async () => {
      const criteria = await getCriteria();
      const withoutMedia: AdvancedCameraCardTimelineItem = {
        id: 'no-media',
        group: CAMERA_ID,
        content: '',
        start: WINDOW.start.getTime(),
        type: 'range',
      };

      expect(criteria(withoutMedia, createItem(createReviewMedia()))).toBe(false);
      expect(criteria(createItem(createReviewMedia()), withoutMedia)).toBe(false);
    });
  });

  describe('should set the target bar during a drag', () => {
    // The time the pointer is pressed at. dragTimeline() leaves the window where
    // it was, so the controller places the target bar at this same time.
    const POINTER_TIME = add(WINDOW.start, { minutes: 30 });

    it.each([
      ['pan' as const, false],
      ['seek' as const, true],
      ['seek-in-camera' as const, true],
      ['seek-in-media' as const, true],
    ])('%s', async (panMode: TimelinePanMode, expectedVisible: boolean) => {
      const harness = await createHarness({ panMode: panMode });

      dragTimeline(harness, POINTER_TIME);

      if (expectedVisible) {
        expect(harness.timeline.addCustomTime).toHaveBeenCalledWith(
          POINTER_TIME,
          'target_bar',
        );
      } else {
        expect(harness.timeline.addCustomTime).not.toHaveBeenCalled();
      }
    });

    it('should set the target bar when the target time is outside the selected media', async () => {
      const harness = await createHarness({
        panMode: 'seek-in-media',
        media: [
          createReviewMedia({
            startTime: add(WINDOW.start, { minutes: 50 }),
            endTime: add(WINDOW.start, { minutes: 55 }),
          }),
        ],
      });

      dragTimeline(harness, POINTER_TIME);

      expect(harness.timeline.addCustomTime).toHaveBeenCalledWith(
        POINTER_TIME,
        'target_bar',
      );
    });

    it("should label the target bar with the date and time in the user's settings", async () => {
      stubDateTimeLocale({ language: 'en-US', time_format: '24' });
      const harness = await createHarness({ panMode: 'seek' });

      dragTimeline(harness, POINTER_TIME);

      expect(harness.timeline.setCustomTimeMarker).toHaveBeenCalledWith(
        format(POINTER_TIME, 'MMM d, yyyy, HH:mm:ss'),
        'target_bar',
      );
    });

    it('should remove the target bar when the pointer is released', async () => {
      const harness = await createHarness({ panMode: 'seek' });

      dragTimeline(harness, POINTER_TIME);
      expect(harness.timeline.addCustomTime).toHaveBeenCalled();

      harness.trigger('mouseUp');
      expect(harness.timeline.removeCustomTime).toHaveBeenCalledWith('target_bar');
    });
  });

  describe("should move the timeline only when the view's window or selection changes", () => {
    // Show a new view while the timeline shows a window three days before
    // WINDOW, as if the user had moved it there.
    const showViewAfterUserMovedAway = async (
      harness: TestHarness,
      options: { media: ViewMedia; window?: TimelineWindow },
    ): Promise<void> => {
      vi.mocked(harness.timeline.getWindow).mockReturnValue(UNFETCHED_WINDOW);
      vi.mocked(harness.timeline.setWindow).mockClear();
      vi.mocked(harness.manager.getView).mockReturnValue(
        createView({
          view: 'live',
          camera: CAMERA_ID,
          query: harness.controllerOptions.query,
          queryResults: new QueryResults({ results: [options.media], selectedIndex: 0 }),
          context: options.window ? { timeline: { window: options.window } } : {},
        }),
      );
      await harness.controller.setView(
        mock<ViewManagerEpoch>({ manager: harness.manager }),
      );
    };

    it('should leave the timeline where the user moved it when a new view keeps the selection', async () => {
      const media = createReviewMedia();
      const harness = await createHarness({ media: [media] });

      await showViewAfterUserMovedAway(harness, { media });

      expect(harness.timeline.setWindow).not.toHaveBeenCalled();
    });

    it('should move the timeline when the selection changes to media outside its window', async () => {
      const harness = await createHarness({ media: [createReviewMedia()] });

      await showViewAfterUserMovedAway(harness, {
        media: createReviewMedia({ id: 'review-2' }),
      });

      expect(harness.timeline.setWindow).toHaveBeenCalled();
    });

    it("should leave the timeline where the user moved it when a new view keeps the view's window", async () => {
      const media = createReviewMedia();
      const harness = await createHarness({ media: [media], window: WINDOW });

      await showViewAfterUserMovedAway(harness, { media, window: WINDOW });

      expect(harness.timeline.setWindow).not.toHaveBeenCalled();
    });

    it("should move the timeline when the view's window changes", async () => {
      const media = createReviewMedia();
      const harness = await createHarness({ media: [media], window: WINDOW });
      const window: TimelineWindow = {
        start: add(WINDOW.start, { hours: -5 }),
        end: add(WINDOW.end, { hours: -5 }),
      };

      await showViewAfterUserMovedAway(harness, { media, window });

      expect(harness.timeline.setWindow).toHaveBeenCalledWith(window.start, window.end);
    });

    it('should recreate the timeline around the selected media when the host is reconnected', async () => {
      const harness = await createHarness({ media: [createEventMedia()] });
      harness.host.remove();
      document.body.append(harness.host);

      harness.controller.createTimelineIfNecessary(
        harness.timelineElement,
        harness.view,
      );

      // Expect `WINDOW`, as it is as long as the configured window and has the
      // media in the middle.
      expect(getTimelineStartWindow()).toEqual(WINDOW);
    });
  });

  describe('should select the media from the view', () => {
    it('should select a review', async () => {
      const harness = await createHarness({ media: [createReviewMedia()] });

      expect(harness.timeline.setSelection).toHaveBeenCalledWith(
        ['review-1'],
        expect.anything(),
      );
    });

    it('should select an event', async () => {
      const harness = await createHarness({
        media: [
          new TestViewMedia({
            mediaType: ViewMediaType.Clip,
            cameraID: CAMERA_ID,
            id: 'clip-1',
            startTime: add(WINDOW.start, { minutes: 29 }),
            endTime: add(WINDOW.start, { minutes: 31 }),
          }),
        ],
      });

      expect(harness.timeline.setSelection).toHaveBeenCalledWith(
        ['clip-1'],
        expect.anything(),
      );
    });

    it('should not select a recording', async () => {
      const harness = await createHarness({
        media: [
          new TestViewMedia({
            mediaType: ViewMediaType.Recording,
            cameraID: CAMERA_ID,
            id: 'recording-1',
            startTime: add(WINDOW.start, { minutes: 29 }),
            endTime: add(WINDOW.start, { minutes: 31 }),
          }),
        ],
      });

      expect(harness.timeline.setSelection).not.toHaveBeenCalled();
    });
  });

  it("should fetch every item in the timeline window, even when the view's query has a span", async () => {
    const harness = await createHarness({ span: createLastSpan(50) });

    const queries = vi
      .mocked(harness.cameraManager.executeMediaQueries)
      .mock.calls.flatMap(([queries]) => queries);
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) {
      expect(query).not.toHaveProperty('limit');
    }
  });

  describe("should fetch the window's media into the view", () => {
    it('should fetch it once the view has loaded', async () => {
      const harness = await createHarness({ mini: false });

      expect(harness.manager.setViewByParametersWithExistingQuery).toHaveBeenCalled();
    });

    it('should not fetch it while the view is still loading a query', async () => {
      const harness = await createHarness({ mini: false, loading: true });

      expect(
        harness.manager.setViewByParametersWithExistingQuery,
      ).not.toHaveBeenCalled();
    });

    it('should avoid looping by not fetching again when the fetched results have a failure', async () => {
      const failures = [createQueryFailure('camera-2')];
      const harness = await createHarness({
        mini: false,
        timelineOutcome: createQueryOutcome([], failures),
      });
      vi.mocked(harness.cameraManager.areMediaQueriesResultsFresh).mockReturnValue(true);
      const fetch = vi.mocked(harness.manager.setViewByParametersWithExistingQuery);

      vi.mocked(harness.manager.getView).mockReturnValue(
        createView({
          query: fetch.mock.calls[0]?.[0]?.params?.query,
          queryResults: new QueryResults({ results: [], failures }),
        }),
      );
      await harness.controller.setView(
        mock<ViewManagerEpoch>({ manager: harness.manager }),
      );

      expect(harness.cameraManager.executeMediaQueries).toHaveBeenCalledTimes(2);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('should handle the window changing', () => {
    const newWindow: TimelineWindow = {
      start: add(WINDOW.start, { minutes: -10 }),
      end: add(WINDOW.end, { minutes: -10 }),
    };

    it("should fetch the media of a window the user pans to even when the view's query has a span", async () => {
      const harness = await createHarness({ span: createLastSpan(50) });

      // The view's results are recent enough to reuse.
      vi.mocked(harness.cameraManager.areMediaQueriesResultsFresh).mockReturnValue(true);
      expect(
        harness.manager.setViewByParametersWithExistingQuery,
      ).not.toHaveBeenCalled();

      harness.trigger('rangechanged', {
        ...WINDOW,
        byUser: true,
        event: new Event('pointerup'),
      });

      await vi.waitFor(() =>
        expect(harness.manager.setViewByParametersWithExistingQuery).toHaveBeenCalled(),
      );
    });

    describe('when the view already has the media', () => {
      const createHarnessWithMedia = async (
        options?: Parameters<typeof createHarness>[0],
      ): Promise<TestHarness> => {
        const harness = await createHarness(options);
        vi.mocked(harness.cameraManager.areMediaQueriesResultsFresh).mockReturnValue(
          true,
        );
        return harness;
      };

      it("should update only the view's window when the user moves the timeline", async () => {
        const harness = await createHarnessWithMedia({ window: WINDOW });
        vi.mocked(harness.timeline.getWindow).mockReturnValue(newWindow);

        await harness.trigger('rangechanged', { ...newWindow, byUser: true });

        expect(harness.manager.setViewWithMergedContext).toHaveBeenCalledWith({
          timeline: { window: newWindow },
        });
        expect(
          harness.manager.setViewByParametersWithExistingQuery,
        ).not.toHaveBeenCalled();
      });

      it("should not change the view's window when the user did not move the timeline", async () => {
        const harness = await createHarnessWithMedia({ mini: false, window: WINDOW });

        await harness.trigger('rangechanged', { ...newWindow, byUser: false });

        expect(harness.manager.setViewWithMergedContext).not.toHaveBeenCalled();
      });

      it("should not set the view's window when the user moves the timeline but the view has no window", async () => {
        const harness = await createHarnessWithMedia();

        await harness.trigger('rangechanged', { ...newWindow, byUser: true });

        expect(harness.manager.setViewWithMergedContext).not.toHaveBeenCalled();
      });

      it("should keep the view's query when a camera is added to it while the timeline fetches", async () => {
        const harness = await createHarnessWithMedia();
        const window: TimelineWindow = {
          start: add(WINDOW.start, { days: -3 }),
          end: add(WINDOW.end, { days: -3 }),
        };
        vi.mocked(harness.timeline.getWindow).mockReturnValue(window);

        // The view manager adds a camera to the view's query during the
        // timeline's fetch.
        vi.mocked(harness.cameraManager.executeMediaQueries).mockImplementationOnce(
          async () => {
            vi.mocked(harness.manager.getView).mockReturnValue(
              createView({
                view: 'live',
                camera: CAMERA_ID,
                query: TWO_CAMERA_QUERY,
                queryResults: new QueryResults({ results: [], selectedIndex: 0 }),
                context: { timeline: { window } },
              }),
            );
            return createQueryOutcome([]);
          },
        );

        await harness.trigger('rangechanged', { ...window, byUser: true });

        expect(harness.manager.setViewWithMergedContext).toHaveBeenCalledWith({
          timeline: { window },
        });
        expect(
          harness.manager.setViewByParametersWithExistingQuery,
        ).not.toHaveBeenCalled();
      });
    });

    describe("when the view's query is the default", () => {
      const defaultFor: DefaultQueryTarget = { view: 'timeline', camera: CAMERA_ID };

      it.each([
        ['should keep it the default in a timeline view', false, true],
        ['should not keep it the default in a mini timeline', true, false],
      ])('%s', async (_name, mini, expected) => {
        const harness = await createHarness({ mini, defaultFor });

        await harness.trigger('rangechanged', { ...newWindow, byUser: true });

        const query = vi.mocked(harness.manager.setViewByParametersWithExistingQuery)
          .mock.lastCall?.[0]?.params?.query;
        assert(query);
        expect(query.isDefaultFor(defaultFor)).toBe(expected);
      });
    });

    it('should set the query of the view showing when the fetch for a moved timeline finishes', async () => {
      const harness = await createHarness();
      const fetched = holdNextFetch(harness);

      const handled = harness.trigger('rangechanged', {
        ...UNFETCHED_WINDOW,
        byUser: true,
      });
      expect(harness.cameraManager.executeMediaQueries).toHaveReturnedWith(
        fetched.promise,
      );
      vi.mocked(harness.manager.getView).mockReturnValue(
        createView({ view: 'live', camera: CAMERA_ID, query: TWO_CAMERA_QUERY }),
      );
      await harness.controller.setView(
        mock<ViewManagerEpoch>({ manager: harness.manager }),
      );
      fetched.resolve(createQueryOutcome([]));
      await handled;

      const query = vi.mocked(harness.manager.setViewByParametersWithExistingQuery).mock
        .lastCall?.[0]?.params?.query;
      assert(query);
      expect(query.getAllCameraIDs()).toEqual(new Set([CAMERA_ID, 'camera-2']));
    });
  });

  describe('should handle a query change', () => {
    it('should keep the timeline and its items when the query adds a camera', async () => {
      const harness = await createHarness({
        mini: false,
        media: [createReviewMedia()],
      });

      harness.controller.setOptions({
        ...harness.controllerOptions,
        query: TWO_CAMERA_QUERY,
      });

      expect(harness.timeline.destroy).not.toHaveBeenCalled();
      const { dataset, groups } = getTimelineData();
      expect(dataset.getIds()).toEqual(['review-1']);
      expect(groups?.getIds()).toEqual([`camera/${CAMERA_ID}`, 'camera/camera-2']);
    });

    it('should replace the timeline when the query asks for other media', async () => {
      const harness = await createHarness({ mini: false });

      harness.controller.setOptions({
        ...harness.controllerOptions,
        query: new UnifiedQuery({ nodes: [createEventQuery(CAMERA_ID)] }),
      });

      expect(harness.timeline.destroy).toHaveBeenCalled();
    });

    it('should add rows to a mini timeline without replacing it when the query adds a camera', async () => {
      const harness = await createHarness({ media: [createReviewMedia()] });
      expect(getTimelineData().groups).toBeNull();

      harness.controller.setOptions({
        ...harness.controllerOptions,
        query: TWO_CAMERA_QUERY,
      });

      expect(harness.timeline.destroy).not.toHaveBeenCalled();
      expect(getTimelineData().dataset.getIds()).toEqual(['review-1']);
      const groups = vi.mocked(harness.timeline.setGroups).mock.lastCall?.[0];
      assert(groups instanceof DataSet);
      expect(groups.getIds()).toEqual([`camera/${CAMERA_ID}`, 'camera/camera-2']);
    });
  });

  describe('when the timeline is recreated', () => {
    // Give the controller another camera manager, which makes it recreate the
    // timeline, and answer the new timeline's own query with timelineOutcome.
    const recreateTimeline = (
      harness: TestHarness,
      timelineOutcome: Promise<QueryOutcome<ViewMedia[]>>,
    ): { dataset: DataSet<AdvancedCameraCardTimelineItem>; updated: Promise<void> } => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.executeMediaQueries).mockReturnValue(timelineOutcome);

      harness.controller.setOptions({
        ...harness.controllerOptions,
        cameraManagerEpoch: { manager: cameraManager },
      });
      harness.controller.createTimelineIfNecessary(
        document.createElement('div'),
        harness.view,
      );
      const updated = harness.controller.setView(
        mock<ViewManagerEpoch>({ manager: harness.manager }),
      );

      return { dataset: getTimelineData().dataset, updated };
    };

    it("should show the view's media before the timeline's own query finishes", async () => {
      const harness = await createHarness({ media: [createReviewMedia()] });
      const { promise, resolve } =
        createPromiseWithResolvers<QueryOutcome<ViewMedia[]>>();

      const { dataset, updated } = recreateTimeline(harness, promise);

      expect(dataset.getIds()).toEqual(['review-1']);

      resolve(createQueryOutcome([createReviewMedia({ id: 'review-2' })]));
      await updated;

      expect(dataset.getIds()).toEqual(['review-1', 'review-2']);
    });

    it("should keep the view's media when the timeline's own query returns the same item", async () => {
      const media = createReviewMedia();
      const harness = await createHarness({ media: [media] });

      const { dataset, updated } = recreateTimeline(
        harness,
        Promise.resolve(createQueryOutcome([createReviewMedia()])),
      );
      await updated;

      expect(dataset.get('review-1')?.media).toBe(media);
    });
  });

  it("should show the view's window when the timeline is recreated", async () => {
    const window: TimelineWindow = {
      start: add(WINDOW.start, { days: -3 }),
      end: add(WINDOW.end, { days: -3 }),
    };
    const harness = await createHarness({ window });

    harness.controller.setOptions({
      ...harness.controllerOptions,
      cameraManagerEpoch: { manager: createCameraManager() },
    });
    harness.controller.createTimelineIfNecessary(
      document.createElement('div'),
      harness.view,
    );

    expect(getTimelineStartWindow()).toEqual(window);
  });

  describe('when its element leaves the page', () => {
    it('should destroy the timeline', async () => {
      const harness = await createHarness();
      expect(harness.timeline.destroy).not.toHaveBeenCalled();

      harness.host.remove();

      expect(harness.timeline.destroy).toHaveBeenCalled();
    });

    it('should not set a query when the fetch for a moved timeline finishes', async () => {
      const harness = await createHarness();
      const fetched = holdNextFetch(harness);

      const handled = harness.trigger('rangechanged', {
        ...UNFETCHED_WINDOW,
        byUser: true,
      });
      expect(harness.cameraManager.executeMediaQueries).toHaveReturnedWith(
        fetched.promise,
      );
      harness.host.remove();
      fetched.resolve(createQueryOutcome([]));
      await handled;

      expect(
        harness.manager.setViewByParametersWithExistingQuery,
      ).not.toHaveBeenCalled();
    });

    it('should end an update from the view without an error when its fetch finishes', async () => {
      const harness = await createHarness();
      const fetched = holdNextFetch(harness);
      vi.mocked(harness.manager.getView).mockReturnValue(
        createView({
          view: 'live',
          camera: CAMERA_ID,
          query: harness.controllerOptions.query,
          context: { timeline: { window: UNFETCHED_WINDOW } },
        }),
      );

      const updated = harness.controller.setView(
        mock<ViewManagerEpoch>({ manager: harness.manager }),
      );
      expect(harness.cameraManager.executeMediaQueries).toHaveReturnedWith(
        fetched.promise,
      );
      harness.host.remove();
      fetched.resolve(createQueryOutcome([]));

      await expect(updated).resolves.toBeUndefined();
    });

    it("should recreate the timeline at the view's window when the element re-connects", async () => {
      const window: TimelineWindow = {
        start: add(WINDOW.start, { hours: -5 }),
        end: add(WINDOW.end, { hours: -5 }),
      };
      const harness = await createHarness({ window });
      const requestUpdate = vi.spyOn(harness.host, 'requestUpdate');
      harness.host.remove();

      document.body.append(harness.host);

      expect(requestUpdate).toHaveBeenCalled();

      // The host's update restores the timeline element and view.
      expect(
        harness.controller.createTimelineIfNecessary(
          harness.timelineElement,
          harness.view,
        ),
      ).toBe(true);

      expect(getTimelineStartWindow()).toEqual(window);
    });
  });

  describe('should handle a click on an item', () => {
    it('should seek to the clicked time within a review', async () => {
      const harness = await createHarness({ media: [createReviewMedia()] });
      const clickTime = add(WINDOW.start, { minutes: 30 });

      harness.trigger('click', {
        what: 'item',
        item: 'review-1',
        group: CAMERA_ID,
        time: clickTime,
        event: new Event('click'),
      });

      const parameters = vi.mocked(harness.manager.setViewByParameters).mock
        .calls[0]?.[0];
      const view = createView();
      parameters?.modifiers?.forEach((modifier) => modifier.modify(view));

      expect(view.context?.mediaViewer?.seek).toEqual(clickTime);
    });

    it('should clear an earlier seek when clicking media without an end time', async () => {
      const harness = await createHarness({
        media: [
          new TestViewMedia({
            mediaType: ViewMediaType.Review,
            cameraID: CAMERA_ID,
            id: 'review-1',
            startTime: add(WINDOW.start, { minutes: 29 }),
            endTime: null,
          }),
        ],
      });

      harness.trigger('click', {
        what: 'item',
        item: 'review-1',
        group: CAMERA_ID,
        time: add(WINDOW.start, { minutes: 30 }),
        event: new Event('click'),
      });

      const parameters = vi.mocked(harness.manager.setViewByParameters).mock
        .calls[0]?.[0];
      const view = createView({
        context: { mediaViewer: { seek: add(WINDOW.start, { minutes: 10 }) } },
      });
      parameters?.modifiers?.forEach((modifier) => modifier.modify(view));

      expect(view.context?.mediaViewer?.seek).toBeUndefined();
    });

    describe('when the item is not in the results of the view', () => {
      const failure = createQueryFailure('camera-2');

      const clickReview = (harness: TestHarness): QueryResults | null => {
        harness.trigger('click', {
          what: 'item',
          item: 'review-1',
          group: CAMERA_ID,
          time: add(WINDOW.start, { minutes: 30 }),
          event: new Event('click'),
        });
        return (
          vi.mocked(harness.manager.setViewByParameters).mock.calls[0]?.[0]?.params
            ?.queryResults ?? null
        );
      };

      it('should open the results and failures of the query run by the timeline', async () => {
        const harness = await createHarness({
          timelineOutcome: createQueryOutcome([createReviewMedia()], [failure]),
        });

        const results = clickReview(harness);

        expect(results?.getSelectedResult()?.getID()).toBe('review-1');
        expect(results?.getFailures()).toEqual([failure]);
      });

      it('should open the earlier view results and failures', async () => {
        const harness = await createHarness();
        const setViewResults = async (queryResults: QueryResults): Promise<void> => {
          vi.mocked(harness.manager.getView).mockReturnValue(
            createView({ query: harness.controllerOptions.query, queryResults }),
          );
          await harness.controller.setView(
            mock<ViewManagerEpoch>({ manager: harness.manager }),
          );
        };
        await setViewResults(
          new QueryResults({ results: [createReviewMedia()], failures: [failure] }),
        );
        await setViewResults(new QueryResults());

        const results = clickReview(harness);

        expect(results?.getSelectedResult()?.getID()).toBe('review-1');
        expect(results?.getFailures()).toEqual([failure]);
      });

      it('should open every result of the query that fetched the item', async () => {
        const recording = new TestViewMedia({
          mediaType: ViewMediaType.Recording,
          cameraID: CAMERA_ID,
          id: 'recording-1',
          startTime: WINDOW.start,
        });
        const review = createReviewMedia();
        const harness = await createHarness({
          timelineOutcome: createQueryOutcome([review, recording]),
        });

        const results = clickReview(harness);

        expect(new Set(results?.getResults())).toEqual(new Set([review, recording]));
        expect(results?.getSelectedResult()?.getID()).toBe('review-1');
      });
    });
  });
});

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-timeline-controller-test-host': TimelineControllerTestHost;
  }
}
