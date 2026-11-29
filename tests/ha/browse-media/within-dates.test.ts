import { sub } from 'date-fns';
import { describe, expect, it } from 'vitest';

import { isMediaWithinDates } from '../../../src/ha/browse-media/within-dates';
import { createBrowseMedia, createRichBrowseMedia } from '../../test-utils';

describe('isMediaWithinDates', () => {
  const rangeStart = new Date('2024-11-19T07:00:00');
  const rangeEnd = new Date('2024-11-19T08:00:00');

  it('should never match media without metadata', () => {
    const media = createBrowseMedia();
    expect(isMediaWithinDates(media, rangeStart, rangeEnd)).toBe(false);
  });

  it('should always match media without a start or end time', () => {
    expect(isMediaWithinDates(createRichBrowseMedia(), undefined, undefined)).toBe(true);
  });

  it('should match without a start date in the range', () => {
    expect(isMediaWithinDates(createRichBrowseMedia(), undefined, rangeEnd)).toBe(true);
  });

  it('should match without an end date in the range', () => {
    expect(isMediaWithinDates(createRichBrowseMedia(), rangeStart, undefined)).toBe(
      true,
    );
  });

  it('should match media still running at the start of a range without an end', () => {
    const media = createRichBrowseMedia({
      _metadata: {
        startTime: new Date('2024-11-19T00:00:00'),
        endTime: new Date('2024-11-19T23:59:59'),
      },
    });

    expect(isMediaWithinDates(media, rangeStart)).toBe(true);
    expect(isMediaWithinDates(media, new Date('2024-11-20T00:00:00'))).toBe(false);
  });

  it('should match media without an end time only from the start of a range without an end', () => {
    const media = createRichBrowseMedia({
      _metadata: { startTime: new Date('2024-11-19T07:30:00') },
    });

    expect(isMediaWithinDates(media, rangeStart)).toBe(true);
    expect(isMediaWithinDates(media, rangeEnd)).toBe(false);
  });

  it('should match when ranges overlap', () => {
    expect(isMediaWithinDates(createRichBrowseMedia(), rangeStart, rangeEnd)).toBe(true);
  });

  it('should match media without an end time only when it starts within the time range', () => {
    const media = createRichBrowseMedia({
      _metadata: { startTime: new Date('2024-11-19T07:30:00') },
    });

    expect(isMediaWithinDates(media, rangeStart, rangeEnd)).toBe(true);
    expect(isMediaWithinDates(media, sub(rangeStart, { days: 1 }), rangeStart)).toBe(
      false,
    );
  });

  it('should not match when ranges do not overlap', () => {
    expect(
      isMediaWithinDates(
        createRichBrowseMedia(),
        sub(rangeStart, { days: 1 }),
        sub(rangeEnd, { days: 1 }),
      ),
    ).toBe(false);
  });
});
