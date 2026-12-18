import { randomInt, randomUUID } from 'node:crypto';
import { EgressStatus } from 'livekit-server-sdk';
import { prisma, type Prisma } from '@companyos/database';
import {
  admitSchema, createMeetingSchema, meetingsQuery, updateMeetingSchema,
  type JoinResult, type Meeting, type MeetingDetail,
} from '@companyos/shared';
import type { AuthUser } from '../lib/auth';
import { audit, contains, notify, userSelect } from '../lib/common';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { Page, createRouter, skipTake } from '../lib/http';
import { closeRoom, createJoinToken, muteParticipant, removeFromRoom, startRecording, stopRecording, webhookReceiver } from '../lib/livekit';
import { logger } from '../lib/logger';
import { scheduleReminder } from '../lib/queue';
import { emit, rooms } from '../lib/realtime';
import { sendObject } from '../lib/storage';
import { orgSettings } from './users';

export const meetings = createRouter('Meetings', '/meetings');

/** Meetings the user may see: ones they host or were invited to, plus team meetings for their department (or the whole company). */
export function visibleMeetings(user: AuthUser): Prisma.MeetingWhereInput {
  return {
    organizationId: user.organizationId,
    OR: [
      { hostId: user.id },
      { participants: { some: { userId: user.id } } },
      ...(user.departmentId ? [{ visibility: 'TEAM' as const, departmentId: user.departmentId }] : []),
      ...(user.can('directory.read') ? [{ visibility: 'TEAM' as const, departmentId: null }] : []),
    ],
  };
}

const meetingSelect = {
  id: true, code: true, title: true, description: true, visibility: true, departmentId: true, waitingRoom: true, status: true,
  scheduledStart: true, scheduledEnd: true, startedAt: true, endedAt: true, summary: true, createdAt: true, hostId: true,
  host: { select: userSelect },
  participants: { select: { role: true, status: true, joinedAt: true, leftAt: true, user: { select: userSelect } }, orderBy: { user: { name: 'asc' } } },
  _count: { select: { recordings: true } },
} satisfies Prisma.MeetingSelect;
type MeetingRow = Prisma.MeetingGetPayload<{ select: typeof meetingSelect }>;

async function toMeetings(rows: MeetingRow[]): Promise<Meeting[]> {
  const withTranscript = new Set((await prisma.meeting.findMany({ where: { id: { in: rows.map((r) => r.id) }, transcript: { not: null } }, select: { id: true } })).map((m) => m.id));
  return rows.map(({ _count, hostId: _h, ...m }) => ({ ...m, recordingCount: _count.recordings, hasTranscript: withTranscript.has(m.id) })) as unknown as Meeting[];
}
export const listMeetings = async (where: Prisma.MeetingWhereInput, orderBy: Prisma.MeetingOrderByWithRelationInput, take: number, skip = 0) =>
  toMeetings(await prisma.meeting.findMany({ where, orderBy, take, skip, select: meetingSelect }));

/** Path parameter may be the meeting id or its shareable code. */
const byIdOrCode = (user: AuthUser, key: string): Prisma.MeetingWhereInput => ({ organizationId: user.organizationId, OR: [{ id: key }, { code: key }] });

async function hostedMeeting(user: AuthUser, key: string) {
  const m = await prisma.meeting.findFirst({ where: { AND: [byIdOrCode(user, key), visibleMeetings(user)] }, select: meetingSelect });
  if (!m) throw notFound('Meeting');
  if (m.hostId !== user.id) throw forbidden('Only the host can do this');
  return m;
}

const newCode = () => {
  const part = (n: number) => Array.from({ length: n }, () => 'abcdefghijkmnopqrstuvwxyz'[randomInt(25)]).join('');
  return `${part(3)}-${part(4)}-${part(3)}`;
};

