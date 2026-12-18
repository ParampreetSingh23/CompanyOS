import { Prisma, prisma } from '@companyos/database';
import {
  createEventSchema, eventsQuery, expandOccurrences, nextOccurrence, respondEventSchema, updateEventSchema,
  type CalendarEvent, type CalendarOccurrence, type Recurrence,
} from '@companyos/shared';
import type { AuthUser } from '../lib/auth';
import { audit, notify, userSelect } from '../lib/common';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { createRouter } from '../lib/http';
import { scheduleReminder } from '../lib/queue';
import { createMeeting } from './meetings';

export const calendar = createRouter('Calendar', '/calendar');

const eventSelect = {
  id: true, title: true, description: true, location: true, startsAt: true, endsAt: true, allDay: true, recurrence: true,
  reminderMinutes: true, organizerId: true,
  organizer: { select: userSelect },
  attendees: { select: { status: true, user: { select: userSelect } }, orderBy: { user: { name: 'asc' } } },
  meeting: { select: { id: true, code: true } },
} satisfies Prisma.CalendarEventSelect;
type EventRow = Prisma.CalendarEventGetPayload<{ select: typeof eventSelect }>;

const toEvent = (userId: string, { organizerId, ...e }: EventRow) => ({
  ...e,
  myStatus: organizerId === userId ? 'ORGANIZER' : e.attendees.find((a) => a.user.id === userId)?.status ?? 'PENDING',
}) as unknown as CalendarEvent;

/** A personal calendar: events you organize or are invited to. */
const mine = (user: AuthUser): Prisma.CalendarEventWhereInput =>
  ({ organizationId: user.organizationId, deletedAt: null, OR: [{ organizerId: user.id }, { attendees: { some: { userId: user.id } } }] });

/** Concrete occurrences (recurrences expanded) of the user's events inside [from, to). */
export async function listOccurrences(user: AuthUser, from: Date, to: Date): Promise<CalendarOccurrence[]> {
  const rows = await prisma.calendarEvent.findMany({
    where: { AND: [mine(user), { startsAt: { lt: to } }, { OR: [{ endsAt: { gt: from } }, { recurrence: { not: Prisma.DbNull } }] }] },
    select: eventSelect, take: 2000,
  });
  return rows
    .flatMap((row) => expandOccurrences(row.startsAt, row.endsAt, row.recurrence as Recurrence | null, from, to)
      .map((o) => ({ ...toEvent(user.id, row), occurrenceStart: o.start.toISOString(), occurrenceEnd: o.end.toISOString() })))
    .sort((a, b) => a.occurrenceStart.localeCompare(b.occurrenceStart));
}

/** Queues the reminder for the next upcoming occurrence (or cancels it). */
async function scheduleEventReminder(event: { id: string; startsAt: Date; recurrence: unknown; reminderMinutes: number | null }) {
  if (event.reminderMinutes === null) return scheduleReminder(event.id, null);
  const lead = event.reminderMinutes * 60_000;
  const next = nextOccurrence(event.startsAt, event.recurrence as Recurrence | null, new Date(Date.now() + lead + 1000));
  await scheduleReminder(event.id, next ? new Date(next.getTime() - lead) : null);
}

/** Reminder job: notify everyone still attending, then queue the next occurrence of a recurring event. */
export async function fireReminder(eventId: string) {
  const e = await prisma.calendarEvent.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { id: true, title: true, startsAt: true, recurrence: true, reminderMinutes: true, organizerId: true, meetingId: true, attendees: { where: { status: { not: 'DECLINED' } }, select: { userId: true } } },
  });
  if (!e || e.reminderMinutes === null) return;
  await notify({
    userIds: [e.organizerId, ...e.attendees.map((a) => a.userId)],
    type: e.meetingId ? 'MEETING_REMINDER' : 'EVENT_REMINDER',
    title: e.reminderMinutes ? `${e.title} starts in ${e.reminderMinutes} min` : `${e.title} is starting`,
    link: e.meetingId ? `/meetings?meeting=${e.meetingId}` : `/calendar?event=${e.id}`,
  });
  await scheduleEventReminder(e);
}

async function loadOwnEvent(user: AuthUser, id: string) {
  const e = await prisma.calendarEvent.findFirst({ where: { ...mine(user), id }, select: eventSelect });
  if (!e) throw notFound('Event');
  if (e.organizerId !== user.id) throw forbidden('Only the organizer can change this event');
  return e;
}

async function assertAttendees(user: AuthUser, ids: string[]) {
  const unique = [...new Set(ids.filter((id) => id !== user.id))];
  if ((await prisma.user.count({ where: { id: { in: unique }, organizationId: user.organizationId, status: 'ACTIVE', deletedAt: null } })) !== unique.length) throw badRequest('Some invitees are not active members of this organization');
  return unique;
}

calendar.get('/events', { summary: 'Your events in a time window, with recurrences expanded', perm: 'calendar.use', query: eventsQuery }, async ({ user, query }) => {
  const from = new Date(query.from), to = new Date(query.to);
  if (to <= from || to.getTime() - from.getTime() > 100 * 86_400_000) throw badRequest('Choose a window of at most 100 days');
  return listOccurrences(user, from, to);
});

