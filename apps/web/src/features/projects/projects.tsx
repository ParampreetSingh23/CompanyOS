'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderKanban, Lock, Plus, SquareCheckBig } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  TASK_STATUSES, TASK_STATUS_LABELS, createProjectSchema,
  type CreateProjectInput, type Project, type ProjectVisibility, type Task, type UserSummary,
} from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarStack, Card, EmptyState, PageHeader, PillTabs, QueryBoundary } from '@/components/ui/display';
import { Field, Input, SearchInput, Textarea } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { UserPicker } from '@/components/ui/user-picker';
import { ApiError, api, apiPage } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { useDebounced, useQueryParams } from '@/lib/hooks';
import { suggestKey } from './logic';
import { DueDate, KeyBadge, Priority, Progress, ProjectStatusBadge, StatusIcon, VisibilityField, canWrite, taskRef, useProjects } from './shared';
import { NewTaskModal } from './task';

export function Projects() {
  const params = useQueryParams();
  const router = useRouter();
  const { can } = useAuth();
  const tab = params.get('tab') === 'tasks' ? 'tasks' : 'all';
  const creating = params.get('new');
  const closeNew = () => params.set({ new: null }, { replace: true });
  // Anyone who can write in at least one project may add tasks (that includes guests added as members).
  const canAddTasks = useProjects().data?.items.some(canWrite) ?? false;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 p-6 md:p-8">
      <PageHeader
        title="Projects" description="Plan work, track tasks and see what everyone is doing."
        actions={<>
          {canAddTasks && <Button variant="secondary" onClick={() => params.set({ new: 'task' })}><Plus className="size-4" />New task</Button>}
          {can('projects.write') && <Button onClick={() => params.set({ new: 'project' })}><Plus className="size-4" />New project</Button>}
        </>}
      />
      <PillTabs label="Projects view" value={tab} onChange={(v) => params.set({ tab: v === 'tasks' ? 'tasks' : null })} tabs={[{ value: 'all', label: 'All projects' }, { value: 'tasks', label: 'My tasks' }]} className="self-start" />
      {tab === 'all' ? <AllProjects /> : <MyTasks />}

      {creating === 'project' && <NewProjectModal onClose={closeNew} />}
      {creating === 'task' && <NewTaskModal onClose={closeNew} onCreated={(t) => router.replace(`/projects/${t.projectId}?task=${t.id}`)} />}
    </div>
  );
}

function AllProjects() {
  const params = useQueryParams();
  const { can } = useAuth();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const projects = useProjects(q);
  return (
    <>
      <SearchInput value={text} onChange={(e) => setText(e.target.value)} placeholder="Search projects by name or key" aria-label="Search projects" className="max-w-md" />
      <QueryBoundary
        query={projects} isEmpty={(d) => d.items.length === 0}
        empty={q
          ? <EmptyState icon={<FolderKanban />} title="No projects match" description="Try a different name or key." />
          : (
            <EmptyState
              icon={<FolderKanban />} title="No projects yet"
              description={can('projects.read') ? 'Create the first project to start planning work with your team.' : 'Projects you are added to appear here.'}
              action={can('projects.write') && <Button onClick={() => params.set({ new: 'project' })}><Plus className="size-4" />New project</Button>}
            />
          )}
      >
        {(d) => (
          <>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{d.items.map((p) => <li key={p.id}><ProjectCard project={p} /></li>)}</ul>
            {d.meta.total > d.items.length && <p className="text-caption font-normal text-muted">Showing {d.items.length} of {d.meta.total} projects. Search to find the rest.</p>}
          </>
        )}
      </QueryBoundary>
    </>
  );
}

function ProjectCard({ project }: { project: Project }) {
  const others = project.members.filter((m) => m.user.id !== project.lead.id).map((m) => m.user);
  return (
    <Link href={`/projects/${project.id}`} className="flex h-full flex-col gap-4 rounded-lg border border-hairline bg-canvas p-6">
      <div className="flex items-center gap-2">
        <KeyBadge>{project.key}</KeyBadge>
        {project.visibility === 'PRIVATE' && <Lock aria-label="Private project" className="size-3.5 text-muted" />}
        <span className="ml-auto"><ProjectStatusBadge status={project.status} /></span>
      </div>
      <div className="min-w-0">
        <p className="text-title-sm truncate text-ink">{project.name}</p>
        <p className="mt-1 line-clamp-2 text-body-sm text-muted">{project.description || 'No description.'}</p>
      </div>
      <Progress done={project.doneCount} total={project.taskCount} className="mt-auto" />
      <div className="flex items-center justify-between gap-3">
        <span className="text-caption flex min-w-0 items-center gap-2 font-normal text-body"><Avatar user={project.lead} size="sm" /><span className="truncate">{project.lead.name}</span></span>
        {others.length > 0 && <AvatarStack users={others} max={4} />}
      </div>
    </Link>
  );
}

