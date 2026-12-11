import { describe, expect, it } from 'vitest';

import {
  getEndTimeIfAfterStartTime,
  isValidDate,
  isValidDay,
} from '../../../src/utils/date/validity';

describe('isValidDate', () => {
  it('should be valid date', () => {
    expect(isValidDate(new Date(2023, 3, 28))).toBeTruthy();
  });
  it('should be invalid date', () => {
    expect(isValidDate(new Date('moo'))).toBeFalsy();
  });
});

describe('isValidDay', () => {
  it('should accept a day that exists', () => {
    expect(isValidDay('2023-05-06')).toBeTruthy();
  });

  it('should reject a day past the end of its month', () => {
    expect(isValidDay('2023-02-31')).toBeFalsy();
  });

  it('should reject a month that does not exist', () => {
    expect(isValidDay('2023-13-01')).toBeFalsy();
  });
});

describe('getEndTimeIfAfterStartTime', () => {
  const startTime = new Date('2026-12-10T21:48:02');

  it('should return an end time after the start time', () => {
    const endTime = new Date('2026-12-10T21:49:02');
    expect(getEndTimeIfAfterStartTime(startTime, endTime)).toBe(endTime);
  });

  it('should return null for an end time equal to the start time', () => {
    expect(getEndTimeIfAfterStartTime(startTime, new Date(startTime))).toBeNull();
  });

  it('should return null for an end time before the start time', () => {
    expect(
      getEndTimeIfAfterStartTime(startTime, new Date('2026-12-10T21:47:02')),
    ).toBeNull();
  });

  it('should return null for an end time that could not be read', () => {
    expect(getEndTimeIfAfterStartTime(startTime, new Date(NaN))).toBeNull();
  });

  it('should return null without an end time', () => {
    expect(getEndTimeIfAfterStartTime(startTime)).toBeNull();
  });
});
