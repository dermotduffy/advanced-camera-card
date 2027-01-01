import type { TemplateRenderer } from '../../card-controller/templates';
import type { Condition } from '../../config/schema/condition-trigger/conditions/types';
import type { UnsubscribeCallback } from '../../types';
import { getEarliestDate } from '../../utils/date/compare';
import { Timer } from '../../utils/timer';
import { isEnabled } from '../common/is-enabled';
import type { ConditionEvaluator } from './conditions/types';
import { createConditionEvaluator } from './factory';
import type {
  ConditionsEvaluationResult,
  ConditionsListener,
  ConditionsManagerReadonlyInterface,
  ConditionStateChange,
  ConditionStateManagerReadonlyInterface,
} from './types';

// A condition evaluator paired with its config, so `enabled` can be re-checked
// against the config each time conditions are evaluated.
interface ManagedCondition {
  config: Condition;
  evaluator: ConditionEvaluator;
}

/**
 * A class to evaluate an array of conditions, and notify listeners when the
 * evaluation result changes.
 */
export class ConditionsManager implements ConditionsManagerReadonlyInterface {
  private _stateManager: ConditionStateManagerReadonlyInterface | null;
  private _templateRenderer: TemplateRenderer;
  private _conditions: ManagedCondition[];

  private _listeners: ConditionsListener[] = [];
  private _evaluation: ConditionsEvaluationResult = { result: false };
  private _unsubscribeCallbacks: UnsubscribeCallback[] = [];
  private _reevaluateTimer = new Timer();

  constructor(
    conditions: Condition[],
    templateRenderer: TemplateRenderer,
    stateManager?: ConditionStateManagerReadonlyInterface | null,
  ) {
    this._templateRenderer = templateRenderer;
    const context = { templateRenderer };
    this._conditions = conditions.map((config) => ({
      config,
      evaluator: createConditionEvaluator(config, context),
    }));

    this._stateManager = stateManager ?? null;

    // Do an initial evaluation, so that there is a result before `subscribe()`.
    this._evaluate({ callListeners: false });
  }

  /**
   * Evaluate the conditions now, and again on every change that may affect them,
   * until `unsubscribe()`. A change can come from the card's state, the passing of
   * time (e.g. a `for` duration), or outside the card (e.g. the screen size).
   */
  public subscribe(): void {
    this.unsubscribe();

    this._stateManager?.addListener(this._stateManagerHandler);
    this._unsubscribeCallbacks = this._conditions.flatMap(({ evaluator }) =>
      (evaluator.externalSources ?? []).map((source) =>
        source.subscribe(() => this._evaluate()),
      ),
    );
    this._evaluate();
  }

  public unsubscribe(): void {
    this._stateManager?.removeListener(this._stateManagerHandler);
    this._unsubscribeCallbacks.forEach((unsubscribe) => unsubscribe());
    this._unsubscribeCallbacks = [];
    this._reevaluateTimer.stop();
  }

  public destroy(): void {
    this.unsubscribe();
    this._listeners = [];
    this._conditions = [];
  }

  public addListener(listener: ConditionsListener): void {
    if (!this._listeners.includes(listener)) {
      this._listeners.push(listener);
    }
  }

  public removeListener(listener: ConditionsListener): void {
    this._listeners = this._listeners.filter((l) => l !== listener);
  }

  public getEvaluation(): ConditionsEvaluationResult {
    return this._evaluation;
  }

  private _stateManagerHandler = (stateChange: ConditionStateChange): void => {
    this._evaluate({ stateChange });
  };

  private _evaluate(options?: {
    stateChange?: ConditionStateChange;
    callListeners?: boolean;
  }): void {
    const state = options?.stateChange?.new ?? this._stateManager?.getState();

    let result = true;

    // As in an `and` condition, conditions after the first failing one cannot
    // change the result until it does, so only the evaluated ones' times count.
    let validUntil: Date | null = null;

    for (const { config, evaluator } of this._conditions) {
      if (!isEnabled(this._templateRenderer, config.enabled, state)) {
        continue;
      }
      const conditionEvaluation = evaluator.evaluate(state, options?.stateChange?.old);
      validUntil = getEarliestDate(validUntil, conditionEvaluation.validUntil);
      if (!conditionEvaluation.result) {
        result = false;
        break;
      }
    }

    const callListeners = options?.callListeners ?? true;

    // Evaluating again later is only useful to call the listeners.
    if (callListeners) {
      this._scheduleReevaluation(validUntil);
    }

    const evaluation: ConditionsEvaluationResult = { result };

    if (result !== this._evaluation.result) {
      this._evaluation = evaluation;
      if (callListeners) {
        this._listeners.forEach((listener) =>
          listener(this._evaluation, options?.stateChange),
        );
      }
    }
  }

  private _scheduleReevaluation(validUntil: Date | null): void {
    if (!validUntil) {
      this._reevaluateTimer.stop();
      return;
    }
    this._reevaluateTimer.start(
      (validUntil.getTime() - new Date().getTime()) / 1000,
      () => this._evaluate(),
    );
  }
}
