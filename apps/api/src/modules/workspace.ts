// Cross-module read endpoints: notifications, global search and the home dashboard.
import { prisma, type Prisma } from '@companyos/database';
import {
  markNotificationsSchema, notificationsQuery, searchQuery,
  type AuditEntry, type Dashboard, type Notification, type SearchHit, type SearchResults,
} from '@companyos/shared';
import { auditSelect, contains } from '../lib/common';
import { Page, createRouter, skipTake } from '../lib/http';
import { listOccurrences } from './calendar';
import { listConversations } from './chat';
import { visibleDocuments } from './documents';
import { listMeetings, visibleMeetings } from './meetings';
import { listTasks, visibleProjects } from './projects';
import { listAnnouncements } from './users';

// -------------------------------------------------------- /notifications ----
export const notifications = createRouter('Notifications', '/notifications');

const notificationSelect = { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true } satisfies Prisma.NotificationSelect;

notifications.get('/', { summary: 'Your notifications, newest first', query: notificationsQuery }, async ({ user, query }) => {
  const where = { userId: user.id, readAt: query.unread ? null : undefined };
  const [rows, total] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: notificationSelect }),
    prisma.notification.count({ where }),
  ]);
  return new Page(rows as unknown as Notification[], total, query.page, query.pageSize);
});

notifications.get('/unread-count', { summary: 'Unread notification count' }, async ({ user }) =>
  ({ count: await prisma.notification.count({ where: { userId: user.id, readAt: null } }) }));

notifications.post('/read', { summary: 'Mark some or all notifications read', body: markNotificationsSchema }, async ({ user, body }) => {
  if (!body.all && !body.ids?.length) return { updated: 0 };
  const { count } = await prisma.notification.updateMany({ where: { userId: user.id, readAt: null, id: body.all ? undefined : { in: body.ids } }, data: { readAt: new Date() } });
  return { updated: count };
});

// --------------------------------------------------------------- /search ----
export const search = createRouter('Search', '/search');

