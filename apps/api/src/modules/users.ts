import { prisma, type Prisma } from '@companyos/database';
import {
  DEFAULT_ORG_SETTINGS, announcementSchema, dashboardConfigSchema, departmentSchema, directoryQuery, notificationPrefsSchema,
  orgSettingsSchema, pageQuery, updateProfileSchema,
  type Announcement, type Department, type DirectoryUser, type Me, type OrgNode, type OrgSettings, type PermissionKey, type UserProfile,
} from '@companyos/shared';
import { z } from 'zod';
import { audit, contains, notify, userSelect } from '../lib/common';
import { badRequest, notFound } from '../lib/errors';
import { Page, createRouter, skipTake } from '../lib/http';
import { withPresence } from '../lib/realtime';
import { ensureDepartmentChannel } from './chat';

const profileSelect = {
  ...userSelect,
  phone: true, location: true, timezone: true, bio: true, status: true, createdAt: true, lastSeenAt: true,
  department: { select: { id: true, name: true } },
  manager: { select: userSelect },
  reports: { where: { deletedAt: null, status: 'ACTIVE' }, select: userSelect, orderBy: { name: 'asc' } },
  roles: { select: { role: { select: { id: true, name: true } } } },
} satisfies Prisma.UserSelect;

const flattenRoles = <T extends { roles: { role: { id: string; name: string } }[] }>(u: T) => ({ ...u, roles: u.roles.map((r) => r.role) });
export const orgSettings = (raw: unknown): OrgSettings => ({ ...DEFAULT_ORG_SETTINGS, ...(raw as Partial<OrgSettings> | null) });

export async function getProfile(organizationId: string, id: string): Promise<UserProfile> {
  const u = await prisma.user.findFirst({ where: { id, organizationId, deletedAt: null }, select: profileSelect });
  if (!u) throw notFound('Person');
  const [withState] = await withPresence([flattenRoles(u)]);
  return withState as unknown as UserProfile;
}

export async function getMe(userId: string): Promise<Me> {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      ...profileSelect, notificationPrefs: true, dashboardConfig: true,
      organization: { select: { id: true, name: true, slug: true, logoUrl: true, settings: true } },
      roles: { select: { role: { select: { id: true, name: true, permissions: { select: { key: true } } } } } },
    },
  });
  const permissions = [...new Set(u.roles.flatMap((r) => r.role.permissions.map((p) => p.key)))] as PermissionKey[];
  return {
    ...u,
    roles: u.roles.map(({ role }) => ({ id: role.id, name: role.name })),
    organization: { ...u.organization, settings: orgSettings(u.organization.settings) },
    permissions,
    presence: 'online',
  } as unknown as Me;
}

// ---------------------------------------------------------------- /users ----
export const users = createRouter('Users', '/users');

users.get('/', { summary: 'Company directory: search and filter employees', perm: 'directory.read', query: directoryQuery }, async ({ user, query }) => {
  const where: Prisma.UserWhereInput = {
    organizationId: user.organizationId, deletedAt: null, status: 'ACTIVE',
    departmentId: query.departmentId,
    ...(query.q ? { OR: [{ name: contains(query.q) }, { email: contains(query.q) }, { title: contains(query.q) }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where, orderBy: { name: 'asc' }, ...skipTake(query),
      select: { ...userSelect, phone: true, location: true, managerId: true, department: { select: { id: true, name: true } } },
    }),
    prisma.user.count({ where }),
  ]);
  return new Page<DirectoryUser>(await withPresence(rows), total, query.page, query.pageSize);
});

users.get('/lookup', { summary: 'Find people for pickers and @mentions', query: z.object({ q: z.string().trim().max(100).default(''), ids: z.string().max(4000).optional() }) }, async ({ user, query }) => {
  const where: Prisma.UserWhereInput = { organizationId: user.organizationId, deletedAt: null, status: 'ACTIVE' };
  if (query.ids) where.id = { in: query.ids.split(',') };
  else if (query.q) where.OR = [{ name: contains(query.q) }, { email: contains(query.q) }];
  // Guests cannot browse the directory: they only find people they already share a channel or conversation with.
  if (!user.can('directory.read')) {
    where.AND = [{ OR: [
      { channelMemberships: { some: { channel: { members: { some: { userId: user.id } } } } } },
      { conversationMembers: { some: { conversation: { members: { some: { userId: user.id } } } } } },
    ] }];
  }
  return withPresence(await prisma.user.findMany({ where, orderBy: { name: 'asc' }, take: query.ids ? 200 : 20, select: userSelect }));
});

