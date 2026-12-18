import { z } from 'zod';
import { PERMISSION_KEYS } from './permissions';
import { RECURRENCE_FREQS } from './recurrence';

// ---- enums (mirror the Prisma enums) ---------------------------------------
export const USER_STATUSES = ['ACTIVE', 'INVITED', 'SUSPENDED'] as const;
export const CHANNEL_TYPES = ['PUBLIC', 'PRIVATE', 'DEPARTMENT'] as const;
export const MEETING_VISIBILITIES = ['PRIVATE', 'TEAM'] as const;
export const MEETING_STATUSES = ['SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED'] as const;
export const PARTICIPANT_STATUSES = ['INVITED', 'WAITING', 'ADMITTED', 'DENIED', 'LEFT'] as const;
export const ACCESS_LEVELS = ['VIEW', 'EDIT'] as const;
export const PROJECT_STATUSES = ['ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED'] as const;
export const PROJECT_VISIBILITIES = ['ORG', 'PRIVATE'] as const;
export const PROJECT_ROLES = ['ADMIN', 'MEMBER', 'VIEWER'] as const;
export const TASK_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const;
export const TASK_PRIORITIES = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export const ATTENDEE_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'TENTATIVE'] as const;
export const NOTIFICATION_TYPES = [
  'DIRECT_MESSAGE', 'MENTION', 'MEETING_INVITE', 'MEETING_REMINDER', 'TASK_ASSIGNED', 'TASK_UPDATED',
  'DOCUMENT_SHARED', 'ANNOUNCEMENT', 'EVENT_INVITE', 'EVENT_REMINDER',
] as const;
export const PRESENCE_STATES = ['online', 'away', 'offline'] as const;
export const AI_MODES = ['chat', 'summarize_document', 'meeting_notes', 'action_items'] as const;
export const SEARCH_TYPES = ['documents', 'messages', 'people', 'projects', 'tasks', 'meetings'] as const;
export const DASHBOARD_WIDGETS = [
  'meetings', 'tasks', 'messages', 'documents', 'announcements', 'activity', 'calendar', 'approvals',
] as const;

export type UserStatus = (typeof USER_STATUSES)[number];
export type ChannelType = (typeof CHANNEL_TYPES)[number];
export type MeetingVisibility = (typeof MEETING_VISIBILITIES)[number];
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type ProjectVisibility = (typeof PROJECT_VISIBILITIES)[number];
export type ProjectRole = (typeof PROJECT_ROLES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export type AttendeeStatus = (typeof ATTENDEE_STATUSES)[number];
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type PresenceState = (typeof PRESENCE_STATES)[number];
export type AiMode = (typeof AI_MODES)[number];
export type SearchType = (typeof SEARCH_TYPES)[number];
export type DashboardWidget = (typeof DASHBOARD_WIDGETS)[number];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  BACKLOG: 'Backlog', TODO: 'Todo', IN_PROGRESS: 'In Progress', IN_REVIEW: 'In Review', DONE: 'Done',
};
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  NONE: 'No priority', LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent',
};
export const NOTIFICATION_LABELS: Record<NotificationType, string> = {
  DIRECT_MESSAGE: 'Direct messages', MENTION: 'Mentions', MEETING_INVITE: 'Meeting invitations',
  MEETING_REMINDER: 'Meeting reminders', TASK_ASSIGNED: 'Task assignments', TASK_UPDATED: 'Task updates',
  DOCUMENT_SHARED: 'Document sharing', ANNOUNCEMENT: 'Announcements', EVENT_INVITE: 'Event invitations',
  EVENT_REMINDER: 'Event reminders',
};

// ---- primitives -------------------------------------------------------------
const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().max(max);
const name = (max = 120) => z.string().trim().min(1, 'Required').max(max);
const optionalText = (max: number) => text(max).nullish().transform((v) => v || null);
const dateTime = z.iso.datetime({ offset: true });
export const password = z.string().min(10, 'Use at least 10 characters').max(128);

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(200).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});