/** Creates a meeting and, when scheduled, its calendar entry, reminder and invitations. Shared with the calendar module. */
export async function createMeeting(user: AuthUser, input: {
  title: string; description?: string | null; scheduledStart?: Date | null; scheduledEnd?: Date | null;
  visibility?: 'PRIVATE' | 'TEAM'; departmentId?: string | null; waitingRoom?: boolean; participantIds: string[]; skipCalendar?: boolean;
}) {
  const participantIds = [...new Set(input.participantIds.filter((id) => id !== user.id))];
  const valid = await prisma.user.count({ where: { id: { in: participantIds }, organizationId: user.organizationId, status: 'ACTIVE', deletedAt: null } });
  if (valid !== participantIds.length) throw badRequest('Some invitees are not active members of this organization');
  if (input.departmentId && !(await prisma.department.count({ where: { id: input.departmentId, organizationId: user.organizationId } }))) throw badRequest('Unknown department');
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { settings: true } });
  const start = input.scheduledStart ?? null;
  const end = start ? input.scheduledEnd ?? new Date(start.getTime() + 30 * 60_000) : null;

  const meeting = await prisma.meeting.create({
    data: {
      organizationId: user.organizationId, code: newCode(), title: input.title, description: input.description, hostId: user.id,
      visibility: input.visibility ?? 'PRIVATE', departmentId: input.visibility === 'TEAM' ? input.departmentId : null,
      waitingRoom: orgSettings(org.settings).requireWaitingRoom || (input.waitingRoom ?? true),
      scheduledStart: start, scheduledEnd: end,
      participants: { create: [{ userId: user.id, role: 'HOST' }, ...participantIds.map((userId) => ({ userId }))] },
      ...(start && end && !input.skipCalendar
        ? { event: { create: {
            organizationId: user.organizationId, organizerId: user.id, title: input.title, description: input.description,
            startsAt: start, endsAt: end, reminderMinutes: 10, attendees: { create: participantIds.map((userId) => ({ userId })) },
          } } }
        : {}),
    },
    select: { ...meetingSelect, event: { select: { id: true } } },
  });
  if (meeting.event && start) await scheduleReminder(meeting.event.id, new Date(start.getTime() - 10 * 60_000));
  await notify({
    userIds: participantIds, type: 'MEETING_INVITE', link: `/meetings?meeting=${meeting.id}`,
    title: `${user.name} invited you to ${meeting.title}`,
    body: start ? `Starts ${start.toISOString()}` : 'Happening now',
  });
  await audit(user, 'meeting.create', 'meeting', meeting.id, { title: meeting.title, scheduled: Boolean(start) });
  return meeting;
}

meetings.get('/', { summary: 'Upcoming, live or past meetings you can see', perm: 'meetings.use', query: meetingsQuery }, async ({ user, query }) => {
  const scope: Prisma.MeetingWhereInput =
    query.scope === 'live' ? { status: 'LIVE' }
    : query.scope === 'past' ? { status: { in: ['ENDED', 'CANCELLED'] } }
    : { status: 'SCHEDULED', OR: [{ scheduledStart: null }, { scheduledEnd: { gte: new Date(Date.now() - 3_600_000) } }] };
  const where: Prisma.MeetingWhereInput = { AND: [visibleMeetings(user), scope, query.q ? { title: contains(query.q) } : {}] };
  const orderBy: Prisma.MeetingOrderByWithRelationInput = query.scope === 'past' ? { endedAt: { sort: 'desc', nulls: 'last' } } : { scheduledStart: { sort: 'asc', nulls: 'first' } };
  const [items, total] = await Promise.all([listMeetings(where, orderBy, query.pageSize, skipTake(query).skip), prisma.meeting.count({ where })]);
  return new Page(items, total, query.page, query.pageSize);
});

meetings.post('/', { summary: 'Start an instant meeting or schedule one', perm: 'meetings.host', body: createMeetingSchema }, async ({ user, body }) => {
  const m = await createMeeting(user, {
    ...body,
    scheduledStart: body.scheduledStart ? new Date(body.scheduledStart) : null,
    scheduledEnd: body.scheduledEnd ? new Date(body.scheduledEnd) : null,
  });
  return (await toMeetings([m]))[0];
});

