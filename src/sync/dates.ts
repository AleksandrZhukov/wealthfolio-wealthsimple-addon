// Fixed zone: the date is part of WF's idempotency hash, so it must not depend
// on the host machine's timezone.
const toronto = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * WS stamps date-only rows (bank transfers, interest, ...) at Toronto midnight. Those go to WF as a
 * bare date so the host pins them to midnight in the user's zone; sending the instant would show
 * them on the previous day for anyone west of Toronto. Everything else keeps its real time.
 */
export function toWfDate(occurredAt: string): string {
  const d = new Date(occurredAt);
  const p = Object.fromEntries(toronto.formatToParts(d).map((x) => [x.type, x.value]));
  const midnight =
    p.hour === '00' && p.minute === '00' && p.second === '00' && d.getUTCMilliseconds() === 0;
  return midnight ? `${p.year}-${p.month}-${p.day}` : d.toISOString();
}
