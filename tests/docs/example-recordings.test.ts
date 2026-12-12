import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// `scripts/docs-recordings.sh` uploads the recording of each example under
// `tests/e2e/examples/` to a URL that follows the example's path.
const RECORDING_URL_REGEXP =
  /https:\/\/media\.card\.camera\/(examples\/[^"'\s)]+)\.webp/g;
const EXAMPLE_SUFFIX = '.e2e.test.ts';

const getExamples = async (): Promise<string[]> =>
  (await readdir('tests/e2e/examples', { recursive: true }))
    .filter((file) => file.endsWith(EXAMPLE_SUFFIX))
    .map((file) => join('examples', file.slice(0, -EXAMPLE_SUFFIX.length)));

const getRecordingsInDocs = async (): Promise<string[]> => {
  const recordings = new Set<string>();
  for (const file of await readdir('docs', { recursive: true })) {
    if (file.endsWith('.md')) {
      const contents = await readFile(join('docs', file), 'utf-8');
      for (const match of contents.matchAll(RECORDING_URL_REGEXP)) {
        recordings.add(match[1]);
      }
    }
  }
  return [...recordings];
};

describe('docs example recordings', () => {
  it('should have a recording for every example', async () => {
    const recordings = await getRecordingsInDocs();
    expect(
      (await getExamples()).filter((example) => !recordings.includes(example)),
    ).toEqual([]);
  });

  it('should have an example for every recording', async () => {
    const examples = await getExamples();
    expect(
      (await getRecordingsInDocs()).filter((recording) => !examples.includes(recording)),
    ).toEqual([]);
  });
});
