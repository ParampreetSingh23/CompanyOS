'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderKanban, ListChecks, Lock, Pencil, Plus, Settings, Trash2, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import {
  PROJECT_ROLES, PROJECT_STATUSES, TASK_PRIORITIES, TASK_PRIORITY_LABELS, updateProjectSchema,
  type Project, type ProjectMember, type ProjectRole, type Task, type UserSummary,
} from '@companyos/shared';
import { Button, ButtonLink, IconButton } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { Avatar, AvatarStack, Badge, Card, EmptyState, PillTabs, QueryBoundary, UserCell } from '@/components/ui/display';
import { Field, Input, SearchInput, Select, Textarea } from '@/components/ui/form';
import { Dropdown, MenuItem, MenuSeparator, Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { UserPicker } from '@/components/ui/user-picker';
import { ApiError, api } from '@/lib/api';
import { useQueryParams } from '@/lib/hooks';
import { Board } from './board';
import { sortTasks } from './logic';
import {
  DueDate, KeyBadge, LabelChip, PROJECT_ROLE_LABELS, PROJECT_STATUS_LABELS, Priority, Progress, ProjectStatusBadge, StatusBadge, VisibilityField,
  canWrite, taskRef, useProjectTasks,
} from './shared';
import { NewTaskModal, TaskModal } from './task';

export function ProjectView({ id }: { id: string }) {
  const project = useQuery({ queryKey: ['project', id], queryFn: () => api<Project>(`/projects/${id}`) });
  const missing = project.error instanceof ApiError && project.error.status === 404;
  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 p-6 md:p-8">
      <Link href="/projects" className="text-caption self-start text-muted">← Projects</Link>
      {missing ? (
        <EmptyState
          icon={<FolderKanban />} title="Project not found or you don't have access"
          description="It may have been deleted, or it is private and you are not one of its members."
          action={<ButtonLink href="/projects" variant="secondary">Back to projects</ButtonLink>}
        />
      ) : <QueryBoundary query={project}>{(p) => <ProjectBody project={p} />}</QueryBoundary>}
    </div>
  );
}

const NO_FILTERS = { q: '', assignee: '', priority: '', label: '' };

