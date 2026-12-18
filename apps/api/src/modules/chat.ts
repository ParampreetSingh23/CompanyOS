import { randomUUID } from 'node:crypto';
import { Prisma, prisma } from '@companyos/database';
import {
  MENTION_PATTERN, channelMembersSchema, chatPrefsSchema, chatTargetSchema, createChannelSchema, createConversationSchema,
  editMessageSchema, listMessagesQuery, reactionSchema, sendMessageSchema, updateChannelSchema,
  type Attachment, type Channel, type ChannelDetail, type Conversation, type Message,
} from '@companyos/shared';
import type { AuthUser } from '../lib/auth';
import { audit, contains, notify, userSelect } from '../lib/common';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { createRouter } from '../lib/http';
import { emit, joinRoom, leaveRoom, presenceOf, rooms, withPresence } from '../lib/realtime';
import { sendObject, storage } from '../lib/storage';

export const channels = createRouter('Channels', '/channels');
export const chat = createRouter('Chat', '/chat');
export const messages = createRouter('Messages', '/messages');

// ------------------------------------------------------------- helpers ------

const messageSelect = {
  id: true, channelId: true, conversationId: true, parentId: true, content: true, mentions: true,
  createdAt: true, editedAt: true, deletedAt: true,
  author: { select: userSelect },
  attachments: { select: { id: true, fileName: true, mimeType: true, size: true } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } },
  _count: { select: { replies: { where: { deletedAt: null } } } },
} satisfies Prisma.MessageSelect;
type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

async function toMessages(rows: MessageRow[]): Promise<Message[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.deletedAt ? [] : r.mentions)))];
  const names = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(names.map((u) => [u.id, u.name]));
  return rows.map(({ _count, reactions, ...m }) => {
    const grouped = new Map<string, string[]>();
    for (const r of reactions) grouped.set(r.emoji, [...(grouped.get(r.emoji) ?? []), r.userId]);
    const deleted = Boolean(m.deletedAt);
    return {
      ...m,
      content: deleted ? '' : m.content,
      mentions: deleted ? [] : m.mentions,
      attachments: deleted ? [] : m.attachments,
      mentionNames: Object.fromEntries(deleted ? [] : m.mentions.map((id) => [id, nameOf.get(id) ?? 'Unknown'])),
      reactions: deleted ? [] : [...grouped].map(([emoji, userIds]) => ({ emoji, userIds })),
      replyCount: _count.replies,
    } as unknown as Message;
  });
}
const toMessage = async (row: MessageRow) => (await toMessages([row]))[0]!;

type Target = { channelId?: string | null; conversationId?: string | null };
const roomOf = (t: Target) => (t.channelId ? rooms.channel(t.channelId) : rooms.conversation(t.conversationId!));

/** Resource-level gate for everything in a channel or conversation: the caller must be a member. */
async function assertMember(user: AuthUser, t: Target) {
  if (t.channelId) {
    const m = await prisma.channelMember.findFirst({ where: { channelId: t.channelId, userId: user.id, channel: { organizationId: user.organizationId, deletedAt: null } } });
    if (!m) throw notFound('Channel');
  } else {
    const m = await prisma.conversationMember.findFirst({ where: { conversationId: t.conversationId!, userId: user.id } });
    if (!m) throw notFound('Conversation');
  }
}

async function memberIds(t: Target) {
  const rows = t.channelId
    ? await prisma.channelMember.findMany({ where: { channelId: t.channelId }, select: { userId: true, muted: true } })
    : await prisma.conversationMember.findMany({ where: { conversationId: t.conversationId! }, select: { userId: true, muted: true } });
  return rows;
}

async function unreadCounts(userId: string) {
  const [ch, cv] = await Promise.all([
    prisma.$queryRaw<{ id: string; unread: number }[]>`
      SELECT cm."channelId" AS id, count(m.id)::int AS unread FROM "ChannelMember" cm
      JOIN "Message" m ON m."channelId" = cm."channelId" AND m."createdAt" > cm."lastReadAt"
        AND m."authorId" <> cm."userId" AND m."deletedAt" IS NULL AND m."parentId" IS NULL
      WHERE cm."userId" = ${userId} GROUP BY 1`,
    prisma.$queryRaw<{ id: string; unread: number }[]>`
      SELECT cm."conversationId" AS id, count(m.id)::int AS unread FROM "ConversationMember" cm
      JOIN "Message" m ON m."conversationId" = cm."conversationId" AND m."createdAt" > cm."lastReadAt"
        AND m."authorId" <> cm."userId" AND m."deletedAt" IS NULL AND m."parentId" IS NULL
      WHERE cm."userId" = ${userId} GROUP BY 1`,
  ]);
  return { channels: new Map(ch.map((r) => [r.id, r.unread])), conversations: new Map(cv.map((r) => [r.id, r.unread])) };
}

