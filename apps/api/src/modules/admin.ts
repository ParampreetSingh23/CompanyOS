import { prisma, type Prisma } from '@companyos/database';
import {
  PERMISSIONS, adminUpdateUserSchema, auditQuery, inviteSchema, pageQuery, roleSchema,
  type AdminOverview, type AdminUser, type AuditEntry, type InviteResult, type PermissionKey, type Role, USER_STATUSES,
} from '@companyos/shared';
import { z } from 'zod';
import { env } from '../env';
import { invalidateAuth, revokeAllSessions, type AuthUser } from '../lib/auth';
import { audit, auditSelect, contains, sendMail, userSelect } from '../lib/common';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { Page, createRouter, skipTake } from '../lib/http';
import { disconnectUser } from '../lib/realtime';
import { createAuthToken } from './auth';
import { syncDepartmentChannel } from './chat';
import { orgSettings } from './users';

export const admin = createRouter('Admin', '/admin');

const anyAdmin: PermissionKey[] = ['admin.users', 'admin.roles', 'admin.org', 'admin.audit'];

const adminUserSelect = {
  ...userSelect, status: true, managerId: true, createdAt: true, lastSeenAt: true,
  department: { select: { id: true, name: true } },
  roles: { select: { role: { select: { id: true, name: true } } } },
} satisfies Prisma.UserSelect;
const toAdminUser = (u: Prisma.UserGetPayload<{ select: typeof adminUserSelect }>) => ({ ...u, roles: u.roles.map((r) => r.role) }) as unknown as AdminUser;

// ---- privilege-escalation guards --------------------------------------------

const permissionsOf = async (where: Prisma.RoleWhereInput) =>
  new Set((await prisma.permission.findMany({ where: { roles: { some: where } }, select: { key: true } })).map((p) => p.key as PermissionKey));

/** Nobody can hand out (or take control of) more access than they hold themselves. */
function assertWithinOwnAccess(actor: AuthUser, permissions: Iterable<PermissionKey>, what: string) {
  const beyond = [...permissions].filter((p) => !actor.permissions.has(p));
  if (beyond.length) throw forbidden(`${what} carries permissions you do not hold yourself (${beyond.join(', ')})`);
}

async function loadRoles(actor: AuthUser, roleIds: string[]) {
  const roles = await prisma.role.findMany({ where: { id: { in: roleIds }, organizationId: actor.organizationId }, select: { id: true, name: true } });
  if (roles.length !== new Set(roleIds).size) throw badRequest('Unknown role');
  assertWithinOwnAccess(actor, await permissionsOf({ id: { in: roleIds } }), 'That role');
  return roles;
}

async function loadManageable(actor: AuthUser, id: string) {
  const target = await prisma.user.findFirst({ where: { id, organizationId: actor.organizationId, deletedAt: null }, select: { ...adminUserSelect, roles: { select: { roleId: true, role: { select: { id: true, name: true } } } } } });
  if (!target) throw notFound('Employee');
  assertWithinOwnAccess(actor, await permissionsOf({ users: { some: { userId: id } } }), 'This account');
  return target;
}

/** The organization must always keep at least one active person who can manage roles. */
async function assertRoleAdminRemains(organizationId: string, excludingUserId: string) {
  const remaining = await prisma.user.count({
    where: { organizationId, status: 'ACTIVE', deletedAt: null, id: { not: excludingUserId }, roles: { some: { role: { permissions: { some: { key: 'admin.roles' } } } } } },
  });
  if (!remaining) throw badRequest('This would leave the organization without anyone able to manage roles');
}

async function assertNoManagerCycle(userId: string, managerId: string) {
  for (let id: string | null = managerId, depth = 0; id && depth < 100; depth++) {
    if (id === userId) throw badRequest('That reporting line would loop back on itself');
    id = (await prisma.user.findUnique({ where: { id }, select: { managerId: true } }))?.managerId ?? null;
  }
}

