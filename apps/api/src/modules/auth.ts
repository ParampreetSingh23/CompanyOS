import { prisma, type AuthTokenType } from '@companyos/database';
import {
  acceptInviteSchema, changePasswordSchema, forgotPasswordSchema, loginSchema, resetPasswordSchema,
  type AuthResult, type SessionInfo,
} from '@companyos/shared';
import { hashPassword, verifyPassword } from '@companyos/shared/password';
import { env } from '../env';
import {
  assertTrustedOrigin, clearSessionCookies, hashToken, invalidateAuth, randomToken, refreshCookie, revokeAllSessions,
  revokeSession, rotateSession, startSession,
} from '../lib/auth';
import { audit, sendMail } from '../lib/common';
import { AppError, badRequest, notFound, unauthorized } from '../lib/errors';
import { createRouter } from '../lib/http';
import { disconnectUser } from '../lib/realtime';
import { rateLimit } from '../lib/redis';
import { syncDepartmentChannel } from './chat';
import { getMe } from './users';

export const auth = createRouter('Auth', '/auth');

const expiresIn = env.ACCESS_TOKEN_TTL_MIN * 60;
const authResult = async (userId: string, accessToken: string): Promise<AuthResult> => ({ accessToken, expiresIn, user: await getMe(userId) });
// Verified against when the email is unknown, so response time does not reveal which accounts exist.
const dummyHash = hashPassword(randomToken());

export async function createAuthToken(userId: string, type: AuthTokenType, ttlHours: number) {
  const token = randomToken();
  await prisma.$transaction([
    prisma.authToken.deleteMany({ where: { userId, type } }), // only the newest link works
    prisma.authToken.create({ data: { userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlHours * 3_600_000) } }),
  ]);
  return token;
}

const findToken = (token: string, type: AuthTokenType) =>
  prisma.authToken.findFirst({ where: { tokenHash: hashToken(token), type, usedAt: null, expiresAt: { gt: new Date() } }, include: { user: { include: { organization: { select: { name: true } } } } } });

/** Single-use: the conditional update wins for exactly one caller. */
async function consumeToken(token: string, type: AuthTokenType) {
  const row = await findToken(token, type);
  const claimed = row && (await prisma.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } })).count === 1;
  if (!row || !claimed || row.user.deletedAt) throw badRequest('This link is invalid or has expired. Request a new one.');
  return row.user;
}

auth.post('/login', { summary: 'Sign in with email and password', public: true, body: loginSchema, limit: { max: 100, windowSec: 300 } }, async ({ body, req, res }) => {
  await rateLimit(`login:${body.email}`, 8, 900); // per-account throttle against credential stuffing
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  const ok = await verifyPassword(body.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !ok || user.deletedAt || !user.passwordHash) throw unauthorized('Incorrect email or password');
  if (user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_INACTIVE', user.status === 'SUSPENDED' ? 'This account is suspended. Contact your administrator.' : 'Accept your invitation before signing in.');
  const accessToken = await startSession(user, req, res);
  await audit(user, 'auth.login', 'user', user.id, undefined, req.ip);
  return authResult(user.id, accessToken);
});

auth.post('/refresh', { summary: 'Rotate the refresh cookie and get a new access token', public: true, limit: { max: 60, windowSec: 60 } }, async ({ req, res }) => {
  assertTrustedOrigin(req);
  const { userId, accessToken } = await rotateSession(req, res);
  return authResult(userId, accessToken);
});

auth.post('/logout', { summary: 'End the current session', public: true }, async ({ req, res }) => {
  assertTrustedOrigin(req);
  const raw = refreshCookie(req);
  const token = raw ? await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(raw) }, select: { sessionId: true } }) : null;
  if (token) await revokeSession(token.sessionId);
  clearSessionCookies(res);
});

auth.post('/forgot-password', { summary: 'Email a password-reset link', public: true, body: forgotPasswordSchema, limit: { max: 5, windowSec: 900 } }, async ({ body }) => {
  const user = await prisma.user.findFirst({ where: { email: body.email, status: 'ACTIVE', deletedAt: null } });
  if (user) {
    const token = await createAuthToken(user.id, 'PASSWORD_RESET', 1);
    await sendMail(user.email, 'Reset your CompanyOS password', `Hi ${user.name},\n\nReset your password (link valid for 1 hour):\n${env.webOrigins[0]}/reset-password?token=${token}\n\nIf you did not ask for this, ignore this email.`);
  }
  // Same answer either way: this endpoint must not reveal which emails have accounts.
  return { message: 'If that email belongs to an account, a reset link is on its way.' };
});

auth.post('/reset-password', { summary: 'Set a new password with a reset token', public: true, body: resetPasswordSchema, limit: { max: 10, windowSec: 900 } }, async ({ body, req }) => {
  const user = await consumeToken(body.token, 'PASSWORD_RESET');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.password) } });
  await revokeAllSessions(user.id);
  disconnectUser(user.id);
  await audit(user, 'auth.password_reset', 'user', user.id, undefined, req.ip);
});

auth.get('/invite/:token', { summary: 'Look up a pending invitation', public: true, limit: { max: 30, windowSec: 300 } }, async ({ params }) => {
  const row = await findToken(params.token!, 'INVITE');
  if (!row || row.user.deletedAt) throw notFound('Invitation');
  return { email: row.user.email, name: row.user.name, organization: row.user.organization.name };
});

auth.post('/accept-invite', { summary: 'Accept an invitation: set name and password, then sign in', public: true, body: acceptInviteSchema, limit: { max: 10, windowSec: 900 } }, async ({ body, req, res }) => {
  const user = await consumeToken(body.token, 'INVITE');
  if (user.status === 'SUSPENDED') throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account is suspended.');
  await prisma.user.update({ where: { id: user.id }, data: { name: body.name, passwordHash: await hashPassword(body.password), status: 'ACTIVE' } });
  await invalidateAuth(user.id);
  await syncDepartmentChannel(user.id, null, user.departmentId);
  await audit(user, 'auth.invite_accepted', 'user', user.id, undefined, req.ip);
  return authResult(user.id, await startSession(user, req, res));
});

auth.get('/me', { summary: 'The signed-in user, their roles and permissions' }, ({ user }) => getMe(user.id));

auth.post('/change-password', { summary: 'Change your password (signs out other devices)', body: changePasswordSchema, limit: { max: 10, windowSec: 900 } }, async ({ user, body, req }) => {
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(body.currentPassword, row.passwordHash))) throw badRequest('Current password is incorrect');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  await revokeAllSessions(user.id, user.sessionId);
  await audit(user, 'auth.password_change', 'user', user.id, undefined, req.ip);
});

auth.get('/sessions', { summary: 'Your signed-in devices' }, async ({ user }): Promise<SessionInfo[]> => {
  const sessions = await prisma.session.findMany({
    where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: 'desc' },
    select: { id: true, userAgent: true, ip: true, createdAt: true, lastUsedAt: true },
  });
  return sessions.map((s) => ({ ...s, current: s.id === user.sessionId })) as unknown as SessionInfo[];
});

auth.delete('/sessions/:id', { summary: 'Sign out one of your devices' }, async ({ user, params, req }) => {
  const session = await prisma.session.findFirst({ where: { id: params.id, userId: user.id } });
  if (!session) throw notFound('Session');
  await revokeSession(session.id);
  await audit(user, 'auth.session_revoked', 'session', session.id, undefined, req.ip);
});
