import type { ReactiveController, ReactiveControllerHost } from 'lit';

import { Timer } from '../utils/timer';

interface CachedValueControllerOptions<T> {
  calculateValue: () => T;

  getTimerSeconds: () => number | null;

  onTimerStart?: () => void;
  onTimerStop?: () => void;
  onTimerRefresh?: () => void;

  // The controller calls neither `onTimerRefresh` nor `calculateValue` on a
  // timer refresh where this returns true.
  shouldSkipTimerRefresh?: () => boolean;
}

export class CachedValueController<T> implements ReactiveController {
  private _host: ReactiveControllerHost & HTMLElement;
  private _options: CachedValueControllerOptions<T>;

  private _value: T | null = null;
  private _updateTime: Date | null = null;

  private _timerSeconds: number | null = null;

  private _timer = new Timer();

  constructor(
    host: ReactiveControllerHost & HTMLElement,
    options: CachedValueControllerOptions<T>,
  ) {
    this._options = options;
    this._timerSeconds = options.getTimerSeconds();
    (this._host = host).addController(this);
  }

  /**
   * Get the value.
   */
  public getValue(): T | null {
    return this._value;
  }

  /**
   * Get when the value was last updated, or null if there is no value.
   */
  public getUpdateTime(): Date | null {
    return this._updateTime;
  }

  /**
   * Update the cached value.
   */
  public updateValue(): void {
    this._value = this._options.calculateValue();
    this._updateTime = new Date();
    this._host.requestUpdate();
  }

  /**
   * Clear the cached value.
   */
  public clearValue(): void {
    this._value = null;
    this._updateTime = null;
  }

  /**
   * Disable the timer.
   */
  public stopTimer(): void {
    if (this._timer.isRunning()) {
      this._timer.stop();
      this._options.onTimerStop?.();
    }
  }

  /**
   * Enable the timer. Repeated calls will have no effect.
   */
  public startTimer(): void {
    this.stopTimer();

    if (!this._timerSeconds || this._timerSeconds <= 0) {
      return;
    }

    this._options.onTimerStart?.();
    this._timer.startRepeated(this._timerSeconds, () => {
      if (this._options.shouldSkipTimerRefresh?.()) {
        return;
      }
      this._options.onTimerRefresh?.();
      this.updateValue();
    });
  }

  public hasTimer(): boolean {
    return this._timer.isRunning();
  }

  public hostUpdate(): void {
    const newTimerSeconds = this._options.getTimerSeconds();
    if (newTimerSeconds !== this._timerSeconds) {
      this._timerSeconds = newTimerSeconds;
      if (this._host.isConnected) {
        this.startTimer();
      }
    }
  }

  /**
   * Host has connected to the cache.
   */
  hostConnected(): void {
    this.updateValue();
    this.startTimer();
  }

  /**
   * Host has disconnected from the cache.
   */
  hostDisconnected(): void {
    this.clearValue();
    this.stopTimer();
  }
}