function MyTasks() {
  const tasks = useQuery({ queryKey: ['tasks', 'mine'], queryFn: () => apiPage<Task>('/tasks', { assignee: 'me', pageSize: 500 }) });
  return (
    <QueryBoundary
      query={tasks} isEmpty={(d) => d.items.length === 0}
      empty={<EmptyState icon={<SquareCheckBig />} title="Nothing assigned to you" description="Tasks assigned to you across every project show up here." />}
    >
      {(d) => (
        <div className="flex flex-col gap-6">
          {TASK_STATUSES.map((status) => {
            // Soonest due date first; ISO dates sort as text and "9" puts tasks without one last.
            const group = d.items.filter((t) => t.status === status).sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
            if (!group.length) return null;
            return (
              <section key={status} aria-label={TASK_STATUS_LABELS[status]} className="flex flex-col gap-2">
                <h2 className="text-caption flex items-center gap-2 text-ink"><StatusIcon status={status} />{TASK_STATUS_LABELS[status]}<span className="font-normal text-muted">{group.length}</span></h2>
                <Card className="overflow-hidden">
                  <ul>
                    {group.map((t) => (
                      <li key={t.id} className="border-b border-hairline-soft last:border-0">
                        <Link href={`/projects/${t.projectId}?task=${t.id}`} className="flex items-center gap-4 px-6 py-3 hover:bg-surface-soft">
                          <span className="text-caption w-20 shrink-0 font-normal text-muted">{taskRef(t)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body-sm font-medium text-ink">{t.title}</span>
                            <span className="text-caption block truncate font-normal text-muted">{t.project.name}</span>
                          </span>
                          <span className="hidden w-28 sm:block"><Priority priority={t.priority} withLabel /></span>
                          <span className="flex w-24 justify-end"><DueDate task={t} /></span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            );
          })}
        </div>
      )}
    </QueryBoundary>
  );
}

function NewProjectModal({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [members, setMembers] = useState<UserSummary[]>([]);
  const keyEdited = useRef(false); // the key follows the name until someone types their own
  const { register, handleSubmit, setValue, setError, formState: { errors } } = useForm({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { name: '', key: '', description: '', visibility: 'ORG' as ProjectVisibility },
  });
  const create = useMutation({
    mutationFn: (body: CreateProjectInput) => api<Project>('/projects', { body }),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast.success(`${p.name} created`);
      router.replace(`/projects/${p.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) setError('key', { message: 'Another project already uses this key' }, { shouldFocus: true });
      else toast.error(err);
    },
  });
  return (
    <Modal
      open onClose={onClose} title="New project" description="You become the project lead."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="new-project-form" loading={create.isPending}>Create project</Button></>}
    >
      <form id="new-project-form" noValidate className="flex flex-col gap-4" onSubmit={handleSubmit((v) => create.mutate({ ...v, memberIds: members.map((u) => u.id) }))}>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
          <Field label="Name" error={errors.name?.message}>
            {(a) => <Input {...a} autoFocus maxLength={120} {...register('name', { onChange: (e: React.ChangeEvent<HTMLInputElement>) => { if (!keyEdited.current) setValue('key', suggestKey(e.target.value)); } })} />}
          </Field>
          <Field label="Key" error={errors.key?.message}>
            {(a) => <Input {...a} maxLength={6} autoCapitalize="characters" className="uppercase" {...register('key', { onChange: () => { keyEdited.current = true; } })} />}
          </Field>
        </div>
        <p className="text-caption -mt-2 font-normal text-muted">The key prefixes every task ID, like ENG-12. It cannot be changed later.</p>
        <Field label="Description" error={errors.description?.message}>{(a) => <Textarea {...a} {...register('description')} rows={3} />}</Field>
        <VisibilityField field={register('visibility')} />
        <Field label="Members" hint="Optional. You can add or remove people later.">
          {(a) => <UserPicker {...a} value={members} onChange={setMembers} excludeIds={[me.id]} />}
        </Field>
      </form>
    </Modal>
  );
}
