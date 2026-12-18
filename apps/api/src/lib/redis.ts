import { Redis } from 'ioredis';
import { env } from '../env';
import { AppError } from './errors';

export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
redis.on('error', (err) => console.error('[redis]', err.message));

/** Connection options for BullMQ, which opens its own (blocking) connections. */
export function redisConnection() {
  const u = new URL(env.REDIS_URL);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

// ponytail: fixed-window counter; bursts of up to 2x max are possible across a window edge.
// Move to a sliding window (sorted set) if that matters.
export async function rateLimit(key: string, max: number, windowSec: number): Promise<void> {
  const k = `rl:${key}`;
  const count = await redis.incr(k);
  if (count === 1) await redis.expire(k, windowSec);
  if (count > max) {
    const retryAfter = Math.max(1, await redis.ttl(k));
    throw new AppError(429, 'RATE_LIMITED', `Too many requests. Try again in ${retryAfter}s.`, { retryAfter });
  }
}

export async function cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const hit = await redis.get(key);
  if (hit) return JSON.parse(hit) as T;
  const value = await load();
  await redis.set(key, JSON.stringify(value), 'EX', ttlSec);
  return value;
}