async function sendInvite(user: { id: string; email: string; name: string }, organizationId: string, inviter: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } });
  const inviteUrl = `${env.webOrigins[0]}/accept-invite?token=${await createAuthToken(user.id, 'INVITE', 7 * 24)}`;
  await sendMail(user.email, `${inviter} invited you to ${org.name} on CompanyOS`, `Hi ${user.name},\n\n${inviter} invited you to join ${org.name}.\nSet your password to get started (link valid for 7 days):\n${inviteUrl}`);
  return inviteUrl;
}

// ---- overview ---------------------------------------------------------------

admin.get('/overview', { summary: 'Organization totals and storage', perm: anyAdmin }, async ({ user }): Promise<AdminOverview> => {
  const org = { organizationId: user.organizationId };
  const [byStatus, departments, channels, projects, documents, meetings, storageRows, quota, depts] = await Promise.all([
    prisma.user.groupBy({ by: ['status'], where: { ...org, deletedAt: null }, _count: true }),
    prisma.department.count({ where: org }),
    prisma.channel.count({ where: { ...org, deletedAt: null } }),
    prisma.project.count({ where: { ...org, deletedAt: null } }),
    prisma.document.count({ where: { ...org, deletedAt: null } }),
    prisma.meeting.count({ where: org }),
    prisma.$queryRaw<{ departmentId: string | null; bytes: bigint }[]>`
      SELECT d."departmentId", sum(v.size)::bigint AS bytes FROM "DocumentVersion" v
      JOIN "Document" d ON d.id = v."documentId" WHERE d."organizationId" = ${user.organizationId} GROUP BY 1`,
    prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { storageQuotaBytes: true } }),
    prisma.department.findMany({ where: org, select: { id: true, name: true } }),
  ]);
  const count = (s: string) => byStatus.find((r) => r.status === s)?._count ?? 0;
  const byDepartment = storageRows.map((r) => ({ departmentId: r.departmentId, name: r.departmentId ? depts.find((d) => d.id === r.departmentId)?.name ?? 'Unknown' : 'Company', bytes: Number(r.bytes) }));
  return {
    users: { active: count('ACTIVE'), invited: count('INVITED'), suspended: count('SUSPENDED') },
    departments, channels, projects, documents, meetings,
    storage: { usedBytes: byDepartment.reduce((a, b) => a + b.bytes, 0), quotaBytes: Number(quota.storageQuotaBytes), documentCount: documents, byDepartment },
  };
});

// ---- employees --------------------------------------------------------------

admin.get('/users', { summary: 'All employees, including invited and suspended', perm: 'admin.users', query: pageQuery.extend({ status: z.enum(USER_STATUSES).optional() }) }, async ({ user, query }) => {
  const where: Prisma.UserWhereInput = {
    organizationId: user.organizationId, deletedAt: null, status: query.status,
    ...(query.q ? { OR: [{ name: contains(query.q) }, { email: contains(query.q) }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(query), select: adminUserSelect }),
    prisma.user.count({ where }),
  ]);
  return new Page(rows.map(toAdminUser), total, query.page, query.pageSize);
});

admin.post('/invitations', { summary: 'Invite an employee by email', perm: 'admin.users', body: inviteSchema, limit: { max: 60, windowSec: 3600 } }, async ({ user, body, req }): Promise<InviteResult> => {
  const [role] = await loadRoles(user, [body.roleId]);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { settings: true } });
  if (role!.name === 'Guest' && !orgSettings(org.settings).allowGuestInvites) throw forbidden('Guest invitations are disabled for this organization');
  if (await prisma.user.count({ where: { email: body.email } })) throw conflict('Someone with that email already has an account');
  for (const [id, what] of [[body.managerId, 'Manager'], [body.departmentId, 'Department']] as const) {
    if (!id) continue;
    const found = what === 'Manager'
      ? await prisma.user.count({ where: { id, organizationId: user.organizationId, deletedAt: null } })
      : await prisma.department.count({ where: { id, organizationId: user.organizationId } });
    if (!found) throw badRequest(`${what} not found`);
  }
  const created = await prisma.user.create({
    data: {
      organizationId: user.organizationId, email: body.email, name: body.name, title: body.title, departmentId: body.departmentId, managerId: body.managerId,
      status: 'INVITED', roles: { create: { roleId: body.roleId } },
    },
    select: adminUserSelect,
  });
  const inviteUrl = await sendInvite(created, user.organizationId, user.name);
  await audit(user, 'user.invite', 'user', created.id, { email: created.email, role: role!.name }, req.ip);
  // The inviting admin gets the link too, so onboarding works before email is configured.
  return { user: toAdminUser(created), inviteUrl };
});

