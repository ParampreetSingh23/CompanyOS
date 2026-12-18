'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Paperclip, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS, commentSchema, createTaskSchema,
  type DocumentItem, type Paged, type Project, type Task, type TaskDetail, type TaskPriority, type TaskStatus, type UpdateTaskInput, type UserSummary,
} from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { Avatar, Badge, EmptyState, QueryBoundary, UserCell } from '@/components/ui/display';
import { FileIcon } from '@/components/ui/file';
import { Field, Input, SearchInput, Select, Textarea } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { UserPicker } from '@/components/ui/user-picker';
import { api, apiPage } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { describeActivity } from '@/lib/labels';
import { formatBytes, formatDate, formatDateTime, timeAgo } from '@/lib/utils';
import { endPosition } from './logic';
import {
  DueDate, LabelChip, LabelsInput, MAX_LABELS, Priority, StatusBadge, canWrite, dueToInput, inputToDue, taskKey, taskRef, tasksKey,
  useCreateTask, useProjects, useRefreshTasks, useUpdateTask,
} from './shared';

const StatusOptions = () => <>{TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}</>;
const PriorityOptions = () => <>{TASK_PRIORITIES.map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</option>)}</>;
const When = ({ at }: { at: string }) => <time dateTime={at} title={formatDateTime(at)} className="text-caption font-normal text-muted-soft">{timeAgo(at)}</time>;

// ---- new task ---------------------------------------------------------------

/**
 * Mounted only while open, so every opening starts from a clean form. Without `project` the dialog first
 * asks which project the task belongs to (only those the user may add tasks to are offered).
 */
