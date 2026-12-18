import type { PermissionKey } from './permissions';
import type { Recurrence } from './recurrence';
import type {
  AccessLevel, AttendeeStatus, ChannelType, DashboardWidget, MeetingStatus, MeetingVisibility, NotificationType,
  OrgSettings, ParticipantStatus, PresenceState, ProjectRole, ProjectStatus, ProjectVisibility, SearchType,
  TaskPriority, TaskStatus, UserStatus,
} from './schemas';

/** API envelope. Dates are ISO strings on the wire. */
export interface ApiSuccess<T> { success: true; data: T; meta?: PageMeta }
export interface ApiFailure { success: false; error: { code: string; message: string; details?: unknown } }
export interface PageMeta { page: number; pageSize: number; total: number; totalPages: number }
export interface Paged<T> { items: T[]; meta: PageMeta }

export interface Ref { id: string; name: string }
export interface UserSummary {
  id: string; name: string; email: string; title: string | null; avatarUrl: string | null;
  departmentId: string | null; presence?: PresenceState;
}
export interface DirectoryUser extends UserSummary { department: Ref | null; phone: string | null; location: string | null; managerId: string | null }
export interface UserProfile extends UserSummary {
  phone: string | null; location: string | null; timezone: string | null; bio: string | null;
  status: UserStatus; createdAt: string; lastSeenAt: string | null;
  department: Ref | null; manager: UserSummary | null; reports: UserSummary[]; roles: Ref[];
}
export interface Me extends UserProfile {
  organization: { id: string; name: string; slug: string; logoUrl: string | null; settings: OrgSettings };
  permissions: PermissionKey[];
  notificationPrefs: Partial<Record<NotificationType, boolean>>;
  dashboardConfig: { hidden: DashboardWidget[] };
}
export interface AuthResult { accessToken: string; expiresIn: number; user: Me }
export interface SessionInfo { id: string; userAgent: string | null; ip: string | null; createdAt: string; lastUsedAt: string; current: boolean }
export interface Department { id: string; name: string; description: string | null; headId: string | null; head: UserSummary | null; memberCount: number }
export interface OrgNode extends UserSummary { reports: OrgNode[] }

// chat
export interface Attachment { id: string; fileName: string; mimeType: string; size: number }
export interface Reaction { emoji: string; userIds: string[] }
export interface Message {
  id: string; channelId: string | null; conversationId: string | null; parentId: string | null;
  content: string; mentions: string[]; mentionNames: Record<string, string>; author: UserSummary; attachments: Attachment[]; reactions: Reaction[];
  replyCount: number; createdAt: string; editedAt: string | null; deletedAt: string | null;
}
export interface Channel {
  id: string; name: string; description: string | null; type: ChannelType; departmentId: string | null;
  memberCount: number; isMember: boolean; muted: boolean; unread: number; lastReadAt: string | null; createdById: string;
}
export interface ChannelDetail extends Channel { members: UserSummary[] }
/** Mentions are stored in message content as `<@userId>`; `mentionNames` resolves them for display. */
export const MENTION_PATTERN = /<@([a-z0-9]{20,32})>/g;
export interface Conversation {
  id: string; type: 'DIRECT' | 'GROUP'; name: string | null; members: UserSummary[];
  muted: boolean; unread: number; lastMessage: { content: string; authorId: string; createdAt: string } | null;
  /** Other members' read markers, for read receipts. */
  readBy: Record<string, string>;
  updatedAt: string;
}

// meetings
export interface MeetingParticipant { user: UserSummary; role: 'HOST' | 'ATTENDEE'; status: ParticipantStatus; joinedAt: string | null; leftAt: string | null }
export interface Meeting {
  id: string; code: string; title: string; description: string | null; host: UserSummary;
  visibility: MeetingVisibility; departmentId: string | null; waitingRoom: boolean; status: MeetingStatus;
  scheduledStart: string | null; scheduledEnd: string | null; startedAt: string | null; endedAt: string | null;
  summary: string | null; hasTranscript: boolean; participants: MeetingParticipant[]; recordingCount: number; createdAt: string;
}
/** `limited` is true for someone who only holds the link: they see just enough to ask to join. */
export interface MeetingDetail extends Meeting { transcript: string | null; recordings: Recording[]; limited: boolean; canManage: boolean }
export interface Recording { id: string; status: 'RECORDING' | 'READY' | 'FAILED'; startedAt: string; endedAt: string | null; size: number | null }
export type JoinResult =
  | { status: 'ADMITTED'; token: string; url: string; isHost: boolean }
  | { status: 'WAITING' }
  | { status: 'DENIED' };

// documents
export interface Folder { id: string; name: string; parentId: string | null; departmentId: string | null; createdAt: string; updatedAt: string; itemCount: number }
export interface DocumentItem {
  id: string; name: string; mimeType: string; size: number; version: number; folderId: string | null; departmentId: string | null;
  owner: UserSummary; favorite: boolean; canEdit: boolean; shared: boolean; createdAt: string; updatedAt: string; deletedAt: string | null;
}
export interface DocumentVersion { id: string; version: number; size: number; mimeType: string; note: string | null; uploadedBy: UserSummary; createdAt: string }
export interface DocumentGrant { id: string; access: AccessLevel; user: UserSummary | null; department: Ref | null }
export interface DocumentDetail extends DocumentItem {
  versions: DocumentVersion[]; grants: DocumentGrant[]; path: Ref[]; shareToken: string | null; shareExpiresAt: string | null;
  indexed: boolean; activity: AuditEntry[];
}
export interface Library { departmentId: string | null; name: string; documentCount: number }
export interface StorageUsage { usedBytes: number; quotaBytes: number; documentCount: number; byDepartment: { departmentId: string | null; name: string; bytes: number }[] }

