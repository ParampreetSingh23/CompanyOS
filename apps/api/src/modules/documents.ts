import { randomUUID } from 'node:crypto';
import { prisma, type Prisma } from '@companyos/database';
import {
  copyDocumentSchema, createFolderSchema, documentPermissionsSchema, documentsQuery, foldersQuery, shareLinkSchema,
  updateDocumentSchema, updateFolderSchema, uploadFieldsSchema,
  type DocumentDetail, type DocumentItem, type Folder, type Library, type Ref, type StorageUsage,
} from '@companyos/shared';
import { z } from 'zod';
import { randomToken, type AuthUser } from '../lib/auth';
import { audit, contains, entityActivity, notify, userSelect } from '../lib/common';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { Page, createRouter, skipTake } from '../lib/http';
import { enqueueIngest } from '../lib/queue';
import { sendObject, storage } from '../lib/storage';
import { orgSettings } from './users';

export const folders = createRouter('Folders', '/folders');
export const documents = createRouter('Documents', '/documents');

// ------------------------------------------------- access rules (the core) --
//
// A library is the company library (departmentId null) or one department's library.
//   documents.manage  -> everything in the organization
//   documents.read    -> company library + own department's library
//   documents.write   -> may add and edit in the libraries they can read
// Outside that, access needs ownership or an explicit grant (to the user or their department).
// Guests hold none of the module permissions, so they only ever see what was shared with them.

const inLibrary = (user: AuthUser, departmentId: string | null) => departmentId === null || departmentId === user.departmentId;
const canReadLibrary = (user: AuthUser, departmentId: string | null) =>
  user.can('documents.manage') || (user.can('documents.read') && inLibrary(user, departmentId));
const canWriteLibrary = (user: AuthUser, departmentId: string | null) =>
  user.can('documents.manage') || (user.can('documents.write') && inLibrary(user, departmentId));

const myGrants = (user: AuthUser): Prisma.DocumentPermissionWhereInput =>
  ({ OR: [{ userId: user.id }, ...(user.departmentId ? [{ departmentId: user.departmentId }] : [])] });

/** Where-clause matching exactly the documents this user may view. Reused by search and the AI retriever. */
export function visibleDocuments(user: AuthUser): Prisma.DocumentWhereInput {
  const base = { organizationId: user.organizationId, deletedAt: null };
  if (user.can('documents.manage')) return base;
  const OR: Prisma.DocumentWhereInput[] = [{ ownerId: user.id }, { grants: { some: myGrants(user) } }];
  if (user.can('documents.read')) OR.push({ departmentId: null }, ...(user.departmentId ? [{ departmentId: user.departmentId }] : []));
  return { ...base, OR };
}

const itemSelect = (user: AuthUser) => ({
  id: true, name: true, mimeType: true, size: true, version: true, folderId: true, departmentId: true, ownerId: true,
  createdAt: true, updatedAt: true, deletedAt: true,
  owner: { select: userSelect },
  favoritedBy: { where: { id: user.id }, select: { id: true } },
  grants: { select: { userId: true, departmentId: true, access: true } },
}) satisfies Prisma.DocumentSelect;
type ItemRow = Prisma.DocumentGetPayload<{ select: ReturnType<typeof itemSelect> }>;

function canEdit(user: AuthUser, d: Pick<ItemRow, 'ownerId' | 'departmentId' | 'grants'>) {
  if (user.can('documents.manage') || d.ownerId === user.id) return true;
  if (d.grants.some((g) => g.access === 'EDIT' && (g.userId === user.id || (g.departmentId !== null && g.departmentId === user.departmentId)))) return true;
  return canWriteLibrary(user, d.departmentId);
}
const canAdminister = (user: AuthUser, d: { ownerId: string }) => user.can('documents.manage') || d.ownerId === user.id;

function toItem(user: AuthUser, { favoritedBy, grants, ownerId: _o, ...d }: ItemRow): DocumentItem {
  return { ...d, favorite: favoritedBy.length > 0, canEdit: canEdit(user, { ownerId: _o, departmentId: d.departmentId, grants }), shared: grants.length > 0 } as unknown as DocumentItem;
}

