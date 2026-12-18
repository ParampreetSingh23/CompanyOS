import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PageMeta } from '@companyos/shared';
import { cn } from '@/lib/utils';
import { IconButton } from './button';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  /** Applied to both the header and body cells, e.g. "w-40 text-right" or "hidden md:table-cell". */
  className?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Shown instead of the body when there are no rows. */
  empty?: React.ReactNode;
  className?: string;
}

export function DataTable<T>({ columns, rows, rowKey, onRowClick, empty, className }: DataTableProps<T>) {
  if (!rows.length && empty) return <>{empty}</>;
  return (
    <div className={cn('scroll-quiet overflow-x-auto', className)}>
      <table className="w-full border-collapse text-left text-body-sm">
        <thead>
          <tr className="border-b border-hairline">
            {columns.map((c) => <th key={c.key} scope="col" className={cn('text-caption h-10 whitespace-nowrap px-4 text-muted first:pl-6 last:pr-6', c.className)}>{c.header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row); } : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              className={cn('border-b border-hairline-soft last:border-0', onRowClick && 'cursor-pointer hover:bg-surface-soft')}
            >
              {columns.map((c) => <td key={c.key} className={cn('h-14 px-4 text-ink first:pl-6 last:pr-6', c.className)}>{c.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ meta, onPage, className }: { meta: PageMeta; onPage: (page: number) => void; className?: string }) {
  if (meta.totalPages <= 1) return null;
  const from = (meta.page - 1) * meta.pageSize + 1;
  return (
    <nav aria-label="Pagination" className={cn('flex items-center justify-between gap-4 px-6 py-3', className)}>
      <span className="text-caption font-normal text-muted">{from}–{Math.min(meta.total, from + meta.pageSize - 1)} of {meta.total}</span>
      <span className="flex items-center gap-2">
        <IconButton label="Previous page" variant="outline" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}><ChevronLeft /></IconButton>
        <IconButton label="Next page" variant="outline" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}><ChevronRight /></IconButton>
      </span>
    </nav>
  );
}