// ponytail: ILIKE scans per entity. Add pg_trgm indexes or tsvector columns when tables grow past ~100k rows.
search.get('/', { summary: 'Search everything you are allowed to see', query: searchQuery, limit: { max: 120, windowSec: 60 } }, async ({ user, query }): Promise<SearchResults> => {
  const like = contains(query.q);
  const take = query.limit;
  const want = (t: string) => (query.types as string[]).includes(t);
  // Each branch reuses its module's own visibility filter, so results can never exceed the caller's access.
  const [documents, messages, people, projects, tasks, meetings] = await Promise.all([
    want('documents') ? prisma.document.findMany({ where: { AND: [visibleDocuments(user), { name: like }] }, take, orderBy: { updatedAt: 'desc' }, select: { id: true, name: true, owner: { select: { name: true } } } }) : [],
    want('messages') && user.can('chat.use') ? prisma.message.findMany({
      where: { organizationId: user.organizationId, deletedAt: null, content: like, OR: [{ channel: { deletedAt: null, members: { some: { userId: user.id } } } }, { conversation: { members: { some: { userId: user.id } } } }] },
      take, orderBy: { createdAt: 'desc' }, select: { id: true, content: true, channelId: true, conversationId: true, author: { select: { name: true } }, channel: { select: { name: true } } },
    }) : [],
    want('people') && user.can('directory.read') ? prisma.user.findMany({
      where: { organizationId: user.organizationId, deletedAt: null, status: 'ACTIVE', OR: [{ name: like }, { email: like }, { title: like }] },
      take, orderBy: { name: 'asc' }, select: { id: true, name: true, title: true, department: { select: { name: true } } },
    }) : [],
    want('projects') ? prisma.project.findMany({ where: { AND: [visibleProjects(user), { OR: [{ name: like }, { key: like }] }] }, take, select: { id: true, name: true, key: true } }) : [],
    want('tasks') ? prisma.task.findMany({ where: { deletedAt: null, title: like, project: visibleProjects(user) }, take, orderBy: { updatedAt: 'desc' }, select: { id: true, title: true, number: true, projectId: true, project: { select: { key: true } } } }) : [],
    want('meetings') && user.can('meetings.use') ? prisma.meeting.findMany({ where: { AND: [visibleMeetings(user), { title: like }] }, take, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, status: true } }) : [],
  ]);
  const hit = (type: SearchHit['type'], id: string, title: string, subtitle: string | null, link: string): SearchHit => ({ type, id, title, subtitle, link });
  return {
    documents: documents.map((d) => hit('documents', d.id, d.name, `Owned by ${d.owner.name}`, `/documents?doc=${d.id}`)),
    messages: messages.map((m) => hit('messages', m.id, m.content.replace(/<@[a-z0-9]+>/g, '@…').slice(0, 140), `${m.author.name}${m.channel ? ` in #${m.channel.name}` : ''}`, `/chat?${m.channelId ? `channel=${m.channelId}` : `dm=${m.conversationId}`}`)),
    people: people.map((p) => hit('people', p.id, p.name, [p.title, p.department?.name].filter(Boolean).join(' · ') || null, `/directory/${p.id}`)),
    projects: projects.map((p) => hit('projects', p.id, p.name, p.key, `/projects/${p.id}`)),
    tasks: tasks.map((t) => hit('tasks', t.id, t.title, `${t.project.key}-${t.number}`, `/projects/${t.projectId}?task=${t.id}`)),
    meetings: meetings.map((m) => hit('meetings', m.id, m.title, m.status.toLowerCase(), `/meetings?meeting=${m.id}`)),
  };
});

// ------------------------------------------------------------ /dashboard ----
export const dashboard = createRouter('Dashboard', '/dashboard');

dashboard.get('/', { summary: 'Personalized, role-aware home dashboard' }, async ({ user }): Promise<Dashboard> => {
  const now = new Date();
  const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
  const nothing = Promise.resolve([]);

  const [meetings, events, tasks, conversations, documents, announcements, activity, reviewTasks, waiting, invites, unreadNotifications, openTasks] = await Promise.all([
    user.can('meetings.use')
      ? listMeetings({ AND: [visibleMeetings(user), { OR: [{ status: 'LIVE' }, { status: 'SCHEDULED', scheduledStart: { gte: new Date(now.getTime() - 3_600_000), lt: weekAhead } }] }] }, { scheduledStart: { sort: 'asc', nulls: 'first' } }, 5)
      : nothing,
    user.can('calendar.use') ? listOccurrences(user, now, weekAhead) : nothing,
    listTasks({ assigneeId: user.id, status: { not: 'DONE' }, project: visibleProjects(user) }, [{ dueDate: { sort: 'asc', nulls: 'last' } }, { priority: 'desc' }], 8),
    user.can('chat.use') ? listConversations(user.id, 6) : nothing,
    prisma.document.findMany({ where: visibleDocuments(user), orderBy: { updatedAt: 'desc' }, take: 6, select: { id: true, name: true, mimeType: true, size: true, version: true, folderId: true, departmentId: true, createdAt: true, updatedAt: true, deletedAt: true, owner: { select: { id: true, name: true, email: true, title: true, avatarUrl: true, departmentId: true } } } }),
    listAnnouncements(user.organizationId, 4),
    // Team activity: what colleagues in the same department did recently (admins with audit access see the whole company).
    prisma.auditLog.findMany({
      where: {
        organizationId: user.organizationId, actorId: { not: null },
        action: { in: ['document.upload', 'document.version', 'task.create', 'task.update', 'project.create', 'meeting.create', 'channel.create', 'announcement.publish'] },
        actor: user.can('admin.audit') ? undefined : { departmentId: user.departmentId ?? '__none__' },
      },
      orderBy: { createdAt: 'desc' }, take: 10, select: auditSelect,
    }),
    // Approvals, by role: reviews on projects you lead, people in your waiting rooms, pending invitations (admins).
    prisma.task.findMany({ where: { status: 'IN_REVIEW', deletedAt: null, project: { leadId: user.id, deletedAt: null } }, take: 5, orderBy: { updatedAt: 'desc' }, select: { id: true, title: true, number: true, projectId: true, project: { select: { key: true } }, assignee: { select: { name: true } } } }),
    prisma.meetingParticipant.findMany({ where: { status: 'WAITING', meeting: { hostId: user.id, status: { in: ['LIVE', 'SCHEDULED'] } } }, take: 5, select: { meetingId: true, user: { select: { id: true, name: true } }, meeting: { select: { title: true } } } }),
    user.can('admin.users') ? prisma.user.findMany({ where: { organizationId: user.organizationId, status: 'INVITED', deletedAt: null }, take: 5, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, email: true } }) : nothing,
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    prisma.task.count({ where: { assigneeId: user.id, status: { not: 'DONE' }, deletedAt: null, project: visibleProjects(user) } }),
  ]);

  return {
    meetings,
    events: events.slice(0, 8),
    tasks,
    conversations,
    documents: documents.map((d) => ({ ...d, favorite: false, canEdit: false, shared: false })) as unknown as Dashboard['documents'],
    announcements,
    activity: activity as unknown as AuditEntry[],
    approvals: [
      ...reviewTasks.map((t) => ({ id: t.id, kind: 'task_review' as const, title: `${t.project.key}-${t.number} ${t.title}`, subtitle: `Awaiting your review${t.assignee ? ` · ${t.assignee.name}` : ''}`, link: `/projects/${t.projectId}?task=${t.id}` })),
      ...waiting.map((w) => ({ id: `${w.meetingId}:${w.user.id}`, kind: 'waiting_room' as const, title: `${w.user.name} is waiting to join`, subtitle: w.meeting.title, link: `/meet/${w.meetingId}` })),
      ...invites.map((u) => ({ id: u.id, kind: 'pending_invite' as const, title: `${u.name} has not accepted their invitation`, subtitle: u.email, link: '/settings/employees' })),
    ],
    stats: {
      unreadMessages: conversations.reduce((n, c) => n + c.unread, 0),
      openTasks,
      meetingsToday: events.filter((e) => new Date(e.occurrenceStart) <= endOfDay).length,
      unreadNotifications,
    },
  };
});