/** Loads a document the user may view (404 otherwise, so ids cannot be probed). */
async function loadDocument(user: AuthUser, id: string, opts: { trashed?: boolean } = {}) {
  const d = await prisma.document.findFirst({
    where: { ...visibleDocuments(user), id, deletedAt: opts.trashed ? { not: null } : null },
    select: { ...itemSelect(user), shareToken: true, shareExpiresAt: true, indexedAt: true, organizationId: true },
  });
  if (!d) throw notFound('Document');
  return d;
}
async function loadEditable(user: AuthUser, id: string) {
  const d = await loadDocument(user, id);
  if (!canEdit(user, d)) throw forbidden('You can view this document but not change it');
  return d;
}

async function loadFolder(user: AuthUser, id: string, write = false) {
  const f = await prisma.folder.findFirst({ where: { id, organizationId: user.organizationId, deletedAt: null } });
  if (!f || !canReadLibrary(user, f.departmentId)) throw notFound('Folder');
  if (write && !canWriteLibrary(user, f.departmentId)) throw forbidden('You cannot change this library');
  return f;
}

/** Resolves where a new item goes and checks the caller may write there. */
async function resolveDestination(user: AuthUser, folderId?: string | null, departmentId?: string | null) {
  if (folderId) {
    const f = await loadFolder(user, folderId, true);
    return { folderId: f.id, departmentId: f.departmentId };
  }
  const dept = departmentId ?? null;
  if (dept && !(await prisma.department.count({ where: { id: dept, organizationId: user.organizationId } }))) throw notFound('Library');
  if (!canWriteLibrary(user, dept)) throw forbidden('You cannot add to this library');
  return { folderId: null, departmentId: dept };
}

async function folderPath(folderId: string | null): Promise<Ref[]> {
  const path: Ref[] = [];
  for (let id = folderId, depth = 0; id && depth < 50; depth++) {
    const f: { id: string; name: string; parentId: string | null } | null = await prisma.folder.findUnique({ where: { id }, select: { id: true, name: true, parentId: true } });
    if (!f) break;
    path.unshift({ id: f.id, name: f.name });
    id = f.parentId;
  }
  return path;
}

async function descendantFolderIds(rootId: string) {
  const all = [rootId];
  for (let frontier = [rootId]; frontier.length; ) {
    frontier = (await prisma.folder.findMany({ where: { parentId: { in: frontier } }, select: { id: true } })).map((f) => f.id);
    all.push(...frontier);
  }
  return all;
}

async function assertQuota(organizationId: string, incomingBytes: number) {
  const [org, used] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { storageQuotaBytes: true } }),
    prisma.documentVersion.aggregate({ where: { document: { organizationId } }, _sum: { size: true } }),
  ]);
  if ((used._sum.size ?? 0) + incomingBytes > Number(org.storageQuotaBytes)) throw new AppError(413, 'STORAGE_QUOTA_EXCEEDED', 'The organization has run out of storage space');
}

const newKey = (organizationId: string) => `${organizationId}/documents/${randomUUID()}`;

async function addVersion(user: AuthUser, documentId: string, file: Express.Multer.File, note?: string) {
  const storageKey = newKey(user.organizationId);
  await storage.put(storageKey, file.path, file.mimetype);
  const doc = await prisma.$transaction(async (tx) => {
    const d = await tx.document.update({ where: { id: documentId }, data: { version: { increment: 1 }, size: file.size, mimeType: file.mimetype, indexedAt: null }, select: { version: true } });
    await tx.documentVersion.create({ data: { documentId, version: d.version, storageKey, size: file.size, mimeType: file.mimetype, uploadedById: user.id, note } });
    return d;
  });
  await enqueueIngest(documentId);
  return doc.version;
}

// -------------------------------------------------------------- /folders ----

