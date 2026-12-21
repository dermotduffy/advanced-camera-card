import type { LitElement } from 'lit';
import { isEqual, orderBy } from 'lodash-es';

import { dispatchActionExecutionRequest } from '../card-controller/actions/utils/execution-request';
import type { ActionsConfig, StatusBarItem } from '../config/schema/actions/types';
import { STATUS_BAR_PRIORITY_DEFAULT } from '../config/schema/common/const';
import {
  statusBarConfigDefault,
  type StatusBarConfig,
} from '../config/schema/status-bar';
import { getActionConfigGivenAction } from '../utils/action';
import { arrayify } from '../utils/basic';
import { Timer } from '../utils/timer';
import { isAutoHidden as evaluateAutoHidden, type AutoHideState } from './auto-hide';

export class StatusBarController {
  private _host: LitElement;
  private _config: StatusBarConfig | null = null;

  private _popupTimer = new Timer();
  private _items: StatusBarItem[] = [];
  private _targetID: string | null = null;
  private _autoHideState: AutoHideState | null = null;

  constructor(host: LitElement) {
    this._host = host;
  }

  public getRenderItems(): StatusBarItem[] {
    return this._items;
  }

  /**
   * Set the items to show, and the ID of the target (e.g. camera or media) they
   * describe.
   */
  public setItems(items: StatusBarItem[], targetID?: string): void {
    const exclusiveItems = items.filter((item) => !!item.exclusive);

    const newItems = orderBy(
      exclusiveItems.length ? exclusiveItems : items,
      (item) => item.priority ?? STATUS_BAR_PRIORITY_DEFAULT,
      'desc',
    );

    const sufficientBefore = this._getSufficientValues(this._items);
    const sufficientAfter = this._getSufficientValues(newItems);

    const hadPermanent = this._hasPermanentItems(this._items);
    const targetChanged = (targetID ?? null) !== this._targetID;
    this._items = newItems;
    this._targetID = targetID ?? null;

    if (this._config?.style === 'popup') {
      const hasPermanent = this._hasPermanentItems(newItems);
      const sufficientChanged = !isEqual(sufficientBefore, sufficientAfter);

      if (hasPermanent) {
        // Permanent items present: show and cancel any running timer.
        this._show();
        this._popupTimer.stop();
      } else if (sufficientChanged || targetChanged) {
        // Sufficient items or the target changed without permanent items:
        // normal popup. The target matters on its own because two different
        // media can share a title.
        this._show();
        this._popupTimer.start(this._config.popup_seconds, () => this._hide());
      } else if (hadPermanent && !hasPermanent) {
        // Permanent items just removed: start the popup timer to fade out.
        this._popupTimer.start(this._config.popup_seconds, () => this._hide());
      }
    }

    this._host.requestUpdate();
  }

  public setConfig(config: StatusBarConfig): void {
    this._config = config;
    this._host.style.setProperty(
      '--advanced-camera-card-status-bar-height',
      `${config.height}px`,
    );

    this._host.setAttribute('data-style', config.style);
    this._host.setAttribute('data-position', config.position);

    if (this._config?.style !== 'popup' || this._hasPermanentItems(this._items)) {
      this._show();
    }

    this._host.requestUpdate();
  }

  public getConfig(): StatusBarConfig | null {
    return this._config;
  }

  public setAutoHideState(state: AutoHideState): void {
    this._autoHideState = state;
    this._host.requestUpdate();
  }

  public shouldRender(): boolean {
    if (
      this._config &&
      this._autoHideState &&
      evaluateAutoHidden(this._config.auto_hide, this._autoHideState)
    ) {
      return false;
    }
    // Only the popup style hides the status bar until an item is sufficient to
    // show it. Any other style shows whatever items are enabled.
    const popup = (this._config?.style ?? statusBarConfigDefault.style) === 'popup';
    return this._items.some(
      (item) => item.enabled !== false && (!popup || item.sufficient || item.permanent),
    );
  }

  public actionHandler(
    ev: CustomEvent<{ action: string; config?: ActionsConfig }>,
    config?: ActionsConfig,
  ): void {
    // These interactions should only be handled by the status bar, as nothing
    // upstream has the user-provided configuration.
    ev.stopPropagation();

    const interaction: string = ev.detail.action;
    const action = getActionConfigGivenAction(interaction, config);
    if (!action) {
      return;
    }

    dispatchActionExecutionRequest(this._host, {
      actions: arrayify(action),
      config: config,
    });
  }

  private _getSufficientValue(item: StatusBarItem): string | null {
    /* v8 ignore else: cannot happen -- @preserve */
    if (item.type === 'custom:advanced-camera-card-status-bar-icon') {
      return item.icon;
    } else if (item.type === 'custom:advanced-camera-card-status-bar-string') {
      return item.string;
    } else if (item.type === 'custom:advanced-camera-card-status-bar-image') {
      return item.image;
    } else {
      return null;
    }
  }

  private _getSufficientValues(items: StatusBarItem[]): (string | null)[] {
    return items
      .filter((item) => item.enabled !== false && item.sufficient)
      .map((item) => this._getSufficientValue(item));
  }

  private _hasPermanentItems(items: StatusBarItem[]): boolean {
    return items.some((item) => item.enabled !== false && item.permanent);
  }

  private _show(): void {
    this._host.toggleAttribute('hide', false);
  }

  private _hide(): void {
    this._host.toggleAttribute('hide', true);
  }
}