users.get('/org-chart', { summary: 'Reporting hierarchy as a tree', perm: 'directory.read' }, async ({ user }) => {
  const all = await prisma.user.findMany({
    where: { organizationId: user.organizationId, deletedAt: null, status: 'ACTIVE' },
    select: { ...userSelect, managerId: true }, orderBy: { name: 'asc' },
  });
  const nodes = new Map(all.map(({ managerId: _m, ...u }) => [u.id, { ...u, reports: [] } as OrgNode]));
  const roots: OrgNode[] = [];
  for (const u of all) {
    const parent = u.managerId ? nodes.get(u.managerId) : undefined;
    (parent ? parent.reports : roots).push(nodes.get(u.id)!);
  }
  return roots;
});

users.patch('/me', { summary: 'Update your own profile', body: updateProfileSchema }, async ({ user, body }) => {
  await prisma.user.update({ where: { id: user.id }, data: body });
  return getMe(user.id);
});

users.put('/me/notification-preferences', { summary: 'Set which notification types you receive', body: notificationPrefsSchema }, async ({ user, body }) => {
  await prisma.user.update({ where: { id: user.id }, data: { notificationPrefs: body } });
  return body;
});

users.put('/me/dashboard', { summary: 'Configure which dashboard widgets are shown', body: dashboardConfigSchema }, async ({ user, body }) => {
  await prisma.user.update({ where: { id: user.id }, data: { dashboardConfig: body } });
  return body;
});

users.get('/:id', { summary: 'Employee profile', perm: 'directory.read' }, ({ user, params }) => getProfile(user.organizationId, params.id!));

// ---------------------------------------------------------- /departments ----
export const departments = createRouter('Departments', '/departments');

const departmentSelect = {
  id: true, name: true, description: true, headId: true, head: { select: userSelect },
  _count: { select: { members: { where: { deletedAt: null, status: 'ACTIVE' } } } },
} satisfies Prisma.DepartmentSelect;
const toDepartment = ({ _count, ...d }: Prisma.DepartmentGetPayload<{ select: typeof departmentSelect }>): Department => ({ ...d, memberCount: _count.members });

async function assertHead(organizationId: string, headId?: string | null) {
  if (headId && !(await prisma.user.count({ where: { id: headId, organizationId, deletedAt: null } }))) throw badRequest('Department head must be an employee');
}

departments.get('/', { summary: 'List departments' }, async ({ user }) =>
  (await prisma.department.findMany({ where: { organizationId: user.organizationId }, orderBy: { name: 'asc' }, select: departmentSelect })).map(toDepartment));

departments.post('/', { summary: 'Create a department (and its channel)', perm: 'admin.users', body: departmentSchema }, async ({ user, body, req }) => {
  await assertHead(user.organizationId, body.headId);
  const d = await prisma.department.create({ data: { ...body, organizationId: user.organizationId }, select: departmentSelect });
  await ensureDepartmentChannel(user.organizationId, d.id, d.name, user.id);
  await audit(user, 'department.create', 'department', d.id, { name: d.name }, req.ip);
  return toDepartment(d);
});

departments.patch('/:id', { summary: 'Update a department', perm: 'admin.users', body: departmentSchema.partial() }, async ({ user, body, params, req }) => {
  await assertHead(user.organizationId, body.headId);
  const { count } = await prisma.department.updateMany({ where: { id: params.id, organizationId: user.organizationId }, data: body });
  if (!count) throw notFound('Department');
  await audit(user, 'department.update', 'department', params.id, body, req.ip);
  return toDepartment(await prisma.department.findUniqueOrThrow({ where: { id: params.id }, select: departmentSelect }));
});