export function NewTaskModal({ project, status = 'TODO', onClose, onCreated }: { project?: Project; status?: TaskStatus; onClose: () => void; onCreated?: (task: Task) => void }) {
  const toast = useToast();
  const projects = useProjects();
  const writable = project ? [project] : (projects.data?.items ?? []).filter(canWrite);
  const [assignee, setAssignee] = useState<UserSummary[]>([]);
  const [due, setDue] = useState('');
  const [labels, setLabels] = useState<string[]>([]);
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(createTaskSchema),
    defaultValues: { projectId: project?.id ?? '', title: '', description: '', status, priority: 'NONE' as TaskPriority },
  });
  const create = useCreateTask();
  const nowhere = !project && projects.isSuccess && !writable.length;

  return (
    <Modal
      open onClose={onClose} title="New task" description={project ? `In ${project.name}` : undefined} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="new-task-form" loading={create.isPending} disabled={nowhere}>Create task</Button></>}
    >
      <form
        id="new-task-form" noValidate className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => create.mutate({ ...v, assigneeId: assignee[0]?.id ?? null, dueDate: inputToDue(due), labels }, {
          onSuccess: (task) => { toast.success(`${taskRef(task)} created`); if (onCreated) onCreated(task); else onClose(); },
        }))}
      >
        {!project && (
          <Field label="Project" error={errors.projectId && 'Choose a project'} hint={nowhere ? 'You are not a member of any project you can add tasks to.' : undefined}>
            {(a) => (
              <Select {...a} {...register('projectId')} disabled={!writable.length}>
                <option value="">{projects.isPending ? 'Loading projects…' : 'Choose a project…'}</option>
                {writable.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label="Title" error={errors.title?.message}>{(a) => <Input {...a} {...register('title')} maxLength={240} autoFocus={Boolean(project)} />}</Field>
        <Field label="Description" error={errors.description?.message}>{(a) => <Textarea {...a} {...register('description')} rows={4} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Status">{(a) => <Select {...a} {...register('status')}><StatusOptions /></Select>}</Field>
          <Field label="Priority">{(a) => <Select {...a} {...register('priority')}><PriorityOptions /></Select>}</Field>
          <Field label="Assignee">{(a) => <UserPicker {...a} multiple={false} value={assignee} onChange={setAssignee} placeholder="Unassigned" />}</Field>
          <Field label="Due date">{(a) => <Input {...a} type="date" max="9999-12-31" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
        </div>
        <Field label="Labels" hint={`Up to ${MAX_LABELS}. Press Enter after each one.`}>{(a) => <LabelsInput {...a} value={labels} onChange={setLabels} />}</Field>
      </form>
    </Modal>
  );
}

// ---- task detail ------------------------------------------------------------

/** The open task (`?task=<id>`). `tasks` is the project's loaded list, used to place the task when its status changes. */
export function TaskModal({ taskId, projectId, writable, tasks, onClose }: { taskId: string; projectId: string; writable: boolean; tasks: Task[]; onClose: () => void }) {
  const router = useRouter();
  const query = useQuery({ queryKey: taskKey(taskId), queryFn: () => api<TaskDetail>(`/tasks/${taskId}`) });
  const [attaching, setAttaching] = useState(false);
  const task = query.data;
  // A task opened under another project's URL belongs on its own project page (permissions and board come from there).
  const elsewhere = task && task.projectId !== projectId ? `/projects/${task.projectId}?task=${task.id}` : null;
  useEffect(() => { if (elsewhere) router.replace(elsewhere); }, [elsewhere, router]);

  return (
    <>
      <Modal open onClose={onClose} title={task ? taskRef(task) : 'Task'} description={task?.project.name} size="xl">
        <QueryBoundary query={query}>
          {(t) => (elsewhere ? null : <TaskBody task={t} writable={writable} tasks={tasks} onAttach={() => setAttaching(true)} onClose={onClose} />)}
        </QueryBoundary>
      </Modal>
      {attaching && task && <AttachDocumentModal task={task} onClose={() => setAttaching(false)} />}
    </>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex min-h-8 items-center justify-between gap-3"><h3 className="text-title-sm text-ink">{title}</h3>{action}</div>
      {children}
    </section>
  );
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1"><dt className="text-caption font-normal text-muted">{label}</dt><dd className="text-body-sm text-ink">{children}</dd></div>
);

function TaskBody({ task, writable, tasks, onAttach, onClose }: { task: TaskDetail; writable: boolean; tasks: Task[]; onAttach: () => void; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const refresh = useRefreshTasks();
  const update = useUpdateTask(task.projectId);
  const save = (body: UpdateTaskInput, assignee?: UserSummary | null) => update.mutate({ id: task.id, body, assignee });

  const remove = useMutation({
    mutationFn: () => api(`/tasks/${task.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.setQueryData<Paged<Task>>(tasksKey(task.projectId), (d) => d && { ...d, items: d.items.filter((t) => t.id !== task.id) });
      toast.success(`${taskRef(task)} deleted`);
      onClose();
      refresh();
    },
    onError: toast.error,
  });
  const detach = useMutation({
    mutationFn: (documentId: string) => api(`/tasks/${task.id}/attachments/${documentId}`, { method: 'DELETE' }),
    onSuccess: () => { refresh(task.id); toast.success('Document detached'); },
    onError: toast.error,
  });
  const hiddenAttachments = task.attachmentCount - task.attachments.length;

  return (
    <div className="grid gap-x-8 gap-y-6 md:grid-cols-[minmax(0,1fr)_240px]">
      <div className="flex min-w-0 flex-col gap-4">
        {writable ? (
          <>
            <TitleEditor key={`title:${task.title}`} value={task.title} onSave={(title) => save({ title })} />
            <DescriptionEditor key={`description:${task.description ?? ''}`} value={task.description ?? ''} onSave={(description) => save({ description })} />
          </>
        ) : (
          <>
            <h3 className="text-title-lg text-ink">{task.title}</h3>
            <p className="whitespace-pre-wrap text-body-sm text-body">{task.description || 'No description.'}</p>
          </>
        )}
      </div>

      <aside className="flex flex-col gap-4 md:col-start-2 md:row-span-2 md:row-start-1">
        {writable ? (
          <>
            <Field label="Status">
              {(a) => (
                <Select {...a} value={task.status} onChange={(e) => { const status = e.target.value as TaskStatus; save({ status, position: endPosition(tasks, status) }); }}>
                  <StatusOptions />
                </Select>
              )}
            </Field>
            <Field label="Priority">{(a) => <Select {...a} value={task.priority} onChange={(e) => save({ priority: e.target.value as TaskPriority })}><PriorityOptions /></Select>}</Field>
            <Field label="Assignee">
              {(a) => <UserPicker {...a} multiple={false} placeholder="Unassigned" value={task.assignee ? [task.assignee] : []} onChange={(users) => save({ assigneeId: users[0]?.id ?? null }, users[0] ?? null)} />}
            </Field>
            <DueEditor key={task.dueDate ?? ''} value={dueToInput(task.dueDate)} onSave={(v) => save({ dueDate: inputToDue(v) })} />
            <Field label="Labels" hint={`Up to ${MAX_LABELS}`}>{(a) => <LabelsInput {...a} value={task.labels} onChange={(labels) => save({ labels })} />}</Field>
          </>
        ) : (
          <dl className="flex flex-col gap-4">
            <Fact label="Status"><StatusBadge status={task.status} /></Fact>
            <Fact label="Priority"><Priority priority={task.priority} withLabel /></Fact>
            <Fact label="Assignee">{task.assignee ? <UserCell user={task.assignee} /> : 'Unassigned'}</Fact>
            <Fact label="Due date">{task.dueDate ? <DueDate task={task} /> : 'No due date'}</Fact>
            <Fact label="Labels">{task.labels.length ? <span className="flex flex-wrap gap-1">{task.labels.map((l) => <LabelChip key={l}>{l}</LabelChip>)}</span> : 'None'}</Fact>
          </dl>
        )}
        <p className="text-caption font-normal text-muted-soft">
          Created by {task.creator.name} on {formatDate(task.createdAt)}
          {task.completedAt && <><br />Completed {formatDate(task.completedAt)}</>}
        </p>
        <p aria-live="polite" className="text-caption font-normal text-muted">{writable ? (update.isPending ? 'Saving…' : 'Changes are saved as you make them.') : 'You have read-only access to this project.'}</p>
        {writable && (
          <Button
            variant="danger" size="sm" className="self-start" loading={remove.isPending}
            onClick={async () => { if (await confirm({ title: `Delete ${taskRef(task)}?`, message: `“${task.title}” is removed from the project for everyone.`, confirmLabel: 'Delete task' })) remove.mutate(); }}
          >
            <Trash2 className="size-4" />Delete task
          </Button>
        )}
      </aside>

      <div className="flex min-w-0 flex-col gap-8 md:col-start-1">
        <Section title="Attachments" action={writable && <Button variant="secondary" size="sm" onClick={onAttach}><Paperclip className="size-4" />Attach document</Button>}>
          {task.attachments.length ? (
            <ul className="flex flex-col">
              {task.attachments.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <Link href={`/documents?doc=${d.id}`} className="-mx-2 flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 hover:bg-surface-soft">
                    <FileIcon mimeType={d.mimeType} name={d.name} />
                    <span className="min-w-0">
                      <span className="block truncate text-body-sm font-medium text-ink">{d.name}</span>
                      <span className="text-caption block font-normal text-muted">{formatBytes(d.size)}</span>
                    </span>
                  </Link>
                  {writable && (
                    <IconButton
                      label={`Detach ${d.name}`} disabled={detach.isPending}
                      onClick={async () => { if (await confirm({ title: 'Detach this document?', message: `${d.name} stays in the library; it is only unlinked from ${taskRef(task)}.`, confirmLabel: 'Detach' })) detach.mutate(d.id); }}
                    >
                      <X />
                    </IconButton>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="text-body-sm text-muted">No documents attached.</p>}
          {hiddenAttachments > 0 && <p className="text-caption font-normal text-muted-soft">{hiddenAttachments} more attached {hiddenAttachments === 1 ? 'document is' : 'documents are'} not shared with you.</p>}
        </Section>

        <Section title={`Comments${task.comments.length ? ` (${task.comments.length})` : ''}`}>
          {task.comments.length ? (
            <ul className="flex flex-col gap-4">
              {task.comments.map((c) => (
                <li key={c.id} className="flex gap-3">
                  <Avatar user={c.author} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-body-sm font-medium text-ink">{c.author.name}<When at={c.createdAt} /></p>
                    <p className="whitespace-pre-wrap break-words text-body-sm text-body">{c.content}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-body-sm text-muted">No comments yet.</p>}
          {writable && <CommentForm taskId={task.id} />}
        </Section>

        <Section title="Activity">
          {task.activity.length ? (
            <ol className="flex flex-col gap-4">
              {[...task.activity].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((a) => (
                <li key={a.id} className="flex gap-3">
                  {a.actor ? <Avatar user={a.actor} size="sm" /> : <span aria-hidden className="size-7 shrink-0 rounded-full bg-surface-card" />}
                  <p className="min-w-0 text-body-sm text-body"><span className="font-medium text-ink">{a.actor?.name ?? 'Someone'}</span> {describeActivity(a)}<span className="block"><When at={a.createdAt} /></span></p>
                </li>
              ))}
            </ol>
          ) : <p className="text-body-sm text-muted">Nothing has happened yet.</p>}
        </Section>
      </div>
    </div>
  );
}

// The editors below are keyed by the saved value: they keep a local draft while typing and start over when the task changes underneath them.

function TitleEditor({ value, onSave }: { value: string; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(value);
  const commit = () => { const title = draft.trim(); if (title && title !== value) onSave(title); else setDraft(value); };
  return <Input aria-label="Title" className="font-semibold" value={draft} maxLength={240} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function DescriptionEditor({ value, onSave }: { value: string; onSave: (description: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  const dirty = draft.trim() !== value.trim();
  const commit = () => { if (dirty) onSave(draft.trim() || null); };
  return (
    <div className="flex flex-col gap-2">
      <Field label="Description">{(a) => <Textarea {...a} rows={6} maxLength={20_000} placeholder="Add a description…" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} />}</Field>
      {dirty && <Button variant="secondary" size="sm" className="self-end" onClick={commit}>Save description</Button>}
    </div>
  );
}

/** Commits on blur rather than on every change: typing a date by keyboard passes through several valid dates. */
function DueEditor({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Due date">
        {(a) => <Input {...a} type="date" max="9999-12-31" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onSave(draft); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}
      </Field>
      {value && <Button variant="ghost" size="sm" className="self-start" onClick={() => onSave('')}>Remove due date</Button>}
    </div>
  );
}

function CommentForm({ taskId }: { taskId: string }) {
  const toast = useToast();
  const refresh = useRefreshTasks();
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(commentSchema), defaultValues: { content: '' } });
  const add = useMutation({
    mutationFn: (body: { content: string }) => api(`/tasks/${taskId}/comments`, { body }),
    onSuccess: () => { reset(); refresh(taskId); },
    onError: toast.error,
  });
  return (
    <form noValidate className="flex flex-col gap-2" onSubmit={handleSubmit((v) => add.mutate(v))}>
      <Field label="Add a comment" error={errors.content?.message}>
        {(a) => <Textarea {...a} {...register('content')} rows={2} placeholder="Write a comment…" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }} />}
      </Field>
      <Button type="submit" size="sm" className="self-end" loading={add.isPending}>Comment</Button>
    </form>
  );
}

function AttachDocumentModal({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshTasks();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  // Without a search term the picker offers the most recently updated documents the user can open.
  const documents = useQuery({
    queryKey: ['documents', 'attach', q],
    queryFn: () => apiPage<DocumentItem>('/documents', q ? { q, pageSize: 25 } : { view: 'recent', pageSize: 25 }),
    placeholderData: keepPreviousData,
  });
  const attached = new Set(task.attachments.map((d) => d.id));
  const attach = useMutation({
    mutationFn: (documentId: string) => api(`/tasks/${task.id}/attachments`, { body: { documentId } }),
    onSuccess: () => { refresh(task.id); toast.success('Document attached'); onClose(); },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title="Attach a document" description={`Link a document from the library to ${taskRef(task)}.`}>
      <SearchInput autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Search documents by name" aria-label="Search documents" />
      <div className="mt-3 min-h-64">
        <QueryBoundary
          query={documents} isEmpty={(d) => d.items.length === 0}
          empty={<EmptyState icon={<FileText />} title={q ? 'No documents match' : 'No documents yet'} description={q ? 'Try another name.' : 'Upload a document in Documents first, then attach it here.'} />}
        >
          {(d) => (
            <ul className="flex flex-col">
              {d.items.map((doc) => (
                <li key={doc.id}>
                  <button
                    type="button" disabled={attached.has(doc.id) || attach.isPending} onClick={() => attach.mutate(doc.id)}
                    className="flex w-full items-center gap-3 rounded-md p-2 text-left hover:bg-surface-soft disabled:hover:bg-transparent"
                  >
                    <FileIcon mimeType={doc.mimeType} name={doc.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-sm font-medium text-ink">{doc.name}</span>
                      <span className="text-caption block truncate font-normal text-muted">{doc.owner.name} · Updated {timeAgo(doc.updatedAt)}</span>
                    </span>
                    {attached.has(doc.id) && <Badge>Attached</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </QueryBoundary>
      </div>
    </Modal>
  );
}
