// Fixed zone: the date is part of WF's idempotency hash, so it must not depend
// on the host machine's timezone.
const toronto = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function toWfDate(occurredAt: string): string {
  return toronto.format(new Date(occurredAt));
}