// ---- auth -------------------------------------------------------------------
export const loginSchema = z.object({ email: z.email().toLowerCase(), password: z.string().min(1, 'Required').max(128) });
export const forgotPasswordSchema = z.object({ email: z.email().toLowerCase() });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password });
export const acceptInviteSchema = z.object({ token: z.string().min(20).max(200), name: name(), password });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });

// ---- users ------------------------------------------------------------------
export const notificationPrefsSchema = z.partialRecord(z.enum(NOTIFICATION_TYPES), z.boolean());
export const dashboardConfigSchema = z.object({ hidden: z.array(z.enum(DASHBOARD_WIDGETS)).max(DASHBOARD_WIDGETS.length) });
export const updateProfileSchema = z.object({
  name: name(),
  title: optionalText(120),
  phone: optionalText(40),
  location: optionalText(120),
  timezone: optionalText(64),
  bio: optionalText(1000),
  // ponytail: avatars are ~96px client-resized data URLs kept on the user row (they ride along in every user summary); move to object storage + CDN for larger images.
  avatarUrl: z.string().max(24_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Unsupported image').nullable(),
}).partial();
export const directoryQuery = pageQuery.extend({ departmentId: id.optional(), pageSize: z.coerce.number().int().min(1).max(200).default(60) });

// ---- chat -------------------------------------------------------------------
export const createChannelSchema = z.object({
  name: z.string().trim().toLowerCase().min(2).max(60).regex(/^[a-z0-9][a-z0-9-_]*$/, 'Lowercase letters, numbers, dashes'),
  description: optionalText(300),
  type: z.enum(['PUBLIC', 'PRIVATE']),
  memberIds: z.array(id).max(200).default([]),
});
export const updateChannelSchema = z.object({ name: createChannelSchema.shape.name, description: optionalText(300) }).partial();
export const channelMembersSchema = z.object({ userIds: z.array(id).min(1).max(200) });
export const createConversationSchema = z.object({ userIds: z.array(id).min(1).max(50), name: optionalText(80) });
const chatTarget = { channelId: id.optional(), conversationId: id.optional() };
const oneTarget = (v: { channelId?: string; conversationId?: string }) => Boolean(v.channelId) !== Boolean(v.conversationId);
const oneTargetMsg = { message: 'Provide exactly one of channelId or conversationId' };
export const sendMessageSchema = z.object({
  ...chatTarget,
  parentId: id.optional(),
  content: text(8000).default(''),
  attachmentIds: z.array(id).max(10).default([]),
}).refine(oneTarget, oneTargetMsg).refine((v) => v.content.length > 0 || v.attachmentIds.length > 0, { message: 'Message is empty' });
export const editMessageSchema = z.object({ content: name(8000) });
export const reactionSchema = z.object({ emoji: z.string().min(1).max(16) });
export const chatTargetSchema = z.object(chatTarget).refine(oneTarget, oneTargetMsg);
export const chatPrefsSchema = z.object({ ...chatTarget, muted: z.boolean() }).refine(oneTarget, oneTargetMsg);
export const listMessagesQuery = z.object({
  ...chatTarget,
  parentId: id.optional(),
  before: dateTime.optional(),
  q: z.string().trim().min(2).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});

// ---- meetings ---------------------------------------------------------------
export const createMeetingSchema = z.object({
  title: name(160),
  description: optionalText(2000),
  scheduledStart: dateTime.optional(),
  scheduledEnd: dateTime.optional(),
  visibility: z.enum(MEETING_VISIBILITIES).default('PRIVATE'),
  departmentId: id.nullish(),
  waitingRoom: z.boolean().default(true),
  participantIds: z.array(id).max(200).default([]),
}).refine((v) => !v.scheduledStart || !v.scheduledEnd || v.scheduledEnd > v.scheduledStart, { message: 'End must be after start', path: ['scheduledEnd'] });
export const updateMeetingSchema = z.object({
  title: name(160), description: optionalText(2000), waitingRoom: z.boolean(),
  summary: optionalText(20_000), transcript: optionalText(400_000),
}).partial();
export const admitSchema = z.object({ userId: id, admit: z.boolean() });
export const meetingsQuery = pageQuery.extend({ scope: z.enum(['upcoming', 'live', 'past']).default('upcoming') });

// ---- documents --------------------------------------------------------------
const fileName = name(200).refine((v) => !/[\\/\u0000-\u001f]/.test(v), 'Name contains invalid characters');
export const createFolderSchema = z.object({ name: fileName, parentId: id.nullish(), departmentId: id.nullish() });
export const updateFolderSchema = z.object({ name: fileName, parentId: id.nullable() }).partial();
export const uploadFieldsSchema = z.object({ folderId: id.optional(), departmentId: id.optional() });
export const updateDocumentSchema = z.object({ name: fileName, folderId: id.nullable() }).partial();
export const copyDocumentSchema = z.object({ folderId: id.nullish() });
export const shareLinkSchema = z.object({ enabled: z.boolean(), expiresInDays: z.number().int().min(1).max(365).nullish() });
export const documentPermissionsSchema = z.object({
  grants: z.array(z.object({ userId: id.optional(), departmentId: id.optional(), access: z.enum(ACCESS_LEVELS) })
    .refine((g) => Boolean(g.userId) !== Boolean(g.departmentId), { message: 'Grant targets one user or one department' })).max(200),
});
export const documentsQuery = pageQuery.extend({
  folderId: id.optional(),
  departmentId: id.optional(),
  view: z.enum(['library', 'recent', 'favorites', 'shared', 'trash']).default('library'),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
});
export const foldersQuery = z.object({ parentId: id.optional(), departmentId: id.optional() });

// ---- projects ---------------------------------------------------------------
export const createProjectSchema = z.object({
  name: name(120),
  key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,5}$/, '2-6 letters or digits, starting with a letter'),
  description: optionalText(4000),
  visibility: z.enum(PROJECT_VISIBILITIES).default('ORG'),
  memberIds: z.array(id).max(200).default([]),
});
export const updateProjectSchema = z.object({
  name: name(120), description: optionalText(4000), visibility: z.enum(PROJECT_VISIBILITIES),
  status: z.enum(PROJECT_STATUSES), leadId: id,
}).partial();
export const projectMembersSchema = z.object({ members: z.array(z.object({ userId: id, role: z.enum(PROJECT_ROLES) })).max(200) });
export const createTaskSchema = z.object({
  projectId: id,
  title: name(240),
  description: optionalText(20_000),
  status: z.enum(TASK_STATUSES).default('TODO'),
  priority: z.enum(TASK_PRIORITIES).default('NONE'),
  assigneeId: id.nullish(),
  dueDate: dateTime.nullish(),
  labels: z.array(name(30)).max(10).default([]),
});
export const updateTaskSchema = z.object({
  title: name(240), description: optionalText(20_000), status: z.enum(TASK_STATUSES), priority: z.enum(TASK_PRIORITIES),
  assigneeId: id.nullable(), dueDate: dateTime.nullable(), labels: z.array(name(30)).max(10), position: z.number().finite(),
}).partial();
export const tasksQuery = pageQuery.extend({
  projectId: id.optional(),
  assignee: z.union([z.literal('me'), id]).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  label: z.string().max(30).optional(),
  pageSize: z.coerce.number().int().min(1).max(500).default(200),
});
export const commentSchema = z.object({ content: name(8000) });
export const attachDocumentSchema = z.object({ documentId: id });