// projects
export interface ProjectMember { user: UserSummary; role: ProjectRole }
export interface Project {
  id: string; key: string; name: string; description: string | null; status: ProjectStatus; visibility: ProjectVisibility;
  lead: UserSummary; members: ProjectMember[]; taskCount: number; doneCount: number; myRole: ProjectRole | null; canEdit: boolean;
  createdAt: string; updatedAt: string;
}
export interface Task {
  id: string; projectId: string; project: { id: string; key: string; name: string }; number: number; title: string; description: string | null;
  status: TaskStatus; priority: TaskPriority; assignee: UserSummary | null; creator: UserSummary; dueDate: string | null;
  labels: string[]; position: number; commentCount: number; attachmentCount: number; createdAt: string; updatedAt: string; completedAt: string | null;
}
export interface TaskComment { id: string; content: string; author: UserSummary; createdAt: string }
export interface TaskDetail extends Task { comments: TaskComment[]; attachments: { id: string; name: string; mimeType: string; size: number }[]; activity: AuditEntry[] }

// calendar
export interface EventAttendee { user: UserSummary; status: AttendeeStatus }
export interface CalendarEvent {
  id: string; title: string; description: string | null; location: string | null; startsAt: string; endsAt: string; allDay: boolean;
  recurrence: Recurrence | null; reminderMinutes: number | null; organizer: UserSummary; attendees: EventAttendee[];
  meeting: { id: string; code: string } | null; myStatus: AttendeeStatus | 'ORGANIZER';
}
/** One concrete occurrence of an event inside a queried window. */
export interface CalendarOccurrence extends CalendarEvent { occurrenceStart: string; occurrenceEnd: string }

// notifications, announcements, audit
export interface Notification { id: string; type: NotificationType; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
export interface Announcement { id: string; title: string; body: string; pinned: boolean; author: UserSummary; createdAt: string }
export interface AuditEntry { id: string; action: string; entityType: string; entityId: string | null; metadata: Record<string, unknown> | null; actor: UserSummary | null; ip: string | null; createdAt: string }

// search
export interface SearchHit { type: SearchType; id: string; title: string; subtitle: string | null; link: string }
export type SearchResults = Record<SearchType, SearchHit[]>;

// ai
/** `index` is the [n] marker used in the answer text. `documentId` is `meeting:<id>` for meeting transcripts. */
export interface Citation { index: number; documentId: string; documentName: string; snippet: string }
export interface AiMessage { id: string; role: 'USER' | 'ASSISTANT'; content: string; citations: Citation[]; createdAt: string }
export interface AiConversation { id: string; title: string; updatedAt: string }
export interface AiConversationDetail extends AiConversation { messages: AiMessage[] }
export interface AiStatus { provider: 'anthropic' | 'offline'; model: string | null; indexedDocuments: number; indexedChunks: number }

// dashboard
export interface Dashboard {
  meetings: Meeting[];
  events: CalendarOccurrence[];
  tasks: Task[];
  conversations: Conversation[];
  documents: DocumentItem[];
  announcements: Announcement[];
  activity: AuditEntry[];
  approvals: { id: string; kind: 'task_review' | 'waiting_room' | 'pending_invite'; title: string; subtitle: string; link: string }[];
  stats: { unreadMessages: number; openTasks: number; meetingsToday: number; unreadNotifications: number };
}

// admin
export interface Role { id: string; name: string; description: string | null; isSystem: boolean; permissions: PermissionKey[]; userCount: number }
export interface AdminUser extends UserSummary { status: UserStatus; roles: Ref[]; department: Ref | null; managerId: string | null; createdAt: string; lastSeenAt: string | null }
export interface AdminOverview {
  users: { active: number; invited: number; suspended: number };
  departments: number; channels: number; projects: number; documents: number; meetings: number;
  storage: StorageUsage;
}
export interface InviteResult { user: AdminUser; inviteUrl: string }

// realtime (Socket.IO)
export interface ServerEvents {
  'message:new': (m: Message) => void;
  'message:updated': (m: Message) => void;
  'message:deleted': (m: { id: string; channelId: string | null; conversationId: string | null; parentId: string | null }) => void;
  'chat:read': (e: { conversationId: string; userId: string; at: string }) => void;
  'chat:joined': (e: { channelId?: string; conversationId?: string }) => void;
  typing: (e: { channelId?: string; conversationId?: string; userId: string; name: string }) => void;
  presence: (e: { userId: string; state: PresenceState }) => void;
  'notification:new': (n: Notification) => void;
  'meeting:waiting': (e: { meetingId: string; user: UserSummary }) => void;
  'meeting:admission': (e: { meetingId: string; admitted: boolean }) => void;
  'meeting:ended': (e: { meetingId: string }) => void;
}
export interface ClientEvents {
  typing: (e: { channelId?: string; conversationId?: string }) => void;
  'presence:set': (state: 'online' | 'away') => void;
}
