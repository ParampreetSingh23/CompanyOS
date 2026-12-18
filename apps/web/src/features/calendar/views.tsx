'use client';

import { addMinutes, format, isSameDay, isSameMonth, set } from 'date-fns';
import { Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarOccurrence } from '@companyos/shared';
import { cn } from '@/lib/utils';
import { HOUR_PX, allDayDraft, daySegments, draftOn, eventsOn, type Draft } from './layout';

interface ViewProps {
  days: Date[];
  events: CalendarOccurrence[];
  onOpen: (occurrence: CalendarOccurrence) => void;
  onCreate: (draft: Draft) => void;
  /** Switch to the Day view for a date. */
  onDay: (day: Date) => void;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const shortTime = (d: Date) => format(d, d.getMinutes() ? 'h:mma' : 'ha').toLowerCase();
const hourLabel = (h: number) => format(set(new Date(), { hours: h, minutes: 0 }), 'h a');
const fullDay = (d: Date) => format(d, 'EEEE, MMMM d');

// Monochrome chips: an unanswered invitation is outlined, a declined one is struck through.
const tone = (o: CalendarOccurrence) =>
  o.myStatus === 'PENDING' ? 'border-dashed border-muted-soft bg-canvas text-ink'
  : o.myStatus === 'DECLINED' ? 'border-transparent bg-surface-card text-muted-soft line-through'
  : 'border-transparent bg-surface-card text-ink';
const statusNote = (o: CalendarOccurrence) => (o.myStatus === 'PENDING' ? ' (not answered)' : o.myStatus === 'DECLINED' ? ' (declined)' : '');

const MeetingMark = () => <Video className="size-3 shrink-0" aria-label="Video meeting" />;

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** One-line chip (month cells and the all-day row). Shows the start time unless the event began on an earlier day. */
function Chip({ o, day, onOpen }: { o: CalendarOccurrence; day: Date; onOpen: ViewProps['onOpen'] }) {
  const start = new Date(o.occurrenceStart);
  return (
    <button type="button" title={o.title} onClick={() => onOpen(o)} className={cn('relative flex h-[22px] w-full items-center gap-1 rounded-sm border px-1.5 text-left text-caption', tone(o))}>
      {!o.allDay && start >= day && <span className="shrink-0 font-normal text-muted">{shortTime(start)}</span>}
      {o.meeting && <MeetingMark />}
      <span className="truncate">{o.title}</span>
      <span className="sr-only">{statusNote(o)}</span>
    </button>
  );
}

function DayNumber({ day, today, muted, onDay }: { day: Date; today: boolean; muted?: boolean; onDay: ViewProps['onDay'] }) {
  return (
    <button
      type="button" onClick={() => onDay(day)} aria-label={`${fullDay(day)}: open day`} aria-current={today ? 'date' : undefined}
      className={cn('relative flex size-7 items-center justify-center rounded-full text-caption', today ? 'bg-primary text-on-primary' : cn('hover:bg-surface-card', muted ? 'text-muted-soft' : 'text-ink'))}
    >
      {format(day, 'd')}
    </button>
  );
}

// ---- Month ------------------------------------------------------------------

const MAX_CHIPS = 3;

export function MonthView({ days, anchor, events, onOpen, onCreate, onDay }: ViewProps & { anchor: Date }) {
  const now = useNow();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-7">
        {days.slice(0, 7).map((d) => <div key={d.getDay()} className="text-caption px-2 py-2 text-center text-muted sm:text-left">{format(d, 'EEE')}</div>)}
      </div>
      <div className="grid flex-1 auto-rows-[minmax(64px,1fr)] grid-cols-7 sm:auto-rows-[minmax(132px,1fr)]">
        {days.map((day) => {
          const { allDay, timed } = eventsOn(events, day);
          const all = [...allDay, ...timed];
          const inMonth = isSameMonth(day, anchor);
          return (
            <div key={day.getTime()} className={cn('relative flex min-w-0 flex-col items-center gap-0.5 border-l border-t border-hairline-soft p-1 sm:items-stretch [&:nth-child(7n+1)]:border-l-0', !inMonth && 'bg-surface-soft')}>
              {/* The whole cell behind its content creates an event on that day. */}
              <button type="button" aria-label={`New event on ${fullDay(day)}`} onClick={() => onCreate(draftOn(day))} className="absolute inset-0 focus-visible:-outline-offset-2" />
              <DayNumber day={day} today={isSameDay(day, now)} muted={!inMonth} onDay={onDay} />
              <ul className="relative hidden flex-col gap-0.5 sm:flex">
                {all.slice(0, MAX_CHIPS).map((o) => <li key={`${o.id}-${o.occurrenceStart}`}><Chip o={o} day={day} onOpen={onOpen} /></li>)}
                {all.length > MAX_CHIPS && <li><button type="button" onClick={() => onDay(day)} className="text-caption w-full rounded-sm px-1.5 text-left text-muted hover:bg-surface-card">+{all.length - MAX_CHIPS} more</button></li>}
              </ul>
              {/* Small screens: dots that open the day. */}
              {all.length > 0 && (
                <button type="button" onClick={() => onDay(day)} aria-label={`${all.length} ${all.length === 1 ? 'event' : 'events'} on ${fullDay(day)}: open day`} className="relative flex h-4 items-center gap-0.5 px-1 sm:hidden">
                  {all.slice(0, MAX_CHIPS).map((o) => <span key={`${o.id}-${o.occurrenceStart}`} className={cn('size-1.5 rounded-full', o.myStatus === 'DECLINED' ? 'bg-surface-strong' : 'bg-ink')} />)}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---- Week / Day -------------------------------------------------------------

export function TimeGrid({ days, events, onOpen, onCreate, onDay }: ViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const now = useNow();
  // Open on the working day rather than at midnight.
  useEffect(() => scroller.current?.scrollTo({ top: 7.5 * HOUR_PX }), []);
  const columns = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  const perDay = useMemo(() => days.map((day) => ({ day, ...eventsOn(events, day) })), [days, events]);

  return (
    <div ref={scroller} className="scroll-quiet min-h-0 flex-1 overflow-auto">
      <div className={cn(days.length > 1 && 'min-w-[720px]')}>
        {/* Sticky inside the scroller so the columns always line up with the grid below. */}
        <div className="sticky top-0 z-20 bg-canvas">
          <div className="grid" style={columns}>
            <div />
            {days.map((day) => (
              <div key={day.getTime()} className="flex flex-col items-center gap-0.5 border-l border-hairline-soft py-2">
                <span className="text-caption font-normal text-muted">{format(day, 'EEE')}</span>
                <DayNumber day={day} today={isSameDay(day, now)} onDay={onDay} />
              </div>
            ))}
          </div>
          <div className="grid border-y border-hairline" style={columns}>
            <div className="text-caption px-2 py-1.5 text-right font-normal text-muted-soft">All day</div>
            {perDay.map(({ day, allDay }) => (
              <div key={day.getTime()} className="relative flex min-h-8 min-w-0 flex-col gap-0.5 border-l border-hairline-soft p-1">
                <button type="button" aria-label={`New all-day event on ${fullDay(day)}`} onClick={() => onCreate(allDayDraft(day))} className="absolute inset-0 hover:bg-surface-soft focus-visible:-outline-offset-2" />
                {allDay.map((o) => <Chip key={`${o.id}-${o.occurrenceStart}`} o={o} day={day} onOpen={onOpen} />)}
              </div>
            ))}
          </div>
        </div>

        <div className="grid" style={{ ...columns, height: 24 * HOUR_PX }}>
          <div className="relative" aria-hidden>
            {HOURS.slice(1).map((h) => <span key={h} className="text-caption absolute right-2 -translate-y-1/2 whitespace-nowrap font-normal text-muted-soft" style={{ top: h * HOUR_PX }}>{hourLabel(h)}</span>)}
          </div>
          {perDay.map(({ day, timed }) => <DayColumn key={day.getTime()} day={day} timed={timed} now={now} onOpen={onOpen} onCreate={onCreate} />)}
        </div>
      </div>
    </div>
  );
}

function DayColumn({ day, timed, now, onOpen, onCreate }: { day: Date; timed: CalendarOccurrence[]; now: Date } & Pick<ViewProps, 'onOpen' | 'onCreate'>) {
  const segments = useMemo(() => daySegments(timed, day), [timed, day]);
  const create = (hour: number, minutes: number) => {
    const start = set(day, { hours: hour, minutes, seconds: 0, milliseconds: 0 });
    onCreate({ start, end: addMinutes(start, 30), allDay: false });
  };
  return (
    <div className="relative border-l border-hairline-soft">
      {/* Hour slots: the half that was clicked decides :00 or :30. Kept out of the tab order (24 stops per day);
          keyboard users create events with the New event button. */}
      {HOURS.map((h) => (
        <button
          key={h} type="button" tabIndex={-1} aria-label={`New event on ${fullDay(day)} at ${hourLabel(h)}`}
          onClick={(e) => create(h, e.nativeEvent.offsetY >= HOUR_PX / 2 ? 30 : 0)}
          className={cn('absolute inset-x-0 hover:bg-surface-soft', h > 0 && 'border-t border-hairline-soft')} style={{ top: h * HOUR_PX, height: HOUR_PX }}
        />
      ))}
      {segments.map(({ item: o, start, end, col, cols }) => {
        const from = new Date(o.occurrenceStart), to = new Date(o.occurrenceEnd);
        return (
          <button
            key={`${o.id}-${o.occurrenceStart}`} type="button" title={o.title} onClick={() => onOpen(o)}
            className={cn('absolute flex flex-col overflow-hidden rounded-sm border px-1.5 py-0.5 text-left text-caption ring-1 ring-canvas', tone(o))}
            style={{ top: (start / 60) * HOUR_PX, height: ((end - start) / 60) * HOUR_PX, left: `${(col / cols) * 100}%`, width: `${100 / cols}%` }}
          >
            <span className="flex items-center gap-1">{o.meeting && <MeetingMark />}<span className="truncate">{o.title}</span></span>
            <span className={cn('truncate font-normal text-muted', end - start < 45 && 'sr-only')}>{shortTime(from)} – {shortTime(to)}</span>
            <span className="sr-only">{statusNote(o)}</span>
          </button>
        );
      })}
      {isSameDay(day, now) && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t border-ink" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_PX }}>
          <span className="absolute -left-1 -top-1 size-2 rounded-full bg-ink" />
        </div>
      )}
    </div>
  );
}