// ---- calendar ---------------------------------------------------------------
export const recurrenceSchema = z.object({
  freq: z.enum(RECURRENCE_FREQS),
  interval: z.number().int().min(1).max(52).default(1),
  until: dateTime.nullish(),
});
const eventBase = z.object({
  title: name(160),
  description: optionalText(4000),
  location: optionalText(200),
  startsAt: dateTime,
  endsAt: dateTime,
  allDay: z.boolean().default(false),
  recurrence: recurrenceSchema.nullish(),
  reminderMinutes: z.number().int().min(0).max(10_080).nullish(),
  attendeeIds: z.array(id).max(200).default([]),
});
const endsAfterStart = (v: { startsAt?: string; endsAt?: string }) => !v.startsAt || !v.endsAt || v.endsAt > v.startsAt;
const endsAfterStartMsg = { message: 'End must be after start', path: ['endsAt'] };
export const createEventSchema = eventBase.extend({ withMeeting: z.boolean().default(false) }).refine(endsAfterStart, endsAfterStartMsg);
export const updateEventSchema = eventBase.partial().refine(endsAfterStart, endsAfterStartMsg);
export const respondEventSchema = z.object({ status: z.enum(['ACCEPTED', 'DECLINED', 'TENTATIVE']) });
export const eventsQuery = z.object({ from: dateTime, to: dateTime });

