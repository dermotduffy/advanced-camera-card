import { isEqual } from 'lodash-es';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { Capabilities } from '../../src/camera-manager/capabilities.js';
import type { CameraManager } from '../../src/camera-manager/manager.js';
import type { CameraManagerCameraMetadata } from '../../src/camera-manager/types.js';
import type { CallManager } from '../../src/card-controller/call/manager.js';
import type { CallSession } from '../../src/card-controller/call/types.js';
import type { FoldersManager } from '../../src/card-controller/folders/manager.js';
import type { FolderQuery } from '../../src/card-controller/folders/types';
import type { FullscreenManager } from '../../src/card-controller/fullscreen/fullscreen-manager.js';
import type { MediaPlayerManager } from '../../src/card-controller/media-player-manager.js';
import type { MicrophoneManager } from '../../src/card-controller/microphone-manager.js';
import type { PIPManager } from '../../src/card-controller/pip-manager.js';
import type { ViewItemManager } from '../../src/card-controller/view/item-manager.js';
import type { ViewManager } from '../../src/card-controller/view/view-manager.js';
import {
  MenuButtonController,
  type MenuButtonControllerOptions,
} from '../../src/components-lib/menu-button-controller.js';
import type { AdvancedCameraCardView } from '../../src/config/schema/common/const.js';
import type { ViewDisplayMode } from '../../src/config/schema/common/display.js';
import type { MenuItem } from '../../src/config/schema/elements/custom/menu/types.js';
import type { AdvancedCameraCardConfig } from '../../src/config/schema/types.js';
import type { HomeAssistant } from '../../src/ha/types.js';
import { QuerySource } from '../../src/query-source';
import {
  PTZMovementType,
  type MediaPlayerController,
  type PlaybackControl,
} from '../../src/types.js';
import { createGeneralAction, createViewAction } from '../../src/utils/action.js';
import { ViewMedia, ViewMediaType } from '../../src/view/item.js';
import { QueryResults } from '../../src/view/query-results.js';
import { UnifiedQuery } from '../../src/view/unified-query.js';
import {
  getCameraIDsWithCapabilityForView,
  isViewSupported,
} from '../../src/view/view-support.js';
import type { View } from '../../src/view/view.js';
import {
  createCameraManager,
  createCapabilities,
  createStore,
} from '../camera-manager/test-utils';
import { createCameraConfig, createConfig } from '../config/test-utils';
import {
  createFolder,
  createHASS,
  createMediaCapabilities,
  createMediaLoadedInfo,
  createStateEntity,
} from '../test-utils.js';
import { createView, TestViewMedia } from '../view/test-utils';

vi.mock('../../src/view/view-support.js');
vi.mock('../../src/utils/media-player-controller.js');
vi.mock('../../src/card-controller/microphone-manager.js');

const calculateButtons = (
  controller: MenuButtonController,
  options?: MenuButtonControllerOptions & {
    hass?: HomeAssistant;
    config?: AdvancedCameraCardConfig;
    cameraManager?: CameraManager;
    foldersManager?: FoldersManager;
    view?: View | null;
    viewManager?: ViewManager;
  },
): MenuItem[] => {
  let cameraManager: CameraManager | null = options?.cameraManager ?? null;
  if (!cameraManager) {
    cameraManager = createCameraManager();
  }

  return controller.calculateButtons(
    options?.hass ?? createHASS(),
    options?.config ?? createConfig(),
    cameraManager,
    options?.foldersManager ?? mock<FoldersManager>(),
    {
      ...options,
      view:
        options?.view === undefined ? createView({ camera: 'camera-1' }) : options.view,
    },
  );
};

