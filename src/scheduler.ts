const POLL_MS = 5 * 60_000;
const HOUR = 3_600_000;

export interface SchedulerOpts {
  intervalHours: () => number | Promise<number>;
  /** ISO timestamp of the oldest connection sync, or undefined when one never ran */
  getLastSyncAt: () => Promise<string | undefined>;
  onDue: () => void;
}

/**
 * Polls a persisted wall-clock timestamp instead of using one long timer, which a sleeping
 * machine or a throttled tab would silently skip. Returns the stop function.
 */
export function startScheduler({ intervalHours, getLastSyncAt, onDue }: SchedulerOpts): () => void {
  const check = async () => {
    try {
      const last = await getLastSyncAt();
      const every = Math.max(await intervalHours(), 1) * HOUR;
      if (!last || Date.now() - Date.parse(last) >= every) onDue();
    } catch {
      // Storage hiccup: the next poll retries.
    }
  };
  void check();
  const t = setInterval(() => void check(), POLL_MS);
  return () => clearInterval(t);
}
