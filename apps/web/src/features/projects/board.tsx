'use client';

import { Ellipsis, MessageSquare, Paperclip, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { TASK_STATUSES, TASK_STATUS_LABELS, type Task, type TaskStatus } from '@companyos/shared';
import { IconButton } from '@/components/ui/button';
import { Avatar } from '@/components/ui/display';
import { Input } from '@/components/ui/form';
import { Dropdown, MenuItem, MenuLabel } from '@/components/ui/overlay';
import { cn } from '@/lib/utils';
import { endPosition, positionBetween, sortTasks } from './logic';
import { DueDate, LabelChip, Priority, StatusIcon, taskRef, useCreateTask, useUpdateTask } from './shared';

/** Where the pointer would insert the dragged card, as an index among the column's other cards. */
function dropIndex(e: React.DragEvent<HTMLElement>, dragId: string) {
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-card]')].filter((el) => el.dataset.card !== dragId);
  const at = cards.findIndex((el) => { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  return at === -1 ? cards.length : at;
}

/**
 * Kanban board on the native HTML5 drag-and-drop API. `tasks` are the visible (filtered) cards, `all` the whole
 * project. Dropping sends one PATCH {status, position}; the "Move to…" menu on each card does the same without a mouse.
 */
export function Board({ projectId, tasks, all, writable, onOpen }: { projectId: string; tasks: Task[]; all: Task[]; writable: boolean; onOpen: (taskId: string) => void }) {
  const update = useUpdateTask(projectId);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ status: TaskStatus; index: number } | null>(null);
  const sorted = sortTasks(tasks);
  const endDrag = () => { setDragId(null); setDrop(null); };

  return (
    // Columns stretch to the tallest one so a short column is still a full-height drop target. The bottom padding leaves
    // room for the last card's menu, which would otherwise make this scroll container scroll vertically.
    <div className={cn('grid auto-cols-[minmax(240px,1fr)] grid-flow-col gap-4 overflow-x-auto', writable && 'pb-28')}>
      {TASK_STATUSES.map((status) => {
        const column = sorted.filter((t) => t.status === status);
        const others = column.filter((t) => t.id !== dragId);
        const target = drop?.status === status ? drop.index : -1;
        return (
          <section
            key={status} aria-label={`${TASK_STATUS_LABELS[status]}, ${column.length} ${column.length === 1 ? 'task' : 'tasks'}`}
            className={cn('flex min-h-32 min-w-0 flex-col gap-2 rounded-lg p-2', target >= 0 ? 'bg-surface-card' : 'bg-surface-soft')}
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              const index = dropIndex(e, dragId);
              setDrop((d) => (d?.status === status && d.index === index ? d : { status, index }));
            }}
            onDrop={(e) => {
              const task = sorted.find((t) => t.id === dragId);
              if (!task) return;
              e.preventDefault();
              const index = dropIndex(e, task.id);
              endDrag();
              if (task.status === status && column.indexOf(task) === index) return; // dropped where it already was
              update.mutate({ id: task.id, body: { status, position: positionBetween(others[index - 1]?.position, others[index]?.position) } });
            }}
          >
            <h2 className="text-caption flex items-center gap-2 px-1 py-1 text-ink">
              <StatusIcon status={status} />{TASK_STATUS_LABELS[status]}<span className="font-normal text-muted">{column.length}</span>
            </h2>
            {column.length > 0 && (
              <ul className="flex flex-col gap-2">
                {column.map((task) => {
                  const slot = others.indexOf(task);
                  return (
                    <TaskCard
                      key={task.id} task={task} writable={writable} dragging={task.id === dragId}
                      line={slot < 0 || target < 0 ? null : target === slot ? 'top' : target === others.length && slot === others.length - 1 ? 'bottom' : null}
                      onOpen={() => onOpen(task.id)}
                      onMove={(to) => update.mutate({ id: task.id, body: { status: to, position: endPosition(all, to) } })}
                      onDragStart={() => setDragId(task.id)} onDragEnd={endDrag}
                    />
                  );
                })}
              </ul>
            )}
            {!column.length && <p className="text-caption px-1 py-2 font-normal text-muted-soft">No tasks</p>}
            {writable && <QuickAdd projectId={projectId} status={status} />}
          </section>
        );
      })}
    </div>
  );
}