function ProjectBody({ project }: { project: Project }) {
  const params = useQueryParams();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const writable = canWrite(project);
  const view = params.get('view') === 'list' ? 'list' : 'board';
  const taskId = params.get('task');
  const [dialog, setDialog] = useState<'task' | 'edit' | 'members' | null>(null);
  const [filters, setFilters] = useState(NO_FILTERS);
  const tasks = useProjectTasks(project.id);
  const all = tasks.data?.items ?? [];

  const remove = useMutation({
    mutationFn: () => api(`/projects/${project.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      for (const queryKey of [['projects'], ['tasks'], ['dashboard']]) void queryClient.invalidateQueries({ queryKey });
      toast.success(`${project.name} deleted`);
      router.push('/projects');
    },
    onError: toast.error,
  });

  // Filter options come from the data itself: members plus anyone who already has a task here, and every label in use.
  const people = new Map(project.members.map((m) => [m.user.id, m.user.name]));
  for (const t of all) if (t.assignee) people.set(t.assignee.id, t.assignee.name);
  const labels = [...new Set(all.flatMap((t) => t.labels))].sort((a, b) => a.localeCompare(b));
  const q = filters.q.trim().toLowerCase();
  const visible = all.filter((t) =>
    (!q || t.title.toLowerCase().includes(q) || taskRef(t).toLowerCase().includes(q))
    && (!filters.assignee || (filters.assignee === 'none' ? !t.assignee : t.assignee?.id === filters.assignee))
    && (!filters.priority || t.priority === filters.priority)
    && (!filters.label || t.labels.includes(filters.label)));
  const filtered = Object.values(filters).some((v) => v.trim());
  const set = (key: keyof typeof NO_FILTERS) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <KeyBadge>{project.key}</KeyBadge>
            <h1 className="text-display-sm text-ink">{project.name}</h1>
            <ProjectStatusBadge status={project.status} />
            {project.visibility === 'PRIVATE' && <span className="text-caption inline-flex items-center gap-1 font-normal text-muted"><Lock aria-hidden className="size-3.5" />Private</span>}
            {!writable && <Badge>Read-only</Badge>}
          </div>
          {project.description && <p className="mt-1 max-w-3xl text-body-sm text-muted">{project.description}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="flex items-center gap-2 text-body-sm text-body"><Avatar user={project.lead} size="sm" />Led by {project.lead.name}</span>
            <span className="flex items-center gap-2">
              <AvatarStack users={project.members.map((m) => m.user)} max={5} />
              <span className="text-caption font-normal text-muted">{project.members.length} {project.members.length === 1 ? 'member' : 'members'}</span>
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PillTabs label="Task view" value={view} onChange={(v) => params.set({ view: v === 'list' ? 'list' : null })} tabs={[{ value: 'board', label: 'Board' }, { value: 'list', label: 'List' }]} />
          {writable && <Button onClick={() => setDialog('task')}><Plus className="size-4" />New task</Button>}
          {project.canEdit && (
            <Dropdown trigger={(props) => <Button variant="secondary" {...props}><Settings className="size-4" />Settings</Button>}>
              <MenuItem icon={<Pencil />} onClick={() => setDialog('edit')}>Edit project</MenuItem>
              <MenuItem icon={<Users />} onClick={() => setDialog('members')}>Manage members</MenuItem>
              <MenuSeparator />
              <MenuItem
                icon={<Trash2 />} destructive
                onClick={async () => {
                  if (await confirm({ title: `Delete ${project.name}?`, message: `The project and its ${project.taskCount} ${project.taskCount === 1 ? 'task' : 'tasks'} are removed for everyone.`, confirmLabel: 'Delete project' })) remove.mutate();
                }}
              >
                Delete project
              </MenuItem>
            </Dropdown>
          )}
        </div>
      </header>

      <QueryBoundary query={tasks}>
        {(page) => (
          <>
            <Card variant="feature" className="flex flex-col gap-4 p-4">
              <Progress done={all.filter((t) => t.status === 'DONE').length} total={all.length} />
              <div className="flex flex-wrap gap-3">
                <SearchInput value={filters.q} onChange={set('q')} placeholder="Search tasks" aria-label="Search tasks by title or ID" className="min-w-52 flex-1" />
                <Select value={filters.assignee} onChange={set('assignee')} aria-label="Filter by assignee" className="w-44">
                  <option value="">All assignees</option>
                  <option value="none">Unassigned</option>
                  {[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </Select>
                <Select value={filters.priority} onChange={set('priority')} aria-label="Filter by priority" className="w-40">
                  <option value="">All priorities</option>
                  {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</option>)}
                </Select>
                <Select value={filters.label} onChange={set('label')} aria-label="Filter by label" className="w-40">
                  <option value="">All labels</option>
                  {labels.map((l) => <option key={l} value={l}>{l}</option>)}
                </Select>
                {filtered && <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
              </div>
              {(filtered || page.meta.total > all.length) && (
                <p aria-live="polite" className="text-caption font-normal text-muted">
                  {filtered && `Showing ${visible.length} of ${all.length} tasks. `}
                  {page.meta.total > all.length && `This project has ${page.meta.total} tasks; only the first ${all.length} are loaded.`}
                </p>
              )}
            </Card>

            {view === 'board'
              ? <Board projectId={project.id} tasks={visible} all={all} writable={writable} onOpen={(id) => params.set({ task: id })} />
              : <TaskList tasks={visible} filtered={filtered} writable={writable} onOpen={(id) => params.set({ task: id })} onNew={() => setDialog('task')} />}
          </>
        )}
      </QueryBoundary>

      {taskId && <TaskModal taskId={taskId} projectId={project.id} writable={writable} tasks={all} onClose={() => params.set({ task: null })} />}
      {dialog === 'task' && <NewTaskModal project={project} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <EditProjectModal project={project} onClose={() => setDialog(null)} />}
      {dialog === 'members' && <MembersModal project={project} onClose={() => setDialog(null)} />}
    </>
  );
}

const columns: Column<Task>[] = [
  { key: 'id', header: 'ID', className: 'w-24 whitespace-nowrap', render: (t) => <span className="text-caption font-normal text-muted">{taskRef(t)}</span> },
  { key: 'title', header: 'Title', className: 'min-w-56', render: (t) => <span className="font-medium">{t.title}</span> },
  { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} /> },
  { key: 'priority', header: 'Priority', render: (t) => <Priority priority={t.priority} withLabel /> },
  { key: 'assignee', header: 'Assignee', render: (t) => (t.assignee ? <span className="flex items-center gap-2 whitespace-nowrap"><Avatar user={t.assignee} size="xs" />{t.assignee.name}</span> : <span className="text-muted">Unassigned</span>) },
  { key: 'due', header: 'Due', render: (t) => (t.dueDate ? <DueDate task={t} /> : <span className="text-muted">—</span>) },
  { key: 'labels', header: 'Labels', render: (t) => <span className="flex gap-1">{t.labels.map((l) => <LabelChip key={l}>{l}</LabelChip>)}</span> },
];

function TaskList({ tasks, filtered, writable, onOpen, onNew }: { tasks: Task[]; filtered: boolean; writable: boolean; onOpen: (id: string) => void; onNew: () => void }) {
  return (
    <Card className="overflow-hidden">
      <DataTable
        columns={columns} rows={sortTasks(tasks)} rowKey={(t) => t.id} onRowClick={(t) => onOpen(t.id)}
        empty={filtered
          ? <EmptyState icon={<ListChecks />} title="No tasks match" description="Change or clear the filters to see more." />
          : <EmptyState icon={<ListChecks />} title="No tasks yet" description="Tasks created in this project appear here." action={writable && <Button onClick={onNew}><Plus className="size-4" />New task</Button>} />}
      />
    </Card>
  );
}

// ---- settings (project admins) ----------------------------------------------

function useSaveProject(onClose: () => void, message: string) {
  const toast = useToast();
  const queryClient = useQueryClient();
  return {
    onSuccess: (p: Project) => {
      queryClient.setQueryData(['project', p.id], p);
      for (const queryKey of [['projects'], ['dashboard']]) void queryClient.invalidateQueries({ queryKey });
      toast.success(message);
      onClose();
    },
    onError: toast.error,
  };
}

function EditProjectModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const [lead, setLead] = useState<UserSummary[]>([project.lead]);
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(updateProjectSchema),
    defaultValues: { name: project.name, description: project.description ?? '', status: project.status, visibility: project.visibility },
  });
  const save = useMutation({
    mutationFn: (body: z.input<typeof updateProjectSchema>) => api<Project>(`/projects/${project.id}`, { method: 'PATCH', body }),
    ...useSaveProject(onClose, 'Project updated'),
  });
  const newLead = lead[0];
  return (
    <Modal
      open onClose={onClose} title="Edit project"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="edit-project-form" loading={save.isPending} disabled={!newLead}>Save changes</Button></>}
    >
      <form
        id="edit-project-form" noValidate className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => { if (newLead) save.mutate({ ...v, ...(newLead.id !== project.lead.id && { leadId: newLead.id }) }); })}
      >
        <Field label="Name" error={errors.name?.message}>{(a) => <Input {...a} {...register('name')} maxLength={120} />}</Field>
        <Field label="Description" error={errors.description?.message}>{(a) => <Textarea {...a} {...register('description')} rows={3} />}</Field>
        <Field label="Status">{(a) => <Select {...a} {...register('status')}>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABELS[s]}</option>)}</Select>}</Field>
        <Field label="Lead" error={newLead ? undefined : 'A project needs a lead'} hint="The lead is always a project admin.">
          {(a) => <UserPicker {...a} multiple={false} value={lead} onChange={setLead} placeholder="Search for the new lead…" />}
        </Field>
        <VisibilityField field={register('visibility')} />
      </form>
    </Modal>
  );
}

function MembersModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const [members, setMembers] = useState<ProjectMember[]>(project.members);
  const save = useMutation({
    mutationFn: () => api<Project>(`/projects/${project.id}/members`, { method: 'PUT', body: { members: members.map((m) => ({ userId: m.user.id, role: m.role })) } }),
    ...useSaveProject(onClose, 'Members updated'),
  });
  return (
    <Modal
      open onClose={onClose} title="Manage members" description="Admins manage the project and its members, members work on tasks, viewers can only read."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save members</Button></>}
    >
      <Field label="Add people" hint="New people join as members; change their role below.">
        {(a) => (
          <UserPicker
            {...a} value={[]} excludeIds={members.map((m) => m.user.id)}
            onChange={(users) => setMembers((list) => [...list, ...users.map((user) => ({ user, role: 'MEMBER' as const }))])}
          />
        )}
      </Field>
      {/* Room below the list for the people search results, which open under the field above it. */}
      <ul className="mt-4 flex min-h-48 flex-col">
        {members.map((m) => {
          const isLead = m.user.id === project.lead.id;
          return (
            <li key={m.user.id} className="flex items-center gap-3 border-b border-hairline-soft py-2 last:border-0">
              <span className="min-w-0 flex-1"><UserCell user={m.user} subtitle={isLead ? 'Project lead' : undefined} /></span>
              <Select
                aria-label={`Role of ${m.user.name}`} className="w-32" value={m.role} disabled={isLead}
                onChange={(e) => setMembers((list) => list.map((x) => (x.user.id === m.user.id ? { ...x, role: e.target.value as ProjectRole } : x)))}
              >
                {PROJECT_ROLES.map((r) => <option key={r} value={r}>{PROJECT_ROLE_LABELS[r]}</option>)}
              </Select>
              <IconButton label={isLead ? 'The lead cannot be removed' : `Remove ${m.user.name}`} disabled={isLead} onClick={() => setMembers((list) => list.filter((x) => x.user.id !== m.user.id))}><X /></IconButton>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
