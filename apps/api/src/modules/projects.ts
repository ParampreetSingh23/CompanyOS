import { prisma, type Prisma } from '@companyos/database';
import {
  TASK_STATUS_LABELS, attachDocumentSchema, commentSchema, createProjectSchema, createTaskSchema, pageQuery, projectMembersSchema,
  tasksQuery, updateProjectSchema, updateTaskSchema,
  type Project, type ProjectRole, type Task, type TaskDetail,
} from '@companyos/shared';
import type { AuthUser } from '../lib/auth';
import { audit, contains, entityActivity, notify, userSelect } from '../lib/common';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { Page, createRouter, skipTake } from '../lib/http';
import { visibleDocuments } from './documents';

export const projects = createRouter('Projects', '/projects');
export const tasks = createRouter('Tasks', '/tasks');

// Project-level permissions:
//   projects.manage            -> every project
//   lead / member role ADMIN   -> edit the project, its members and tasks
//   member role MEMBER         -> create and edit tasks
//   member role VIEWER         -> read only
//   projects.read (non-member) -> read ORG-visible projects; PRIVATE projects are members-only
export function visibleProjects(user: AuthUser): Prisma.ProjectWhereInput {
  const base = { organizationId: user.organizationId, deletedAt: null };
  if (user.can('projects.manage')) return base;
  return { ...base, OR: [{ leadId: user.id }, { members: { some: { userId: user.id } } }, ...(user.can('projects.read') ? [{ visibility: 'ORG' as const }] : [])] };
}

const projectSelect = {
  id: true, key: true, name: true, description: true, status: true, visibility: true, createdAt: true, updatedAt: true, leadId: true,
  lead: { select: userSelect },
  members: { select: { role: true, user: { select: userSelect } }, orderBy: { user: { name: 'asc' } } },
  _count: { select: { tasks: { where: { deletedAt: null } } } },
} satisfies Prisma.ProjectSelect;
type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }>;

function roleIn(user: AuthUser, p: Pick<ProjectRow, 'leadId' | 'members'>): ProjectRole | null {
  if (user.can('projects.manage') || p.leadId === user.id) return 'ADMIN';
  return p.members.find((m) => m.user.id === user.id)?.role ?? null;
}
const canWriteTasks = (role: ProjectRole | null) => role === 'ADMIN' || role === 'MEMBER';

async function toProjects(user: AuthUser, rows: ProjectRow[]): Promise<Project[]> {
  const done = await prisma.task.groupBy({ by: ['projectId'], where: { projectId: { in: rows.map((r) => r.id) }, status: 'DONE', deletedAt: null }, _count: true });
  return rows.map(({ _count, leadId: _l, ...p }) => {
    const myRole = roleIn(user, { leadId: _l, members: p.members });
    return { ...p, taskCount: _count.tasks, doneCount: done.find((d) => d.projectId === p.id)?._count ?? 0, myRole, canEdit: myRole === 'ADMIN' };
  }) as unknown as Project[];
}

async function loadProject(user: AuthUser, id: string) {
  const p = await prisma.project.findFirst({ where: { ...visibleProjects(user), id }, select: projectSelect });
  if (!p) throw notFound('Project');
  return { ...p, role: roleIn(user, p) };
}
async function loadProjectAs(user: AuthUser, id: string, need: 'admin' | 'writer') {
  const p = await loadProject(user, id);
  if (need === 'admin' ? p.role !== 'ADMIN' : !canWriteTasks(p.role)) throw forbidden(need === 'admin' ? 'Only project admins can do this' : 'You have read-only access to this project');
  return p;
}

async function assertOrgUsers(organizationId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if ((await prisma.user.count({ where: { id: { in: unique }, organizationId, status: 'ACTIVE', deletedAt: null } })) !== unique.length) throw badRequest('Some of those people are not active members of this organization');
  return unique;
}

// ------------------------------------------------------------- /projects ----

projects.get('/', { summary: 'Projects you can see', query: pageQuery }, async ({ user, query }) => {
  const where: Prisma.ProjectWhereInput = { AND: [visibleProjects(user), query.q ? { OR: [{ name: contains(query.q) }, { key: contains(query.q) }] } : {}] };
  const [rows, total] = await Promise.all([
    prisma.project.findMany({ where, orderBy: [{ status: 'asc' }, { name: 'asc' }], ...skipTake(query), select: projectSelect }),
    prisma.project.count({ where }),
  ]);
  return new Page(await toProjects(user, rows), total, query.page, query.pageSize);
});

