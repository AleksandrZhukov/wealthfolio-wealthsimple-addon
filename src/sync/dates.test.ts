import { describe, expect, it } from 'vitest';
import { toWfDate } from './dates';

describe('toWfDate', () => {
  it('keeps the real time as a UTC instant', () => {
    expect(toWfDate('2026-10-17T03:11:36.000000+00:00')).toBe('2026-10-17T03:11:36.000Z');
    expect(toWfDate('2026-10-15T21:12:19.809000+00:00')).toBe('2026-10-15T21:12:19.809Z');
    expect(toWfDate('2026-01-01T00:00:00Z')).toBe('2026-01-01T00:00:00.000Z');
  });
  it('sends Toronto-midnight rows as a bare Toronto date, across daylight saving', () => {
    expect(toWfDate('2026-10-16T04:00:00.000000+00:00')).toBe('2026-10-16');
    expect(toWfDate('2026-01-01T05:00:00Z')).toBe('2026-01-01');
    expect(toWfDate('2026-01-01T04:00:00Z')).toBe('2026-01-01T04:00:00.000Z');
    expect(toWfDate('2026-01-01T05:00:00.001Z')).toBe('2026-01-01T05:00:00.001Z');
  });
});
