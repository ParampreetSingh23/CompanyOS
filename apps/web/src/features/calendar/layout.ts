import { addDays, addMinutes, addMonths, addWeeks, format, isSameMonth, isSameYear, isThisYear, isToday, roundToNearestMinutes, set, startOfDay, startOfMonth, startOfWeek } from 'date-fns';
import type { CalendarOccurrence } from '@companyos/shared';

export type View = 'month' | 'week' | 'day';
export const VIEWS: { value: View; label: string }[] = [{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }];
/** Prefill for the New event dialog. */
export interface Draft { start: Date; end: Date; allDay: boolean }

export const HOUR_PX = 48;
const WEEK = { weekStartsOn: 1 } as const;
// Short events still get a block tall enough to read and click.
const MIN_MINUTES = 25;

/** The days a view shows: a 6-week grid, one week, or one day. */
export function visibleDays(view: View, anchor: Date): Date[] {
  const start = view === 'month' ? startOfWeek(startOfMonth(anchor), WEEK) : view === 'week' ? startOfWeek(anchor, WEEK) : startOfDay(anchor);
  return Array.from({ length: view === 'month' ? 42 : view === 'week' ? 7 : 1 }, (_, i) => addDays(start, i));
}

export const shiftAnchor = (view: View, anchor: Date, by: number) => (view === 'month' ? addMonths(anchor, by) : view === 'week' ? addWeeks(anchor, by) : addDays(anchor, by));

export function rangeLabel(view: View, anchor: Date) {
  if (view === 'month') return format(anchor, 'MMMM yyyy');
  if (view === 'day') return format(anchor, isThisYear(anchor) ? 'EEEE, MMMM d' : 'EEEE, MMMM d, yyyy');
  const from = startOfWeek(anchor, WEEK), to = addDays(from, 6);
  if (!isSameYear(from, to)) return `${format(from, 'MMM d, yyyy')} – ${format(to, 'MMM d, yyyy')}`;
  return `${format(from, 'MMM d')} – ${format(to, isSameMonth(from, to) ? 'd, yyyy' : 'MMM d, yyyy')}`;
}

/** A timed draft on a given day: the next half hour when it is today, otherwise 09:00. */
export function draftOn(day: Date): Draft {
  const start = isToday(day) ? roundToNearestMinutes(new Date(), { nearestTo: 30, roundingMethod: 'ceil' }) : set(day, { hours: 9, minutes: 0, seconds: 0, milliseconds: 0 });
  return { start, end: addMinutes(start, 30), allDay: false };
}
export const allDayDraft = (day: Date): Draft => ({ start: startOfDay(day), end: set(day, { hours: 23, minutes: 59, seconds: 0, milliseconds: 0 }), allDay: true });

/** Occurrences that touch a local day, all-day ones first (the API already sorts by start). */
export function eventsOn(occurrences: CalendarOccurrence[], day: Date) {
  const from = day.getTime(), to = addDays(day, 1).getTime();
  const hits = occurrences.filter((o) => Date.parse(o.occurrenceStart) < to && Date.parse(o.occurrenceEnd) > from);
  return { allDay: hits.filter((o) => o.allDay), timed: hits.filter((o) => !o.allDay) };
}

export interface Placed<T> { item: T; start: number; end: number; col: number; cols: number }

/**
 * Side-by-side layout for overlapping blocks: each run of transitively overlapping items shares
 * a column count, and every item takes the first column that is free at its start.
 */
export function packColumns<T>(items: { item: T; start: number; end: number }[]): Placed<T>[] {
  const out: Placed<T>[] = [];
  let cluster: Placed<T>[] = [], ends: number[] = [], clusterEnd = -Infinity;
  const flush = () => { for (const p of cluster) p.cols = ends.length; out.push(...cluster); cluster = []; ends = []; };
  for (const it of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (it.start >= clusterEnd) flush();
    let col = ends.findIndex((end) => end <= it.start);
    if (col === -1) col = ends.length;
    ends[col] = it.end;
    clusterEnd = Math.max(clusterEnd, it.end);
    cluster.push({ ...it, col, cols: 1 });
  }
  flush();
  return out;
}

/** Timed occurrences of one day as blocks in minutes from local midnight, clipped to the day. */
export function daySegments(timed: CalendarOccurrence[], day: Date): Placed<CalendarOccurrence>[] {
  const next = addDays(day, 1);
  const minutes = (iso: string) => { const d = new Date(iso); return d <= day ? 0 : d >= next ? 1440 : d.getHours() * 60 + d.getMinutes(); };
  return packColumns(timed.map((item) => {
    const start = Math.min(minutes(item.occurrenceStart), 1440 - MIN_MINUTES);
    return { item, start, end: Math.max(minutes(item.occurrenceEnd), start + MIN_MINUTES) };
  }));
}