folders.get('/libraries', { summary: 'Document libraries you can open (company + departments)' }, async ({ user }): Promise<Library[]> => {
  const departments = await prisma.department.findMany({
    where: { organizationId: user.organizationId, ...(user.can('documents.manage') ? {} : { id: user.can('documents.read') && user.departmentId ? user.departmentId : '__none__' }) },
    orderBy: { name: 'asc' }, select: { id: true, name: true },
  });
  const libs = [...(canReadLibrary(user, null) ? [{ departmentId: null, name: 'Company' }] : []), ...departments.map((d) => ({ departmentId: d.id as string | null, name: d.name }))];
  const counts = await prisma.document.groupBy({ by: ['departmentId'], where: { organizationId: user.organizationId, deletedAt: null }, _count: true });
  return libs.map((l) => ({ ...l, documentCount: counts.find((c) => c.departmentId === l.departmentId)?._count ?? 0 }));
});

folders.get('/', { summary: 'Folders inside a library or folder', query: foldersQuery }, async ({ user, query }): Promise<Folder[]> => {
  const departmentId = query.parentId ? (await loadFolder(user, query.parentId)).departmentId : query.departmentId ?? null;
  if (!canReadLibrary(user, departmentId)) return [];
  const rows = await prisma.folder.findMany({
    where: { organizationId: user.organizationId, deletedAt: null, parentId: query.parentId ?? null, departmentId },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, parentId: true, departmentId: true, createdAt: true, updatedAt: true, _count: { select: { children: { where: { deletedAt: null } }, documents: { where: { deletedAt: null } } } } },
  });
  return rows.map(({ _count, ...f }) => ({ ...f, itemCount: _count.children + _count.documents })) as unknown as Folder[];
});

folders.get('/:id', { summary: 'Folder with its breadcrumb path' }, async ({ user, params }) => {
  const f = await loadFolder(user, params.id!);
  return { id: f.id, name: f.name, parentId: f.parentId, departmentId: f.departmentId, path: await folderPath(f.id), canWrite: canWriteLibrary(user, f.departmentId) };
});

folders.post('/', { summary: 'Create a folder', body: createFolderSchema }, async ({ user, body, req }) => {
  const dest = await resolveDestination(user, body.parentId, body.departmentId);
  const clash = await prisma.folder.count({ where: { organizationId: user.organizationId, parentId: dest.folderId, departmentId: dest.departmentId, name: body.name, deletedAt: null } });
  if (clash) throw badRequest('A folder with that name already exists here');
  const f = await prisma.folder.create({ data: { organizationId: user.organizationId, name: body.name, parentId: dest.folderId, departmentId: dest.departmentId, createdById: user.id } });
  await audit(user, 'folder.create', 'folder', f.id, { name: f.name }, req.ip);
  return { ...f, itemCount: 0 };
});

folders.patch('/:id', { summary: 'Rename or move a folder (within its library)', body: updateFolderSchema }, async ({ user, body, params, req }) => {
  const f = await loadFolder(user, params.id!, true);
  if (body.parentId !== undefined && body.parentId !== f.parentId) {
    if (body.parentId) {
      const target = await loadFolder(user, body.parentId, true);
      if (target.departmentId !== f.departmentId) throw badRequest('Folders can only move within their own library');
      // Moving a folder into itself or one of its descendants would detach the subtree.
      if ((await descendantFolderIds(f.id)).includes(target.id)) throw badRequest('A folder cannot be moved inside itself');
    }
  }
  await prisma.folder.update({ where: { id: f.id }, data: body });
  await audit(user, body.parentId !== undefined ? 'folder.move' : 'folder.rename', 'folder', f.id, body, req.ip);
});