projects.post('/', { summary: 'Create a project (you become its lead)', perm: 'projects.write', body: createProjectSchema }, async ({ user, body, req }) => {
  const memberIds = await assertOrgUsers(user.organizationId, body.memberIds.filter((id) => id !== user.id));
  const p = await prisma.project.create({
    data: {
      organizationId: user.organizationId, key: body.key, name: body.name, description: body.description, visibility: body.visibility, leadId: user.id,
      members: { create: [{ userId: user.id, role: 'ADMIN' }, ...memberIds.map((userId) => ({ userId }))] },
    },
    select: projectSelect,
  });
  await audit(user, 'project.create', 'project', p.id, { name: p.name, key: p.key }, req.ip);
  return (await toProjects(user, [p]))[0];
});

projects.get('/:id', { summary: 'Project details, members and progress' }, async ({ user, params }) => {
  const { role: _r, ...p } = await loadProject(user, params.id!);
  return (await toProjects(user, [p]))[0];
});

projects.patch('/:id', { summary: 'Update a project (project admins)', body: updateProjectSchema }, async ({ user, body, params, req }) => {
  const p = await loadProjectAs(user, params.id!, 'admin');
  if (body.leadId) await assertOrgUsers(user.organizationId, [body.leadId]);
  await prisma.project.update({
    where: { id: p.id },
    data: { ...body, members: body.leadId ? { upsert: { where: { projectId_userId: { projectId: p.id, userId: body.leadId } }, create: { userId: body.leadId, role: 'ADMIN' }, update: { role: 'ADMIN' } } } : undefined },
  });
  await audit(user, 'project.update', 'project', p.id, body, req.ip);
  const { role: _r, ...fresh } = await loadProject(user, p.id);
  return (await toProjects(user, [fresh]))[0];
});

projects.put('/:id/members', { summary: 'Replace the member list and roles (project admins)', body: projectMembersSchema }, async ({ user, body, params, req }) => {
  const p = await loadProjectAs(user, params.id!, 'admin');
  await assertOrgUsers(user.organizationId, body.members.map((m) => m.userId));
  // The lead always stays on the project as an admin.
  const members = [...body.members.filter((m) => m.userId !== p.leadId), { userId: p.leadId, role: 'ADMIN' as const }];
  await prisma.$transaction([
    prisma.projectMember.deleteMany({ where: { projectId: p.id } }),
    prisma.projectMember.createMany({ data: members.map((m) => ({ projectId: p.id, ...m })) }),
  ]);
  await audit(user, 'project.members', 'project', p.id, { members }, req.ip);
  const { role: _r, ...fresh } = await loadProject(user, p.id);
  return (await toProjects(user, [fresh]))[0];
});

projects.delete('/:id', { summary: 'Delete a project and its tasks (project admins)' }, async ({ user, params, req }) => {
  const p = await loadProjectAs(user, params.id!, 'admin');
  const deletedAt = new Date();
  await prisma.$transaction([
    prisma.task.updateMany({ where: { projectId: p.id, deletedAt: null }, data: { deletedAt } }),
    prisma.project.update({ where: { id: p.id }, data: { deletedAt } }),
  ]);
  await audit(user, 'project.delete', 'project', p.id, { name: p.name }, req.ip);
});

// ---------------------------------------------------------------- /tasks ----

const taskSelect = {
  id: true, projectId: true, number: true, title: true, description: true, status: true, priority: true, dueDate: true, labels: true,
  position: true, createdAt: true, updatedAt: true, completedAt: true,
  project: { select: { id: true, key: true, name: true } },
  assignee: { select: userSelect }, creator: { select: userSelect },
  _count: { select: { comments: true, attachments: { where: { deletedAt: null } } } },
} satisfies Prisma.TaskSelect;
const toTask = ({ _count, ...t }: Prisma.TaskGetPayload<{ select: typeof taskSelect }>) =>
  ({ ...t, commentCount: _count.comments, attachmentCount: _count.attachments }) as unknown as Task;