async function assertOrgUsers(organizationId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const count = await prisma.user.count({ where: { id: { in: unique }, organizationId, status: 'ACTIVE', deletedAt: null } });
  if (count !== unique.length) throw badRequest('Some of those people are not active members of this organization');
  return unique;
}

async function addChannelMembers(channelId: string, userIds: string[]) {
  await prisma.channelMember.createMany({ data: userIds.map((userId) => ({ channelId, userId })), skipDuplicates: true });
  for (const id of userIds) {
    joinRoom(id, rooms.channel(channelId));
    emit(rooms.user(id), 'chat:joined', { channelId });
  }
}

/** Every department gets a channel; its members follow department membership. */
export async function ensureDepartmentChannel(organizationId: string, departmentId: string, departmentName: string, createdById: string) {
  const existing = await prisma.channel.findFirst({ where: { organizationId, departmentId, type: 'DEPARTMENT', deletedAt: null } });
  if (existing) return existing;
  const base = 'team-' + departmentName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const taken = await prisma.channel.count({ where: { organizationId, name: { startsWith: base } } });
  const channel = await prisma.channel.create({
    data: { organizationId, departmentId, type: 'DEPARTMENT', name: taken ? `${base}-${taken + 1}` : base, description: `${departmentName} department`, createdById },
  });
  const members = await prisma.user.findMany({ where: { departmentId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
  await addChannelMembers(channel.id, members.map((m) => m.id));
  return channel;
}

/** Keeps department-channel membership in step when someone changes department. */
export async function syncDepartmentChannel(userId: string, from: string | null, to: string | null) {
  if (from === to) return;
  if (from) {
    const old = await prisma.channel.findMany({ where: { departmentId: from, type: 'DEPARTMENT' }, select: { id: true } });
    await prisma.channelMember.deleteMany({ where: { userId, channelId: { in: old.map((c) => c.id) } } });
    for (const c of old) leaveRoom(userId, rooms.channel(c.id));
  }
  if (to) {
    const next = await prisma.channel.findMany({ where: { departmentId: to, type: 'DEPARTMENT', deletedAt: null }, select: { id: true } });
    for (const c of next) await addChannelMembers(c.id, [userId]);
  }
}

// ------------------------------------------------------------ /channels -----

const channelSelect = (userId: string) => ({
  id: true, name: true, description: true, type: true, departmentId: true, createdById: true,
  _count: { select: { members: true } },
  members: { where: { userId }, select: { muted: true, lastReadAt: true } },
}) satisfies Prisma.ChannelSelect;

function toChannel(c: Prisma.ChannelGetPayload<{ select: ReturnType<typeof channelSelect> }>, unread = 0): Channel {
  const { _count, members, ...rest } = c;
  const me = members[0];
  return { ...rest, memberCount: _count.members, isMember: Boolean(me), muted: me?.muted ?? false, unread, lastReadAt: me?.lastReadAt.toISOString() ?? null };
}

async function getChannel(user: AuthUser, id: string) {
  const c = await prisma.channel.findFirst({ where: { id, organizationId: user.organizationId, deletedAt: null }, select: channelSelect(user.id) });
  if (!c) throw notFound('Channel');
  const isMember = c.members.length > 0;
  // Non-members may only see public channels (to join them) unless they administer chat.
  if (!isMember && !user.can('chat.manage') && !(c.type === 'PUBLIC' && user.can('chat.channels'))) throw notFound('Channel');
  return c;
}
const canAdminChannel = (user: AuthUser, c: { createdById: string }) => c.createdById === user.id || user.can('chat.manage');

channels.get('/', { summary: 'Channels you belong to, plus public channels you can join', perm: 'chat.use' }, async ({ user }) => {
  const [rows, unread] = await Promise.all([
    prisma.channel.findMany({
      where: {
        organizationId: user.organizationId, deletedAt: null,
        OR: [{ members: { some: { userId: user.id } } }, ...(user.can('chat.channels') ? [{ type: 'PUBLIC' as const }] : [])],
      },
      orderBy: { name: 'asc' }, select: channelSelect(user.id),
    }),
    unreadCounts(user.id),
  ]);
  return rows.map((c) => toChannel(c, unread.channels.get(c.id)));
});

channels.post('/', { summary: 'Create a public or private channel', perm: 'chat.channels', body: createChannelSchema }, async ({ user, body, req }) => {
  const others = await assertOrgUsers(user.organizationId, body.memberIds.filter((id) => id !== user.id));
  const c = await prisma.channel.create({ data: { organizationId: user.organizationId, name: body.name, description: body.description, type: body.type, createdById: user.id } });
  await addChannelMembers(c.id, [user.id, ...others]);
  await audit(user, 'channel.create', 'channel', c.id, { name: c.name, type: c.type }, req.ip);
  return toChannel(await getChannel(user, c.id));
});

channels.get('/:id', { summary: 'Channel details and members', perm: 'chat.use' }, async ({ user, params }): Promise<ChannelDetail> => {
  const c = await getChannel(user, params.id!);
  const members = await prisma.channelMember.findMany({ where: { channelId: c.id, user: { deletedAt: null } }, select: { user: { select: userSelect } }, orderBy: { user: { name: 'asc' } } });
  return { ...toChannel(c), members: await withPresence(members.map((m) => m.user)) };
});

channels.patch('/:id', { summary: 'Rename or describe a channel', perm: 'chat.use', body: updateChannelSchema }, async ({ user, body, params }) => {
  const c = await getChannel(user, params.id!);
  if (!canAdminChannel(user, c)) throw forbidden('Only the channel creator or a chat admin can edit this channel');
  if (c.type === 'DEPARTMENT' && body.name) throw badRequest('Department channels are named after their department');
  await prisma.channel.update({ where: { id: c.id }, data: body });
  return toChannel(await getChannel(user, c.id));
});

channels.delete('/:id', { summary: 'Archive a channel', perm: 'chat.use' }, async ({ user, params, req }) => {
  const c = await getChannel(user, params.id!);
  if (!canAdminChannel(user, c)) throw forbidden('Only the channel creator or a chat admin can archive this channel');
  if (c.type === 'DEPARTMENT') throw badRequest('Department channels are removed with their department');
  await prisma.channel.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
  await audit(user, 'channel.archive', 'channel', c.id, { name: c.name }, req.ip);
});

channels.post('/:id/join', { summary: 'Join a public channel', perm: 'chat.channels' }, async ({ user, params }) => {
  const c = await getChannel(user, params.id!);
  if (c.type !== 'PUBLIC') throw forbidden('This channel is invite-only');
  await addChannelMembers(c.id, [user.id]);
  return toChannel(await getChannel(user, c.id));
});

channels.post('/:id/leave', { summary: 'Leave a channel', perm: 'chat.use' }, async ({ user, params }) => {
  const c = await getChannel(user, params.id!);
  if (c.type === 'DEPARTMENT') throw badRequest('You belong to this channel through your department');
  await prisma.channelMember.deleteMany({ where: { channelId: c.id, userId: user.id } });
  leaveRoom(user.id, rooms.channel(c.id));
});

channels.post('/:id/members', { summary: 'Add people to a channel', perm: 'chat.use', body: channelMembersSchema }, async ({ user, body, params, req }) => {
  const c = await getChannel(user, params.id!);
  if (c.type === 'DEPARTMENT') throw badRequest('Membership follows the department');
  if (!c.members.length && !user.can('chat.manage')) throw forbidden('Join the channel before adding people');
  const ids = await assertOrgUsers(user.organizationId, body.userIds);
  await addChannelMembers(c.id, ids);
  await audit(user, 'channel.members_added', 'channel', c.id, { userIds: ids }, req.ip);
});

channels.delete('/:id/members/:userId', { summary: 'Remove someone from a channel', perm: 'chat.use' }, async ({ user, params, req }) => {
  const c = await getChannel(user, params.id!);
  if (!canAdminChannel(user, c)) throw forbidden('Only the channel creator or a chat admin can remove people');
  if (c.type === 'DEPARTMENT') throw badRequest('Membership follows the department');
  await prisma.channelMember.deleteMany({ where: { channelId: c.id, userId: params.userId } });
  leaveRoom(params.userId!, rooms.channel(c.id));
  await audit(user, 'channel.member_removed', 'channel', c.id, { userId: params.userId }, req.ip);
});

// ----------------------------------------------------------------- /chat ----

const conversationSelect = {
  id: true, type: true, name: true, updatedAt: true,
  members: { select: { userId: true, muted: true, lastReadAt: true, user: { select: userSelect } } },
  messages: { where: { deletedAt: null, parentId: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, authorId: true, createdAt: true } },
} satisfies Prisma.ConversationSelect;

async function toConversations(userId: string, rows: Prisma.ConversationGetPayload<{ select: typeof conversationSelect }>[], unread = new Map<string, number>()): Promise<Conversation[]> {
  const presence = await presenceOf([...new Set(rows.flatMap((c) => c.members.map((m) => m.userId)))]);
  return rows.map(({ members, messages: last, ...c }) => ({
    ...c,
    members: members.map((m) => ({ ...m.user, presence: presence[m.userId] })),
    muted: members.find((m) => m.userId === userId)?.muted ?? false,
    unread: unread.get(c.id) ?? 0,
    lastMessage: last[0] ?? null,
    readBy: Object.fromEntries(members.filter((m) => m.userId !== userId).map((m) => [m.userId, m.lastReadAt.toISOString()])),
  })) as unknown as Conversation[];
}

export async function listConversations(userId: string, take = 200) {
  const [rows, unread] = await Promise.all([
    prisma.conversation.findMany({ where: { members: { some: { userId } } }, orderBy: { updatedAt: 'desc' }, take, select: conversationSelect }),
    unreadCounts(userId),
  ]);
  return toConversations(userId, rows, unread.conversations);
}

chat.get('/conversations', { summary: 'Your direct and group conversations', perm: 'chat.use' }, ({ user }) => listConversations(user.id));

chat.post('/conversations', { summary: 'Start (or reopen) a direct or group conversation', perm: 'chat.use', body: createConversationSchema }, async ({ user, body }) => {
  const others = await assertOrgUsers(user.organizationId, body.userIds.filter((id) => id !== user.id));
  if (!others.length) throw badRequest('Choose at least one other person');
  const all = [user.id, ...others];
  const direct = others.length === 1;
  const dmKey = direct ? [...all].sort().join(':') : null;
  let conv = dmKey ? await prisma.conversation.findUnique({ where: { dmKey }, select: conversationSelect }) : null;
  if (!conv) {
    conv = await prisma.conversation.create({
      data: {
        organizationId: user.organizationId, type: direct ? 'DIRECT' : 'GROUP', name: direct ? null : body.name, dmKey, createdById: user.id,
        members: { create: all.map((userId) => ({ userId })) },
      },
      select: conversationSelect,
    });
    for (const id of all) {
      joinRoom(id, rooms.conversation(conv.id));
      if (id !== user.id) emit(rooms.user(id), 'chat:joined', { conversationId: conv.id });
    }
  }
  return (await toConversations(user.id, [conv]))[0];
});

chat.get('/unread', { summary: 'Unread message totals for the navigation badge', perm: 'chat.use' }, async ({ user }) => {
  const u = await unreadCounts(user.id);
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  return { channels: sum(u.channels), conversations: sum(u.conversations), total: sum(u.channels) + sum(u.conversations) };
});

chat.post('/read', { summary: 'Mark a channel or conversation as read', perm: 'chat.use', body: chatTargetSchema }, async ({ user, body }) => {
  const at = new Date();
  if (body.channelId) {
    await prisma.channelMember.updateMany({ where: { channelId: body.channelId, userId: user.id }, data: { lastReadAt: at } });
  } else {
    const { count } = await prisma.conversationMember.updateMany({ where: { conversationId: body.conversationId, userId: user.id }, data: { lastReadAt: at } });
    // Read receipts: the room only contains members, so this never reaches outsiders.
    if (count) emit(rooms.conversation(body.conversationId!), 'chat:read', { conversationId: body.conversationId!, userId: user.id, at: at.toISOString() });
  }
});

chat.patch('/preferences', { summary: 'Mute or unmute notifications for a channel or conversation', perm: 'chat.use', body: chatPrefsSchema }, async ({ user, body }) => {
  await assertMember(user, body);
  if (body.channelId) await prisma.channelMember.update({ where: { channelId_userId: { channelId: body.channelId, userId: user.id } }, data: { muted: body.muted } });
  else await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: body.conversationId!, userId: user.id } }, data: { muted: body.muted } });
});

