import { TASK_STATUSES, type TaskStatus } from '@companyos/shared';

/**
 * Board position for a card placed between two neighbours of a column (either may be missing at the ends).
 * ponytail: plain float midpoints; ~50 consecutive drops into the same gap exhaust double precision. Renumber the column server-side if that ever happens.
 */
export function positionBetween(before: number | undefined, after: number | undefined) {
  if (before !== undefined && after !== undefined) return (before + after) / 2;
  if (before !== undefined) return before + 1000;
  if (after !== undefined) return after - 1000;
  return 1000;
}

/** Position that puts a task at the bottom of a column. */
export function endPosition(tasks: { status: TaskStatus; position: number }[], status: TaskStatus) {
  const positions = tasks.filter((t) => t.status === status).map((t) => t.position);
  return positionBetween(positions.length ? Math.max(...positions) : undefined, undefined);
}

/** Board order: by column, then by position inside the column. */
export const sortTasks = <T extends { status: TaskStatus; position: number }>(tasks: T[]) =>
  [...tasks].sort((a, b) => TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status) || a.position - b.position);

/** Suggests a project key from its name: initials for several words ("Platform Reliability" -> "PR"), otherwise the first letters ("Hiring" -> "HIRI"). */
export function suggestKey(name: string) {
  const words = name.toUpperCase().replace(/[^A-Z0-9\s]/g, '').split(/\s+/).filter(Boolean);
  const raw = words.length > 1 ? words.map((w) => w[0]).join('') : words[0] ?? '';
  return raw.replace(/^[0-9]+/, '').slice(0, 4);
}