calendar.post('/events', { summary: 'Create an event, optionally with a video meeting', perm: 'calendar.use', body: createEventSchema }, async ({ user, body, req }) => {
  const attendeeIds = await assertAttendees(user, body.attendeeIds);
  const startsAt = new Date(body.startsAt), endsAt = new Date(body.endsAt);
  let meetingId: string | undefined;
  if (body.withMeeting) {
    if (!user.can('meetings.host')) throw forbidden('Your role cannot host meetings');
    // The calendar event created below is this meeting's calendar entry, so the meeting must not create its own.
    meetingId = (await createMeeting(user, { title: body.title, description: body.description, scheduledStart: startsAt, scheduledEnd: endsAt, participantIds: attendeeIds, skipCalendar: true })).id;
  }
  const e = await prisma.calendarEvent.create({
    data: {
      organizationId: user.organizationId, organizerId: user.id, title: body.title, description: body.description, location: body.location,
      startsAt, endsAt, allDay: body.allDay, recurrence: body.recurrence ?? Prisma.DbNull, reminderMinutes: body.reminderMinutes ?? null, meetingId,
      attendees: { create: attendeeIds.map((userId) => ({ userId })) },
    },
    select: eventSelect,
  });
  await scheduleEventReminder(e);
  // Meeting invitations were already sent by createMeeting.
  if (!meetingId) await notify({ userIds: attendeeIds, type: 'EVENT_INVITE', title: `${user.name} invited you to ${e.title}`, body: `Starts ${startsAt.toISOString()}`, link: `/calendar?event=${e.id}` });
  await audit(user, 'event.create', 'event', e.id, { title: e.title }, req.ip);
  return toEvent(user.id, e);
});

calendar.get('/events/:id', { summary: 'One event', perm: 'calendar.use' }, async ({ user, params }) => {
  const e = await prisma.calendarEvent.findFirst({ where: { ...mine(user), id: params.id }, select: eventSelect });
  if (!e) throw notFound('Event');
  return toEvent(user.id, e);
});

calendar.patch('/events/:id', { summary: 'Update an event (organizer)', perm: 'calendar.use', body: updateEventSchema }, async ({ user, body, params, req }) => {
  const current = await loadOwnEvent(user, params.id!);
  const { attendeeIds, recurrence, startsAt, endsAt, ...rest } = body;
  const start = startsAt ? new Date(startsAt) : current.startsAt, end = endsAt ? new Date(endsAt) : current.endsAt;
  if (end <= start) throw badRequest('End must be after start');
  const next = attendeeIds ? await assertAttendees(user, attendeeIds) : null;
  const existing = new Set(current.attendees.map((a) => a.user.id));
  const added = next?.filter((id) => !existing.has(id)) ?? [];

  const e = await prisma.calendarEvent.update({
    where: { id: current.id },
    data: {
      ...rest, startsAt: start, endsAt: end,
      recurrence: recurrence === undefined ? undefined : recurrence ?? Prisma.DbNull,
      // Keep the responses of people who stay invited.
      attendees: next ? { deleteMany: { userId: { notIn: next } }, create: added.map((userId) => ({ userId })) } : undefined,
      meeting: current.meeting ? { update: { title: rest.title, scheduledStart: start, scheduledEnd: end } } : undefined,
    },
    select: eventSelect,
  });
  if (current.meeting && added.length) await prisma.meetingParticipant.createMany({ data: added.map((userId) => ({ meetingId: current.meeting!.id, userId })), skipDuplicates: true });
  await scheduleEventReminder(e);
  await notify({ userIds: added, type: current.meeting ? 'MEETING_INVITE' : 'EVENT_INVITE', title: `${user.name} invited you to ${e.title}`, body: `Starts ${start.toISOString()}`, link: `/calendar?event=${e.id}` });
  await audit(user, 'event.update', 'event', e.id, { fields: Object.keys(body) }, req.ip);
  return toEvent(user.id, e);
});

calendar.delete('/events/:id', { summary: 'Delete an event (organizer); cancels its meeting', perm: 'calendar.use' }, async ({ user, params, req }) => {
  const e = await loadOwnEvent(user, params.id!);
  await prisma.$transaction([
    prisma.calendarEvent.update({ where: { id: e.id }, data: { deletedAt: new Date() } }),
    ...(e.meeting ? [prisma.meeting.updateMany({ where: { id: e.meeting.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', endedAt: new Date() } })] : []),
  ]);
  await scheduleReminder(e.id, null);
  await notify({ userIds: e.attendees.map((a) => a.user.id), type: 'EVENT_INVITE', title: `${e.title} was cancelled`, link: '/calendar' });
  await audit(user, 'event.delete', 'event', e.id, { title: e.title }, req.ip);
});

calendar.post('/events/:id/respond', { summary: 'Accept, decline or tentatively accept an invitation', perm: 'calendar.use', body: respondEventSchema }, async ({ user, body, params }) => {
  const { count } = await prisma.calendarAttendee.updateMany({ where: { eventId: params.id, userId: user.id, event: { deletedAt: null, organizationId: user.organizationId } }, data: { status: body.status } });
  if (!count) throw notFound('Invitation');
});
