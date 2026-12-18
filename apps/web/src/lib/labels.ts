import { TASK_STATUS_LABELS, type AuditEntry, type Conversation, type TaskStatus } from '@companyos/shared';

/** Title for a conversation: its name, or the other participants. */
export function conversationTitle(c: Pick<Conversation, 'name' | 'members'>, meId: string) {
  if (c.name) return c.name;
  const others = c.members.filter((m) => m.id !== meId);
  return others.map((m) => (others.length > 1 ? m.name.split(' ')[0] : m.name)).join(', ') || 'Just you';
}

/** Message content stores mentions as `<@userId>`; this renders them as plain "@Name" text (previews, notifications). */
export const plainMentions = (content: string, names: Record<string, string> = {}) => content.replace(/<@([a-z0-9]{20,32})>/g, (_, id: string) => `@${names[id] ?? 'someone'}`);

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** Human sentence (without the actor) for an audit entry: "uploaded Roadmap.md", "moved ENG-4 to Done". Used by every activity feed. */
export function describeActivity(e: Pick<AuditEntry, 'action' | 'metadata'>): string {
  const m = e.metadata ?? {};
  const name = str(m.name) || str(m.title) || str(m.ref);
  const status = m.status as { to?: TaskStatus } | undefined;
  switch (e.action) {
    case 'document.upload': return `uploaded ${name || 'a document'}`;
    case 'document.version': return `uploaded version ${str(m.version)}${name ? ` of ${name}` : ''}`;
    case 'document.version_restore': return `restored version ${str(m.from)}`;
    case 'document.rename': return `renamed the document${name ? ` to ${name}` : ''}`;
    case 'document.move': return 'moved the document';
    case 'document.copy': return 'made a copy';
    case 'document.delete': return `moved ${name || 'the document'} to the trash`;
    case 'document.restore': return 'restored the document from the trash';
    case 'document.purge': return `permanently deleted ${name || 'a document'}`;
    case 'document.download': return 'downloaded the document';
    case 'document.permissions': return 'changed who has access';
    case 'document.link_created': return 'created a sharing link';
    case 'document.link_revoked': return 'turned off the sharing link';
    case 'document.link_opened': return 'opened the sharing link';
    case 'folder.create': return `created the folder ${name}`;
    case 'folder.delete': return `deleted the folder ${name}`;
    case 'task.create': return `created ${str(m.ref) || 'a task'}${m.title ? `: ${str(m.title)}` : ''}`;
    case 'task.update':
      if (status?.to) return `moved the task to ${TASK_STATUS_LABELS[status.to]}`;
      if ('assignee' in m) return m.assignee ? `assigned the task to ${str(m.assignee)}` : 'unassigned the task';
      if (m.priority) return `set priority to ${str((m.priority as { to?: string }).to).toLowerCase()}`;
      if ('dueDate' in m) return m.dueDate ? 'changed the due date' : 'removed the due date';
      if (m.title) return `renamed the task to ${str(m.title)}`;
      if (m.labels) return 'changed the labels';
      return 'edited the task';
    case 'task.delete': return `deleted ${str(m.ref) || 'a task'}`;
    case 'task.attach': return `attached ${str(m.document) || 'a document'}`;
    case 'project.create': return `created the project ${name}`;
    case 'project.update': return 'updated the project';
    case 'project.members': return 'changed the project members';
    case 'project.delete': return `deleted the project ${name}`;
    case 'meeting.create': return `${m.scheduled ? 'scheduled' : 'started'} the meeting ${name}`;
    case 'meeting.cancel': return `cancelled the meeting ${name}`;
    case 'meeting.end': return 'ended a meeting';
    case 'channel.create': return `created the channel #${name}`;
    case 'channel.archive': return `archived the channel #${name}`;
    case 'announcement.publish': return `published the announcement “${name}”`;
    case 'user.invite': return `invited ${str(m.email)}${m.role ? ` as ${str(m.role)}` : ''}`;
    case 'user.suspend': return 'suspended an account';
    case 'user.reactivate': return 'reactivated an account';
    case 'user.remove': return `removed ${str(m.email) || 'an account'}`;
    case 'user.update': return 'updated an employee';
    case 'role.create': return `created the role ${name}`;
    case 'role.update': return 'changed a role';
    case 'role.delete': return `deleted the role ${name}`;
    case 'auth.login': return 'signed in';
    case 'auth.password_change': return 'changed their password';
    case 'auth.password_reset': return 'reset their password';
    case 'auth.invite_accepted': return 'accepted their invitation';
    case 'organization.update': return 'updated organization settings';
    default: return e.action.replace(/[._]/g, ' ');
  }
}
