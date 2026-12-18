'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Calendar, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleEllipsis, Minus, SignalHigh, SignalLow, SignalMedium, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { UseFormRegisterReturn } from 'react-hook-form';
import {
  PROJECT_VISIBILITIES, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS,
  type CreateTaskInput, type Paged, type Project, type ProjectRole, type ProjectStatus, type ProjectVisibility, type Task, type TaskDetail,
  type TaskPriority, type TaskStatus, type UpdateTaskInput, type UserSummary,
} from '@companyos/shared';
import { Badge } from '@/components/ui/display';
import { useToast } from '@/components/ui/toast';
import { api, apiPage } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';

type Tone = React.ComponentProps<typeof Badge>['tone'];
type Icon = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;

// ---- labels and small display pieces ----------------------------------------

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = { ACTIVE: 'Active', PAUSED: 'Paused', COMPLETED: 'Completed', ARCHIVED: 'Archived' };
export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = { ADMIN: 'Admin', MEMBER: 'Member', VIEWER: 'Viewer' };
const PROJECT_TONES: Record<ProjectStatus, Tone> = { ACTIVE: 'success', PAUSED: 'warning', COMPLETED: 'accent', ARCHIVED: 'neutral' };
const STATUS_TONES: Record<TaskStatus, Tone> = { BACKLOG: 'neutral', TODO: 'neutral', IN_PROGRESS: 'accent', IN_REVIEW: 'warning', DONE: 'success' };
const STATUS_ICONS: Record<TaskStatus, Icon> = { BACKLOG: CircleDashed, TODO: Circle, IN_PROGRESS: CircleDot, IN_REVIEW: CircleEllipsis, DONE: CircleCheck };
const PRIORITY_ICONS: Record<TaskPriority, Icon> = { NONE: Minus, LOW: SignalLow, MEDIUM: SignalMedium, HIGH: SignalHigh, URGENT: CircleAlert };

export const canWrite = (p: Pick<Project, 'myRole'>) => p.myRole === 'ADMIN' || p.myRole === 'MEMBER';
export const taskRef = (t: Pick<Task, 'project' | 'number'>) => `${t.project.key}-${t.number}`;
export const isOverdue = (t: Pick<Task, 'dueDate' | 'status'>) => t.dueDate !== null && t.status !== 'DONE' && new Date(t.dueDate) < new Date();

/** <input type="date"> value for a due date, and back. A due date means the end of that day for whoever sets it. */
export const dueToInput = (iso: string | null) => (iso ? format(new Date(iso), 'yyyy-MM-dd') : '');
export const inputToDue = (value: string) => (value ? new Date(`${value}T23:59:59`).toISOString() : null);

export const ProjectStatusBadge = ({ status }: { status: ProjectStatus }) => <Badge tone={PROJECT_TONES[status]}>{PROJECT_STATUS_LABELS[status]}</Badge>;
export const StatusBadge = ({ status }: { status: TaskStatus }) => <Badge tone={STATUS_TONES[status]}>{TASK_STATUS_LABELS[status]}</Badge>;
export const KeyBadge = ({ children }: { children: string }) => <span className="text-caption shrink-0 rounded-sm bg-surface-card px-2 py-0.5 text-ink">{children}</span>;
export const LabelChip = ({ children }: { children: string }) => <span className="text-caption whitespace-nowrap rounded-pill border border-hairline px-2 py-0.5 font-normal text-body">{children}</span>;

export function StatusIcon({ status }: { status: TaskStatus }) {
  const Glyph = STATUS_ICONS[status];
  return <Glyph aria-hidden className="size-4 shrink-0 text-muted" />;
}

/** Priority as an icon; the name is visible with `withLabel`, otherwise it is a tooltip and screen-reader text. */
export function Priority({ priority, withLabel }: { priority: TaskPriority; withLabel?: boolean }) {
  const Glyph = PRIORITY_ICONS[priority];
  return (
    <span title={withLabel ? undefined : TASK_PRIORITY_LABELS[priority]} className="text-caption inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-normal text-body">
      <Glyph aria-hidden className={cn('size-4', priority === 'URGENT' ? 'text-error' : priority === 'NONE' ? 'text-muted-soft' : 'text-ink')} />
      <span className={withLabel ? undefined : 'sr-only'}>{TASK_PRIORITY_LABELS[priority]}</span>
    </span>
  );
}

export function DueDate({ task }: { task: Pick<Task, 'dueDate' | 'status'> }) {
  if (!task.dueDate) return null;
  const overdue = isOverdue(task);
  return (
    <span className={cn('text-caption inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-normal', overdue ? 'text-error' : 'text-muted')}>
      <Calendar aria-hidden className="size-3.5" />
      <span className="sr-only">{overdue ? 'Overdue, was due' : 'Due'}</span>
      {formatDate(task.dueDate)}
    </span>
  );
}

/** Not in the UI kit: a thin done/total bar with the numbers next to it. */
export function Progress({ done, total, className }: { done: number; total: number; className?: string }) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <div role="progressbar" aria-label="Tasks done" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-pill bg-surface-strong">
        <div className="h-full rounded-pill bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <span className="text-caption shrink-0 font-normal text-muted">{done}/{total} done · {percent}%</span>
    </div>
  );
}

// ---- form pieces ------------------------------------------------------------

const VISIBILITY: Record<ProjectVisibility, { label: string; hint: string }> = {
  ORG: { label: 'Organization', hint: 'Everyone with access to Projects can view it. Only members can work on tasks.' },
  PRIVATE: { label: 'Private', hint: 'Only people added to the project can see it.' },
};