chat.post('/attachments', { summary: 'Upload a file to attach to your next message', perm: 'chat.use', upload: true, limit: { max: 60, windowSec: 60 } }, async ({ user, file }): Promise<Attachment> => {
  if (!file) throw badRequest('No file uploaded');
  const storageKey = `${user.organizationId}/chat/${randomUUID()}`;
  await storage.put(storageKey, file.path, file.mimetype);
  return prisma.messageAttachment.create({
    data: { uploaderId: user.id, fileName: file.originalname.slice(0, 200), mimeType: file.mimetype, size: file.size, storageKey },
    select: { id: true, fileName: true, mimeType: true, size: true },
  });
});

chat.get('/attachments/:id', { summary: 'Download a message attachment (members only)', perm: 'chat.use' }, async ({ user, params, req, res }) => {
  const a = await prisma.messageAttachment.findUnique({ where: { id: params.id }, include: { message: { select: { channelId: true, conversationId: true, deletedAt: true } } } });
  if (!a || a.message?.deletedAt) throw notFound('Attachment');
  if (a.message) await assertMember(user, a.message);
  else if (a.uploaderId !== user.id) throw notFound('Attachment');
  await sendObject(res, a.storageKey, { name: a.fileName, mimeType: a.mimeType, size: a.size }, req.query.download === '1');
});

