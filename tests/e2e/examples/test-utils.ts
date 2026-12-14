import { readFile } from 'node:fs/promises';

import { load } from 'js-yaml';
import { set } from 'lodash-es';
import { test, type Locator, type Page } from 'playwright/test';
import { z } from 'zod';

import type { LovelaceCardConfig } from '../../../src/ha/types';
import { showCard } from '../test-utils';

interface ExampleOptions {
  // Values the test sets that differ from the example's own, each keyed by its
  // path in the configuration (e.g. `cameras[0].go2rtc.url`).
  //
  // This can be used when additional configuration needs to be provided to get
  // an example to render due to the test environment. It should NOT be used for
  // options that change behavior, as to do so would create a recording that the
  // user cannot reasonably expect to be generated from the configuration shown.
  set?: Record<string, unknown>;

  // Additional cards shown on the dashboard (in a vertical column below the card).
  additionalCards?: LovelaceCardConfig[];
}

/**
 * Show the running test's example as a card, and return the card.
 *
 * The example's configuration is the YAML file in the docs whose path matches
 * the test's: `tests/e2e/examples/submenus/basic-submenu.e2e.test.ts` shows
 * `docs/examples/submenus/basic-submenu.yaml`.
 */
export const showExample = async (
  page: Page,
  options?: ExampleOptions,
): Promise<Locator> => {
  const path = test
    .info()
    .file.replace(/tests\/e2e\/(examples\/.+)\.e2e\.test\.ts$/, 'docs/$1.yaml');
  const config = z
    .record(z.string(), z.unknown())
    .parse(load(await readFile(path, 'utf-8')));
  for (const [key, value] of Object.entries(options?.set ?? {})) {
    set(config, key, value);
  }
  return await showCard(page, config, options?.additionalCards);
};
