import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startScheduler } from './scheduler';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-10-22T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function run(last: string | undefined, hours = 6) {
  const onDue = vi.fn();
  const stop = startScheduler({
    intervalHours: () => hours,
    getLastSyncAt: async () => last,
    onDue,
  });
  return { onDue, stop };
}

describe('scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('checks immediately: due when never synced or older than the interval', async () => {
    const never = run(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(never.onDue).toHaveBeenCalledTimes(1);
    const old = run(ago(7 * HOUR));
    await vi.advanceTimersByTimeAsync(0);
    expect(old.onDue).toHaveBeenCalledTimes(1);
    never.stop();
    old.stop();
  });

  it('is not due inside the interval, then becomes due on a later poll', async () => {
    const s = run(ago(5 * HOUR + 58 * 60_000));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.onDue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(s.onDue).toHaveBeenCalledTimes(1);
    s.stop();
  });

  it('never polls more often than hourly, whatever the setting', async () => {
    const s = run(ago(30 * 60_000), 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.onDue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(25 * 60_000);
    expect(s.onDue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(s.onDue).toHaveBeenCalled();
    s.stop();
  });

  it('stop ends the polling', async () => {
    const s = run(ago(0));
    await vi.advanceTimersByTimeAsync(0);
    s.stop();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(s.onDue).not.toHaveBeenCalled();
  });
});
