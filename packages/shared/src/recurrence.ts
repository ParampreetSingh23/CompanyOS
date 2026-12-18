export const RECURRENCE_FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];
export interface Recurrence {
  freq: RecurrenceFreq;
  interval: number;
  /** ISO date-time; last instant an occurrence may start. */
  until?: string | null;
}

const DAY = 86_400_000;

// ponytail: steps in UTC, so wall-clock time shifts by an hour across DST changes, and there is no
// BYDAY/COUNT/EXDATE. Swap in the `rrule` package with the organizer's timezone if those are needed.
function nth(start: Date, rec: Recurrence, i: number): Date | null {
  const n = i * rec.interval;
  if (rec.freq === 'DAILY') return new Date(start.getTime() + n * DAY);
  if (rec.freq === 'WEEKLY') return new Date(start.getTime() + n * 7 * DAY);
  const d = new Date(start);
  if (rec.freq === 'MONTHLY') d.setUTCMonth(start.getUTCMonth() + n);
  else d.setUTCFullYear(start.getUTCFullYear() + n);
  // The 31st does not exist every month and Feb 29 not every year: skip, as RRULE does.
  return d.getUTCDate() === start.getUTCDate() ? d : null;
}

/** Occurrences of an event that overlap [from, to). Non-recurring events yield at most one. */
export function expandOccurrences(
  start: Date,
  end: Date,
  rec: Recurrence | null | undefined,
  from: Date,
  to: Date,
  max = 500,
): { start: Date; end: Date }[] {
  const duration = end.getTime() - start.getTime();
  if (!rec) return end > from && start < to ? [{ start, end }] : [];
  const until = rec.until ? new Date(rec.until) : null;
  const out: { start: Date; end: Date }[] = [];
  let i = 0;
  if (rec.freq === 'DAILY' || rec.freq === 'WEEKLY') {
    const step = rec.interval * (rec.freq === 'DAILY' ? DAY : 7 * DAY);
    i = Math.max(0, Math.floor((from.getTime() - start.getTime() - duration) / step));
  }
  for (let guard = 0; guard < 5000 && out.length < max; guard++, i++) {
    const s = nth(start, rec, i);
    if (!s) continue;
    if (s >= to || (until && s > until)) break;
    const e = new Date(s.getTime() + duration);
    if (e > from) out.push({ start: s, end: e });
  }
  return out;
}

/** First occurrence starting strictly after `after`, or null when the series has ended. */
export function nextOccurrence(start: Date, rec: Recurrence | null | undefined, after: Date): Date | null {
  if (!rec) return start > after ? start : null;
  const horizon = new Date(after.getTime() + 5 * 366 * DAY);
  const hit = expandOccurrences(start, start, rec, after, horizon, 5).find((o) => o.start > after);
  return hit?.start ?? null;
}
