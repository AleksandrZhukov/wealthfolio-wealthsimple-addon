import { describe, expect, it } from 'vitest';
import { toWfDate } from './dates';

describe('toWfDate', () => {
  it('uses the Toronto calendar day, not UTC', () => {
    expect(toWfDate('2026-10-17T03:11:36.000000+00:00')).toBe('2026-10-16');
    expect(toWfDate('2026-01-01T04:59:59Z')).toBe('2025-12-31');
    expect(toWfDate('2026-01-01T05:00:00Z')).toBe('2026-01-01');
  });
  it('handles daylight saving (UTC-4) and offsets in the input', () => {
    expect(toWfDate('2026-07-01T03:59:00Z')).toBe('2026-06-30');
    expect(toWfDate('2026-07-01T04:00:00Z')).toBe('2026-07-01');
    expect(toWfDate('2026-10-16T04:00:00.000000+00:00')).toBe('2026-10-16');
  });
});