meetings.get('/:id', { summary: 'Meeting details by id or code', perm: 'meetings.use' }, async ({ user, params }): Promise<MeetingDetail> => {
  const row = await prisma.meeting.findFirst({ where: byIdOrCode(user, params.id!), select: { ...meetingSelect, transcript: true, recordings: { select: { id: true, status: true, startedAt: true, endedAt: true, size: true }, orderBy: { startedAt: 'desc' } } } });
  if (!row) throw notFound('Meeting');
  const visible = await prisma.meeting.count({ where: { AND: [{ id: row.id }, visibleMeetings(user)] } });
  const { transcript, recordings, ...rest } = row;
  const [base] = await toMeetings([rest]);
  // Someone holding only the link sees just enough to knock on the waiting room.
  if (!visible) {
    if (!row.waitingRoom) throw notFound('Meeting');
    return { ...base!, description: null, summary: null, participants: [], recordingCount: 0, hasTranscript: false, transcript: null, recordings: [], limited: true, canManage: false };
  }
  return { ...base!, transcript, recordings: recordings as unknown as MeetingDetail['recordings'], limited: false, canManage: row.hostId === user.id };
});

meetings.patch('/:id', { summary: 'Update title, notes, summary or transcript (host)', perm: 'meetings.use', body: updateMeetingSchema }, async ({ user, body, params, req }) => {
  const m = await hostedMeeting(user, params.id!);
  await prisma.meeting.update({ where: { id: m.id }, data: { ...body, event: body.title && m.scheduledStart ? { update: { title: body.title } } : undefined } });
  await audit(user, 'meeting.update', 'meeting', m.id, { fields: Object.keys(body) }, req.ip);
});

meetings.delete('/:id', { summary: 'Cancel a meeting (host)', perm: 'meetings.use' }, async ({ user, params, req }) => {
  const m = await hostedMeeting(user, params.id!);
  if (m.status === 'ENDED') throw badRequest('This meeting has already ended');
  const event = await prisma.calendarEvent.findUnique({ where: { meetingId: m.id }, select: { id: true } });
  await prisma.$transaction([
    prisma.meeting.update({ where: { id: m.id }, data: { status: 'CANCELLED', endedAt: new Date() } }),
    prisma.calendarEvent.updateMany({ where: { meetingId: m.id }, data: { deletedAt: new Date() } }),
  ]);
  if (event) await scheduleReminder(event.id, null);
  await closeRoom(m.id);
  await notify({ userIds: m.participants.map((p) => p.user.id), exclude: user.id, type: 'MEETING_INVITE', title: `${m.title} was cancelled`, link: '/meetings' });
  await audit(user, 'meeting.cancel', 'meeting', m.id, { title: m.title }, req.ip);
});