describe('MenuButtonController', () => {
  let controller: MenuButtonController;
  const dynamicButton: MenuItem = {
    type: 'custom:advanced-camera-card-menu-icon',
    icon: 'mdi:alpha-a-circle',
    title: 'Dynamic button',
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(isViewSupported).mockReturnValue(true);
    controller = new MenuButtonController();
  });

  describe('should have iris menu button', () => {
    it('should have an iris menu button with a hidden menu style', () => {
      const buttons = calculateButtons(controller);

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        icon: 'advanced-camera-card:iris',
        enabled: true,
        permanent: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Iris / Default View / Unhide menu',
        tap_action: createGeneralAction('menu_toggle'),
        hold_action: createViewAction('diagnostics'),
      });
    });

    it('should have an iris menu button without a hidden menu style', () => {
      const buttons = calculateButtons(controller, {
        config: createConfig({ menu: { style: 'overlay' } }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        icon: 'advanced-camera-card:iris',
        enabled: true,
        permanent: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Iris / Default View / Unhide menu',
        tap_action: createGeneralAction('default'),
        hold_action: createViewAction('diagnostics'),
      });
    });
  });

  describe('should have cameras menu', () => {
    it('should have cameras menu with multiple cameras', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          { cameraID: 'camera-1', capabilities: createCapabilities({ menu: true }) },
          { cameraID: 'camera-2', capabilities: createCapabilities({ menu: true }) },
          { cameraID: 'camera-3', capabilities: createCapabilities({ menu: false }) },
        ]),
      );
      vi.mocked(cameraManager).getCameraMetadata.mockReturnValue({
        title: 'title',
        icon: {
          icon: 'icon',
        },
      });
      const buttons = calculateButtons(controller, { cameraManager: cameraManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:video-switch',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        title: 'Cameras',
        items: [
          {
            enabled: true,
            icon: 'icon',
            entity: undefined,
            state_color: true,
            title: 'title',
            selected: true,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'camera_select',
              camera: 'camera-1',
            },
          },
          {
            enabled: true,
            icon: 'icon',
            entity: undefined,
            state_color: true,
            title: 'title',
            selected: false,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'camera_select',
              camera: 'camera-2',
            },
          },
        ],
      });
    });

    it('should not have cameras menu with <= 1 camera', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          { cameraID: 'camera-1', capabilities: createCapabilities({ menu: true }) },
          { cameraID: 'camera-3', capabilities: createCapabilities({ menu: false }) },
        ]),
      );
      vi.mocked(cameraManager).getCameraMetadata.mockReturnValue({
        title: 'title',
        icon: {
          icon: 'icon',
        },
      });
      const buttons = calculateButtons(controller, { cameraManager: cameraManager });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            title: 'Cameras',
          }),
        ]),
      );
    });
  });

  describe('should have substream button', () => {
    it('should not have a substream button with no view', () => {
      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(),
        view: null,
      });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({
          title: 'Substream(s)',
        }),
      );
    });

    it('should not have a substream button with no dependency', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ substream: true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, { cameraManager: cameraManager });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({
          title: 'Substream(s)',
        }),
      );
    });

    it('should have a substream button with a single dependency', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            config: createCameraConfig({ dependencies: { cameras: ['camera-2'] } }),
          },
          {
            cameraID: 'camera-2',
            capabilities: createCapabilities({ substream: true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, { cameraManager: cameraManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:video-input-component',
        style: {},
        title: 'Substream(s)',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'substream_on',
        },
      });
    });

    it('should have a substream button with a substream selected and a single dependency', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            config: createCameraConfig({ dependencies: { cameras: ['camera-2'] } }),
          },
          {
            cameraID: 'camera-2',
            capabilities: createCapabilities({ substream: true }),
          },
        ]),
      );
      const view = createView({
        camera: 'camera-1',
        context: {
          live: {
            overrides: new Map([['camera-1', 'camera-2']]),
          },
        },
      });
      const buttons = calculateButtons(controller, {
        cameraManager: cameraManager,
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:video-input-component',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        title: 'Substream(s)',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'substream_off',
        },
      });
    });

    describe('should list streams when configured', () => {
      const ACTIVE_STYLE = {
        color: 'var(--advanced-camera-card-menu-button-active-color)',
      };

      const getListButton = (options?: {
        stream?: string;
        icons?: Record<string, string>;
        button?: { icon?: string; type?: 'list' | 'toggle' };
        substreams?: string[];
      }): MenuItem | undefined => {
        const substreams = options?.substreams ?? ['camera-2'];
        const cameraManager = createCameraManager();
        vi.mocked(cameraManager.getStore).mockReturnValue(
          createStore([
            {
              // The camera need not be usable as a substream itself.
              cameraID: 'camera-1',
              capabilities: createCapabilities({ live: true, menu: true }),
              config: createCameraConfig({ dependencies: { cameras: substreams } }),
            },
            ...substreams.map((cameraID) => ({
              cameraID,
              capabilities: createCapabilities({ substream: true }),
            })),
          ]),
        );
        mock<CameraManager>(cameraManager).getCameraMetadata.mockImplementation(
          (cameraID: string): CameraManagerCameraMetadata => ({
            title: `title-${cameraID}`,
            icon: {
              icon: options?.icons?.[cameraID],
              entity: `entity-${cameraID}`,
              fallback: 'mdi:video',
            },
          }),
        );

        return calculateButtons(controller, {
          cameraManager,
          config: createConfig({
            menu: { buttons: { substreams: { type: 'list', ...options?.button } } },
          }),
          view: createView({
            camera: 'camera-1',
            ...(options?.stream && {
              context: {
                live: { overrides: new Map([['camera-1', options.stream]]) },
              },
            }),
          }),
        }).find((button) => button.title === 'Substream(s)');
      };

      const icons = { 'camera-1': 'mdi:one', 'camera-2': 'mdi:two' };

      it.each([
        { name: 'the camera itself', stream: undefined, selected: 'camera-1' },
        { name: 'the substream', stream: 'camera-2', selected: 'camera-2' },
      ])('with $name selected', ({ stream, selected }) => {
        expect(getListButton({ stream, icons })).toEqual({
          alignment: 'matching',
          state_color: true,
          permanent: false,
          icon: selected === 'camera-1' ? 'mdi:one' : 'mdi:two',
          title: 'Substream(s)',
          style: {},
          enabled: true,
          priority: 50,
          type: 'custom:advanced-camera-card-menu-submenu',
          items: [
            { cameraID: 'camera-1', icon: 'mdi:one' },
            { cameraID: 'camera-2', icon: 'mdi:two' },
          ].map(({ cameraID, icon }) => ({
            enabled: true,
            icon,
            entity: `entity-${cameraID}`,
            state_color: true,
            title: `title-${cameraID}`,
            selected: cameraID === selected,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: cameraID,
            },
          })),
        });
      });

      it('with the default icon when the current stream has none', () => {
        expect(getListButton()).toMatchObject({
          icon: 'mdi:video-input-component',
          style: {},
        });
        expect(getListButton({ stream: 'camera-2' })).toMatchObject({
          icon: 'mdi:video-input-component',
          style: ACTIVE_STYLE,
        });
      });

      it('with the icon configured for the button over that of the stream', () => {
        expect(
          getListButton({ stream: 'camera-2', icons, button: { icon: 'mdi:cow' } }),
        ).toMatchObject({ icon: 'mdi:cow', style: ACTIVE_STYLE });
      });

      it('with the icon of the current stream for multiple dependencies', () => {
        expect(
          getListButton({
            stream: 'camera-2',
            icons,
            substreams: ['camera-2', 'camera-3'],
          }),
        ).toMatchObject({ icon: 'mdi:two', style: {} });
      });

      it('with an unchanged icon for multiple dependencies when not configured', () => {
        expect(
          getListButton({
            stream: 'camera-2',
            icons,
            button: { type: 'toggle' },
            substreams: ['camera-2', 'camera-3'],
          }),
        ).toMatchObject({ icon: 'mdi:video-input-component', style: ACTIVE_STYLE });
      });
    });

    it('should not list streams without a dependency', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ substream: true }),
          },
        ]),
      );

      const buttons = calculateButtons(controller, {
        cameraManager,
        config: createConfig({ menu: { buttons: { substreams: { type: 'list' } } } }),
      });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({ title: 'Substream(s)' }),
      );
    });

    it('should have a substream button with a substream unselected and multiple dependencies', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            config: createCameraConfig({
              camera_entity: 'camera.1',
              dependencies: { cameras: ['camera-2', 'camera-3'] },
            }),
            capabilities: createCapabilities({ substream: true }),
          },
          {
            cameraID: 'camera-2',
            config: createCameraConfig({
              camera_entity: 'camera.2',
            }),
            capabilities: createCapabilities({ substream: true }),
          },
          {
            cameraID: 'camera-3',
            config: createCameraConfig({
              camera_entity: 'camera.3',
            }),
            capabilities: createCapabilities({ substream: true }),
          },
        ]),
      );

      // Return different metadata depending on the camera to test multiple code
      // paths.
      mock<CameraManager>(cameraManager).getCameraMetadata.mockImplementation(
        (cameraID: string): CameraManagerCameraMetadata | null => {
          return cameraID === 'camera-1'
            ? {
                title: 'title',
                icon: {
                  icon: 'icon',
                  entity: 'entity',
                },
              }
            : null;
        },
      );

      const buttons = calculateButtons(controller, { cameraManager: cameraManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:video-input-component',
        title: 'Substream(s)',
        style: {},
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        items: [
          {
            enabled: true,
            icon: 'icon',
            entity: 'entity',
            state_color: true,
            title: 'title',
            selected: true,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: 'camera-1',
            },
          },
          {
            enabled: true,
            icon: undefined,
            entity: undefined,
            state_color: true,
            title: undefined,
            selected: false,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: 'camera-2',
            },
          },
          {
            enabled: true,
            icon: undefined,
            entity: undefined,
            state_color: true,
            title: undefined,
            selected: false,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: 'camera-3',
            },
          },
        ],
      });
    });

    it('should have a substream button with a substream selected and multiple dependencies', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            config: createCameraConfig({
              camera_entity: 'camera.1',
              dependencies: { cameras: ['camera-2', 'camera-3'] },
            }),
            capabilities: createCapabilities({ substream: true }),
          },
          {
            cameraID: 'camera-2',
            config: createCameraConfig({
              camera_entity: 'camera.2',
            }),
            capabilities: createCapabilities({ substream: true }),
          },
          {
            cameraID: 'camera-3',
            config: createCameraConfig({
              camera_entity: 'camera.3',
            }),
            capabilities: createCapabilities({ substream: true }),
          },
        ]),
      );
      const view = createView({
        camera: 'camera-1',
        context: {
          live: {
            overrides: new Map([['camera-1', 'camera-2']]),
          },
        },
      });
      const buttons = calculateButtons(controller, {
        cameraManager: cameraManager,
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:video-input-component',
        title: 'Substream(s)',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        items: [
          {
            enabled: true,
            icon: undefined,
            entity: undefined,
            state_color: true,
            title: undefined,
            selected: false,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: 'camera-1',
            },
          },
          {
            enabled: true,
            icon: undefined,
            entity: undefined,
            state_color: true,
            title: undefined,
            // camera-2 is selected in this test scenario because of the view
            // override.
            selected: true,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: 'camera-2',
            },
          },
          {
            enabled: true,
            icon: undefined,
            entity: undefined,
            state_color: true,
            title: undefined,
            selected: false,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'substream_on',
              stream: 'camera-3',
            },
          },
        ],
      });
    });
  });

  describe('should have live menu button', () => {
    it('should have an emphasized live menu button when in live view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'live' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:cctv',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Live view',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'live' },
      });
    });

    it('should have a de-emphasized live menu button when not in live view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'clips' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:cctv',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Live view',
        style: {},
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'live' },
      });
    });

    it('should not have a live menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({
          title: 'Live view',
        }),
      );
    });
  });

  describe('should have clips menu button', () => {
    it('should have an emphasized clips menu button when in clips view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'clips' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:filmstrip',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Clips gallery',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'clips' },
        hold_action: { action: 'fire-dom-event', advanced_camera_card_action: 'clip' },
      });
    });

    it('should have a de-emphasized clips menu button when not in clips view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:filmstrip',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Clips gallery',
        style: {},
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'clips' },
        hold_action: { action: 'fire-dom-event', advanced_camera_card_action: 'clip' },
      });
    });

    it('should not have a clips menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Clips gallery' })]),
      );
    });
  });

  describe('should have snapshots menu button', () => {
    it('should have an emphasized snapshots menu button when in snapshots view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockImplementation((view) => view !== 'reviews');
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'snapshots' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:camera',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Snapshots gallery',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'snapshots',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'snapshot',
        },
      });
    });

    it('should have a de-emphasized snapshots menu button when not in snapshots view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:camera',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Snapshots gallery',
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'snapshots',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'snapshot',
        },
      });
    });

    it('should not have a snapshots menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: 'Snapshots gallery' }),
        ]),
      );
    });
  });

  describe('should have reviews menu button', () => {
    it('should have an emphasized reviews menu button when in reviews view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'reviews' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:play-box-edit-outline',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Reviews gallery',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'reviews',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'review',
        },
      });
    });

    it('should have a de-emphasized reviews menu button when not in reviews view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:play-box-edit-outline',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Reviews gallery',
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'reviews',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'review',
        },
      });
    });

    it('should not have a reviews menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Reviews gallery' })]),
      );
    });
  });

  describe('should have gallery menu button', () => {
    it('should have an emphasized gallery menu button when in gallery view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'gallery' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:play-box-multiple',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Gallery',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'gallery',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'media',
        },
      });
    });

    it('should have a de-emphasized gallery menu button when not in gallery view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:play-box-multiple',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Gallery',
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'gallery',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'media',
        },
      });
    });

    it('should not have a gallery menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Gallery' })]),
      );
    });
  });

  describe('should have recordings menu button', () => {
    it('should have an emphasized recordings menu button when in recordings view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'recordings' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:album',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Recordings gallery',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'recordings',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'recording',
        },
      });
    });

    it('should have a de-emphasized recordings menu button when not in recordings view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:album',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Recordings gallery',
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'recordings',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'recording',
        },
      });
    });

    it('should not have a recordings menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: 'Recordings gallery' }),
        ]),
      );
    });
  });

  describe('should have image menu button', () => {
    it('should have an emphasized image menu button when in image view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);

      const buttons = calculateButtons(controller, {
        view: createView({ view: 'image' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:image',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Static image',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'image' },
      });
    });

    it('should have a de-emphasized image menu button when not in image view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);

      const buttons = calculateButtons(controller, {
        view: createView({ view: 'live' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:image',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Static image',
        style: {},
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'image' },
      });
    });

    it('should not have an image menu button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        viewManager: viewManager,
      });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({
          title: 'Static image',
        }),
      );
    });
  });

  describe('should have timeline button', () => {
    it('should have an emphasized timeline button when in timeline view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'timeline' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:chart-gantt',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Timeline view',
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'timeline',
        },
      });
    });

    it('should have a de-emphasized timeline button when not in timeline view', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'live' }),
        viewManager: viewManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:chart-gantt',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Timeline view',
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'timeline',
        },
      });
    });

    it('should not have a timeline button when the view is not supported', () => {
      const viewManager = mock<ViewManager>();
      vi.mocked(isViewSupported).mockReturnValue(false);
      const buttons = calculateButtons(controller, {
        view: createView({ view: 'live' }),
        viewManager: viewManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Timeline view' })]),
      );
    });
  });

  describe('should have download button', () => {
    it('should have a download button when media is available', () => {
      vi.stubGlobal('navigator', { userAgent: 'foo' });

      const viewItemManager = mock<ViewItemManager>();
      viewItemManager.getCapabilities.mockReturnValue(
        createMediaCapabilities({ canDownload: true }),
      );
      const view = createView({
        view: 'media',
        queryResults: new QueryResults({
          results: [
            new ViewMedia(ViewMediaType.Clip, {
              cameraID: 'camera-1',
            }),
          ],
          selectedIndex: 0,
        }),
      });
      const buttons = calculateButtons(controller, {
        viewItemManager: viewItemManager,
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:download',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Download',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'download',
        },
      });
    });

    it('should have a download button when a folder item is selected', () => {
      vi.stubGlobal('navigator', { userAgent: 'foo' });

      const viewItemManager = mock<ViewItemManager>();
      viewItemManager.getCapabilities.mockReturnValue(
        createMediaCapabilities({ canDownload: true }),
      );
      const view = createView({
        view: 'folder',
        queryResults: new QueryResults({
          results: [new ViewMedia(ViewMediaType.Clip, { folder: createFolder() })],
          selectedIndex: 0,
        }),
      });
      const buttons = calculateButtons(controller, {
        viewItemManager: viewItemManager,
        view: view,
      });

      expect(buttons).toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Download' })]),
      );
    });

    it('should not have a download button when being casted', () => {
      vi.stubGlobal('navigator', {
        userAgent:
          'Mozilla/5.0 (Fuchsia) AppleWebKit/537.36 (KHTML, like Gecko) ' +
          'Chrome/114.0.0.0 Safari/537.36 CrKey/1.56.500000',
      });

      const viewItemManager = mock<ViewItemManager>();
      viewItemManager.getCapabilities.mockReturnValue(
        createMediaCapabilities({ canDownload: true }),
      );
      const view = createView({
        queryResults: new QueryResults({
          results: [new ViewMedia(ViewMediaType.Clip, { cameraID: 'camera-1' })],
          selectedIndex: 0,
        }),
      });
      const buttons = calculateButtons(controller, {
        viewItemManager: viewItemManager,
        view: view,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Download' })]),
      );
    });

    it('should not have a download button in a non-media view', () => {
      const viewItemManager = mock<ViewItemManager>();
      viewItemManager.getCapabilities.mockReturnValue(
        createMediaCapabilities({ canDownload: true }),
      );
      const view = createView({
        view: 'live',
        queryResults: new QueryResults({
          results: [new ViewMedia(ViewMediaType.Clip, { cameraID: 'camera-1' })],
          selectedIndex: 0,
        }),
      });
      const buttons = calculateButtons(controller, {
        viewItemManager: viewItemManager,
        view: view,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Download' })]),
      );
    });
  });

  it('should have camera UI button', () => {
    const buttons = calculateButtons(controller, {
      showCameraUIButton: true,
    });

    expect(buttons).toContainEqual({
      alignment: 'matching',
      state_color: true,
      permanent: false,
      icon: 'mdi:web',
      enabled: true,
      priority: 50,
      type: 'custom:advanced-camera-card-menu-icon',
      title: 'Camera user interface',
      tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'camera_ui' },
    });
  });

  describe('should have call button', () => {
    it('should not have a call button with no view', () => {
      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(),
        view: null,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: 'Start 2-way audio call' }),
        ]),
      );
    });

    it('should not have a call button with a non-live view', () => {
      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        view: createView({ camera: 'camera-1', view: 'clips' }),
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: 'Start 2-way audio call' }),
        ]),
      );
    });

    it('should not have a call button when no camera supports 2-way audio', () => {
      const cameraManager = createCameraManager(
        createStore([{ cameraID: 'camera-1', capabilities: createCapabilities() }]),
      );
      const buttons = calculateButtons(controller, { cameraManager });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: 'Start 2-way audio call' }),
        ]),
      );
    });

    it('should have a call button with a single 2-way-audio target', () => {
      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, { cameraManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:phone',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Start 2-way audio call',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'call_start',
        },
      });
    });

    it('should have a call submenu with multiple 2-way-audio targets', () => {
      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
            config: createCameraConfig({ dependencies: { cameras: ['camera-2'] } }),
          },
          {
            cameraID: 'camera-2',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, { cameraManager });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:phone',
          title: 'Start 2-way audio call',
          type: 'custom:advanced-camera-card-menu-submenu',
          items: [
            expect.objectContaining({
              tap_action: {
                action: 'fire-dom-event',
                advanced_camera_card_action: 'call_start',
                camera: 'camera-1',
              },
            }),
            expect.objectContaining({
              tap_action: {
                action: 'fire-dom-event',
                advanced_camera_card_action: 'call_start',
                camera: 'camera-1',
                stream: 'camera-2',
              },
            }),
          ],
        }),
      );
    });

    it('should have a call end button when an answered call is active', () => {
      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const callManager = mock<CallManager>();
      vi.mocked(callManager.getCall).mockReturnValue({
        cameraID: 'camera-1',
        inbound: false,
        answered: true,
        previousView: createView({ camera: 'camera-1' }),
      });
      const buttons = calculateButtons(controller, {
        cameraManager,
        callManager,
        view: createView({ camera: 'camera-1' }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:phone-hangup',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'End 2-way audio call',
        style: {
          animation: 'pulse 3s infinite',
          color: 'var(--advanced-camera-card-menu-button-critical-color)',
        },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'call_end',
        },
      });
    });

    it('should have a call answer button when an inbound call is ringing', () => {
      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const callManager = mock<CallManager>();
      vi.mocked(callManager.getCall).mockReturnValue({
        cameraID: 'camera-1',
        inbound: true,
        answered: false,
        previousView: createView({ camera: 'camera-1' }),
      });

      const buttons = calculateButtons(controller, {
        cameraManager,
        callManager,
        view: createView({ camera: 'camera-1' }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:phone-ring',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Answer call',
        style: {
          animation: 'pulse 3s infinite',
          color: 'var(--advanced-camera-card-menu-button-positive-color)',
        },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'call_answer',
        },
        hold_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'call_end',
        },
      });
    });

    it('should keep a configured in-progress ring on the call button', () => {
      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );

      const buttons = calculateButtons(controller, {
        cameraManager,
        config: createConfig({ menu: { buttons: { call: { in_progress: true } } } }),
      });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          title: 'Start 2-way audio call',
          in_progress: true,
        }),
      );
    });

    describe('while a call connects', () => {
      const createConnectingCallManager = (
        call: CallSession | null = null,
      ): CallManager => {
        const callManager = mock<CallManager>();
        vi.mocked(callManager.isConnecting).mockReturnValue(true);
        vi.mocked(callManager.getCall).mockReturnValue(call);
        return callManager;
      };

      it('should show a single call button in progress', () => {
        const cameraManager = createCameraManager(
          createStore([
            {
              cameraID: 'camera-1',
              capabilities: createCapabilities({ '2-way-audio': true }),
            },
          ]),
        );

        const buttons = calculateButtons(controller, {
          cameraManager,
          callManager: createConnectingCallManager(),
          view: createView({ camera: 'camera-1' }),
        });

        expect(buttons).toContainEqual(
          expect.objectContaining({
            title: 'Start 2-way audio call',
            in_progress: true,
          }),
        );
      });

      it('should show a call submenu in progress', () => {
        const cameraManager = createCameraManager(
          createStore([
            {
              cameraID: 'camera-1',
              capabilities: createCapabilities({ '2-way-audio': true }),
              config: createCameraConfig({ dependencies: { cameras: ['camera-2'] } }),
            },
            {
              cameraID: 'camera-2',
              capabilities: createCapabilities({ '2-way-audio': true }),
            },
          ]),
        );

        const buttons = calculateButtons(controller, {
          cameraManager,
          callManager: createConnectingCallManager(),
          view: createView({ camera: 'camera-1' }),
        });

        expect(buttons).toContainEqual(
          expect.objectContaining({
            type: 'custom:advanced-camera-card-menu-submenu',
            in_progress: true,
          }),
        );
      });

      it('should show the answer button in progress', () => {
        const cameraManager = createCameraManager(
          createStore([
            {
              cameraID: 'camera-1',
              capabilities: createCapabilities({ '2-way-audio': true }),
            },
          ]),
        );

        const buttons = calculateButtons(controller, {
          cameraManager,
          callManager: createConnectingCallManager({
            cameraID: 'camera-1',
            inbound: true,
            answered: false,
            previousView: createView({ camera: 'camera-1' }),
          }),
          view: createView({ camera: 'camera-1' }),
        });

        expect(buttons).toContainEqual(
          expect.objectContaining({ title: 'Answer call', in_progress: true }),
        );
      });
    });
  });

  describe('should have microphone button', () => {
    it('should have a microphone button when the camera has 2-way-audio capability', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(false);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:microphone',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Microphone',
        style: {
          animation: 'pulse 3s infinite',
          color: 'var(--advanced-camera-card-menu-button-critical-color)',
        },
        start_tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'microphone_unmute',
        },
        end_tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'microphone_mute',
        },
      });
    });

    it('should not have a microphone button when the camera does not have 2-way-audio capability', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(false);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([{ cameraID: 'camera-1', capabilities: createCapabilities() }]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Microphone' })]),
      );
    });

    it('should not have a microphone button without an active call', () => {
      const microphoneManager = mock<MicrophoneManager>();
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(false);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(false);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager,
        callManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ title: 'Microphone' })]),
      );
    });

    it('should have a microphone button with a forbidden microphone', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:microphone-message-off',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Microphone',
        style: {},
      });
    });

    it('should have a microphone button with a muted microphone', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(true);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:microphone-off',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Microphone',
        style: {},
        start_tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'microphone_unmute',
        },
        end_tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'microphone_mute',
        },
      });
    });

    it('should have a microphone button with an unsupported microphone', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(true);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(false);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:microphone-message-off',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Microphone',
        style: {},
      });
    });

    it('should have a microphone button with a muted toggle type microphone', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(true);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
        config: createConfig({
          menu: { buttons: { microphone: { type: 'toggle' } } },
        }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:microphone-off',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Microphone',
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'microphone_unmute',
        },
      });
    });

    it('should have a microphone button with an unmuted toggle type microphone', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(false);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );
      const buttons = calculateButtons(controller, {
        cameraManager,
        microphoneManager: microphoneManager,
        callManager,
        config: createConfig({
          menu: { buttons: { microphone: { type: 'toggle' } } },
        }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:microphone',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Microphone',
        style: {
          animation: 'pulse 3s infinite',
          color: 'var(--advanced-camera-card-menu-button-critical-color)',
        },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'microphone_mute',
        },
      });
    });
  });

  describe('should have fullscreen button', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('should have a de-emphasized fullscreen button when not in fullscreen mode', () => {
      // Need to write a readonly property.
      vi.stubGlobal('navigator', { userAgent: 'foo' });

      const fullscreenManager = mock<FullscreenManager>();
      vi.mocked(fullscreenManager.isInFullscreen).mockReturnValue(false);
      vi.mocked(fullscreenManager.isSupported).mockReturnValue(true);

      const buttons = calculateButtons(controller, { fullscreenManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:fullscreen',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Fullscreen',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'fullscreen',
        },
        style: {},
      });
    });

    it('should have an emphasized fullscreen button when in fullscreen mode', () => {
      vi.stubGlobal('navigator', { userAgent: 'foo' });
      const fullscreenManager = mock<FullscreenManager>();
      vi.mocked(fullscreenManager.isInFullscreen).mockReturnValue(true);
      vi.mocked(fullscreenManager.isSupported).mockReturnValue(true);

      const buttons = calculateButtons(controller, { fullscreenManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:fullscreen-exit',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Fullscreen',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'fullscreen',
        },
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    it('should not have a fullscreen button when not supported', () => {
      // Need to write a readonly property.
      vi.stubGlobal('navigator', { userAgent: 'foo' });
      const fullscreenManager = mock<FullscreenManager>();
      vi.mocked(fullscreenManager.isSupported).mockReturnValue(false);

      const buttons = calculateButtons(controller, { fullscreenManager });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({ title: 'Fullscreen' }),
      );
    });
  });

  describe('should have PIP button', () => {
    it('should have a de-emphasized PIP button when not in PIP mode', () => {
      const pipManager = mock<PIPManager>();
      vi.mocked(pipManager.isInPIP).mockReturnValue(false);
      vi.mocked(pipManager.isAvailable).mockReturnValue(true);

      const buttons = calculateButtons(controller, { pipManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:picture-in-picture-bottom-right',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Picture in Picture',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'pip',
        },
        style: {},
      });
    });

    it('should have an emphasized PIP button when in PIP mode', () => {
      const pipManager = mock<PIPManager>();
      vi.mocked(pipManager.isInPIP).mockReturnValue(true);
      vi.mocked(pipManager.isAvailable).mockReturnValue(true);

      const buttons = calculateButtons(controller, { pipManager });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:picture-in-picture-bottom-right-outline',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Picture in Picture',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'pip',
        },
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    it('should not have a PIP button when not supported', () => {
      const pipManager = mock<PIPManager>();
      vi.mocked(pipManager.isAvailable).mockReturnValue(false);

      const buttons = calculateButtons(controller, { pipManager });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({ title: 'Picture in Picture' }),
      );
    });

    it('should not have a PIP button when no PIP manager is provided', () => {
      const buttons = calculateButtons(controller, {});

      expect(buttons).not.toContainEqual(
        expect.objectContaining({ title: 'Picture in Picture' }),
      );
    });
  });

  describe('should have expand button', () => {
    it('should have a de-emphasized expand button when not expanded', () => {
      const buttons = calculateButtons(controller, { inExpandedMode: false });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:arrow-expand-all',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Expand',
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'expand' },
        style: {},
      });
    });

    it('should have an emphasized expand button when expanded', () => {
      const buttons = calculateButtons(controller, { inExpandedMode: true });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:arrow-collapse-all',
        enabled: false,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Expand',
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'expand' },
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });
  });

  describe('should have media players button', () => {
    it('should have a media players button with media players', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            config: createCameraConfig({
              camera_entity: 'camera.1',
            }),
          },
        ]),
      );

      const mediaPlayerController = mock<MediaPlayerManager>();
      mediaPlayerController.hasMediaPlayers.mockReturnValue(true);
      mediaPlayerController.getMediaPlayers.mockReturnValue(['media_player.tv']);

      const buttons = calculateButtons(controller, {
        cameraManager: cameraManager,
        mediaPlayerController: mediaPlayerController,
        hass: createHASS({
          'media_player.tv': createStateEntity({
            entity_id: 'media_player.tv',
            attributes: { friendly_name: 'TV' },
          }),
        }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:cast',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        title: 'Send to media player',
        items: [
          {
            enabled: true,
            selected: false,
            entity: 'media_player.tv',
            state_color: false,
            title: 'TV',
            disabled: false,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'media_player',
              media_player: 'media_player.tv',
              media_player_action: 'play',
            },
            hold_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'media_player',
              media_player: 'media_player.tv',
              media_player_action: 'stop',
            },
          },
        ],
      });
    });

    it('should have a disabled media player item when the entity is not found', () => {
      const cameraManager = createCameraManager();
      vi.mocked(cameraManager.getStore).mockReturnValue(
        createStore([
          {
            cameraID: 'camera-1',
            config: createCameraConfig({
              camera_entity: 'camera.1',
            }),
          },
        ]),
      );
      const mediaPlayerController = mock<MediaPlayerManager>();
      mediaPlayerController.hasMediaPlayers.mockReturnValue(true);
      mediaPlayerController.getMediaPlayers.mockReturnValue(['not_a_real_player']);

      const buttons = calculateButtons(controller, {
        cameraManager: cameraManager,
        mediaPlayerController: mediaPlayerController,
        hass: createHASS(),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:cast',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        title: 'Send to media player',
        items: [
          {
            enabled: true,
            selected: false,
            entity: 'not_a_real_player',
            state_color: false,
            title: 'not_a_real_player',
            disabled: true,
          },
        ],
      });
    });
  });

  it('should have pause button', () => {
    const playback = mock<PlaybackControl>();
    playback.isPaused.mockReturnValue(false);
    const mediaPlayerController = mock<MediaPlayerController>({ playback });
    const buttons = calculateButtons(controller, {
      currentMediaLoadedInfo: createMediaLoadedInfo({
        capabilities: {
          supportsPause: true,
        },
        mediaPlayerController,
      }),
    });

    expect(buttons).toContainEqual({
      alignment: 'matching',
      state_color: true,
      permanent: false,
      icon: 'mdi:pause',
      enabled: false,
      priority: 50,
      type: 'custom:advanced-camera-card-menu-icon',
      title: 'Play / Pause',
      tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'pause' },
    });
  });

  it('should have play button', () => {
    const playback = mock<PlaybackControl>();
    playback.isPaused.mockReturnValue(true);
    const mediaPlayerController = mock<MediaPlayerController>({ playback });
    const buttons = calculateButtons(controller, {
      currentMediaLoadedInfo: createMediaLoadedInfo({
        capabilities: {
          supportsPause: true,
        },
        mediaPlayerController,
      }),
    });

    expect(buttons).toContainEqual({
      alignment: 'matching',
      state_color: true,
      permanent: false,
      icon: 'mdi:play',
      enabled: false,
      priority: 50,
      type: 'custom:advanced-camera-card-menu-icon',
      title: 'Play / Pause',
      tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'play' },
    });
  });

  it('should have mute button', () => {
    const mediaPlayerController = mock<MediaPlayerController>();
    const buttons = calculateButtons(controller, {
      currentMediaLoadedInfo: createMediaLoadedInfo({
        capabilities: {
          hasAudio: true,
        },
        mediaPlayerController,
      }),
    });

    expect(buttons).toContainEqual({
      alignment: 'matching',
      state_color: true,
      permanent: false,
      icon: 'mdi:volume-high',
      enabled: false,
      priority: 50,
      type: 'custom:advanced-camera-card-menu-icon',
      title: 'Mute / Unmute',
      tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'mute' },
    });
  });

  it('should have unmute button', () => {
    const mediaPlayerController = mock<MediaPlayerController>();
    mediaPlayerController.isMuted.mockReturnValue(true);
    const buttons = calculateButtons(controller, {
      currentMediaLoadedInfo: createMediaLoadedInfo({
        capabilities: {
          hasAudio: true,
        },
        mediaPlayerController,
      }),
    });

    expect(buttons).toContainEqual({
      alignment: 'matching',
      state_color: true,
      permanent: false,
      icon: 'mdi:volume-off',
      enabled: false,
      priority: 50,
      type: 'custom:advanced-camera-card-menu-icon',
      title: 'Mute / Unmute',
      tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'unmute' },
    });
  });

  it('should not have mute button without audio', () => {
    const mediaPlayerController = mock<MediaPlayerController>();
    const buttons = calculateButtons(controller, {
      currentMediaLoadedInfo: createMediaLoadedInfo({
        capabilities: {
          hasAudio: false,
        },
        mediaPlayerController,
      }),
    });

    expect(buttons).not.toContainEqual(
      expect.objectContaining({
        title: 'Mute / Unmute',
      }),
    );
  });

  it('should have screenshot button', () => {
    const buttons = calculateButtons(controller, {
      currentMediaLoadedInfo: createMediaLoadedInfo({
        mediaPlayerController: mock<MediaPlayerController>(),
      }),
    });

    expect(buttons).toContainEqual({
      alignment: 'matching',
      state_color: true,
      permanent: false,
      icon: 'mdi:monitor-screenshot',
      enabled: false,
      priority: 50,
      type: 'custom:advanced-camera-card-menu-icon',
      title: 'Screenshot',
      tap_action: {
        action: 'fire-dom-event',
        advanced_camera_card_action: 'screenshot',
      },
    });
  });

  describe('should have grid button', () => {
    it.each([['single' as const], ['grid' as const]])(
      'should have a grid button when the display mode is %s',
      (displayMode: ViewDisplayMode) => {
        const view = createView({
          camera: 'camera-1',
          view: 'live',
          displayMode: displayMode,
        });
        const cameraManager = createCameraManager();
        vi.mocked(cameraManager.getStore).mockReturnValue(
          createStore([
            { cameraID: 'camera-1', capabilities: createCapabilities({ live: true }) },
            { cameraID: 'camera-2', capabilities: createCapabilities({ live: true }) },
          ]),
        );

        vi.mocked(getCameraIDsWithCapabilityForView).mockReturnValue(
          new Set(['camera-1', 'camera-2']),
        );

        expect(
          calculateButtons(controller, { cameraManager: cameraManager, view: view }),
        ).toContainEqual({
          alignment: 'matching',
          state_color: true,
          permanent: false,
          icon: displayMode === 'single' ? 'mdi:grid' : 'mdi:grid-off',
          enabled: true,
          priority: 50,
          type: 'custom:advanced-camera-card-menu-icon',
          title:
            displayMode === 'grid'
              ? 'Show single media viewer'
              : 'Show media viewer for each camera in a grid',
          style:
            displayMode === 'grid'
              ? { color: 'var(--advanced-camera-card-menu-button-active-color)' }
              : {},
          tap_action: {
            action: 'fire-dom-event',
            advanced_camera_card_action: 'display_mode_select',
            display_mode: displayMode === 'single' ? 'grid' : 'single',
          },
        });
      },
    );
  });

  describe('should have show ptz button', () => {
    it('should not show when not in live view', () => {
      const store = createStore([
        {
          cameraID: 'camera-1',
          capabilities: new Capabilities({ ptz: { left: [PTZMovementType.Relative] } }),
        },
      ]);

      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(store),
        view: createView({ view: 'clips' }),
      });

      expect(buttons).not.toContainEqual(
        expect.objectContaining({
          title: 'Show PTZ controls',
        }),
      );
    });

    it('should show when in live view', () => {
      const store = createStore([
        {
          cameraID: 'camera-1',
          capabilities: new Capabilities({ ptz: { left: [PTZMovementType.Relative] } }),
        },
      ]);

      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(store),
        view: createView({ view: 'live' }),
      });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          title: 'Show PTZ controls',
        }),
      );
    });

    it('should show when the context has PTZ enabled', () => {
      const store = createStore([
        {
          cameraID: 'camera-1',
          capabilities: new Capabilities({ ptz: { left: [PTZMovementType.Relative] } }),
        },
      ]);

      const view = createView({
        camera: 'camera-1',
        context: { ptzControls: { enabled: true } },
      });
      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(store),
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        enabled: false,
        icon: 'mdi:pan',
        priority: 50,
        style: {
          color: 'var(--advanced-camera-card-menu-button-active-color)',
        },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'ptz_controls',
          enabled: false,
        },
        title: 'Show PTZ controls',
        type: 'custom:advanced-camera-card-menu-icon',
      });
    });

    it('should show when the context has PTZ disabled', () => {
      const store = createStore([
        {
          cameraID: 'camera-1',
          capabilities: new Capabilities({ ptz: { left: [PTZMovementType.Relative] } }),
        },
      ]);

      const view = createView({
        camera: 'camera-1',
        context: { ptzControls: { enabled: false } },
      });
      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(store),
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        enabled: false,
        icon: 'mdi:pan',
        priority: 50,
        style: {},
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'ptz_controls',
          enabled: true,
        },
        title: 'Show PTZ controls',
        type: 'custom:advanced-camera-card-menu-icon',
      });
    });

    it('should detect current status without context in auto mode', () => {
      const store = createStore([
        {
          cameraID: 'camera-1',
          capabilities: new Capabilities({ ptz: { left: [PTZMovementType.Relative] } }),
        },
      ]);

      const view = createView({
        camera: 'camera-1',
      });
      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(store),
        config: createConfig({ live: { controls: { ptz: { mode: 'auto' } } } }),
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        enabled: false,
        icon: 'mdi:pan',
        priority: 50,
        style: {
          color: 'var(--advanced-camera-card-menu-button-active-color)',
        },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'ptz_controls',
          enabled: false,
        },
        title: 'Show PTZ controls',
        type: 'custom:advanced-camera-card-menu-icon',
      });
    });

    it('should show when a substream is PTZ enabled', () => {
      const store = createStore([
        {
          cameraID: 'camera-1',
          config: createCameraConfig({ dependencies: { cameras: ['camera-2'] } }),
        },
        {
          cameraID: 'camera-2',
          capabilities: new Capabilities({ ptz: { left: [PTZMovementType.Relative] } }),
        },
      ]);
      const view = createView({
        camera: 'camera-1',
        context: {
          live: {
            overrides: new Map([['camera-1', 'camera-2']]),
          },
        },
      });
      const buttons = calculateButtons(controller, {
        cameraManager: createCameraManager(store),
        view: view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        enabled: false,
        icon: 'mdi:pan',
        priority: 50,
        style: {
          color: 'var(--advanced-camera-card-menu-button-active-color)',
        },
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'ptz_controls',
          enabled: false,
        },
        title: 'Show PTZ controls',
        type: 'custom:advanced-camera-card-menu-icon',
      });
    });
  });

  describe('should have ptz home button', () => {
    it.each([
      ['live' as const, true, false],
      ['live' as const, undefined, false],
      ['live' as const, false, true],
      ['media' as const, true, false],
      ['media' as const, undefined, false],
      ['media' as const, false, true],
    ])(
      'should have a ptz home button in the %s view when the zoom isDefault is %s',
      (
        viewName: AdvancedCameraCardView,
        isDefault: boolean | undefined,
        expectedResult: boolean,
      ) => {
        const cameraManager = createCameraManager();
        vi.mocked(cameraManager.getStore).mockReturnValue(
          createStore([{ cameraID: 'camera-1' }]),
        );

        const targetID = viewName === 'live' ? 'camera-1' : 'media-1';
        const view = createView({
          view: viewName,
          camera: 'camera-1',
          queryResults: new QueryResults({
            results: [new TestViewMedia({ id: 'media-1' })],
            selectedIndex: 0,
          }),
          ...(isDefault !== undefined && {
            context: {
              zoom: {
                [targetID]: {
                  observed: {
                    isDefault: isDefault,
                    unzoomed: false,
                    zoom: 1,
                    pan: {
                      x: 50,
                      y: 50,
                    },
                  },
                },
              },
            },
          }),
        });
        const buttons = calculateButtons(controller, {
          cameraManager: cameraManager,
          view: view,
        });

        if (expectedResult) {
          expect(buttons).toContainEqual({
            alignment: 'matching',
            state_color: true,
            permanent: false,
            enabled: false,
            icon: 'mdi:home',
            priority: 50,
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'ptz_multi',
              target_id: targetID,
            },
            title: 'PTZ Home',
            type: 'custom:advanced-camera-card-menu-icon',
          });
        } else {
          expect(buttons).not.toContainEqual(
            expect.objectContaining({ title: 'PTZ Home' }),
          );
        }
      },
    );
  });

  describe('should have folders button', () => {
    it('should have no folders button without folders', () => {
      const foldersManager = mock<FoldersManager>();
      foldersManager.hasFolders.mockReturnValue(true);
      foldersManager.getFolders.mockReturnValue(new Map().entries());

      const buttons = calculateButtons(controller, {
        foldersManager,
      });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            icon: 'mdi:folder',
          }),
        ]),
      );
    });

    it('should have a folders button for a single folder outside the folder view', () => {
      const foldersManager = mock<FoldersManager>();
      foldersManager.hasFolders.mockReturnValue(true);
      foldersManager.getFolders.mockReturnValue(
        new Map([['folder-0', createFolder({ id: 'folder-0' })]]).entries(),
      );

      const buttons = calculateButtons(controller, {
        foldersManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:folder',
        enabled: true,
        priority: 50,
        style: {},
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Folders',
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'folders' },
        hold_action: { action: 'fire-dom-event', advanced_camera_card_action: 'folder' },
      });
    });

    it('should have a folders button for a single folder inside the folder view', () => {
      const folder = createFolder({ id: 'folder-0' });
      const foldersManager = mock<FoldersManager>();
      foldersManager.hasFolders.mockReturnValue(true);
      foldersManager.getFolders.mockReturnValue(
        new Map([['folder-0', folder]]).entries(),
      );

      const folderNode: FolderQuery = {
        source: QuerySource.Folder,
        folder: folder,
        path: [{}],
      };
      const buttons = calculateButtons(controller, {
        foldersManager,
        view: createView({
          view: 'folder',
          query: new UnifiedQuery().addNode(folderNode),
        }),
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:folder',
        enabled: true,
        priority: 50,
        style: {
          color: 'var(--advanced-camera-card-menu-button-active-color)',
        },
        type: 'custom:advanced-camera-card-menu-icon',
        title: 'Folders',
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'folders' },
        hold_action: { action: 'fire-dom-event', advanced_camera_card_action: 'folder' },
      });
    });

    it('should have a folders submenu for multiple folder with a selected folder', () => {
      const foldersManager = mock<FoldersManager>();
      const selectedFolder = createFolder({ id: 'folder-selected' });
      const folders = new Map([
        ['folder-0', createFolder({ id: 'folder-0' })],
        ['folder-selected', selectedFolder],
      ]);
      foldersManager.hasFolders.mockReturnValue(true);
      foldersManager.getFolders.mockReturnValue(folders.entries());

      const selectedFolderNode: FolderQuery = {
        source: QuerySource.Folder,
        folder: selectedFolder,
        path: [{}],
      };
      const view = createView({
        view: 'folder',
        query: new UnifiedQuery().addNode(selectedFolderNode),
      });

      const buttons = calculateButtons(controller, {
        foldersManager,
        view,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:folder-multiple',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        title: 'Folders',
        style: {
          color: 'var(--advanced-camera-card-menu-button-active-color)',
        },
        items: [
          {
            enabled: true,
            hold_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folder',
              folder: 'folder-0',
            },
            icon: 'mdi:folder',
            selected: false,
            style: {},
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folders',
              folder: 'folder-0',
            },
            title: 'folder-0',
          },
          {
            enabled: true,
            hold_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folder',
              folder: 'folder-selected',
            },
            icon: 'mdi:folder',
            selected: true,
            style: {
              color: 'var(--advanced-camera-card-menu-button-active-color)',
            },
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folders',
              folder: 'folder-selected',
            },
            title: 'folder-selected',
          },
        ],
      });
    });

    it('should have a folders submenu for multiple folder without a selected folder', () => {
      const foldersManager = mock<FoldersManager>();
      const folders = new Map([
        ['folder-0', createFolder({ id: 'folder-0' })],
        ['folder-1', createFolder({ id: 'folder-1' })],
      ]);
      foldersManager.hasFolders.mockReturnValue(true);
      foldersManager.getFolders.mockReturnValue(folders.entries());

      const buttons = calculateButtons(controller, {
        foldersManager,
      });

      expect(buttons).toContainEqual({
        alignment: 'matching',
        state_color: true,
        permanent: false,
        icon: 'mdi:folder-multiple',
        enabled: true,
        priority: 50,
        type: 'custom:advanced-camera-card-menu-submenu',
        title: 'Folders',
        style: {},
        items: [
          {
            enabled: true,
            icon: 'mdi:folder',
            hold_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folder',
              folder: 'folder-0',
            },
            selected: false,
            style: {},
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folders',
              folder: 'folder-0',
            },
            title: 'folder-0',
          },
          {
            enabled: true,
            hold_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folder',
              folder: 'folder-1',
            },
            icon: 'mdi:folder',
            selected: false,
            style: {},
            tap_action: {
              action: 'fire-dom-event',
              advanced_camera_card_action: 'folders',
              folder: 'folder-1',
            },
            title: 'folder-1',
          },
        ],
      });
    });
  });

  describe('should handle dynamic buttons', () => {
    it('should add and remove a dynamic button', () => {
      const button: MenuItem = {
        ...dynamicButton,
        style: {},
      };
      controller.addDynamicMenuButton(button);

      expect(
        calculateButtons(controller).filter((menuButton) => isEqual(button, menuButton))
          .length,
      ).toBe(1);

      // Adding it again will have no effect.
      controller.addDynamicMenuButton(button);
      expect(
        calculateButtons(controller).filter((menuButton) => isEqual(button, menuButton))
          .length,
      ).toBe(1);

      controller.removeDynamicMenuButton(button);
      expect(calculateButtons(controller)).not.toContainEqual(button);
    });

    it('should handle a dynamic button with a stock HA action', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: { action: 'navigate', navigation_path: 'foo' },
      };
      controller.addDynamicMenuButton(button);

      expect(calculateButtons(controller)).toContainEqual({
        ...button,
        style: {},
      });
    });

    it('should handle a dynamic button with a non-advanced-camera-card fire-dom-event action', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: { action: 'fire-dom-event' },
      };
      controller.addDynamicMenuButton(button);
      controller.addDynamicMenuButton(dynamicButton);

      expect(calculateButtons(controller)).toContainEqual({
        ...button,
        style: {},
      });
    });

    it('should handle a dynamic button with an advanced camera card view action', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'clips' },
      };
      const view = createView({ view: 'clips' });
      controller.addDynamicMenuButton(button);

      expect(calculateButtons(controller, { view: view })).toContainEqual({
        ...button,
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    it('should handle a dynamic button with an advanced camera card default action', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'default' },
      };
      const cameraManager = createCameraManager(createStore([{ cameraID: 'camera-1' }]));
      controller.addDynamicMenuButton(button);

      expect(calculateButtons(controller, { cameraManager })).toContainEqual({
        ...button,
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    it('should handle a dynamic button with a fullscreen action', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'fullscreen',
        },
      };
      controller.addDynamicMenuButton(button);
      const fullscreenManager = mock<FullscreenManager>();
      vi.mocked(fullscreenManager.isInFullscreen).mockReturnValue(true);
      vi.mocked(fullscreenManager.isSupported).mockReturnValue(true);

      expect(calculateButtons(controller, { fullscreenManager })).toContainEqual({
        ...button,
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    it('should handle a dynamic button with a camera_select action', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'camera_select',
          camera: 'foo',
        },
      };
      const view = createView({ camera: 'foo' });
      controller.addDynamicMenuButton(button);

      expect(calculateButtons(controller, { view: view })).toContainEqual({
        ...button,
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    // `folder` (single folder) and `folders` (gallery) actions both carry a
    // folder ID and are emphasized identically, so exercise both.
    it.each([['folder' as const], ['folders' as const]])(
      'should emphasize only the button for the folder being viewed with a %s action',
      (action: 'folder' | 'folders') => {
        const folder = createFolder({ id: 'folder-a' });
        const folderNode: FolderQuery = {
          source: QuerySource.Folder,
          folder: folder,
          path: [{}],
        };
        const view = createView({
          view: action,
          query: new UnifiedQuery().addNode(folderNode),
        });

        const viewedButton: MenuItem = {
          ...dynamicButton,
          icon: 'mdi:folder-a',
          tap_action: {
            action: 'fire-dom-event',
            advanced_camera_card_action: action,
            folder: 'folder-a',
          },
        };
        const otherButton: MenuItem = {
          ...dynamicButton,
          icon: 'mdi:folder-b',
          tap_action: {
            action: 'fire-dom-event',
            advanced_camera_card_action: action,
            folder: 'folder-b',
          },
        };
        controller.addDynamicMenuButton(viewedButton);
        controller.addDynamicMenuButton(otherButton);

        const buttons = calculateButtons(controller, { view: view });

        expect(buttons).toContainEqual({
          ...viewedButton,
          style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
        });
        expect(buttons).toContainEqual({
          ...otherButton,
          style: {},
        });
      },
    );

    it('should emphasize a dynamic button with a folder action and no folder ID on the folder view', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'folder' },
      };
      const view = createView({ view: 'folder' });
      controller.addDynamicMenuButton(button);

      expect(calculateButtons(controller, { view: view })).toContainEqual({
        ...button,
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
    });

    it('should keep a dynamic button with a folder action emphasized in the media viewer while its folder query remains', () => {
      const folder = createFolder({ id: 'folder-a' });
      const folderNode: FolderQuery = {
        source: QuerySource.Folder,
        folder: folder,
        path: [{}],
      };
      // Opening a media item from a folder keeps the folder query but changes
      // the view to the media viewer, so emphasis must follow the folder query
      // rather than the view name.
      const view = createView({
        view: 'media',
        query: new UnifiedQuery().addNode(folderNode),
      });

      const viewedButton: MenuItem = {
        ...dynamicButton,
        icon: 'mdi:folder-a',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'folder',
          folder: 'folder-a',
        },
      };
      const otherButton: MenuItem = {
        ...dynamicButton,
        icon: 'mdi:folder-b',
        tap_action: {
          action: 'fire-dom-event',
          advanced_camera_card_action: 'folder',
          folder: 'folder-b',
        },
      };
      controller.addDynamicMenuButton(viewedButton);
      controller.addDynamicMenuButton(otherButton);

      const buttons = calculateButtons(controller, { view: view });

      expect(buttons).toContainEqual({
        ...viewedButton,
        style: { color: 'var(--advanced-camera-card-menu-button-active-color)' },
      });
      expect(buttons).toContainEqual({
        ...otherButton,
        style: {},
      });
    });

    it('should handle a dynamic button with an array of actions', () => {
      const button: MenuItem = {
        ...dynamicButton,
        tap_action: [
          { action: 'fire-dom-event' },
          { action: 'fire-dom-event', advanced_camera_card_action: 'clips' },
        ],
      };
      const view = createView({ camera: 'clips' });
      controller.addDynamicMenuButton(button);

      expect(calculateButtons(controller, { view: view })).toContainEqual({
        ...button,
        style: {},
      });
    });
  });

  describe('should have set review button', () => {
    it('should have a set review button when the item is unreviewed', () => {
      const selectedItem = new TestViewMedia({
        mediaType: ViewMediaType.Review,
        reviewed: false,
      });

      const queryResults = mock<QueryResults>();
      queryResults.getSelectedResult.mockReturnValue(selectedItem);

      const view = createView({
        view: 'media',
        queryResults: queryResults,
      });

      const buttons = calculateButtons(controller, { view: view });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:check-circle-outline',
          title: 'Mark as reviewed',
        }),
      );
    });

    it('should have a set review button when the item is already reviewed', () => {
      const selectedItem = new TestViewMedia({
        mediaType: ViewMediaType.Review,
        reviewed: true,
      });

      const queryResults = mock<QueryResults>();
      queryResults.getSelectedResult.mockReturnValue(selectedItem);

      const view = createView({
        view: 'media',
        queryResults: queryResults,
      });

      const buttons = calculateButtons(controller, { view: view });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:check-circle',
          title: 'Mark as unreviewed',
        }),
      );
    });

    it('should not have a set review button when the item has no reviewed state', () => {
      const selectedItem = new TestViewMedia({
        mediaType: ViewMediaType.Review,
        reviewed: null,
      });

      const queryResults = mock<QueryResults>();
      queryResults.getSelectedResult.mockReturnValue(selectedItem);

      const view = createView({
        view: 'media',
        queryResults: queryResults,
      });

      const buttons = calculateButtons(controller, { view: view });

      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            icon: 'mdi:check-circle',
          }),
        ]),
      );
      expect(buttons).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            icon: 'mdi:check-circle-outline',
          }),
        ]),
      );
    });
  });

  it('should handle view without camera', () => {
    const buttons = calculateButtons(controller, {
      view: createView({ camera: null }),
    });

    expect(buttons).toBeDefined();
  });

  describe('should style buttons', () => {
    it('should use the configured style when the button has no state style', () => {
      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: { buttons: { live: { style: { color: 'green' } } } },
        }),
        view: createView({ view: 'clips' }),
      });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:cctv',
          style: { color: 'green' },
        }),
      );
    });

    it('should let a configured style override the state style', () => {
      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: {
            buttons: { live: { style: { color: 'green', background: 'blue' } } },
          },
        }),
        view: createView({ view: 'live' }),
      });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:cctv',
          style: {
            background: 'blue',
            color: 'green',
          },
        }),
      );
    });

    it('should keep a pulsing animation with a configured color', () => {
      const microphoneManager = mock<MicrophoneManager>();
      const callManager = mock<CallManager>();
      vi.mocked(callManager.isActive).mockReturnValue(true);
      vi.mocked(microphoneManager.isForbidden).mockReturnValue(false);
      vi.mocked(microphoneManager.isMuted).mockReturnValue(false);
      vi.mocked(microphoneManager.isSupported).mockReturnValue(true);

      const cameraManager = createCameraManager(
        createStore([
          {
            cameraID: 'camera-1',
            capabilities: createCapabilities({ '2-way-audio': true }),
          },
        ]),
      );

      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: {
            buttons: {
              microphone: { style: { color: 'green', background: 'blue' } },
            },
          },
        }),
        cameraManager,
        microphoneManager,
        callManager,
      });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:microphone',
          style: {
            animation: 'pulse 3s infinite',
            background: 'blue',
            color: 'green',
          },
        }),
      );
    });

    it('should let a configured property override the state style of a submenu button', () => {
      const foldersManager = mock<FoldersManager>();
      foldersManager.hasFolders.mockReturnValue(true);
      foldersManager.getFolders.mockReturnValue(
        new Map([
          ['folder-0', createFolder({ id: 'folder-0' })],
          ['folder-1', createFolder({ id: 'folder-1' })],
        ]).entries(),
      );

      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: {
            buttons: { folders: { style: { color: 'green', background: 'blue' } } },
          },
        }),
        foldersManager,
        view: createView({ view: 'folders' }),
      });

      expect(buttons).toContainEqual(
        expect.objectContaining({
          icon: 'mdi:folder-multiple',
          style: {
            background: 'blue',
            color: 'green',
          },
        }),
      );
    });

    it('should let a configured property override the state style of a dynamic button', () => {
      const button: MenuItem = {
        ...dynamicButton,
        style: { color: 'green', background: 'blue' },
        tap_action: { action: 'fire-dom-event', advanced_camera_card_action: 'clips' },
      };
      controller.addDynamicMenuButton(button);

      const buttons = calculateButtons(controller, {
        view: createView({ view: 'clips' }),
      });

      expect(buttons).toContainEqual({
        ...button,
        style: {
          background: 'blue',
          color: 'green',
        },
      });
    });
  });
  describe('should handle unavailable buttons', () => {
    const getMute = (buttons: MenuItem[]): MenuItem | null =>
      buttons.find((button) => button.title === 'Mute / Unmute') ?? null;

    it('should hide an unavailable button by default', () => {
      const buttons = calculateButtons(controller, {
        config: createConfig({ menu: { buttons: { mute: { enabled: true } } } }),
      });

      expect(getMute(buttons)).toBeNull();
    });

    it.each([
      { name: 'call', icon: 'mdi:phone', title: 'Start 2-way audio call' },
      { name: 'camera_ui', icon: 'mdi:web', title: 'Camera user interface' },
      { name: 'cameras', icon: 'mdi:video-switch', title: 'Cameras' },
      { name: 'clips', icon: 'mdi:filmstrip', title: 'Clips gallery' },
      {
        name: 'display_mode',
        icon: 'mdi:grid',
        title: 'Show media viewer for each camera in a grid',
      },
      { name: 'download', icon: 'mdi:download', title: 'Download' },
      { name: 'folders', icon: 'mdi:folder-multiple', title: 'Folders' },
      { name: 'fullscreen', icon: 'mdi:fullscreen', title: 'Fullscreen' },
      { name: 'gallery', icon: 'mdi:play-box-multiple', title: 'Gallery' },
      { name: 'image', icon: 'mdi:image', title: 'Static image' },
      { name: 'info', icon: 'mdi:information-outline', title: 'Info' },
      { name: 'live', icon: 'mdi:cctv', title: 'Live view' },
      { name: 'media_player', icon: 'mdi:cast', title: 'Send to media player' },
      { name: 'microphone', icon: 'mdi:microphone-off', title: 'Microphone' },
      { name: 'mute', icon: 'mdi:volume-off', title: 'Mute / Unmute' },
      {
        name: 'pip',
        icon: 'mdi:picture-in-picture-bottom-right',
        title: 'Picture in Picture',
      },
      { name: 'play', icon: 'mdi:play', title: 'Play / Pause' },
      { name: 'ptz_controls', icon: 'mdi:pan', title: 'Show PTZ controls' },
      { name: 'ptz_home', icon: 'mdi:home', title: 'PTZ Home' },
      { name: 'recordings', icon: 'mdi:album', title: 'Recordings gallery' },
      { name: 'reviews', icon: 'mdi:play-box-edit-outline', title: 'Reviews gallery' },
      { name: 'screenshot', icon: 'mdi:monitor-screenshot', title: 'Screenshot' },
      {
        name: 'set_review',
        icon: 'mdi:check-circle-outline',
        title: 'Mark as reviewed',
      },
      { name: 'snapshots', icon: 'mdi:camera', title: 'Snapshots gallery' },
      { name: 'substreams', icon: 'mdi:video-input-component', title: 'Substream(s)' },
      { name: 'timeline', icon: 'mdi:chart-gantt', title: 'Timeline view' },
    ])(
      'should show an unavailable $name button inert when configured',
      ({ name, icon, title }) => {
        vi.mocked(isViewSupported).mockReturnValue(false);
        const buttons = calculateButtons(controller, {
          config: createConfig({
            menu: { buttons: { [name]: { enabled: true, unavailable: 'inert' } } },
          }),
          view: createView({ camera: null }),
        });

        expect(buttons.filter((button) => button.inert)).toEqual([
          {
            alignment: 'matching',
            enabled: true,
            icon,
            inert: true,
            permanent: false,
            priority: 50,
            state_color: true,
            title,
            type: 'custom:advanced-camera-card-menu-icon',
            unavailable: 'inert',
          },
        ]);
      },
    );

    it('should keep the configured icon on an inert button', () => {
      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: {
            buttons: {
              mute: { enabled: true, icon: 'mdi:speaker', unavailable: 'inert' },
            },
          },
        }),
      });

      expect(getMute(buttons)?.icon).toBe('mdi:speaker');
    });

    it('should keep a disabled inert button disabled', () => {
      const buttons = calculateButtons(controller, {
        config: createConfig({ menu: { buttons: { mute: { unavailable: 'inert' } } } }),
      });

      expect(getMute(buttons)).toEqual(
        expect.objectContaining({ enabled: false, inert: true }),
      );
    });

    it('should show an available button as usual', () => {
      const mediaPlayerController = mock<MediaPlayerController>();
      mediaPlayerController.isMuted.mockReturnValue(true);
      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: { buttons: { mute: { enabled: true, unavailable: 'inert' } } },
        }),
        currentMediaLoadedInfo: createMediaLoadedInfo({
          capabilities: { hasAudio: true },
          mediaPlayerController,
        }),
      });

      const mute = getMute(buttons);
      expect(mute?.inert).toBeUndefined();
      expect(mute?.tap_action).toEqual(createGeneralAction('unmute'));
    });

    it('should keep the built-in buttons in menu order', () => {
      // Every button is enabled and unavailable, so each one is present as its
      // inert placeholder (iris and expand are always available).
      const names = [
        'iris',
        'cameras',
        'substreams',
        'live',
        'clips',
        'snapshots',
        'recordings',
        'reviews',
        'gallery',
        'image',
        'timeline',
        'download',
        'info',
        'set_review',
        'camera_ui',
        'call',
        'microphone',
        'expand',
        'fullscreen',
        'pip',
        'media_player',
        'play',
        'mute',
        'screenshot',
        'display_mode',
        'ptz_controls',
        'ptz_home',
        'folders',
      ];
      vi.mocked(isViewSupported).mockReturnValue(false);

      const buttons = calculateButtons(controller, {
        config: createConfig({
          menu: {
            buttons: Object.fromEntries(
              names.map((name) => [name, { enabled: true, unavailable: 'inert' }]),
            ),
          },
        }),
        view: createView({ camera: null }),
      });

      expect(buttons.map((button) => button.title)).toEqual([
        'Iris / Default View / Unhide menu',
        'Cameras',
        'Substream(s)',
        'Live view',
        'Clips gallery',
        'Snapshots gallery',
        'Recordings gallery',
        'Reviews gallery',
        'Gallery',
        'Static image',
        'Timeline view',
        'Download',
        'Info',
        'Mark as reviewed',
        'Camera user interface',
        'Start 2-way audio call',
        'Microphone',
        'Expand',
        'Fullscreen',
        'Picture in Picture',
        'Send to media player',
        'Play / Pause',
        'Mute / Unmute',
        'Screenshot',
        'Show media viewer for each camera in a grid',
        'Show PTZ controls',
        'PTZ Home',
        'Folders',
      ]);
    });
  });
});