// ---- notifications / search / ai --------------------------------------------
export const notificationsQuery = pageQuery.extend({ unread: z.stringbool().optional() });
export const markNotificationsSchema = z.object({ ids: z.array(id).max(200).optional(), all: z.boolean().optional() });
export const searchQuery = z.object({
  q: z.string().trim().min(2).max(200),
  types: z.string().optional().transform((v) => (v ? v.split(',').filter((t): t is SearchType => (SEARCH_TYPES as readonly string[]).includes(t)) : [...SEARCH_TYPES])),
  limit: z.coerce.number().int().min(1).max(20).default(6),
});
export const aiMessageSchema = z.object({
  content: text(8000).default(''),
  mode: z.enum(AI_MODES).default('chat'),
  documentId: id.optional(),
  meetingId: id.optional(),
}).refine((v) => v.mode !== 'chat' || v.content.length > 0, { message: 'Ask a question', path: ['content'] })
  .refine((v) => v.mode !== 'summarize_document' || v.documentId, { message: 'Choose a document', path: ['documentId'] })
  .refine((v) => (v.mode !== 'meeting_notes' && v.mode !== 'action_items') || v.meetingId || v.documentId, { message: 'Choose a meeting or document' });

// ---- admin ------------------------------------------------------------------
export const inviteSchema = z.object({
  email: z.email().toLowerCase(),
  name: name(),
  roleId: id,
  departmentId: id.nullish(),
  managerId: id.nullish(),
  title: optionalText(120),
});
export const adminUpdateUserSchema = z.object({
  roleIds: z.array(id).min(1).max(10),
  departmentId: id.nullable(),
  managerId: id.nullable(),
  title: optionalText(120),
  status: z.enum(['ACTIVE', 'SUSPENDED']),
}).partial();
export const roleSchema = z.object({ name: name(60), description: optionalText(300), permissions: z.array(z.enum(PERMISSION_KEYS as [string, ...string[]])).max(PERMISSION_KEYS.length) });
export const departmentSchema = z.object({ name: name(80), description: optionalText(300), headId: id.nullish() });
export const orgSettingsSchema = z.object({
  name: name(120),
  settings: z.object({
    sessionDays: z.number().int().min(1).max(90),
    requireWaitingRoom: z.boolean(),
    allowGuestInvites: z.boolean(),
    documentShareLinks: z.boolean(),
  }),
}).partial();
export const announcementSchema = z.object({ title: name(160), body: name(8000), pinned: z.boolean().default(false) });
export const auditQuery = pageQuery.extend({
  action: z.string().max(60).optional(), actorId: id.optional(), entityType: z.string().max(40).optional(), entityId: id.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateChannelInput = z.input<typeof createChannelSchema>;
export type SendMessageInput = z.input<typeof sendMessageSchema>;
export type CreateMeetingInput = z.input<typeof createMeetingSchema>;
export type CreateProjectInput = z.input<typeof createProjectSchema>;
export type CreateTaskInput = z.input<typeof createTaskSchema>;
export type UpdateTaskInput = z.input<typeof updateTaskSchema>;
export type CreateEventInput = z.input<typeof createEventSchema>;
export type InviteInput = z.input<typeof inviteSchema>;
export type OrgSettings = NonNullable<z.infer<typeof orgSettingsSchema>['settings']>;
export const DEFAULT_ORG_SETTINGS: OrgSettings = { sessionDays: 30, requireWaitingRoom: false, allowGuestInvites: true, documentShareLinks: true };
