import { prisma, type Prisma } from '@companyos/database';
import type { AuditEntry, Notification, NotificationType } from '@companyos/shared';
import { createTransport } from 'nodemailer';
import { env } from '../env';
import type { AuthUser } from './auth';
import { logger } from './logger';
import { emit, rooms } from './realtime';

/** The public shape of a user embedded in other resources. */
export const userSelect = { id: true, name: true, email: true, title: true, avatarUrl: true, departmentId: true } satisfies Prisma.UserSelect;

/** ILIKE pattern with user-supplied wildcards neutralised. */
export const contains = (q: string) => ({ contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const });

// ---- audit ------------------------------------------------------------------

/** Records who did what. Never throws: a logging failure must not fail the action it describes. */
export async function audit(
  actor: Pick<AuthUser, 'id' | 'organizationId'>,
  action: string,
  entityType: string,
  entityId?: string | null,
  metadata?: Prisma.InputJsonObject,
  ip?: string,
) {
  try {
    await prisma.auditLog.create({ data: { organizationId: actor.organizationId, actorId: actor.id, action, entityType, entityId, metadata, ip } });
  } catch (err) {
    logger.error({ err, action }, 'audit write failed');
  }
}

export const auditSelect = {
  id: true, action: true, entityType: true, entityId: true, metadata: true, ip: true, createdAt: true,
  actor: { select: userSelect },
} satisfies Prisma.AuditLogSelect;

export async function entityActivity(organizationId: string, entityType: string, entityId: string, take = 30) {
  const rows = await prisma.auditLog.findMany({ where: { organizationId, entityType, entityId }, orderBy: { createdAt: 'desc' }, take, select: auditSelect });
  return rows as unknown as AuditEntry[];
}

// ---- notifications ----------------------------------------------------------

/** Creates in-app notifications (honouring each recipient's preferences) and pushes them over the socket. */
export async function notify(input: {
  userIds: (string | null | undefined)[];
  type: NotificationType;
  title: string;
  body?: string | null;
  link?: string;
  /** Usually the actor: people are not notified about their own actions. */
  exclude?: string;
}) {
  const ids = [...new Set(input.userIds.filter((id): id is string => Boolean(id) && id !== input.exclude))];
  if (!ids.length) return;
  const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE', deletedAt: null }, select: { id: true, notificationPrefs: true } });
  const targets = users.filter((u) => (u.notificationPrefs as Record<string, boolean> | null)?.[input.type] !== false);
  if (!targets.length) return;
  const rows = await prisma.notification.createManyAndReturn({
    data: targets.map((u) => ({ userId: u.id, type: input.type, title: input.title, body: input.body?.slice(0, 300), link: input.link })),
  });
  for (const { userId, ...n } of rows) emit(rooms.user(userId), 'notification:new', n as unknown as Notification);
}

// ---- mail -------------------------------------------------------------------

const transport = env.SMTP_URL ? createTransport(env.SMTP_URL) : null;

/** Sends through SMTP when configured; otherwise writes the message to the API log (development). */
export async function sendMail(to: string, subject: string, text: string) {
  if (!transport) return void logger.info(`[mail not configured] to=${to} subject="${subject}"\n${text}`);
  try {
    await transport.sendMail({ from: env.MAIL_FROM, to, subject, text });
  } catch (err) {
    logger.error({ err, to, subject }, 'mail delivery failed');
  }
}
