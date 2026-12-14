import { rmSync } from 'node:fs';

import type { InlineConfig } from 'vitest/node';

type Reporters = NonNullable<InlineConfig['reporters']>;

/**
 * The reporters for a Vitest suite.
 *
 * Allure's is included only when the suite runs under `allure run`, which
 * builds a unified report from the results.
 *
 * @param layer The suite's name in the test report.
 */
export const getReporters = (layer: string): Reporters => {
  // `allure run` sets this for the command it runs.
  if (!process.env.ALLURE_CLI_ACTIVE_COMMAND) {
    return ['default'];
  }

  // Allure never deletes old results, so each suite removes its own first.
  const resultsDir = `.vitest/allure-results/${layer}`;
  rmSync(resultsDir, { recursive: true, force: true });

  return [
    'default',
    ['allure-vitest/reporter', { resultsDir, globalLabels: { layer } }],
  ];
};