export const listTasks = async (where: Prisma.TaskWhereInput, orderBy: Prisma.TaskOrderByWithRelationInput[], take: number, skip = 0) =>
  (await prisma.task.findMany({ where: { ...where, deletedAt: null }, orderBy, take, skip, select: taskSelect })).map(toTask);

/** Loads a task through its project's visibility; returns the caller's project role with it. */
async function loadTask(user: AuthUser, id: string, write = false) {
  const t = await prisma.task.findFirst({ where: { id, deletedAt: null, project: visibleProjects(user) }, select: { ...taskSelect, assigneeId: true, creatorId: true } });
  if (!t) throw notFound('Task');
  const project = write ? await loadProjectAs(user, t.projectId, 'writer') : await loadProject(user, t.projectId);
  return { task: t, project };
}

async function assertAssignable(user: AuthUser, project: Awaited<ReturnType<typeof loadProject>>, assigneeId: string) {
  await assertOrgUsers(user.organizationId, [assigneeId]);
  const onProject = project.leadId === assigneeId || project.members.some((m) => m.user.id === assigneeId);
  if (project.visibility === 'PRIVATE' && !onProject) throw badRequest('Add this person to the private project before assigning them work');
}

tasks.get('/', { summary: 'Tasks, filtered by project, assignee, status, priority or label', query: tasksQuery }, async ({ user, query }) => {
  const where: Prisma.TaskWhereInput = {
    project: visibleProjects(user), projectId: query.projectId, status: query.status, priority: query.priority,
    assigneeId: query.assignee === 'me' ? user.id : query.assignee,
    labels: query.label ? { has: query.label } : undefined,
    title: query.q ? contains(query.q) : undefined,
  };
  const [items, total] = await Promise.all([
    listTasks(where, [{ position: 'asc' }, { createdAt: 'asc' }], query.pageSize, skipTake(query).skip),
    prisma.task.count({ where: { ...where, deletedAt: null } }),
  ]);
  return new Page(items, total, query.page, query.pageSize);
});

tasks.post('/', { summary: 'Create a task', body: createTaskSchema }, async ({ user, body, req }) => {
  const project = await loadProjectAs(user, body.projectId, 'writer');
  if (body.assigneeId) await assertAssignable(user, project, body.assigneeId);
  const t = await prisma.$transaction(async (tx) => {
    // The per-project counter gives stable, human-friendly ids like ENG-42.
    const { taskSeq } = await tx.project.update({ where: { id: project.id }, data: { taskSeq: { increment: 1 } }, select: { taskSeq: true } });
    const last = await tx.task.aggregate({ where: { projectId: project.id, status: body.status }, _max: { position: true } });
    return tx.task.create({
      data: {
        organizationId: user.organizationId, projectId: project.id, number: taskSeq, title: body.title, description: body.description,
        status: body.status, priority: body.priority, assigneeId: body.assigneeId, creatorId: user.id, labels: body.labels,
        dueDate: body.dueDate ? new Date(body.dueDate) : null, position: (last._max.position ?? 0) + 1000,
        completedAt: body.status === 'DONE' ? new Date() : null,
      },
      select: taskSelect,
    });
  });
  const ref = `${project.key}-${t.number}`;
  await notify({ userIds: [body.assigneeId], exclude: user.id, type: 'TASK_ASSIGNED', title: `${user.name} assigned you ${ref}`, body: t.title, link: `/projects/${project.id}?task=${t.id}` });
  await audit(user, 'task.create', 'task', t.id, { ref, title: t.title }, req.ip);
  return toTask(t);
});

tasks.get('/:id', { summary: 'Task with comments, attachments and activity timeline' }, async ({ user, params }): Promise<TaskDetail> => {
  const { task } = await loadTask(user, params.id!);
  const [comments, attachments, activity] = await Promise.all([
    prisma.taskComment.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' }, select: { id: true, content: true, createdAt: true, author: { select: userSelect } } }),
    // Attached documents keep their own permissions: only the ones this viewer may open are listed.
    prisma.document.findMany({ where: { AND: [visibleDocuments(user), { tasks: { some: { id: task.id } } }] }, select: { id: true, name: true, mimeType: true, size: true }, orderBy: { name: 'asc' } }),
    entityActivity(user.organizationId, 'task', task.id, 50),
  ]);
  const { assigneeId: _a, creatorId: _c, ...rest } = task;
  return { ...toTask(rest), comments, attachments, activity } as unknown as TaskDetail;
});