// ------------------------------------------------------------- /messages ----

messages.get('/', { summary: 'Message history, a thread, or a search across your conversations', perm: 'chat.use', query: listMessagesQuery }, async ({ user, query }) => {
  if (query.q) {
    // Search is confined to places the caller is a member of.
    const rows = await prisma.message.findMany({
      where: {
        organizationId: user.organizationId, deletedAt: null, content: contains(query.q),
        OR: [
          { channel: { deletedAt: null, members: { some: { userId: user.id } } } },
          { conversation: { members: { some: { userId: user.id } } } },
        ],
        channelId: query.channelId, conversationId: query.conversationId,
      },
      orderBy: { createdAt: 'desc' }, take: query.limit, select: messageSelect,
    });
    return toMessages(rows);
  }
  if (query.parentId) {
    const parent = await prisma.message.findFirst({ where: { id: query.parentId, organizationId: user.organizationId }, select: messageSelect });
    if (!parent) throw notFound('Message');
    await assertMember(user, parent);
    const replies = await prisma.message.findMany({ where: { parentId: parent.id }, orderBy: { createdAt: 'asc' }, take: 500, select: messageSelect });
    return toMessages([parent, ...replies]);
  }
  if (!query.channelId && !query.conversationId) throw badRequest('Provide channelId, conversationId, parentId or q');
  await assertMember(user, query);
  const rows = await prisma.message.findMany({
    where: { channelId: query.channelId, conversationId: query.conversationId, parentId: null, createdAt: query.before ? { lt: new Date(query.before) } : undefined },
    orderBy: { createdAt: 'desc' }, take: query.limit, select: messageSelect,
  });
  return toMessages(rows.reverse());
});