folders.delete('/:id', { summary: 'Move a folder and its contents to the trash' }, async ({ user, params, req }) => {
  const f = await loadFolder(user, params.id!, true);
  const ids = await descendantFolderIds(f.id);
  const contents = await prisma.document.count({ where: { folderId: { in: ids }, deletedAt: null } });
  // Bulk deletion of other people's files is reserved for the folder's creator and library managers.
  if ((contents || ids.length > 1) && f.createdById !== user.id && !user.can('documents.manage')) throw forbidden('Only the folder creator or a document manager can delete a folder that still has content');
  const deletedAt = new Date();
  await prisma.$transaction([
    prisma.document.updateMany({ where: { folderId: { in: ids }, deletedAt: null }, data: { deletedAt } }),
    prisma.folder.updateMany({ where: { id: { in: ids } }, data: { deletedAt } }),
  ]);
  await audit(user, 'folder.delete', 'folder', f.id, { name: f.name, documents: contents }, req.ip);
});

// ------------------------------------------------------------ /documents ----

documents.get('/', { summary: 'Documents: by library/folder, recent, favorites, shared with you, trash, or name search', query: documentsQuery }, async ({ user, query }) => {
  let where: Prisma.DocumentWhereInput = visibleDocuments(user);
  let orderBy: Prisma.DocumentOrderByWithRelationInput = { name: 'asc' };
  if (query.q) where = { AND: [where, { name: contains(query.q) }] };
  else if (query.view === 'recent') orderBy = { updatedAt: 'desc' };
  else if (query.view === 'favorites') where = { AND: [where, { favoritedBy: { some: { id: user.id } } }] };
  else if (query.view === 'shared') where = { AND: [where, { ownerId: { not: user.id }, grants: { some: myGrants(user) } }] };
  else if (query.view === 'trash') {
    where = { organizationId: user.organizationId, deletedAt: { not: null }, ...(user.can('documents.manage') ? {} : { ownerId: user.id }) };
    orderBy = { deletedAt: 'desc' };
  } else {
    const departmentId = query.folderId ? (await loadFolder(user, query.folderId)).departmentId : query.departmentId ?? null;
    where = { AND: [where, { folderId: query.folderId ?? null, departmentId }] };
  }
  const [rows, total] = await Promise.all([
    prisma.document.findMany({ where, orderBy, ...skipTake(query), select: itemSelect(user) }),
    prisma.document.count({ where }),
  ]);
  return new Page(rows.map((r) => toItem(user, r)), total, query.page, query.pageSize);
});

documents.get('/usage', { summary: 'Storage used by the organization, by library' }, async ({ user }): Promise<StorageUsage> => {
  const [org, rows, documentCount, depts] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { storageQuotaBytes: true } }),
    prisma.$queryRaw<{ departmentId: string | null; bytes: bigint }[]>`
      SELECT d."departmentId", sum(v.size)::bigint AS bytes FROM "DocumentVersion" v
      JOIN "Document" d ON d.id = v."documentId" WHERE d."organizationId" = ${user.organizationId} GROUP BY 1`,
    prisma.document.count({ where: { organizationId: user.organizationId, deletedAt: null } }),
    prisma.department.findMany({ where: { organizationId: user.organizationId }, select: { id: true, name: true } }),
  ]);
  const byDepartment = rows.map((r) => ({ departmentId: r.departmentId, name: r.departmentId ? depts.find((d) => d.id === r.departmentId)?.name ?? 'Unknown' : 'Company', bytes: Number(r.bytes) }));
  return { usedBytes: byDepartment.reduce((a, b) => a + b.bytes, 0), quotaBytes: Number(org.storageQuotaBytes), documentCount, byDepartment };
});

