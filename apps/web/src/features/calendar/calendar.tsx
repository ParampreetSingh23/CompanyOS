'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { addDays, format, isToday, isValid, parseISO, startOfDay } from 'date-fns';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { CalendarEvent, CalendarOccurrence } from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { Card, PageHeader, PillTabs, QueryBoundary, Spinner } from '@/components/ui/display';
import { api } from '@/lib/api';
import { useQueryParams } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { EventDetails, EventForm } from './event-dialogs';
import { VIEWS, draftOn, rangeLabel, shiftAnchor, visibleDays, type Draft, type View } from './layout';
import { MonthView, TimeGrid } from './views';

export function Calendar() {
  const params = useQueryParams();
  const view: View = VIEWS.find((v) => v.value === params.get('view'))?.value ?? 'month';
  const dateParam = params.get('date');
  const anchor = useMemo(() => {
    const parsed = dateParam ? parseISO(dateParam) : null;
    return startOfDay(parsed && isValid(parsed) ? parsed : new Date());
  }, [dateParam]);
  const days = useMemo(() => visibleDays(view, anchor), [view, anchor]);
  const from = days[0]!.toISOString(), to = addDays(days[days.length - 1]!, 1).toISOString();

  const events = useQuery({
    queryKey: ['calendar', 'events', from, to],
    queryFn: () => api<CalendarOccurrence[]>('/calendar/events', { query: { from, to } }),
    placeholderData: keepPreviousData,
  });

  // Today and the month view are the defaults, so they stay out of the URL.
  const show = (next: { view?: View; date?: Date }, replace = false) => {
    const v = next.view ?? view, d = next.date ?? anchor;
    params.set({ view: v === 'month' ? null : v, date: isToday(d) ? null : format(d, 'yyyy-MM-dd') }, { replace });
  };

  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  // Which occurrence of a series was clicked; a deep link falls back to the first one in view.
  const [clickedStart, setClickedStart] = useState<string | null>(null);
  const eventId = params.get('event');
  const occurrence = eventId ? events.data?.find((o) => o.id === eventId && o.occurrenceStart === clickedStart) ?? events.data?.find((o) => o.id === eventId) : undefined;

  const wantsNew = params.get('new') === 'event';
  useEffect(() => {
    if (!wantsNew) return;
    setDraft(draftOn(anchor));
    params.set({ new: null }, { replace: true });
  }, [wantsNew]); // eslint-disable-line react-hooks/exhaustive-deps

  const viewProps = {
    days,
    onOpen: (o: CalendarOccurrence) => { setClickedStart(o.occurrenceStart); params.set({ event: o.id }, { replace: true }); },
    onCreate: setDraft,
    onDay: (day: Date) => show({ view: 'day', date: day }),
  };

  return (
    <div className={cn('mx-auto flex w-full max-w-[1200px] flex-col gap-5 p-6 md:p-8', view === 'month' ? 'min-h-full' : 'h-full min-h-[560px]')}>
      <PageHeader title="Calendar" actions={<Button onClick={() => setDraft(draftOn(anchor))}><Plus className="size-4" />New event</Button>} />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => show({ date: new Date() }, true)}>Today</Button>
        <IconButton label={`Previous ${view}`} onClick={() => show({ date: shiftAnchor(view, anchor, -1) }, true)}><ChevronLeft /></IconButton>
        <IconButton label={`Next ${view}`} onClick={() => show({ date: shiftAnchor(view, anchor, 1) }, true)}><ChevronRight /></IconButton>
        <h2 aria-live="polite" className="text-title-md ml-1 text-ink">{rangeLabel(view, anchor)}</h2>
        {events.isFetching && !events.isPending && <Spinner className="size-4" label="Updating events" />}
        <PillTabs label="Calendar view" className="ml-auto" value={view} onChange={(v) => show({ view: v })} tabs={VIEWS} />
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <QueryBoundary query={events}>
          {(data) => (view === 'month' ? <MonthView {...viewProps} events={data} anchor={anchor} /> : <TimeGrid {...viewProps} events={data} />)}
        </QueryBoundary>
      </Card>

      {eventId && <EventDetails eventId={eventId} occurrence={occurrence} rangeReady={!events.isPending} onClose={() => params.set({ event: null }, { replace: true })} onEdit={setEditing} />}
      {(draft || editing) && <EventForm event={editing ?? undefined} draft={draft ?? undefined} onClose={() => { setDraft(null); setEditing(null); }} />}
    </div>
  );
}
