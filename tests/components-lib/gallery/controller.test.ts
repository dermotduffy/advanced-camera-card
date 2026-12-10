import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { ViewManagerInterface } from '../../../src/card-controller/view/types';
import { GalleryController } from '../../../src/components-lib/gallery/controller';
import type { GalleryExtendEvent } from '../../../src/components/gallery/types';
import {
  THUMBNAIL_SIZE_DEFAULT,
  THUMBNAIL_SIZE_MIN,
  type ThumbnailsControlBaseConfig,
} from '../../../src/config/schema/common/controls/thumbnails';
import type { FolderConfig } from '../../../src/config/schema/folders';
import {
  ViewFolder,
  ViewMedia,
  ViewMediaType,
  type ViewItem,
} from '../../../src/view/item';
import { QueryResults } from '../../../src/view/query-results';
import { createLastSpan, UnifiedQuery } from '../../../src/view/unified-query';
import type { View } from '../../../src/view/view';
import {
  callResizeHandler,
  createLitElement,
  flushPromises,
  ResizeObserverMock,
  stubMatchMedia,
} from '../../test-utils';
import { createPromiseWithResolvers } from '../../utils/test-utils';
import { createQuerySpan, createView, TestViewMedia } from '../../view/test-utils';

// @vitest-environment jsdom
const createThumbnailConfig = (
  config?: Partial<ThumbnailsControlBaseConfig>,
): ThumbnailsControlBaseConfig => ({
  aspect_ratio: [1, 1],
  size: THUMBNAIL_SIZE_DEFAULT,
  style: 'panel',
  show_age: false,
  show_favorite_control: true,
  show_timeline_control: true,
  show_download_control: true,
  show_review_control: true,
  show_info_control: true,
  ...config,
});

