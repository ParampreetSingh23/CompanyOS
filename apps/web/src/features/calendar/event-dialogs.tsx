'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, isSameDay, set, startOfDay } from 'date-fns';
import { AlignLeft, Bell, Clock, MapPin, Pencil, Trash2, User, Users, Video } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import {
  RECURRENCE_FREQS, createEventSchema,
  type AttendeeStatus, type CalendarEvent, type CalendarOccurrence, type Recurrence, type RecurrenceFreq, type UserSummary,
} from '@companyos/shared';
import { Button, ButtonLink } from '@/components/ui/button';
import { Badge, ErrorState, LoadingBlock, UserCell } from '@/components/ui/display';
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { UserPicker } from '@/components/ui/user-picker';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { formatTime, fromLocalInput, toLocalInput } from '@/lib/utils';
import type { Draft } from './layout';

const FREQ: Record<RecurrenceFreq, { label: string; adverb: string; unit: string }> = {
  DAILY: { label: 'Daily', adverb: 'daily', unit: 'day' },
  WEEKLY: { label: 'Weekly', adverb: 'weekly', unit: 'week' },
  MONTHLY: { label: 'Monthly', adverb: 'monthly', unit: 'month' },
  YEARLY: { label: 'Yearly', adverb: 'yearly', unit: 'year' },
};
const REMINDERS: [minutes: number, label: string][] = [
  [0, 'At start'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before'],
];
const RESPONSES: Record<AttendeeStatus, { label: string; tone: 'success' | 'warning' | 'error' | 'neutral' }> = {
  ACCEPTED: { label: 'Accepted', tone: 'success' },
  TENTATIVE: { label: 'Tentative', tone: 'warning' },
  DECLINED: { label: 'Declined', tone: 'error' },
  PENDING: { label: 'No answer yet', tone: 'neutral' },
};
const ANSWERS = [['ACCEPTED', 'Accept'], ['TENTATIVE', 'Tentative'], ['DECLINED', 'Decline']] as const;
type Answer = (typeof ANSWERS)[number][0];

const reminderLabel = (minutes: number) => REMINDERS.find(([m]) => m === minutes)?.[1] ?? `${minutes} minutes before`;
const dateInput = (iso: string) => format(new Date(iso), 'yyyy-MM-dd');
/** ISO string for a local date/time input value, or '' when it is not a real date (the schema then reports it). */
const toIso = (local: string) => { const d = new Date(local); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };

function recurrenceLabel(r: Recurrence) {
  const every = r.interval === 1 ? `Repeats ${FREQ[r.freq].adverb}` : `Repeats every ${r.interval} ${FREQ[r.freq].unit}s`;
  return r.until ? `${every} until ${format(new Date(r.until), 'MMM d, yyyy')}` : every;
}

function whenLabel(start: Date, end: Date, allDay: boolean) {
  if (isSameDay(start, end)) return `${format(start, 'EEEE, MMMM d, yyyy')} · ${allDay ? 'All day' : `${formatTime(start)} – ${formatTime(end)}`}`;
  return allDay ? `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')} · All day` : `${format(start, 'MMM d, p')} – ${format(end, 'MMM d, yyyy, p')}`;
}

function useRefreshCalendar() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

function Row({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 text-muted [&_svg]:size-4">{icon}</span>
      <div className="min-w-0 flex-1"><dt className="sr-only">{label}</dt><dd className="text-body-sm break-words text-ink">{children}</dd></div>
    </div>
  );
}

// ---- details ----------------------------------------------------------------

interface DetailsProps {
  eventId: string;
  /** The clicked occurrence, when the event is inside the loaded range. Otherwise the event is fetched by id. */
  occurrence: CalendarOccurrence | undefined;
  /** False while the visible range is still loading, so a deep link does not fetch what is about to arrive. */
  rangeReady: boolean;
  onClose: () => void;
  onEdit: (event: CalendarEvent) => void;
}

export function EventDetails({ eventId, occurrence, rangeReady, onClose, onEdit }: DetailsProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshCalendar();
  const single = useQuery({ queryKey: ['calendar', 'event', eventId], queryFn: () => api<CalendarEvent>(`/calendar/events/${eventId}`), enabled: rangeReady && !occurrence });
  const event: CalendarEvent | undefined = occurrence ?? single.data;

  const respond = useMutation({
    mutationFn: (status: Answer) => api(`/calendar/events/${eventId}/respond`, { body: { status } }),
    onSuccess: refresh,
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: () => api(`/calendar/events/${eventId}`, { method: 'DELETE' }),
    onSuccess: () => { refresh(); toast.success('Event deleted'); onClose(); },
    onError: toast.error,
  });

  const confirmDelete = async (e: CalendarEvent) => {
    const ok = await confirm({
      title: e.recurrence ? 'Delete the whole series?' : 'Delete this event?',
      message: `${e.recurrence ? `“${e.title}” repeats. This deletes every occurrence in the series, not just this one.` : `“${e.title}” is removed from everyone’s calendar.`}${e.meeting ? ' Its video meeting is cancelled too.' : ''}${e.attendees.length ? ' Attendees are notified.' : ''}`,
      confirmLabel: e.recurrence ? 'Delete series' : 'Delete event',
    });
    if (ok) remove.mutate();
  };

  const organizer = event?.myStatus === 'ORGANIZER';
  const answer = respond.isPending ? respond.variables : event?.myStatus;
  return (
    <Modal
      open onClose={onClose} title={event?.title ?? 'Event'}
      footer={event && (organizer || event.meeting) && <>
        {organizer && <Button variant="danger" loading={remove.isPending} onClick={() => void confirmDelete(event)}><Trash2 className="size-4" />Delete</Button>}
        {organizer && <Button variant="secondary" onClick={() => onEdit(event)}><Pencil className="size-4" />Edit</Button>}
        {event.meeting && <ButtonLink href={`/meet/${event.meeting.code}`}><Video className="size-4" />Join meeting</ButtonLink>}
      </>}
    >
      {!event ? (single.error ? <ErrorState error={single.error} onRetry={() => void single.refetch()} /> : <LoadingBlock />) : (
        <div className="flex flex-col gap-5">
          <dl className="flex flex-col gap-4">
            <Row icon={<Clock />} label="When">
              {whenLabel(new Date(occurrence?.occurrenceStart ?? event.startsAt), new Date(occurrence?.occurrenceEnd ?? event.endsAt), event.allDay)}
              {event.recurrence && <span className="block text-muted">{recurrenceLabel(event.recurrence)}</span>}
            </Row>
            {event.location && <Row icon={<MapPin />} label="Location">{event.location}</Row>}
            {event.description && <Row icon={<AlignLeft />} label="Description"><span className="whitespace-pre-wrap text-body">{event.description}</span></Row>}
            {event.reminderMinutes !== null && <Row icon={<Bell />} label="Reminder">Reminder: {reminderLabel(event.reminderMinutes).toLowerCase()}</Row>}
            <Row icon={<User />} label="Organizer"><UserCell user={event.organizer} subtitle="Organizer" /></Row>
            {event.attendees.length > 0 && (
              <Row icon={<Users />} label="Attendees">
                <ul className="flex flex-col gap-3">
                  {event.attendees.map((a) => (
                    <li key={a.user.id} className="flex items-center justify-between gap-3">
                      <UserCell user={a.user} />
                      <Badge tone={RESPONSES[a.status].tone}>{RESPONSES[a.status].label}</Badge>
                    </li>
                  ))}
                </ul>
              </Row>
            )}
          </dl>
          {!organizer && (
            <div role="group" aria-label="Your answer" className="flex flex-wrap items-center gap-2 border-t border-hairline-soft pt-4">
              <span className="text-caption mr-auto text-muted">{event.myStatus === 'PENDING' ? 'Will you attend?' : 'Your answer'}</span>
              {ANSWERS.map(([status, label]) => (
                <Button key={status} size="sm" variant={answer === status ? 'primary' : 'secondary'} aria-pressed={answer === status} disabled={respond.isPending} onClick={() => respond.mutate(status)}>{label}</Button>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ---- create / edit ----------------------------------------------------------

type EventValues = z.output<typeof createEventSchema>;

/** New event (from `draft`) or edit of an existing one. Mount it only while open so each use starts from fresh values. */
export function EventForm({ event, draft, onClose }: { event?: CalendarEvent; draft?: Draft; onClose: () => void }) {
  const me = useMe();
  const { can } = useAuth();
  const toast = useToast();
  const refresh = useRefreshCalendar();
  const [attendees, setAttendees] = useState<UserSummary[]>(event?.attendees.map((a) => a.user) ?? []);
  // The create schema validates both modes: the form always holds every field, and an edit simply omits `withMeeting`.
  const { register, control, handleSubmit, watch, setValue, getValues, formState: { errors } } = useForm({
    resolver: zodResolver(createEventSchema),
    defaultValues: {
      title: event?.title ?? '', location: event?.location ?? '', description: event?.description ?? '',
      startsAt: event?.startsAt ?? draft?.start.toISOString() ?? '', endsAt: event?.endsAt ?? draft?.end.toISOString() ?? '',
      allDay: event?.allDay ?? draft?.allDay ?? false,
      recurrence: event?.recurrence ?? null, reminderMinutes: event ? event.reminderMinutes : 10, withMeeting: false,
    },
  });
  const allDay = watch('allDay') ?? false;
  const recurrence = watch('recurrence');
  const reminders = event?.reminderMinutes != null && !REMINDERS.some(([m]) => m === event.reminderMinutes) ? [...REMINDERS, [event.reminderMinutes, reminderLabel(event.reminderMinutes)] as const] : REMINDERS;

  const save = useMutation({
    mutationFn: (values: EventValues) => {
      const body = { ...values, attendeeIds: attendees.map((u) => u.id) };
      return event
        ? api<CalendarEvent>(`/calendar/events/${event.id}`, { method: 'PATCH', body: { ...body, withMeeting: undefined } })
        : api<CalendarEvent>('/calendar/events', { body });
    },
    onSuccess: () => { refresh(); toast.success(event ? 'Event updated' : 'Event created'); onClose(); },
    onError: toast.error,
  });

  const toggleAllDay = (on: boolean) => {
    const start = new Date(getValues('startsAt') || Date.now()), end = new Date(getValues('endsAt') || start);
    setValue('allDay', on);
    setValue('startsAt', (on ? startOfDay(start) : set(start, { hours: 9, minutes: 0 })).toISOString());
    setValue('endsAt', set(end, on ? { hours: 23, minutes: 59, seconds: 0, milliseconds: 0 } : { hours: 9, minutes: 30 }).toISOString(), { shouldValidate: true });
  };
  // Moving the start keeps the duration, so the end never silently falls before it.
  const moveStart = (next: string) => {
    const delta = Date.parse(next) - Date.parse(getValues('startsAt')), end = Date.parse(getValues('endsAt'));
    setValue('startsAt', next, { shouldValidate: true });
    if (delta && !Number.isNaN(end)) setValue('endsAt', new Date(end + delta).toISOString(), { shouldValidate: true });
  };

  const when = (name: 'startsAt' | 'endsAt', label: string) => (
    <Controller
      control={control} name={name}
      render={({ field, fieldState }) => {
        const change = (iso: string) => (name === 'startsAt' ? moveStart(iso) : field.onChange(iso));
        return (
          <Field label={label} error={fieldState.error?.message}>
            {(a) => allDay
              ? <Input {...a} type="date" value={field.value ? dateInput(field.value) : ''} onChange={(e) => change(toIso(`${e.target.value}T${name === 'startsAt' ? '00:00' : '23:59'}`))} />
              : <Input {...a} type="datetime-local" value={field.value ? toLocalInput(field.value) : ''} onChange={(e) => change(e.target.value ? fromLocalInput(e.target.value) : '')} />}
          </Field>
        );
      }}
    />
  );

  return (
    <Modal
      open onClose={onClose} title={event ? 'Edit event' : 'New event'} size="lg"
      description={event?.recurrence ? 'This event repeats. Changes apply to every occurrence in the series; the dates below are those of the first one.' : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="event-form" loading={save.isPending}>{event ? 'Save changes' : 'Create event'}</Button></>}
    >
      <form id="event-form" noValidate className="flex flex-col gap-4" onSubmit={handleSubmit((v) => save.mutate(v))}>
        <Field label="Title" error={errors.title?.message}>{(a) => <Input {...a} autoFocus {...register('title')} />}</Field>
        <Switch checked={allDay} onChange={toggleAllDay} label="All day" />
        <div className="grid gap-4 sm:grid-cols-2">{when('startsAt', allDay ? 'First day' : 'Starts')}{when('endsAt', allDay ? 'Last day' : 'Ends')}</div>
        <Field label="Location" error={errors.location?.message}>{(a) => <Input {...a} placeholder="Room, address or link" {...register('location')} />}</Field>
        <Field label="Description" error={errors.description?.message}>{(a) => <Textarea rows={3} {...a} {...register('description')} />}</Field>
        <Field label="Attendees" hint={event?.meeting ? 'People you add are invited to the video meeting as well.' : undefined}>
          {(a) => <UserPicker {...a} value={attendees} onChange={setAttendees} excludeIds={[me.id]} placeholder="Invite people…" />}
        </Field>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Repeat">
            {(a) => (
              <Select {...a} value={recurrence?.freq ?? ''} onChange={(e) => setValue('recurrence', e.target.value ? { freq: e.target.value as RecurrenceFreq, interval: recurrence?.interval ?? 1, until: recurrence?.until ?? null } : null)}>
                <option value="">Does not repeat</option>
                {RECURRENCE_FREQS.map((f) => <option key={f} value={f}>{FREQ[f].label}</option>)}
              </Select>
            )}
          </Field>
          {recurrence && <>
            <Field label={`Every (${FREQ[recurrence.freq].unit}s)`}>
              {(a) => <Input {...a} type="number" min={1} max={52} value={recurrence.interval ?? 1} onChange={(e) => setValue('recurrence', { ...recurrence, interval: Math.min(52, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />}
            </Field>
            <Field label="Until (optional)">
              {(a) => <Input {...a} type="date" value={recurrence.until ? dateInput(recurrence.until) : ''} onChange={(e) => setValue('recurrence', { ...recurrence, until: toIso(`${e.target.value}T23:59:59`) || null })} />}
            </Field>
          </>}
        </div>

        <Controller
          control={control} name="reminderMinutes"
          render={({ field }) => (
            <Field label="Reminder" className="sm:w-1/2">
              {(a) => (
                <Select {...a} value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))}>
                  <option value="">None</option>
                  {reminders.map(([minutes, label]) => <option key={minutes} value={minutes}>{label}</option>)}
                </Select>
              )}
            </Field>
          )}
        />
        {!event && can('meetings.host') && (
          <Switch checked={watch('withMeeting') ?? false} onChange={(on) => setValue('withMeeting', on)} label="Add a video meeting" description="Creates a meeting room for this event and invites the attendees to it." />
        )}
      </form>
    </Modal>
  );
}
