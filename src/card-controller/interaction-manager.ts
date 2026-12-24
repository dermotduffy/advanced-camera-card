import { differenceInMilliseconds } from 'date-fns';
import { throttle } from 'lodash-es';

import { Timer } from '../utils/timer';
import type { CardInteractionAPI } from './types';

export class InteractionManager {
  private _timer = new Timer();
  private _api: CardInteractionAPI;

  // Date of the last interaction, null for none.
  private _interactionDate: Date | null = null;

  constructor(api: CardInteractionAPI) {
    this._api = api;
  }

  // The mouse handler may be called continually, throttle it to at most once
  // per second for performance reasons.
  public reportInteraction = throttle(() => {
    this._interactionDate = new Date();
    this._updateInteraction();
  }, 1 * 1000);

  public initialize(): void {
    this._updateInteraction();
  }

  public uninitialize(): void {
    this._timer.stop();
    this.reportInteraction.cancel();
  }

  public hasInteraction(): boolean {
    return this._getInteractionSecondsLeft() > 0;
  }

  // Returns `Infinity` when `interaction_seconds` is 0, as the interaction then
  // never ends.
  private _getInteractionSecondsLeft(): number {
    if (!this._interactionDate) {
      return 0;
    }

    const timeoutSeconds = this._api.getConfigManager().getConfig()
      ?.view.interaction_seconds;
    return timeoutSeconds
      ? timeoutSeconds -
          differenceInMilliseconds(new Date(), this._interactionDate) / 1000
      : Infinity;
  }

  // Tell the rest of the card whether the user is interacting with it, now and
  // again when the interaction ends.
  private _updateInteraction(): void {
    const secondsLeft = this._getInteractionSecondsLeft();
    const interaction = secondsLeft > 0;

    this._api
      .getCardElementManager()
      .getElement()
      .toggleAttribute('interaction', interaction);
    this._api.getConditionStateManager().setState({ interaction });

    this._timer.stop();
    if (interaction && isFinite(secondsLeft)) {
      this._timer.start(secondsLeft, () => this._updateInteraction());
    }
  }
}