messages.post('/', { summary: 'Send a message or thread reply', perm: 'chat.use', body: sendMessageSchema, limit: { max: 120, windowSec: 60 } }, async ({ user, body }) => {
  await assertMember(user, body);
  let parent: { authorId: string } | null = null;
  if (body.parentId) {
    parent = await prisma.message.findFirst({
      where: { id: body.parentId, parentId: null, deletedAt: null, channelId: body.channelId ?? null, conversationId: body.conversationId ?? null },
      select: { authorId: true },
    });
    if (!parent) throw badRequest('That thread no longer exists');
  }
  const members = await memberIds(body);
  // A mention only counts (and only notifies) when the person can actually see the message.
  const mentions = [...new Set([...body.content.matchAll(MENTION_PATTERN)].map((m) => m[1]!))].filter((id) => members.some((m) => m.userId === id));

  const now = new Date();
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: { organizationId: user.organizationId, channelId: body.channelId, conversationId: body.conversationId, parentId: body.parentId, authorId: user.id, content: body.content, mentions },
      select: { id: true },
    });
    if (body.attachmentIds.length) {
      // Attachments must be the sender's own uploads and not already attached elsewhere.
      const claimed = await tx.messageAttachment.updateMany({ where: { id: { in: body.attachmentIds }, uploaderId: user.id, messageId: null }, data: { messageId: created.id } });
      if (claimed.count !== body.attachmentIds.length) throw badRequest('One of the attachments is no longer available');
    }
    if (body.channelId) await tx.channelMember.update({ where: { channelId_userId: { channelId: body.channelId, userId: user.id } }, data: { lastReadAt: now } });
    else {
      await tx.conversationMember.update({ where: { conversationId_userId: { conversationId: body.conversationId!, userId: user.id } }, data: { lastReadAt: now } });
      if (!body.parentId) await tx.conversation.update({ where: { id: body.conversationId! }, data: { updatedAt: now } });
    }
    return tx.message.findUniqueOrThrow({ where: { id: created.id }, select: messageSelect });
  });

  const message = await toMessage(row);
  emit(roomOf(body), 'message:new', message);

  const link = `/chat?${body.channelId ? `channel=${body.channelId}` : `dm=${body.conversationId}`}`;
  const preview = message.content.replace(MENTION_PATTERN, (_, id: string) => `@${message.mentionNames[id] ?? 'someone'}`) || 'Sent an attachment';
  await notify({ userIds: mentions, exclude: user.id, type: 'MENTION', title: `${user.name} mentioned you`, body: preview, link });
  if (parent && !mentions.includes(parent.authorId)) {
    await notify({ userIds: [parent.authorId], exclude: user.id, type: 'MENTION', title: `${user.name} replied to your thread`, body: preview, link });
  }
  if (body.conversationId && !body.parentId) {
    // Online recipients get the live message and unread badge; only absent ones need a notification.
    const candidates = members.filter((m) => !m.muted && m.userId !== user.id && !mentions.includes(m.userId)).map((m) => m.userId);
    const presence = await presenceOf(candidates);
    await notify({ userIds: candidates.filter((id) => presence[id] === 'offline'), type: 'DIRECT_MESSAGE', title: `New message from ${user.name}`, body: preview, link });
  }
  return message;
});

