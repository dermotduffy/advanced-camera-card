import { get, merge } from 'lodash-es';

import { ConditionsManager } from '../../condition-trigger/conditions/conditions-manager';
import type { ConditionStateManagerReadonlyInterface } from '../../condition-trigger/conditions/types';
import {
  copyConfig,
  deleteConfigValue,
  getConfigValue,
  setConfigValue,
} from '../../config/management';
import type { Override } from '../../config/schema/overrides';
import {
  advancedCameraCardConfigSchema,
  type AdvancedCameraCardConfig,
} from '../../config/schema/types';
import { localize } from '../../localize/localize';
import { AdvancedCameraCardError } from '../../types';
import { desparsifyArrays } from '../../utils/basic.js';
import type { TemplateRenderer } from '../templates';

type OverridesCallback = () => void;

class OverrideConfigurationError extends AdvancedCameraCardError {}

export class OverridesManager {
  private _overrides = new Map<Override, ConditionsManager>();
  private _callback: OverridesCallback;

  constructor(callback: OverridesCallback) {
    this._callback = callback;
  }

  private _clear(): void {
    this._overrides.forEach((manager) => manager.destroy());
    this._overrides.clear();
  }

  public hasOverrides(): boolean {
    return !!this._overrides.size;
  }

  public set(
    stateManager: ConditionStateManagerReadonlyInterface,
    templateRenderer: TemplateRenderer,
    overrides?: Override[],
  ): void {
    this._clear();

    overrides?.forEach((override) => {
      const manager = new ConditionsManager(
        override.conditions,
        templateRenderer,
        stateManager,
      );
      manager.addListener(this._callback);
      this._overrides.set(override, manager);
    });
  }

  /**
   * Evaluate the conditions of every override now, and again on every change that
   * may affect them, until `unsubscribe()`.
   */
  public subscribe(): void {
    this._overrides.forEach((manager) => manager.subscribe());
  }

  public unsubscribe(): void {
    this._overrides.forEach((manager) => manager.unsubscribe());
  }

  public getConfig(base: AdvancedCameraCardConfig): AdvancedCameraCardConfig {
    let output = copyConfig(base);
    let overridden = false;
    let desparsify = false;

    for (const [override, manager] of this._overrides.entries()) {
      if (manager.getEvaluation()?.result) {
        override.delete?.forEach((deletionKey) => {
          deleteConfigValue(output, deletionKey);
          desparsify = true;
        });

        Object.keys(override.set ?? {}).forEach((setKey) => {
          setConfigValue(output, setKey, override.set?.[setKey]);
        });

        Object.keys(override.merge ?? {}).forEach((mergeKey) => {
          setConfigValue(
            output,
            mergeKey,
            merge({}, getConfigValue(output, mergeKey), override.merge?.[mergeKey]),
          );
        });

        overridden = true;
      }
    }

    if (!overridden) {
      // Return the same configuration object if it has not been overridden (to
      // reduce re-renders for a configuration that has not changed).
      return base;
    }

    if (desparsify) {
      // If anything was deleted during this override, empty undefined slots may
      // be left in arrays where values were unset. Desparsify them.
      output = desparsifyArrays(output);
    }

    const parseResult = advancedCameraCardConfigSchema.safeParse(output);
    if (!parseResult.success) {
      // Surface one co-located failure object per Zod issue -- path, the value
      // the user actually wrote, and the most informative "expected" field for
      // this issue code. Avoids dumping the full merged config (which is
      // mostly schema defaults the user never wrote) and keeps the reader from
      // cross-referencing two parallel arrays.
      const failures = parseResult.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        received: get(output, issue.path),
        expected:
          issue.code === 'invalid_value'
            ? issue.values
            : issue.code === 'invalid_type'
              ? issue.expected
              : issue.message,
      }));
      throw new OverrideConfigurationError(
        localize('error.invalid_configuration_override'),
        { failures },
      );
    }
    return parseResult.data;
  }
}
