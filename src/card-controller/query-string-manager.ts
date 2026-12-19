import { add, sub } from 'date-fns';

import type { ViewActionConfig } from '../config/schema/actions/custom/view';
import type { AdvancedCameraCardCustomActionConfig } from '../config/schema/actions/types';
import {
  createCameraAction,
  createGeneralAction,
  createSubstreamOffAction,
  createSubstreamOnAction,
  createViewAction,
} from '../utils/action.js';
import { UnifiedQueryBuilder } from '../view/unified-query-builder';
import type { CardQueryStringAPI } from './types';
import { MergeContextViewModifier } from './view/modifiers/merge-context';
import { SubstreamViewModifier } from './view/modifiers/substream';
import type { ViewParametersUserSpecified } from './view/types.js';

interface QueryStringAction {
  action: AdvancedCameraCardCustomActionConfig;
  time?: Date;
}

// The recordings around the requested moment that a `recording=<time>` action
// fetches, so that the viewer can step to the media either side of it.
const RECORDING_TIME_WINDOW_HOURS = 1;

interface QueryStringViewIntent {
  view?: ViewParametersUserSpecified & {
    default?: boolean;

    // The substream change to apply alongside the view. Tri-state:
    //   - `undefined`: no substream URL action present, no modifier issued.
    //   - `string`:    `substream_on=X` -- engage stream X.
    //   - `null`:      `substream_off` -- explicitly clear the override.
    stream?: string | null;

    // The moment to open a `recording` view at (`recording=<time>`).
    time?: Date;
  };
  other?: AdvancedCameraCardCustomActionConfig[];
}

export class QueryStringManager {
  private _api: CardQueryStringAPI;
  private _shouldRun = true;

  constructor(api: CardQueryStringAPI) {
    this._api = api;
  }

  public hasViewRelatedActionsToRun(): boolean {
    return !!this._calculateIntent().view && this._shouldRun;
  }

  public requestExecution = (): void => {
    this._shouldRun = true;
    this._api.getCardElementManager().update();
  };

  public executeIfNecessary = async (): Promise<void> => {
    if (this._shouldRun) {
      this._shouldRun = false;
      await this._executeViewRelated(this._calculateIntent());
      await this._executeNonViewRelated(this._calculateIntent());
    }
  };

  private async _executeViewRelated(intent: QueryStringViewIntent): Promise<void> {
    if (intent.view) {
      const modifiers =
        intent.view.stream !== undefined
          ? [
              new SubstreamViewModifier(
                intent.view.stream === null ? {} : { stream: intent.view.stream },
              ),
            ]
          : undefined;
      if (intent.view.time && intent.view.view === 'recording') {
        if (
          await this._executeRecordingAtTime(
            intent.view.time,
            intent.view.camera ?? undefined,
            modifiers,
          )
        ) {
          return;
        }
      }
      if (intent.view.default) {
        await this._api.getViewManager().setViewDefaultWithNewQuery({
          params: {
            camera: intent.view.camera,
          },
          ...(modifiers && { modifiers }),
        });
      } else {
        await this._api.getViewManager().setViewByParametersWithNewQuery({
          params: {
            ...(intent.view.view && { view: intent.view.view }),
            ...(intent.view.camera && { camera: intent.view.camera }),
          },
          ...(modifiers && { modifiers }),
        });
      }
    }
  }

  /**
   * Open the recordings around a moment, with the recording at that moment
   * selected and seeked to (as a click on the timeline does). Returns false when
   * there is no recordings query to run, e.g. no camera supports recordings.
   */
  private async _executeRecordingAtTime(
    time: Date,
    cameraID?: string,
    modifiers?: SubstreamViewModifier[],
  ): Promise<boolean> {
    const query = new UnifiedQueryBuilder(
      this._api.getCameraManager(),
      this._api.getFoldersManager(),
    ).buildCameraMediaQuery('recordings', {
      ...(cameraID && { cameraID }),
      start: sub(time, { hours: RECORDING_TIME_WINDOW_HOURS }),
      end: add(time, { hours: RECORDING_TIME_WINDOW_HOURS }),
    });
    if (!query) {
      return false;
    }

    await this._api.getViewManager().setViewByParametersWithExistingQuery({
      params: {
        view: 'recording',
        query,
        ...(cameraID && { camera: cameraID }),
      },
      queryExecutorOptions: {
        selectResult: {
          time: { time, ...(cameraID && { favorCameraID: cameraID }) },
        },
      },
      modifiers: [
        ...(modifiers ?? []),
        new MergeContextViewModifier({ mediaViewer: { seek: time } }),
      ],
    });
    return true;
  }