describe('GalleryController', () => {
  beforeAll(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    stubMatchMedia().mockReturnValue({ matches: true });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('should construct', () => {
    const host = createLitElement();
    const controller = new GalleryController(host);
    expect(controller).toBeTruthy();
    expect(controller.getItems()).toBeNull();
  });

  describe('setItemsFromView', () => {
    it('should set items from view', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      const view = mock<View>();
      view.query = null;
      view.queryResults = mock<QueryResults>();
      const item1 = new ViewMedia(ViewMediaType.Clip);
      const item2 = new ViewMedia(ViewMediaType.Clip);

      vi.mocked(view.queryResults.getResults).mockReturnValue([item1, item2]);

      controller.setItemsFromView(view);

      // Items should be reversed (newest first)
      expect(controller.getItems()).toEqual([item2, item1]);
    });

    it('should handle null view or results', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);

      controller.setItemsFromView(null);
      expect(controller.getItems()).toBeNull();

      const view = mock<View>();

      view.query = null;
      view.queryResults = null;
      controller.setItemsFromView(view);
      expect(controller.getItems()).toBeNull();
    });

    it('should not update items if results are the same', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      const view = mock<View>();
      view.query = null;
      view.queryResults = mock<QueryResults>();
      const item1 = new ViewMedia(ViewMediaType.Clip);

      vi.mocked(view.queryResults.getResults).mockReturnValue([item1]);

      controller.setItemsFromView(view);
      const itemsFirst = controller.getItems();

      // Second call with same results object
      controller.setItemsFromView(view, view);
      expect(controller.getItems()).toBe(itemsFirst);
    });

    it('should update items if results change', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      const view1 = mock<View>();
      view1.query = null;
      view1.queryResults = mock<QueryResults>();
      const item1 = new ViewMedia(ViewMediaType.Clip);
      vi.mocked(view1.queryResults.getResults).mockReturnValue([item1]);

      controller.setItemsFromView(view1);

      const view2 = mock<View>();

      view2.query = null;
      view2.queryResults = mock<QueryResults>();
      const item2 = new ViewMedia(ViewMediaType.Clip);
      vi.mocked(view2.queryResults.getResults).mockReturnValue([item2]);

      controller.setItemsFromView(view2, view1);
      expect(controller.getItems()).toEqual([item2]);
    });
  });

  describe('getScrollTarget', () => {
    const older = new TestViewMedia({
      id: 'older',
      startTime: new Date('2024-07-21T13:00:00Z'),
    });
    const newer = new TestViewMedia({
      id: 'newer',
      startTime: new Date('2024-07-21T14:00:00Z'),
    });
    const newest = new TestViewMedia({
      id: 'newest',
      startTime: new Date('2024-07-21T15:00:00Z'),
    });

    const getScrollTarget = (view: View | null): ViewItem | null => {
      const controller = new GalleryController(createLitElement());
      controller.setItemsFromView(view);
      return controller.getScrollTarget();
    };

    it('should be the selected result', () => {
      expect(
        getScrollTarget(
          createView({
            query: new UnifiedQuery({
              span: createQuerySpan(new Date('2024-07-21T13:30:00Z')),
            }),
            queryResults: new QueryResults({
              results: [older, newer, newest],
              selectedIndex: 2,
            }),
          }),
        ),
      ).toBe(newest);
    });

    describe('when nothing is selected', () => {
      it('should be the result at the reference', () => {
        const queryResults = new QueryResults({ results: [older, newer, newest] });
        queryResults.resetSelectedResult();

        expect(
          getScrollTarget(
            createView({
              query: new UnifiedQuery({
                span: createQuerySpan(new Date('2024-07-21T13:00:00Z'), { id: 'older' }),
              }),
              queryResults,
            }),
          ),
        ).toBe(older);
      });

      it('should be the next result after the reference', () => {
        const queryResults = new QueryResults({ results: [older, newer, newest] });
        queryResults.resetSelectedResult();

        expect(
          getScrollTarget(
            createView({
              query: new UnifiedQuery({
                span: createQuerySpan(new Date('2024-07-21T13:30:00Z')),
              }),
              queryResults,
            }),
          ),
        ).toBe(newer);
      });

      it('should be nothing when every result is before the reference', () => {
        const queryResults = new QueryResults({ results: [older] });
        queryResults.resetSelectedResult();

        expect(
          getScrollTarget(
            createView({
              query: new UnifiedQuery({
                span: createQuerySpan(new Date('2024-07-21T13:30:00Z')),
              }),
              queryResults,
            }),
          ),
        ).toBeNull();
      });

      it('should be nothing without a sort key reference', () => {
        const queryResults = new QueryResults({ results: [older, newer, newest] });
        queryResults.resetSelectedResult();

        expect(
          getScrollTarget(
            createView({
              query: new UnifiedQuery({ span: createLastSpan(10) }),
              queryResults,
            }),
          ),
        ).toBeNull();
      });

      it('should be nothing without results', () => {
        expect(
          getScrollTarget(
            createView({
              query: new UnifiedQuery({
                span: createQuerySpan(new Date('2024-07-21T13:30:00Z')),
              }),
            }),
          ),
        ).toBeNull();
      });
    });

    it('should be nothing without a view', () => {
      expect(getScrollTarget(null)).toBeNull();
    });
  });

  it('should set thumbnail size', () => {
    const host = createLitElement();
    const controller = new GalleryController(host);

    controller.setThumbnailConfig(createThumbnailConfig({ size: 150 }));
    expect(host.style.getPropertyValue('--advanced-camera-card-thumbnail-size')).toBe(
      '150px',
    );

    controller.setThumbnailConfig();
    expect(host.style.getPropertyValue('--advanced-camera-card-thumbnail-size')).toBe(
      `${THUMBNAIL_SIZE_DEFAULT}px`,
    );
  });

  it('should set thumbnail aspect ratio', () => {
    const host = createLitElement();
    const controller = new GalleryController(host);

    controller.setThumbnailConfig(
      createThumbnailConfig({ aspect_ratio: [16, 9], size: 160 }),
    );
    expect(
      host.style.getPropertyValue('--advanced-camera-card-thumbnail-aspect-ratio'),
    ).toBe('160 / 90');
  });

  describe('getColumnWidth', () => {
    it('should return default width if no config', () => {
      const controller = new GalleryController(createLitElement());
      expect(controller.getColumnWidth()).toBe(THUMBNAIL_SIZE_DEFAULT);
    });

    it('should return size if details are hidden', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(
        createThumbnailConfig({ size: 123, style: 'plain' }),
      );

      expect(controller.getColumnWidth()).toBe(123);
    });

    it('should return the thumbnail width for a tall aspect ratio', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(
        createThumbnailConfig({ aspect_ratio: [9, 16], size: 160, style: 'plain' }),
      );

      expect(controller.getColumnWidth()).toBe(90);
    });

    it('should return the size for a wide aspect ratio', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(
        createThumbnailConfig({ aspect_ratio: [16, 9], size: 160, style: 'plain' }),
      );

      expect(controller.getColumnWidth()).toBe(160);
    });

    it('should return gallery width if details are shown and items are not all folders', () => {
      const controller = new GalleryController(createLitElement());
      const view = mock<View>();
      view.query = null;

      view.queryResults = mock<QueryResults>();
      vi.mocked(view.queryResults.getResults).mockReturnValue([
        new ViewMedia(ViewMediaType.Clip),
      ]);
      controller.setItemsFromView(view);
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'panel' }));

      expect(controller.getColumnWidth()).toBe(250);
    });

    it('should return folder width if details are shown and items are all folders', () => {
      const controller = new GalleryController(createLitElement());
      const view = mock<View>();
      view.query = null;

      view.queryResults = mock<QueryResults>();
      vi.mocked(view.queryResults.getResults).mockReturnValue([
        new ViewFolder(mock<FolderConfig>(), []),
      ]);
      controller.setItemsFromView(view);
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'panel' }));

      expect(controller.getColumnWidth()).toBe(270);
    });

    it('should not shrink the column below the minimum', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(
        createThumbnailConfig({ size: THUMBNAIL_SIZE_MIN, style: 'panel' }),
      );

      expect(controller.getColumnWidth()).toBe(250);
    });

    it('should grow the column with the thumbnail size', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(
        createThumbnailConfig({ size: 300, style: 'panel' }),
      );

      expect(controller.getColumnWidth()).toBe(450);
    });

    it('should grow the folder column with the thumbnail size', () => {
      const controller = new GalleryController(createLitElement());
      const view = mock<View>();
      view.query = null;

      view.queryResults = mock<QueryResults>();
      vi.mocked(view.queryResults.getResults).mockReturnValue([
        new ViewFolder(mock<FolderConfig>(), []),
      ]);
      controller.setItemsFromView(view);
      controller.setThumbnailConfig(
        createThumbnailConfig({ size: 300, style: 'panel' }),
      );

      expect(controller.getColumnWidth()).toBe(470);
    });
  });

  describe('getResolvedThumbnailStyle', () => {
    it('should have no details without config', () => {
      const controller = new GalleryController(createLitElement());
      expect(controller.getResolvedThumbnailStyle()).toBeNull();
    });

    it('should return the configured thumbnail style', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(createThumbnailConfig({ style: 'overlay' }));

      expect(controller.getResolvedThumbnailStyle()).toBe('overlay');
    });

    it('should resolve automatically from the size', () => {
      const controller = new GalleryController(createLitElement());

      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 100 }));
      expect(controller.getResolvedThumbnailStyle()).toBe('overlay');

      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 200 }));
      expect(controller.getResolvedThumbnailStyle()).toBe('hover');
    });

    it('should resolve automatically from the gallery width', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      controller.hostConnected();
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 200 }));

      Object.defineProperty(host, 'clientWidth', { value: 240, configurable: true });
      callResizeHandler([{ target: host, width: 240, height: 100 }]);

      expect(controller.getResolvedThumbnailStyle()).toBe('overlay');
    });
  });

  describe('resize', () => {
    it('should request an update when the thumbnail style changes', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      controller.hostConnected();
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 200 }));

      Object.defineProperty(host, 'clientWidth', { value: 240, configurable: true });
      callResizeHandler([{ target: host, width: 240, height: 100 }]);

      expect(host.requestUpdate).toHaveBeenCalledTimes(1);
    });

    it('should not request an update when the thumbnail style is unchanged', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      controller.hostConnected();
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 200 }));

      Object.defineProperty(host, 'clientWidth', { value: 800, configurable: true });
      callResizeHandler([{ target: host, width: 800, height: 100 }]);
      Object.defineProperty(host, 'clientWidth', { value: 900, configurable: true });
      callResizeHandler([{ target: host, width: 900, height: 100 }]);

      expect(host.requestUpdate).not.toHaveBeenCalled();
    });

    it('should not resolve again when the width is unchanged', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      controller.hostConnected();
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 200 }));

      Object.defineProperty(host, 'clientWidth', { value: 240, configurable: true });
      callResizeHandler([{ target: host, width: 240, height: 100 }]);
      callResizeHandler([{ target: host, width: 240, height: 100 }]);

      expect(host.requestUpdate).toHaveBeenCalledTimes(1);
    });

    it('should forget the width when disconnected', () => {
      const host = createLitElement();
      const controller = new GalleryController(host);
      controller.hostConnected();
      controller.setThumbnailConfig(createThumbnailConfig({ style: 'auto', size: 200 }));

      Object.defineProperty(host, 'clientWidth', { value: 240, configurable: true });
      callResizeHandler([{ target: host, width: 240, height: 100 }]);
      controller.hostDisconnected();

      expect(controller.getResolvedThumbnailStyle()).toBe('hover');
    });
  });

  it('should get column count round method', () => {
    const controller = new GalleryController(createLitElement());

    controller.setThumbnailConfig(createThumbnailConfig({ style: 'panel' }));
    expect(controller.getColumnCountRoundMethod()).toBe('floor');

    controller.setThumbnailConfig(createThumbnailConfig({ style: 'plain' }));
    expect(controller.getColumnCountRoundMethod()).toBe('ceil');

    controller.setThumbnailConfig();
    expect(controller.getColumnCountRoundMethod()).toBe('ceil');
  });

  describe('extend', () => {
    const createExtendEvent = (): CustomEvent<GalleryExtendEvent> =>
      new CustomEvent('gallery:extend:down', { detail: { resolve: vi.fn() } });

    it('should extend the view in the direction given, then resolve the event', async () => {
      const controller = new GalleryController(createLitElement());
      const manager = mock<ViewManagerInterface>();
      const ev = createExtendEvent();

      // Hold the extension open, to observe that the event is not resolved
      // until the extension has finished.
      const extension = createPromiseWithResolvers();
      manager.setViewWithExtendedQuery.mockReturnValue(extension.promise);

      const extended = controller.extend(ev, 'before', { manager });
      await flushPromises();

      expect(manager.setViewWithExtendedQuery).toHaveBeenCalledWith('before');
      expect(ev.detail.resolve).not.toHaveBeenCalled();

      extension.resolve();
      await extended;

      expect(ev.detail.resolve).toHaveBeenCalled();
    });

    it('should resolve the event without a view manager', async () => {
      const controller = new GalleryController(createLitElement());
      const ev = createExtendEvent();

      await controller.extend(ev, 'after');

      expect(ev.detail.resolve).toHaveBeenCalled();
    });
  });
});