async function ownMessage(user: AuthUser, id: string, allowAdmin = false) {
  const m = await prisma.message.findFirst({ where: { id, organizationId: user.organizationId, deletedAt: null }, select: { id: true, authorId: true, channelId: true, conversationId: true, parentId: true } });
  if (!m) throw notFound('Message');
  if (m.authorId !== user.id && !(allowAdmin && user.can('chat.manage'))) throw forbidden('You can only change your own messages');
  if (m.authorId === user.id) await assertMember(user, m);
  return m;
}

messages.patch('/:id', { summary: 'Edit your message', perm: 'chat.use', body: editMessageSchema }, async ({ user, body, params }) => {
  const m = await ownMessage(user, params.id!);
  const members = await memberIds(m);
  const mentions = [...new Set([...body.content.matchAll(MENTION_PATTERN)].map((x) => x[1]!))].filter((id) => members.some((mm) => mm.userId === id));
  const message = await toMessage(await prisma.message.update({ where: { id: m.id }, data: { content: body.content, mentions, editedAt: new Date() }, select: messageSelect }));
  emit(roomOf(m), 'message:updated', message);
  return message;
});

messages.delete('/:id', { summary: 'Delete your message (chat admins can delete any)', perm: 'chat.use' }, async ({ user, params, req }) => {
  const m = await ownMessage(user, params.id!, true);
  await prisma.message.update({ where: { id: m.id }, data: { deletedAt: new Date() } });
  emit(roomOf(m), 'message:deleted', { id: m.id, channelId: m.channelId, conversationId: m.conversationId, parentId: m.parentId });
  if (m.authorId !== user.id) await audit(user, 'message.delete_by_admin', 'message', m.id, { authorId: m.authorId }, req.ip);
});

messages.post('/:id/reactions', { summary: 'Toggle an emoji reaction', perm: 'chat.use', body: reactionSchema }, async ({ user, body, params }) => {
  const m = await prisma.message.findFirst({ where: { id: params.id, organizationId: user.organizationId, deletedAt: null }, select: { id: true, channelId: true, conversationId: true } });
  if (!m) throw notFound('Message');
  await assertMember(user, m);
  const key = { messageId_userId_emoji: { messageId: m.id, userId: user.id, emoji: body.emoji } };
  try {
    await prisma.messageReaction.create({ data: { messageId: m.id, userId: user.id, emoji: body.emoji } });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    await prisma.messageReaction.delete({ where: key });
  }
  const message = await toMessage(await prisma.message.findUniqueOrThrow({ where: { id: m.id }, select: messageSelect }));
  emit(roomOf(m), 'message:updated', message);
  return message;
});