  private async _executeNonViewRelated(intent: QueryStringViewIntent): Promise<void> {
    if (intent.other) {
      await this._api.getActionsManager().executeActions({ actions: intent.other });
    }
  }

  private _calculateIntent(): QueryStringViewIntent {
    const result: QueryStringViewIntent = {};
    for (const { action, time } of this._getActions()) {
      if (this._isViewAction(action)) {
        (result.view ??= {}).view = action.advanced_camera_card_action;
        (result.view ??= {}).default = undefined;
        (result.view ??= {}).time = time;
      } else if (action.advanced_camera_card_action === 'default') {
        (result.view ??= {}).default = true;
        (result.view ??= {}).view = undefined;
        (result.view ??= {}).time = undefined;
      } else if (action.advanced_camera_card_action === 'camera_select') {
        (result.view ??= {}).camera = action.camera;
      } else if (
        action.advanced_camera_card_action === 'substream_on' &&
        action.stream !== undefined
      ) {
        (result.view ??= {}).stream = action.stream;
      } else if (action.advanced_camera_card_action === 'substream_off') {
        (result.view ??= {}).stream = null;
      } else {
        (result.other ??= []).push(action);
      }
    }
    return result;
  }

  private _getActions(): QueryStringAction[] {
    const params = new URLSearchParams(window.location.search);
    const actions: QueryStringAction[] = [];
    const configuredCardID = this._api.getConfigManager().getConfig()?.card_id;
    const actionRE = new RegExp(
      /^(advanced-camera-card|frigate-card)-action([.:](?<cardID>\w+))?[.:](?<action>\w+)/,
    );
    for (const [key, value] of params.entries()) {
      const match = key.match(actionRE);
      if (!match || !match.groups) {
        continue;
      }
      const cardID: string | undefined = match.groups['cardID'];
      const actionName = match.groups['action'];

      // Skip actions targeted at other cards.
      if (cardID && cardID !== configuredCardID) {
        continue;
      }

      let action: AdvancedCameraCardCustomActionConfig | null = null;
      let time: Date | null = null;
      switch (actionName) {
        case 'camera_select':
          if (value) {
            action = createCameraAction(value, { cardID });
          }
          break;
        case 'substream_on':
          action = createSubstreamOnAction({
            ...(value && { stream: value }),
            cardID,
          });
          break;
        case 'substream_off':
          action = createSubstreamOffAction({ cardID });
          break;
        case 'camera_ui':
        case 'default':
        case 'download':
        case 'expand':
        case 'menu_toggle':
          action = createGeneralAction(actionName, { cardID });
          break;
        case 'clip':
        case 'clips':
        case 'diagnostics':
        case 'folder':
        case 'folders':
        case 'gallery':
        case 'image':
        case 'live':
        case 'media':
        case 'recordings':
        case 'review':
        case 'reviews':
        case 'snapshot':
        case 'snapshots':
        case 'timeline':
          action = createViewAction(actionName, { cardID });
          break;
        case 'recording':
          action = createViewAction(actionName, { cardID });
          time = this._parseTime(value);
          break;
        default:
          console.warn(
            `Advanced Camera Card received unknown card action in query string: ${actionName}`,
          );
      }
      if (action) {
        actions.push({ action, ...(time && { time }) });
      }
    }
    return actions;
  }

  private _parseTime(value: string): Date | null {
    if (!value) {
      return null;
    }
    const time = new Date(value);
    if (isNaN(time.getTime())) {
      console.warn(
        `Advanced Camera Card received an invalid time in query string: ${value}`,
      );
      return null;
    }
    return time;
  }

  private _isViewAction = (
    action: AdvancedCameraCardCustomActionConfig,
  ): action is ViewActionConfig => {
    switch (action.advanced_camera_card_action) {
      case 'clip':
      case 'clips':
      case 'diagnostics':
      case 'folder':
      case 'folders':
      case 'gallery':
      case 'image':
      case 'live':
      case 'media':
      case 'recording':
      case 'recordings':
      case 'review':
      case 'reviews':
      case 'snapshot':
      case 'snapshots':
      case 'timeline':
        return true;
    }
    return false;
  };
}