documents.post('/', { summary: 'Upload a document (a same-named file in the folder becomes a new version)', upload: true, limit: { max: 120, windowSec: 60 } }, async ({ user, file, req }) => {
  if (!file) throw badRequest('No file uploaded');
  const fields = uploadFieldsSchema.parse(req.body ?? {});
  const dest = await resolveDestination(user, fields.folderId, fields.departmentId);
  const name = file.originalname.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200);
  await assertQuota(user.organizationId, file.size);

  const existing = await prisma.document.findFirst({ where: { organizationId: user.organizationId, folderId: dest.folderId, departmentId: dest.departmentId, name, deletedAt: null }, select: itemSelect(user) });
  if (existing && canEdit(user, existing)) {
    const version = await addVersion(user, existing.id, file);
    await audit(user, 'document.version', 'document', existing.id, { name, version }, req.ip);
    return toItem(user, await loadDocument(user, existing.id));
  }
  const storageKey = newKey(user.organizationId);
  await storage.put(storageKey, file.path, file.mimetype);
  const doc = await prisma.document.create({
    data: {
      organizationId: user.organizationId, ...dest, ownerId: user.id, name, mimeType: file.mimetype, size: file.size,
      versions: { create: { version: 1, storageKey, size: file.size, mimeType: file.mimetype, uploadedById: user.id } },
    },
    select: itemSelect(user),
  });
  await enqueueIngest(doc.id);
  await audit(user, 'document.upload', 'document', doc.id, { name, size: file.size }, req.ip);
  return toItem(user, doc);
});

documents.post('/shared/:token', { summary: 'Open a sharing link: grants you view access to that document' }, async ({ user, params, req }) => {
  const d = await prisma.document.findFirst({
    where: { shareToken: params.token, organizationId: user.organizationId, deletedAt: null, OR: [{ shareExpiresAt: null }, { shareExpiresAt: { gt: new Date() } }] },
    select: { id: true, ownerId: true },
  });
  if (!d) throw notFound('Sharing link');
  if (d.ownerId !== user.id) {
    await prisma.documentPermission.upsert({ where: { documentId_userId: { documentId: d.id, userId: user.id } }, create: { documentId: d.id, userId: user.id, access: 'VIEW' }, update: {} });
    await audit(user, 'document.link_opened', 'document', d.id, undefined, req.ip);
  }
  return { id: d.id };
});

documents.get('/:id', { summary: 'Document metadata, versions, permissions and audit history', query: z.object({ trashed: z.stringbool().optional() }) }, async ({ user, params, query }): Promise<DocumentDetail> => {
  const d = await loadDocument(user, params.id!, { trashed: query.trashed });
  const [versions, grants, path, activity] = await Promise.all([
    prisma.documentVersion.findMany({ where: { documentId: d.id }, orderBy: { version: 'desc' }, select: { id: true, version: true, size: true, mimeType: true, note: true, createdAt: true, uploadedBy: { select: userSelect } } }),
    prisma.documentPermission.findMany({ where: { documentId: d.id }, select: { id: true, access: true, user: { select: userSelect }, department: { select: { id: true, name: true } } } }),
    folderPath(d.folderId),
    entityActivity(user.organizationId, 'document', d.id),
  ]);
  const admin = canAdminister(user, d);
  return {
    ...toItem(user, d), versions, grants, path, activity, indexed: Boolean(d.indexedAt),
    // The link is a bearer capability: only the people who can manage sharing get to see it.
    shareToken: admin ? d.shareToken : null, shareExpiresAt: admin ? d.shareExpiresAt : null,
  } as unknown as DocumentDetail;
});

documents.get('/:id/content', { summary: 'Stream the file (optionally a specific version)', query: z.object({ version: z.coerce.number().int().min(1).optional(), download: z.stringbool().optional() }) }, async ({ user, params, query, req, res }) => {
  const d = await loadDocument(user, params.id!);
  const v = await prisma.documentVersion.findUnique({ where: { documentId_version: { documentId: d.id, version: query.version ?? d.version } } });
  if (!v) throw notFound('Version');
  if (query.download) await audit(user, 'document.download', 'document', d.id, { version: v.version }, req.ip);
  await sendObject(res, v.storageKey, { name: d.name, mimeType: v.mimeType, size: v.size }, query.download);
});