meetings.post('/:id/join', { summary: 'Join: returns a LiveKit token, or puts you in the waiting room', perm: 'meetings.use', limit: { max: 60, windowSec: 60 } }, async ({ user, params }): Promise<JoinResult> => {
  const m = await prisma.meeting.findFirst({ where: byIdOrCode(user, params.id!), select: { id: true, title: true, hostId: true, status: true, waitingRoom: true, visibility: true, departmentId: true, participants: { where: { userId: user.id } } } });
  if (!m) throw notFound('Meeting');
  if (m.status === 'ENDED' || m.status === 'CANCELLED') throw badRequest('This meeting has ended');
  const isHost = m.hostId === user.id;
  const me = m.participants[0];
  const onTeam = m.visibility === 'TEAM' && (m.departmentId ? m.departmentId === user.departmentId : user.can('directory.read'));
  const direct = isHost || (me && me.status !== 'WAITING' && me.status !== 'DENIED') || (onTeam && !m.waitingRoom);

  if (!direct) {
    if (me?.status === 'DENIED') return { status: 'DENIED' };
    if (!m.waitingRoom) throw notFound('Meeting');
    await prisma.meetingParticipant.upsert({ where: { meetingId_userId: { meetingId: m.id, userId: user.id } }, create: { meetingId: m.id, userId: user.id, status: 'WAITING' }, update: { status: 'WAITING' } });
    const summary = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: userSelect });
    emit(rooms.user(m.hostId), 'meeting:waiting', { meetingId: m.id, user: summary });
    return { status: 'WAITING' };
  }

  // Mint the token first: if LiveKit is not configured nothing is recorded as "joined".
  const { token, url } = await createJoinToken(m.id, user, isHost);
  const now = new Date();
  await prisma.$transaction([
    prisma.meetingParticipant.upsert({
      where: { meetingId_userId: { meetingId: m.id, userId: user.id } },
      create: { meetingId: m.id, userId: user.id, role: isHost ? 'HOST' : 'ATTENDEE', status: 'ADMITTED', joinedAt: now },
      update: { status: 'ADMITTED', joinedAt: me?.joinedAt ?? now, leftAt: null },
    }),
    prisma.meeting.updateMany({ where: { id: m.id, status: 'SCHEDULED' }, data: { status: 'LIVE', startedAt: now } }),
  ]);
  return { status: 'ADMITTED', token, url, isHost };
});

meetings.get('/:id/waiting', { summary: 'People in the waiting room (host)', perm: 'meetings.use' }, async ({ user, params }) => {
  const m = await hostedMeeting(user, params.id!);
  return m.participants.filter((p) => p.status === 'WAITING').map((p) => p.user);
});

meetings.post('/:id/admit', { summary: 'Admit or deny someone in the waiting room (host)', perm: 'meetings.use', body: admitSchema }, async ({ user, body, params }) => {
  const m = await hostedMeeting(user, params.id!);
  const { count } = await prisma.meetingParticipant.updateMany({ where: { meetingId: m.id, userId: body.userId, status: 'WAITING' }, data: { status: body.admit ? 'INVITED' : 'DENIED' } });
  if (!count) throw notFound('Waiting participant');
  emit(rooms.user(body.userId), 'meeting:admission', { meetingId: m.id, admitted: body.admit });
});

meetings.post('/:id/leave', { summary: 'Record that you left the meeting', perm: 'meetings.use' }, async ({ user, params }) => {
  await prisma.meetingParticipant.updateMany({ where: { meeting: byIdOrCode(user, params.id!), userId: user.id, status: 'ADMITTED' }, data: { status: 'LEFT', leftAt: new Date() } });
});

async function endMeeting(meetingId: string) {
  const now = new Date();
  const [ended] = await prisma.$transaction([
    prisma.meeting.updateMany({ where: { id: meetingId, status: { in: ['LIVE', 'SCHEDULED'] } }, data: { status: 'ENDED', endedAt: now } }),
    prisma.meetingParticipant.updateMany({ where: { meetingId, status: 'ADMITTED' }, data: { status: 'LEFT', leftAt: now } }),
  ]);
  if (!ended.count) return;
  const people = await prisma.meetingParticipant.findMany({ where: { meetingId }, select: { userId: true } });
  emit(people.map((p) => rooms.user(p.userId)), 'meeting:ended', { meetingId });
}

meetings.post('/:id/end', { summary: 'End the meeting for everyone (host)', perm: 'meetings.use' }, async ({ user, params, req }) => {
  const m = await hostedMeeting(user, params.id!);
  await endMeeting(m.id);
  await closeRoom(m.id);
  await audit(user, 'meeting.end', 'meeting', m.id, undefined, req.ip);
});

meetings.post('/:id/participants/:userId/mute', { summary: 'Mute a participant (host)', perm: 'meetings.use' }, async ({ user, params }) => {
  const m = await hostedMeeting(user, params.id!);
  await muteParticipant(m.id, params.userId!);
});

