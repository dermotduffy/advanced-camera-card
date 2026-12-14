import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// `scripts/docs-recordings.sh` uploads the recording of each example under
// `tests/e2e/examples/` to a URL that follows the example's path.
const RECORDING_URL_REGEXP =
  /https:\/\/media\.card\.camera\/(examples\/[^"'\s)]+)\.avif/g;

// The docs include each example's YAML from a file whose path follows the
// example's path.
const YAML_INCLUDE_REGEXP = /\((examples\/\S+)\.yaml ':include/g;

const EXAMPLE_SUFFIX = '.e2e.test.ts';

const getExamples = async (): Promise<string[]> =>
  (await readdir('tests/e2e/examples', { recursive: true }))
    .filter((file) => file.endsWith(EXAMPLE_SUFFIX))
    .map((file) => join('examples', file.slice(0, -EXAMPLE_SUFFIX.length)));

const getExamplesInDocs = async (regexp: RegExp): Promise<string[]> => {
  const examples = new Set<string>();
  for (const file of await readdir('docs', { recursive: true })) {
    if (file.endsWith('.md')) {
      const contents = await readFile(join('docs', file), 'utf-8');
      for (const match of contents.matchAll(regexp)) {
        examples.add(match[1]);
      }
    }
  }
  return [...examples];
};

describe.each([
  ['recording', RECORDING_URL_REGEXP],
  ['YAML', YAML_INCLUDE_REGEXP],
])('docs example %s', (name, regexp) => {
  it(`should have a ${name} in the docs for every example`, async () => {
    const examplesInDocs = await getExamplesInDocs(regexp);
    expect(
      (await getExamples()).filter((example) => !examplesInDocs.includes(example)),
    ).toEqual([]);
  });

  it(`should have an example for every ${name} in the docs`, async () => {
    const examples = await getExamples();
    expect(
      (await getExamplesInDocs(regexp)).filter((example) => !examples.includes(example)),
    ).toEqual([]);
  });
});