documents.patch('/:id', { summary: 'Rename or move a document', body: updateDocumentSchema }, async ({ user, body, params, req }) => {
  const d = await loadEditable(user, params.id!);
  const data: Prisma.DocumentUncheckedUpdateInput = { name: body.name };
  if (body.folderId !== undefined && body.folderId !== d.folderId) {
    // Moving to a folder moves the document into that folder's library; moving to "no folder" keeps its library root.
    Object.assign(data, await resolveDestination(user, body.folderId, d.departmentId));
  }
  await prisma.document.update({ where: { id: d.id }, data });
  await audit(user, data.folderId !== undefined ? 'document.move' : 'document.rename', 'document', d.id, body, req.ip);
  return toItem(user, await loadDocument(user, d.id));
});

documents.post('/:id/copy', { summary: 'Copy a document (you own the copy)', body: copyDocumentSchema }, async ({ user, body, params, req }) => {
  const d = await loadDocument(user, params.id!);
  const dest = await resolveDestination(user, body.folderId === undefined ? d.folderId : body.folderId, d.departmentId);
  await assertQuota(user.organizationId, d.size);
  const source = await prisma.documentVersion.findUniqueOrThrow({ where: { documentId_version: { documentId: d.id, version: d.version } } });
  const storageKey = newKey(user.organizationId);
  await storage.copy(source.storageKey, storageKey);
  const dot = d.name.lastIndexOf('.');
  const name = dot > 0 ? `${d.name.slice(0, dot)} (copy)${d.name.slice(dot)}` : `${d.name} (copy)`;
  const copy = await prisma.document.create({
    data: {
      organizationId: user.organizationId, ...dest, ownerId: user.id, name, mimeType: d.mimeType, size: d.size,
      versions: { create: { version: 1, storageKey, size: source.size, mimeType: source.mimeType, uploadedById: user.id } },
    },
    select: itemSelect(user),
  });
  await enqueueIngest(copy.id);
  await audit(user, 'document.copy', 'document', copy.id, { from: d.id }, req.ip);
  return toItem(user, copy);
});

documents.post('/:id/versions', { summary: 'Upload a new version', upload: true }, async ({ user, params, file, req }) => {
  if (!file) throw badRequest('No file uploaded');
  const d = await loadEditable(user, params.id!);
  await assertQuota(user.organizationId, file.size);
  const version = await addVersion(user, d.id, file, typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : undefined);
  await audit(user, 'document.version', 'document', d.id, { version }, req.ip);
  return toItem(user, await loadDocument(user, d.id));
});

documents.post('/:id/versions/:version/restore', { summary: 'Restore an old version (as a new latest version)' }, async ({ user, params, req }) => {
  const d = await loadEditable(user, params.id!);
  const old = await prisma.documentVersion.findUnique({ where: { documentId_version: { documentId: d.id, version: Number(params.version) } } });
  if (!old || old.version === d.version) throw notFound('Version');
  const storageKey = newKey(user.organizationId);
  await storage.copy(old.storageKey, storageKey);
  await prisma.$transaction(async (tx) => {
    const next = await tx.document.update({ where: { id: d.id }, data: { version: { increment: 1 }, size: old.size, mimeType: old.mimeType, indexedAt: null }, select: { version: true } });
    await tx.documentVersion.create({ data: { documentId: d.id, version: next.version, storageKey, size: old.size, mimeType: old.mimeType, uploadedById: user.id, note: `Restored from version ${old.version}` } });
  });
  await enqueueIngest(d.id);
  await audit(user, 'document.version_restore', 'document', d.id, { from: old.version }, req.ip);
  return toItem(user, await loadDocument(user, d.id));
});

documents.post('/:id/favorite', { summary: 'Toggle favorite' }, async ({ user, params }) => {
  const d = await loadDocument(user, params.id!);
  const favorite = d.favoritedBy.length === 0;
  await prisma.user.update({ where: { id: user.id }, data: { favorites: favorite ? { connect: { id: d.id } } : { disconnect: { id: d.id } } } });
  return { favorite };
});