admin.post('/users/:id/resend-invite', { summary: 'Issue a fresh invitation link', perm: 'admin.users', limit: { max: 60, windowSec: 3600 } }, async ({ user, params, req }) => {
  const target = await loadManageable(user, params.id!);
  if (target.status !== 'INVITED') throw badRequest('This person has already joined');
  const inviteUrl = await sendInvite(target, user.organizationId, user.name);
  await audit(user, 'user.invite_resent', 'user', target.id, undefined, req.ip);
  return { inviteUrl };
});

admin.patch('/users/:id', { summary: 'Change roles, department, manager, title or status', perm: 'admin.users', body: adminUpdateUserSchema }, async ({ user, body, params, req }) => {
  const target = await loadManageable(user, params.id!);
  if (body.roleIds) await loadRoles(user, body.roleIds);
  if (body.status === 'SUSPENDED' && target.id === user.id) throw badRequest('You cannot suspend your own account');
  if (body.status === 'ACTIVE' && target.status === 'INVITED') throw badRequest('This person must accept their invitation first');
  if (body.roleIds || body.status === 'SUSPENDED') {
    const keepsRoleAdmin = body.status !== 'SUSPENDED' && (!body.roleIds || (await permissionsOf({ id: { in: body.roleIds } })).has('admin.roles'));
    if (!keepsRoleAdmin) await assertRoleAdminRemains(user.organizationId, target.id);
  }
  if (body.managerId) {
    if (!(await prisma.user.count({ where: { id: body.managerId, organizationId: user.organizationId, deletedAt: null } }))) throw badRequest('Manager not found');
    await assertNoManagerCycle(target.id, body.managerId);
  }
  if (body.departmentId && !(await prisma.department.count({ where: { id: body.departmentId, organizationId: user.organizationId } }))) throw badRequest('Department not found');

  const { roleIds, ...fields } = body;
  const updated = await prisma.user.update({
    where: { id: target.id },
    data: { ...fields, roles: roleIds ? { deleteMany: {}, create: roleIds.map((roleId) => ({ roleId })) } : undefined },
    select: adminUserSelect,
  });
  if (body.departmentId !== undefined && target.status === 'ACTIVE') await syncDepartmentChannel(target.id, target.departmentId, body.departmentId);
  await invalidateAuth(target.id);
  if (body.status === 'SUSPENDED') {
    await revokeAllSessions(target.id);
    disconnectUser(target.id);
  }
  await audit(user, body.status && body.status !== target.status ? `user.${body.status === 'SUSPENDED' ? 'suspend' : 'reactivate'}` : 'user.update', 'user', target.id, body, req.ip);
  return toAdminUser(updated);
});

admin.delete('/users/:id', { summary: 'Remove an employee (their content is kept)', perm: 'admin.users' }, async ({ user, params, req }) => {
  const target = await loadManageable(user, params.id!);
  if (target.id === user.id) throw badRequest('You cannot remove your own account');
  await assertRoleAdminRemains(user.organizationId, target.id);
  // Soft delete: the email is released for reuse while authored messages, documents and tasks stay attributed.
  await prisma.user.update({ where: { id: target.id }, data: { deletedAt: new Date(), status: 'SUSPENDED', email: `deleted+${target.id}@invalid`, passwordHash: null } });
  await prisma.user.updateMany({ where: { managerId: target.id }, data: { managerId: target.managerId } });
  await invalidateAuth(target.id);
  await revokeAllSessions(target.id);
  disconnectUser(target.id);
  await audit(user, 'user.remove', 'user', target.id, { email: target.email }, req.ip);
});