meetings.delete('/:id/participants/:userId', { summary: 'Remove a participant; they cannot rejoin (host)', perm: 'meetings.use' }, async ({ user, params, req }) => {
  const m = await hostedMeeting(user, params.id!);
  if (params.userId === user.id) throw badRequest('End the meeting instead of removing yourself');
  await prisma.meetingParticipant.updateMany({ where: { meetingId: m.id, userId: params.userId }, data: { status: 'DENIED', leftAt: new Date() } });
  await removeFromRoom(m.id, params.userId!);
  emit(rooms.user(params.userId!), 'meeting:admission', { meetingId: m.id, admitted: false });
  await audit(user, 'meeting.participant_removed', 'meeting', m.id, { userId: params.userId }, req.ip);
});

meetings.post('/:id/recording/start', { summary: 'Start recording via LiveKit Egress (host)', perm: 'meetings.use' }, async ({ user, params, req }) => {
  const m = await hostedMeeting(user, params.id!);
  if (m.status !== 'LIVE') throw badRequest('Recording can start once the meeting is live');
  if (await prisma.meetingRecording.count({ where: { meetingId: m.id, status: 'RECORDING' } })) throw badRequest('This meeting is already being recorded');
  const storageKey = `${user.organizationId}/recordings/${m.id}/${randomUUID()}.mp4`;
  const info = await startRecording(m.id, storageKey);
  const rec = await prisma.meetingRecording.create({ data: { meetingId: m.id, egressId: info.egressId, storageKey }, select: { id: true, status: true, startedAt: true, endedAt: true, size: true } });
  await audit(user, 'meeting.recording_start', 'meeting', m.id, undefined, req.ip);
  return rec;
});

meetings.post('/:id/recording/stop', { summary: 'Stop the active recording (host)', perm: 'meetings.use' }, async ({ user, params }) => {
  const m = await hostedMeeting(user, params.id!);
  const active = await prisma.meetingRecording.findMany({ where: { meetingId: m.id, status: 'RECORDING' } });
  await Promise.all(active.map((r) => stopRecording(r.egressId)));
});

meetings.get('/:id/recordings/:recordingId', { summary: 'Stream a finished recording (people who can see the meeting)', perm: 'meetings.use' }, async ({ user, params, res }) => {
  const rec = await prisma.meetingRecording.findFirst({ where: { id: params.recordingId, status: 'READY', meeting: { AND: [byIdOrCode(user, params.id!), visibleMeetings(user)] } }, include: { meeting: { select: { title: true } } } });
  if (!rec) throw notFound('Recording');
  await sendObject(res, rec.storageKey, { name: `${rec.meeting.title}.mp4`, mimeType: 'video/mp4', size: rec.size ?? 0 });
});

/** LiveKit -> API webhook (signature verified). Keeps attendance, meeting status and recordings in sync with the room. */
export async function handleLivekitWebhook(rawBody: string, authorization: string | undefined) {
  if (!webhookReceiver) throw notFound('Webhook');
  const event = await webhookReceiver.receive(rawBody, authorization);
  const meetingId = event.room?.name;
  if (event.event === 'participant_left' && meetingId && event.participant) {
    await prisma.meetingParticipant.updateMany({ where: { meetingId, userId: event.participant.identity, status: 'ADMITTED' }, data: { status: 'LEFT', leftAt: new Date() } });
  } else if (event.event === 'room_finished' && meetingId) {
    await endMeeting(meetingId);
  } else if (event.event === 'egress_ended' && event.egressInfo) {
    const ok = event.egressInfo.status === EgressStatus.EGRESS_COMPLETE;
    const size = event.egressInfo.fileResults[0]?.size;
    await prisma.meetingRecording.updateMany({ where: { egressId: event.egressInfo.egressId }, data: { status: ok ? 'READY' : 'FAILED', endedAt: new Date(), size: size ? Number(size) : null } });
  } else logger.debug({ event: event.event }, 'livekit webhook ignored');
}