departments.delete('/:id', { summary: 'Delete an empty department', perm: 'admin.users' }, async ({ user, params, req }) => {
  const d = await prisma.department.findFirst({ where: { id: params.id, organizationId: user.organizationId }, select: { name: true, _count: { select: { members: true, documents: true, folders: true } } } });
  if (!d) throw notFound('Department');
  if (d._count.members || d._count.documents || d._count.folders) throw badRequest('Move its people and documents elsewhere before deleting this department');
  await prisma.$transaction([
    prisma.channel.updateMany({ where: { departmentId: params.id }, data: { deletedAt: new Date() } }),
    prisma.department.delete({ where: { id: params.id } }),
  ]);
  await audit(user, 'department.delete', 'department', params.id, { name: d.name }, req.ip);
});

// -------------------------------------------------------- /organizations ----
export const organizations = createRouter('Organizations', '/organizations');

const getOrg = async (id: string) => {
  const o = await prisma.organization.findUniqueOrThrow({ where: { id }, select: { id: true, name: true, slug: true, logoUrl: true, settings: true, storageQuotaBytes: true, createdAt: true } });
  return { ...o, settings: orgSettings(o.settings), storageQuotaBytes: Number(o.storageQuotaBytes) };
};

organizations.get('/current', { summary: 'The organization you are signed in to' }, ({ user }) => getOrg(user.organizationId));

organizations.patch('/current', { summary: 'Update organization name and security settings', perm: 'admin.org', body: orgSettingsSchema }, async ({ user, body, req }) => {
  const current = await getOrg(user.organizationId);
  await prisma.organization.update({ where: { id: user.organizationId }, data: { name: body.name, settings: { ...current.settings, ...body.settings } } });
  await audit(user, 'organization.update', 'organization', user.organizationId, body, req.ip);
  return getOrg(user.organizationId);
});

const announcementSelect = { id: true, title: true, body: true, pinned: true, createdAt: true, author: { select: userSelect } } satisfies Prisma.AnnouncementSelect;
export const listAnnouncements = (organizationId: string, take: number, skip = 0) =>
  prisma.announcement.findMany({ where: { organizationId, deletedAt: null }, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take, skip, select: announcementSelect }) as unknown as Promise<Announcement[]>;

organizations.get('/announcements', { summary: 'Company announcements', query: pageQuery }, async ({ user, query }) => {
  const total = await prisma.announcement.count({ where: { organizationId: user.organizationId, deletedAt: null } });
  return new Page(await listAnnouncements(user.organizationId, query.pageSize, (query.page - 1) * query.pageSize), total, query.page, query.pageSize);
});

organizations.post('/announcements', { summary: 'Publish an announcement to everyone', perm: 'announcements.manage', body: announcementSchema }, async ({ user, body, req }) => {
  const a = await prisma.announcement.create({ data: { ...body, organizationId: user.organizationId, authorId: user.id }, select: announcementSelect });
  const everyone = await prisma.user.findMany({ where: { organizationId: user.organizationId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
  await notify({ userIds: everyone.map((u) => u.id), exclude: user.id, type: 'ANNOUNCEMENT', title: a.title, body: a.body, link: '/' });
  await audit(user, 'announcement.publish', 'announcement', a.id, { title: a.title }, req.ip);
  return a;
});

organizations.patch('/announcements/:id', { summary: 'Edit an announcement', perm: 'announcements.manage', body: announcementSchema.partial() }, async ({ user, body, params }) => {
  const { count } = await prisma.announcement.updateMany({ where: { id: params.id, organizationId: user.organizationId, deletedAt: null }, data: body });
  if (!count) throw notFound('Announcement');
  return prisma.announcement.findUniqueOrThrow({ where: { id: params.id }, select: announcementSelect });
});

organizations.delete('/announcements/:id', { summary: 'Remove an announcement', perm: 'announcements.manage' }, async ({ user, params, req }) => {
  const { count } = await prisma.announcement.updateMany({ where: { id: params.id, organizationId: user.organizationId, deletedAt: null }, data: { deletedAt: new Date() } });
  if (!count) throw notFound('Announcement');
  await audit(user, 'announcement.delete', 'announcement', params.id, undefined, req.ip);
});
