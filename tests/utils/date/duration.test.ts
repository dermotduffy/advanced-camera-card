import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getDurationString,
  getSecondsRemaining,
} from '../../../src/utils/date/duration';

describe('getDurationString', () => {
  it('should return duration', () => {
    const start = new Date(2023, 3, 14, 13, 35, 0);
    const end = new Date(2023, 3, 14, 15, 37, 20);
    expect(getDurationString(start, end)).toBe('2h 2m 20s');
  });
  it('should return very short duration', () => {
    const start = new Date(2023, 3, 14, 13, 35, 10);
    const end = new Date(2023, 3, 14, 13, 35, 12);
    expect(getDurationString(start, end)).toBe('2s');
  });
  it('should return 0s for no delta', () => {
    const start = new Date(2023, 3, 14, 13, 35, 10);
    expect(getDurationString(start, start)).toBe('0s');
  });
});

describe('getSecondsRemaining', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return the seconds left of a duration', () => {
    expect(getSecondsRemaining(new Date('2026-12-15T11:59:40'), 60)).toBe(40);
  });

  it('should return zero at the moment a duration ends', () => {
    expect(getSecondsRemaining(new Date('2026-12-15T11:59:00'), 60)).toBe(0);
  });

  it('should return negative seconds after a duration ends', () => {
    expect(getSecondsRemaining(new Date('2026-12-15T11:58:30'), 60)).toBe(-30);
  });
});