interface TaskCardProps {
  task: Task;
  writable: boolean;
  dragging: boolean;
  /** Drop indicator: the dragged card would land above or below this one. */
  line: 'top' | 'bottom' | null;
  onOpen: () => void;
  onMove: (status: TaskStatus) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

function TaskCard({ task, writable, dragging, line, onOpen, onMove, onDragStart, onDragEnd }: TaskCardProps) {
  return (
    <li
      data-card={task.id} draggable={writable} onDragEnd={onDragEnd}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', taskRef(task)); onDragStart(); }}
      className={cn('relative', dragging && 'opacity-40')}
    >
      {/* Drawn inside the 8px gap between cards so the list does not shift while dragging. */}
      {line && <span aria-hidden className={cn('absolute inset-x-0 h-0.5 rounded-pill bg-ink', line === 'top' ? '-top-[5px]' : '-bottom-[5px]')} />}
      {/* The whole card opens the task for pointer users; the title link is the keyboard and screen-reader target. */}
      <div onClick={onOpen} className={cn('flex flex-col gap-2 rounded-lg border border-hairline bg-canvas p-3 shadow-soft', writable ? 'cursor-grab' : 'cursor-pointer')}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption flex min-w-0 items-center gap-2 font-normal text-muted"><Priority priority={task.priority} />{taskRef(task)}</span>
          {writable && (
            <span className="-my-2 -mr-2 inline-flex" onClick={(e) => e.stopPropagation()}>
              <Dropdown width="w-44" trigger={(props) => <IconButton label={`Move ${taskRef(task)} to another column`} {...props}><Ellipsis /></IconButton>}>
                <MenuLabel>Move to…</MenuLabel>
                {TASK_STATUSES.filter((s) => s !== task.status).map((s) => <MenuItem key={s} icon={<StatusIcon status={s} />} onClick={() => onMove(s)}>{TASK_STATUS_LABELS[s]}</MenuItem>)}
              </Dropdown>
            </span>
          )}
        </div>
        {/* A link, not a button: Firefox will not start a drag from a button, and with draggable off the press falls through to the card. */}
        <Link href={`/projects/${task.projectId}?task=${task.id}`} scroll={false} draggable={false} onClick={(e) => e.stopPropagation()} className="break-words text-body-sm font-medium text-ink">{task.title}</Link>
        {task.labels.length > 0 && <div className="flex flex-wrap gap-1">{task.labels.map((l) => <LabelChip key={l}>{l}</LabelChip>)}</div>}
        {(task.dueDate || task.commentCount > 0 || task.attachmentCount > 0 || task.assignee) && (
          <div className="text-caption flex items-center gap-3 font-normal text-muted">
            <DueDate task={task} />
            {task.commentCount > 0 && <span className="inline-flex items-center gap-1"><MessageSquare aria-hidden className="size-3.5" />{task.commentCount}<span className="sr-only"> {task.commentCount === 1 ? 'comment' : 'comments'}</span></span>}
            {task.attachmentCount > 0 && <span className="inline-flex items-center gap-1"><Paperclip aria-hidden className="size-3.5" />{task.attachmentCount}<span className="sr-only"> {task.attachmentCount === 1 ? 'attachment' : 'attachments'}</span></span>}
            {task.assignee && <span className="ml-auto inline-flex" title={task.assignee.name}><Avatar user={task.assignee} size="xs" /><span className="sr-only">Assigned to {task.assignee.name}</span></span>}
          </div>
        )}
      </div>
    </li>
  );
}

/** "Add task" at the bottom of a column: title only, Enter creates it in that column and clears the box for the next one. */
function QuickAdd({ projectId, status }: { projectId: string; status: TaskStatus }) {
  const [title, setTitle] = useState('');
  const create = useCreateTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim() && !create.isPending) create.mutate({ projectId, title: title.trim(), status }, { onSuccess: () => setTitle('') });
      }}
    >
      <span className="relative block">
        <Plus aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input
          aria-label={`Add a task to ${TASK_STATUS_LABELS[status]}: type a title and press Enter`} placeholder="Add task" maxLength={240} className="pl-9"
          value={title} onChange={(e) => setTitle(e.target.value)}
        />
      </span>
    </form>
  );
}