/** Radio pair for project visibility. `field` is `register('visibility')`. */
export function VisibilityField({ field }: { field: UseFormRegisterReturn }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-caption mb-1.5 text-ink">Visibility</legend>
      {PROJECT_VISIBILITIES.map((v) => (
        <label key={v} className="flex items-start gap-3 rounded-md border border-hairline p-3 has-[:checked]:border-ink">
          <input type="radio" value={v} className="mt-0.5 size-4 accent-primary" {...field} />
          <span>
            <span className="block text-body-sm font-medium text-ink">{VISIBILITY[v].label}</span>
            <span className="text-caption block font-normal text-muted">{VISIBILITY[v].hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export const MAX_LABELS = 10;

/** Label chips with an inline text box: Enter or comma adds, Backspace removes the last one. */
export function LabelsInput({ value, onChange, ...a11y }: { value: string[]; onChange: (labels: string[]) => void; id?: string; 'aria-describedby'?: string }) {
  const [text, setText] = useState('');
  const add = () => {
    const label = text.trim();
    setText('');
    if (label && value.length < MAX_LABELS && !value.some((l) => l.toLowerCase() === label.toLowerCase())) onChange([...value, label]);
  };
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-hairline bg-canvas px-2 py-1.5 focus-within:border-ink">
      {value.map((l) => (
        <span key={l} className="text-caption inline-flex items-center gap-1 rounded-pill bg-surface-card py-0.5 pl-2.5 pr-2 text-ink">
          {l}
          <button type="button" aria-label={`Remove label ${l}`} onClick={() => onChange(value.filter((x) => x !== l))} className="text-muted"><X className="size-3" /></button>
        </span>
      ))}
      {value.length < MAX_LABELS && (
        <input
          {...a11y} value={text} maxLength={30} placeholder={value.length ? '' : 'Add a label…'}
          onChange={(e) => setText(e.target.value)} onBlur={add}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' && text.trim()) || e.key === ',') { e.preventDefault(); add(); }
            else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          className="h-7 min-w-20 flex-1 bg-transparent px-1.5 text-body-sm text-ink placeholder:text-muted-soft focus:outline-none"
        />
      )}
    </div>
  );
}

// ---- data -------------------------------------------------------------------

export const tasksKey = (projectId: string) => ['tasks', projectId] as const;
export const taskKey = (taskId: string) => ['task', taskId] as const;

// ponytail: one page of 100 projects (the API maximum) feeds the grid and the project select; add paging or a searchable picker when an organization outgrows it.
export function useProjects(q = '') {
  return useQuery({ queryKey: ['projects', q], queryFn: () => apiPage<Project>('/projects', { q, pageSize: 100 }), placeholderData: keepPreviousData });
}

/** Every task of a project in one request (500 is the API maximum; the page says so when a project has more). */
export function useProjectTasks(projectId: string) {
  return useQuery({ queryKey: tasksKey(projectId), queryFn: () => apiPage<Task>('/tasks', { projectId, pageSize: 500 }) });
}

/** Refetches everything that shows task data: boards and lists, the open task, project progress and the home dashboard. */
export function useRefreshTasks() {
  const queryClient = useQueryClient();
  return useCallback((taskId?: string) => {
    for (const queryKey of [['tasks'], ['project'], ['projects'], ['dashboard'], ...(taskId ? [taskKey(taskId)] : [])]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const refresh = useRefreshTasks();
  return useMutation({
    mutationFn: (body: CreateTaskInput) => api<Task>('/tasks', { body }),
    onSuccess: (task) => {
      // Show the card at once; the refetch below confirms it.
      queryClient.setQueryData<Paged<Task>>(tasksKey(task.projectId), (d) => d && { ...d, items: [...d.items, task] });
      refresh();
    },
    onError: toast.error,
  });
}

interface TaskUpdate {
  id: string;
  body: UpdateTaskInput;
  /** The person behind `body.assigneeId`, so the change can be shown before the server answers. */
  assignee?: UserSummary | null;
}

/** PATCH /tasks/:id, applied to the board and the open task immediately and rolled back (with a toast) if the server refuses. */
export function useUpdateTask(projectId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const refresh = useRefreshTasks();
  return useMutation({
    mutationFn: ({ id, body }: TaskUpdate) => api<Task>(`/tasks/${id}`, { method: 'PATCH', body }),
    onMutate: async ({ id, body, assignee }) => {
      await Promise.all([queryClient.cancelQueries({ queryKey: tasksKey(projectId) }), queryClient.cancelQueries({ queryKey: taskKey(id) })]);
      const list = queryClient.getQueryData<Paged<Task>>(tasksKey(projectId));
      const detail = queryClient.getQueryData<TaskDetail>(taskKey(id));
      const { assigneeId: _assigneeId, ...fields } = body;
      const patch = { ...fields, ...(assignee !== undefined && { assignee }) } as Partial<Task>;
      if (list) queryClient.setQueryData<Paged<Task>>(tasksKey(projectId), { ...list, items: list.items.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
      if (detail) queryClient.setQueryData<TaskDetail>(taskKey(id), { ...detail, ...patch });
      return { list, detail };
    },
    onError: (err, { id }, snapshot) => {
      if (snapshot?.list) queryClient.setQueryData(tasksKey(projectId), snapshot.list);
      if (snapshot?.detail) queryClient.setQueryData(taskKey(id), snapshot.detail);
      toast.error(err);
    },
    onSettled: (_data, _err, { id }) => refresh(id),
  });
}