tasks.patch('/:id', { summary: 'Update a task (status, order, assignee, ...)', body: updateTaskSchema }, async ({ user, body, params, req }) => {
  const { task, project } = await loadTask(user, params.id!, true);
  if (body.assigneeId && body.assigneeId !== task.assigneeId) await assertAssignable(user, project, body.assigneeId);
  const updated = await prisma.task.update({
    where: { id: task.id },
    data: {
      ...body,
      dueDate: body.dueDate === undefined ? undefined : body.dueDate ? new Date(body.dueDate) : null,
      completedAt: body.status === undefined ? undefined : body.status === 'DONE' ? task.completedAt ?? new Date() : null,
    },
    select: taskSelect,
  });

  // Record what changed for the activity timeline (reordering alone is not interesting).
  const changes: Record<string, unknown> = {};
  if (body.title !== undefined && body.title !== task.title) changes.title = body.title;
  if (body.status && body.status !== task.status) changes.status = { from: task.status, to: body.status };
  if (body.priority && body.priority !== task.priority) changes.priority = { from: task.priority, to: body.priority };
  if (body.assigneeId !== undefined && body.assigneeId !== task.assigneeId) changes.assignee = updated.assignee?.name ?? null;
  if (body.dueDate !== undefined && (body.dueDate ? new Date(body.dueDate).getTime() : null) !== (task.dueDate?.getTime() ?? null)) changes.dueDate = body.dueDate;
  if (body.description !== undefined && body.description !== task.description) changes.description = true;
  if (body.labels && body.labels.join() !== task.labels.join()) changes.labels = body.labels;
  if (Object.keys(changes).length) await audit(user, 'task.update', 'task', task.id, changes as Prisma.InputJsonObject, req.ip);

  const ref = `${project.key}-${task.number}`;
  const link = `/projects/${project.id}?task=${task.id}`;
  if (changes.assignee !== undefined) await notify({ userIds: [updated.assignee?.id], exclude: user.id, type: 'TASK_ASSIGNED', title: `${user.name} assigned you ${ref}`, body: updated.title, link });
  if (changes.status) await notify({ userIds: [task.assigneeId, task.creatorId], exclude: user.id, type: 'TASK_UPDATED', title: `${ref} moved to ${TASK_STATUS_LABELS[updated.status]}`, body: updated.title, link });
  return toTask(updated);
});

tasks.delete('/:id', { summary: 'Delete a task' }, async ({ user, params, req }) => {
  const { task, project } = await loadTask(user, params.id!, true);
  await prisma.task.update({ where: { id: task.id }, data: { deletedAt: new Date() } });
  await audit(user, 'task.delete', 'task', task.id, { ref: `${project.key}-${task.number}` }, req.ip);
});

tasks.post('/:id/comments', { summary: 'Comment on a task', body: commentSchema }, async ({ user, body, params }) => {
  const { task, project } = await loadTask(user, params.id!, true);
  const comment = await prisma.taskComment.create({ data: { taskId: task.id, authorId: user.id, content: body.content }, select: { id: true, content: true, createdAt: true, author: { select: userSelect } } });
  await notify({ userIds: [task.assigneeId, task.creatorId], exclude: user.id, type: 'TASK_UPDATED', title: `${user.name} commented on ${project.key}-${task.number}`, body: body.content, link: `/projects/${project.id}?task=${task.id}` });
  return comment;
});

tasks.post('/:id/attachments', { summary: 'Attach a document from the library to a task', body: attachDocumentSchema }, async ({ user, body, params, req }) => {
  const { task } = await loadTask(user, params.id!, true);
  const doc = await prisma.document.findFirst({ where: { AND: [visibleDocuments(user), { id: body.documentId }] }, select: { id: true, name: true } });
  if (!doc) throw notFound('Document');
  await prisma.task.update({ where: { id: task.id }, data: { attachments: { connect: { id: doc.id } } } });
  await audit(user, 'task.attach', 'task', task.id, { document: doc.name }, req.ip);
});

tasks.delete('/:id/attachments/:documentId', { summary: 'Detach a document from a task' }, async ({ user, params }) => {
  const { task } = await loadTask(user, params.id!, true);
  await prisma.task.update({ where: { id: task.id }, data: { attachments: { disconnect: { id: params.documentId } } } });
});