// ---- roles & permissions ----------------------------------------------------

const roleSelect = { id: true, name: true, description: true, isSystem: true, permissions: { select: { key: true } }, _count: { select: { users: { where: { user: { deletedAt: null } } } } } } satisfies Prisma.RoleSelect;
const toRole = ({ permissions, _count, ...r }: Prisma.RoleGetPayload<{ select: typeof roleSelect }>): Role =>
  ({ ...r, permissions: permissions.map((p) => p.key as PermissionKey), userCount: _count.users });

admin.get('/roles', { summary: 'Roles with their permissions', perm: ['admin.users', 'admin.roles'] }, async ({ user }) =>
  (await prisma.role.findMany({ where: { organizationId: user.organizationId }, orderBy: [{ isSystem: 'desc' }, { name: 'asc' }], select: roleSelect })).map(toRole));

admin.get('/permissions', { summary: 'Every permission key and what it allows', perm: ['admin.users', 'admin.roles'] }, () =>
  Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description })));

admin.post('/roles', { summary: 'Create a custom role', perm: 'admin.roles', body: roleSchema }, async ({ user, body, req }) => {
  assertWithinOwnAccess(user, body.permissions as PermissionKey[], 'This role');
  const role = await prisma.role.create({
    data: { organizationId: user.organizationId, name: body.name, description: body.description, permissions: { connect: body.permissions.map((key) => ({ key })) } },
    select: roleSelect,
  });
  await audit(user, 'role.create', 'role', role.id, { name: role.name, permissions: body.permissions }, req.ip);
  return toRole(role);
});

admin.patch('/roles/:id', { summary: 'Edit a role and its permissions', perm: 'admin.roles', body: roleSchema.partial() }, async ({ user, body, params, req }) => {
  const role = await prisma.role.findFirst({ where: { id: params.id, organizationId: user.organizationId }, select: roleSelect });
  if (!role) throw notFound('Role');
  if (role.name === 'Super Admin') throw badRequest('The Super Admin role always has every permission');
  if (role.isSystem && body.name && body.name !== role.name) throw badRequest('Built-in roles cannot be renamed');
  if (body.permissions) assertWithinOwnAccess(user, body.permissions as PermissionKey[], 'This role');
  const updated = await prisma.role.update({
    where: { id: role.id },
    data: { name: body.name, description: body.description, permissions: body.permissions ? { set: body.permissions.map((key) => ({ key })) } : undefined },
    select: roleSelect,
  });
  // Permission changes take effect immediately for everyone holding the role.
  const holders = await prisma.userRole.findMany({ where: { roleId: role.id }, select: { userId: true } });
  await invalidateAuth(...holders.map((h) => h.userId));
  await audit(user, 'role.update', 'role', role.id, body, req.ip);
  return toRole(updated);
});

admin.delete('/roles/:id', { summary: 'Delete an unused custom role', perm: 'admin.roles' }, async ({ user, params, req }) => {
  const role = await prisma.role.findFirst({ where: { id: params.id, organizationId: user.organizationId }, select: roleSelect });
  if (!role) throw notFound('Role');
  if (role.isSystem) throw badRequest('Built-in roles cannot be deleted');
  if (role._count.users) throw badRequest('Reassign the people holding this role before deleting it');
  await prisma.role.delete({ where: { id: role.id } });
  await audit(user, 'role.delete', 'role', role.id, { name: role.name }, req.ip);
});

// ---- audit log --------------------------------------------------------------

admin.get('/audit', { summary: 'Activity and audit log', perm: 'admin.audit', query: auditQuery }, async ({ user, query }) => {
  const where: Prisma.AuditLogWhereInput = {
    organizationId: user.organizationId, actorId: query.actorId, entityType: query.entityType, entityId: query.entityId,
    action: query.action ? { startsWith: query.action } : undefined,
    ...(query.q ? { OR: [{ action: contains(query.q) }, { actor: { name: contains(query.q) } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: auditSelect }),
    prisma.auditLog.count({ where }),
  ]);
  return new Page(rows as unknown as AuditEntry[], total, query.page, query.pageSize);
});
