import { describe, expect, it } from 'vitest';

import { mergeMediaMetadata } from '../../../src/camera-manager/utils/media-metadata';

describe('mergeMediaMetadata', () => {
  it('should merge the values of each kind of metadata', () => {
    expect(
      mergeMediaMetadata([
        {
          days: new Set(['2026-03-14']),
          tags: new Set(['alice']),
          where: new Set(['garden']),
          what: new Set(['person']),
        },
        {
          days: new Set(['2026-03-14', '2026-03-15']),
          tags: new Set(['bob']),
          where: new Set(['drive']),
          what: new Set(['car']),
        },
      ]),
    ).toEqual({
      days: new Set(['2026-03-14', '2026-03-15']),
      tags: new Set(['alice', 'bob']),
      where: new Set(['garden', 'drive']),
      what: new Set(['person', 'car']),
    });
  });

  it('should leave out the kinds of metadata without values', () => {
    expect(
      mergeMediaMetadata([{ days: new Set(['2026-03-14']) }, { what: new Set() }]),
    ).toEqual({ days: new Set(['2026-03-14']) });
  });

  it('should return no metadata without anything to merge', () => {
    expect(mergeMediaMetadata([])).toEqual({});
  });
});
