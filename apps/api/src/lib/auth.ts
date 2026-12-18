import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { prisma } from '@companyos/database';
import { DEFAULT_ORG_SETTINGS, type OrgSettings, type PermissionKey } from '@companyos/shared';
import { env } from '../env';
import { forbidden, unauthorized } from './errors';
import { cached, redis } from './redis';

const secret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const REFRESH_COOKIE = 'cos_refresh';
/** Non-sensitive flag the web app's route guard reads; the API never trusts it. */
const MARKER_COOKIE = 'cos_authed';
const REFRESH_PATH = '/api/v1/auth';
/** Two tabs refreshing at once both present the same token; tolerate that instead of treating it as theft. */
const REUSE_GRACE_MS = 10_000;

export interface AuthUser {
  id: string;
  organizationId: string;
  departmentId: string | null;
  name: string;
  email: string;
  sessionId: string;
  permissions: Set<PermissionKey>;
  can(...anyOf: PermissionKey[]): boolean;
}

export const randomToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function signAccessToken(userId: string, organizationId: string, sessionId: string) {
  return new SignJWT({ org: organizationId, sid: sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_MIN}m`)
    .sign(secret);
}

/** Verifies the token, then loads the user's current permissions (cached briefly) and checks the session is live. */
export async function authenticateToken(token: string): Promise<AuthUser> {
  let userId: string, sessionId: string;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    userId = payload.sub as string;
    sessionId = payload.sid as string;
  } catch {
    throw unauthorized('Session expired');
  }
  if (await redis.exists(`revoked:${sessionId}`)) throw unauthorized('Session ended');
  const ctx = await cached(`authctx:${userId}`, 60, async () => {
    const u = await prisma.user.findFirst({
      where: { id: userId, status: 'ACTIVE', deletedAt: null },
      select: {
        id: true, organizationId: true, departmentId: true, name: true, email: true,
        roles: { select: { role: { select: { permissions: { select: { key: true } } } } } },
      },
    });
    if (!u) return null;
    const { roles, ...rest } = u;
    return { ...rest, permissions: [...new Set(roles.flatMap((r) => r.role.permissions.map((p) => p.key)))] };
  });
  if (!ctx) throw unauthorized('Account is not active');
  const permissions = new Set(ctx.permissions as PermissionKey[]);
  return { ...ctx, sessionId, permissions, can: (...anyOf) => anyOf.some((p) => permissions.has(p)) };
}

/** Call after any change to a user's roles, department or status. */
export const invalidateAuth = (...userIds: string[]) =>
  userIds.length ? redis.del(...userIds.map((id) => `authctx:${id}`)) : Promise.resolve(0);

function setSessionCookies(res: Response, refreshToken: string, expires: Date) {
  const base = { secure: env.isProd, domain: env.COOKIE_DOMAIN, expires };
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, httpOnly: true, sameSite: 'strict', path: REFRESH_PATH });
  res.cookie(MARKER_COOKIE, '1', { ...base, sameSite: 'lax', path: '/' });
}

export function clearSessionCookies(res: Response) {
  const base = { secure: env.isProd, domain: env.COOKIE_DOMAIN };
  res.clearCookie(REFRESH_COOKIE, { ...base, httpOnly: true, sameSite: 'strict', path: REFRESH_PATH });
  res.clearCookie(MARKER_COOKIE, { ...base, sameSite: 'lax', path: '/' });
}

/** Cookie-authenticated endpoints accept requests only from the web app's own origin (CSRF defence in depth on top of SameSite). */
export function assertTrustedOrigin(req: Request) {
  const origin = req.get('origin');
  if (!origin || !env.webOrigins.includes(origin)) throw forbidden('Untrusted origin');
}

async function sessionDays(organizationId: string) {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
  const settings = { ...DEFAULT_ORG_SETTINGS, ...(org?.settings as Partial<OrgSettings> | null) };
  return Math.min(settings.sessionDays, env.REFRESH_TOKEN_TTL_DAYS);
}

async function issueRefreshToken(sessionId: string, expiresAt: Date) {
  const token = randomToken();
  await prisma.refreshToken.create({ data: { sessionId, tokenHash: hashToken(token), expiresAt } });
  return token;
}

export async function startSession(user: { id: string; organizationId: string }, req: Request, res: Response) {
  const expiresAt = new Date(Date.now() + (await sessionDays(user.organizationId)) * 86_400_000);
  const session = await prisma.session.create({
    data: { userId: user.id, expiresAt, ip: req.ip, userAgent: req.get('user-agent')?.slice(0, 300) },
  });
  setSessionCookies(res, await issueRefreshToken(session.id, expiresAt), expiresAt);
  return signAccessToken(user.id, user.organizationId, session.id);
}

/** Rotates the refresh token. A replayed (already used) token outside the grace window revokes the whole session. */
export async function rotateSession(req: Request, res: Response) {
  const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (!raw) throw unauthorized();
  const token = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(raw) },
    include: { session: { include: { user: { select: { id: true, organizationId: true, status: true, deletedAt: true } } } } },
  });
  const session = token?.session;
  const now = new Date();
  if (!token || !session || session.revokedAt || session.expiresAt < now || token.expiresAt < now
    || session.user.status !== 'ACTIVE' || session.user.deletedAt) {
    clearSessionCookies(res);
    throw unauthorized('Session expired');
  }
  const claimed = await prisma.refreshToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count === 0 && now.getTime() - (token.usedAt?.getTime() ?? 0) > REUSE_GRACE_MS) {
    await revokeSession(session.id);
    clearSessionCookies(res);
    throw unauthorized('Session ended for your security. Sign in again.');
  }
  await prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: now, ip: req.ip } });
  setSessionCookies(res, await issueRefreshToken(session.id, session.expiresAt), session.expiresAt);
  return { userId: session.user.id, accessToken: await signAccessToken(session.user.id, session.user.organizationId, session.id) };
}

export async function revokeSession(sessionId: string) {
  await prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  // Outstanding access tokens for this session die immediately instead of at expiry.
  await redis.set(`revoked:${sessionId}`, '1', 'EX', env.ACCESS_TOKEN_TTL_MIN * 60);
}

export async function revokeAllSessions(userId: string, exceptSessionId?: string) {
  const sessions = await prisma.session.findMany({
    where: { userId, revokedAt: null, id: exceptSessionId ? { not: exceptSessionId } : undefined },
    select: { id: true },
  });
  await Promise.all(sessions.map((s) => revokeSession(s.id)));
}

export function refreshCookie(req: Request) {
  return req.cookies?.[REFRESH_COOKIE] as string | undefined;
}