documents.post('/:id/share-link', { summary: 'Create or revoke the sharing link', body: shareLinkSchema }, async ({ user, body, params, req }) => {
  const d = await loadDocument(user, params.id!);
  if (!canAdminister(user, d)) throw forbidden('Only the owner or a document manager can manage sharing');
  if (body.enabled) {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { settings: true } });
    if (!orgSettings(org.settings).documentShareLinks) throw forbidden('Sharing links are disabled for this organization');
  }
  const updated = await prisma.document.update({
    where: { id: d.id },
    data: body.enabled
      ? { shareToken: d.shareToken ?? randomToken(), shareExpiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000) : null }
      : { shareToken: null, shareExpiresAt: null },
    select: { shareToken: true, shareExpiresAt: true },
  });
  await audit(user, body.enabled ? 'document.link_created' : 'document.link_revoked', 'document', d.id, undefined, req.ip);
  return updated;
});

documents.put('/:id/permissions', { summary: 'Replace the explicit grants on a document', body: documentPermissionsSchema }, async ({ user, body, params, req }) => {
  const d = await loadDocument(user, params.id!);
  if (!canAdminister(user, d)) throw forbidden('Only the owner or a document manager can manage sharing');
  const userIds = body.grants.flatMap((g) => (g.userId ? [g.userId] : []));
  const deptIds = body.grants.flatMap((g) => (g.departmentId ? [g.departmentId] : []));
  const [users, depts] = await Promise.all([
    prisma.user.count({ where: { id: { in: userIds }, organizationId: user.organizationId, deletedAt: null } }),
    prisma.department.count({ where: { id: { in: deptIds }, organizationId: user.organizationId } }),
  ]);
  if (users !== new Set(userIds).size || depts !== new Set(deptIds).size) throw badRequest('Grants must target people and departments in this organization');
  const before = new Set(d.grants.map((g) => g.userId));
  await prisma.$transaction([
    prisma.documentPermission.deleteMany({ where: { documentId: d.id } }),
    prisma.documentPermission.createMany({ data: body.grants.map((g) => ({ documentId: d.id, userId: g.userId, departmentId: g.departmentId, access: g.access })) }),
  ]);
  await notify({ userIds: userIds.filter((id) => !before.has(id)), exclude: user.id, type: 'DOCUMENT_SHARED', title: `${user.name} shared a document with you`, body: d.name, link: `/documents?doc=${d.id}` });
  await audit(user, 'document.permissions', 'document', d.id, { grants: body.grants }, req.ip);
});

documents.delete('/:id', { summary: 'Move to trash, or delete forever with ?permanent=true (from trash)', query: z.object({ permanent: z.stringbool().optional() }) }, async ({ user, params, query, req }) => {
  if (!query.permanent) {
    const d = await loadEditable(user, params.id!);
    await prisma.document.update({ where: { id: d.id }, data: { deletedAt: new Date() } });
    return void (await audit(user, 'document.delete', 'document', d.id, { name: d.name }, req.ip));
  }
  const d = await prisma.document.findFirst({ where: { id: params.id, organizationId: user.organizationId, deletedAt: { not: null } }, select: { id: true, name: true, ownerId: true, versions: { select: { storageKey: true } } } });
  if (!d || !canAdminister(user, d)) throw notFound('Document');
  await prisma.document.delete({ where: { id: d.id } });
  await Promise.all(d.versions.map((v) => storage.delete(v.storageKey).catch(() => undefined)));
  await audit(user, 'document.purge', 'document', d.id, { name: d.name }, req.ip);
});

documents.post('/:id/restore', { summary: 'Restore a document from the trash' }, async ({ user, params, req }) => {
  const d = await prisma.document.findFirst({ where: { id: params.id, organizationId: user.organizationId, deletedAt: { not: null } }, select: { id: true, ownerId: true, folder: { select: { deletedAt: true } } } });
  if (!d || !canAdminister(user, d)) throw notFound('Document');
  // If its folder is gone too, the document comes back at the library root.
  await prisma.document.update({ where: { id: d.id }, data: { deletedAt: null, ...(d.folder?.deletedAt ? { folderId: null } : {}) } });
  await audit(user, 'document.restore', 'document', d.id, undefined, req.ip);
});
