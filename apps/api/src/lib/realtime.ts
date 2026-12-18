import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { prisma } from '@companyos/database';
import type { ClientEvents, PresenceState, ServerEvents } from '@companyos/shared';
import { env } from '../env';
import { authenticateToken, type AuthUser } from './auth';
import { logger } from './logger';
import { redis } from './redis';

type IO = Server<ClientEvents, ServerEvents, Record<string, never>, { user: AuthUser }>;
let io: IO | undefined;

export const rooms = {
  user: (id: string) => `user:${id}`,
  org: (id: string) => `org:${id}`,
  channel: (id: string) => `channel:${id}`,
  conversation: (id: string) => `conversation:${id}`,
};

/** Emit to a room. A no-op before the socket server starts (e.g. in scripts). */
export function emit<E extends keyof ServerEvents>(room: string | string[], event: E, ...args: Parameters<ServerEvents[E]>) {
  (io?.to(room) as { emit: (e: E, ...a: Parameters<ServerEvents[E]>) => void } | undefined)?.emit(event, ...args);
}
export const joinRoom = (userId: string, room: string) => io?.in(rooms.user(userId)).socketsJoin(room);
export const leaveRoom = (userId: string, room: string) => io?.in(rooms.user(userId)).socketsLeave(room);
export const disconnectUser = (userId: string) => io?.in(rooms.user(userId)).disconnectSockets(true);

const stateKey = (id: string) => `presence:state:${id}`;
const countKey = (id: string) => `presence:count:${id}`;

export async function presenceOf(userIds: string[]): Promise<Record<string, PresenceState>> {
  if (!userIds.length) return {};
  const states = await redis.mget(userIds.map(stateKey));
  return Object.fromEntries(userIds.map((id, i) => [id, (states[i] as PresenceState | null) ?? 'offline']));
}
export async function withPresence<T extends { id: string }>(users: T[]): Promise<(T & { presence: PresenceState })[]> {
  const presence = await presenceOf(users.map((u) => u.id));
  return users.map((u) => ({ ...u, presence: presence[u.id] ?? 'offline' }));
}

async function setPresence(user: AuthUser, state: PresenceState) {
  if (state === 'offline') await redis.del(stateKey(user.id), countKey(user.id));
  else await redis.set(stateKey(user.id), state);
  emit(rooms.org(user.organizationId), 'presence', { userId: user.id, state });
}

export async function initRealtime(server: HttpServer) {
  // ponytail: presence counters and rooms live in this process. Running several API instances needs
  // @socket.io/redis-adapter and per-instance presence keys instead of this start-up reset.
  const stale = await redis.keys('presence:*');
  if (stale.length) await redis.del(...stale);

  io = new Server(server, { cors: { origin: env.webOrigins, credentials: true } });

  // Sockets authenticate with the same access token as REST; the client supplies a fresh one on every (re)connect.
  io.use(async (socket, next) => {
    try {
      socket.data.user = await authenticateToken(String(socket.handshake.auth.token ?? ''));
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    try {
      // Room membership is derived from the database, so being in a room is proof of authorization for its events.
      const [channels, conversations] = await Promise.all([
        prisma.channelMember.findMany({ where: { userId: user.id, channel: { deletedAt: null } }, select: { channelId: true } }),
        prisma.conversationMember.findMany({ where: { userId: user.id }, select: { conversationId: true } }),
      ]);
      await socket.join([
        rooms.user(user.id), rooms.org(user.organizationId),
        ...channels.map((c) => rooms.channel(c.channelId)),
        ...conversations.map((c) => rooms.conversation(c.conversationId)),
      ]);
      if ((await redis.incr(countKey(user.id))) === 1) await setPresence(user, 'online');
    } catch (err) {
      logger.error({ err }, 'socket setup failed');
      return void socket.disconnect(true);
    }

    socket.on('typing', (e) => {
      const room = e?.channelId ? rooms.channel(String(e.channelId)) : e?.conversationId ? rooms.conversation(String(e.conversationId)) : null;
      if (!room || !socket.rooms.has(room)) return; // not a member: drop silently
      socket.to(room).emit('typing', { channelId: e.channelId, conversationId: e.conversationId, userId: user.id, name: user.name });
    });

    socket.on('presence:set', (state) => {
      if (state === 'online' || state === 'away') void setPresence(user, state);
    });

    socket.on('disconnect', async () => {
      try {
        if ((await redis.decr(countKey(user.id))) <= 0) {
          await setPresence(user, 'offline');
          await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
        }
      } catch (err) {
        logger.error({ err }, 'presence cleanup failed');
      }
    });
  });
  return io;
}
