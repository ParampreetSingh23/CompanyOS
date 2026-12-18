'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { useState } from 'react';
import type { AuditEntry } from '@companyos/shared';
import { DataTable, Pagination, type Column } from '@/components/ui/data-table';
import { Card, EmptyState, QueryBoundary, SkeletonRows, UserCell } from '@/components/ui/display';
import { SearchInput, Select } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { apiPage } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { describeActivity } from '@/lib/labels';
import { formatDateTime } from '@/lib/utils';
import { SectionHeader } from './shared';

/** Action-code prefixes the API filters on (`action` starts with…). */
const ACTION_FILTERS = [
  ['', 'All activity'], ['auth.', 'Sign-ins'], ['user.', 'People'], ['role.', 'Roles'], ['document.', 'Documents'], ['project.', 'Projects'],
  ['task.', 'Tasks'], ['meeting.', 'Meetings'], ['channel.', 'Chat'], ['organization.', 'Organization'],
] as const;

const sentence = (e: AuditEntry) => describeActivity(e).replace(/^./, (c) => c.toUpperCase());
const Actor = ({ entry }: { entry: AuditEntry }) => (entry.actor ? <UserCell user={entry.actor} subtitle={entry.actor.email} /> : <span className="text-muted">System</span>);

const columns: Column<AuditEntry>[] = [
  { key: 'time', header: 'Time', className: 'whitespace-nowrap', render: (e) => <time dateTime={e.createdAt} className="text-muted">{formatDateTime(e.createdAt)}</time> },
  { key: 'actor', header: 'Who', render: (e) => <Actor entry={e} /> },
  { key: 'activity', header: 'What happened', render: (e) => sentence(e) },
  { key: 'action', header: 'Action', className: 'hidden lg:table-cell', render: (e) => <code className="text-code text-muted">{e.action}</code> },
  { key: 'ip', header: 'IP address', className: 'hidden xl:table-cell', render: (e) => <span className="text-code text-muted">{e.ip ?? '—'}</span> },
];

export function AuditSection() {
  const [text, setText] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditEntry | null>(null);
  const q = useDebounced(text.trim());
  const log = useQuery({
    queryKey: ['admin', 'audit', q, action, page],
    queryFn: () => apiPage<AuditEntry>('/admin/audit', { q, action, page, pageSize: 25 }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <SectionHeader title="Audit log" description="A record of sign-ins and changes across the workspace, newest first. Select a row for its full details." />
      <div className="flex flex-wrap gap-3">
        <SearchInput value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} placeholder="Search by person or action code" aria-label="Search the audit log" className="min-w-60 flex-1" />
        <Select value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} aria-label="Filter by type of activity" className="w-52">
          {ACTION_FILTERS.map(([prefix, label]) => <option key={prefix} value={prefix}>{label}</option>)}
        </Select>
      </div>
      <Card>
        <QueryBoundary
          query={log} loading={<SkeletonRows rows={8} className="p-6" />} isEmpty={(d) => d.items.length === 0}
          empty={<EmptyState icon={<ScrollText />} title="No matching activity" description="Try a different search or activity type." />}
        >
          {(d) => (
            <>
              <DataTable columns={columns} rows={d.items} rowKey={(e) => e.id} onRowClick={setSelected} />
              <Pagination meta={d.meta} onPage={setPage} className="border-t border-hairline-soft" />
            </>
          )}
        </QueryBoundary>
      </Card>

      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title="Activity details" size="lg">
        {selected && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Actor entry={selected} />
              <time dateTime={selected.createdAt} className="text-caption font-normal text-muted">{new Date(selected.createdAt).toLocaleString()}</time>
            </div>
            <p className="text-body-md text-ink">{sentence(selected)}</p>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label="Action">{selected.action}</Detail>
              <Detail label="IP address">{selected.ip ?? 'Not recorded'}</Detail>
              <Detail label="Record type">{selected.entityType}</Detail>
              <Detail label="Record ID">{selected.entityId ?? 'None'}</Detail>
            </dl>
            <div>
              <h3 className="text-caption text-muted">Metadata</h3>
              {selected.metadata && Object.keys(selected.metadata).length > 0
                ? <pre className="text-code scroll-quiet mt-2 max-h-80 overflow-auto rounded-lg bg-surface-soft p-4 text-ink">{JSON.stringify(selected.metadata, null, 2)}</pre>
                : <p className="text-body-sm mt-1 text-muted">Nothing extra was recorded for this action.</p>}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption font-normal text-muted">{label}</dt>
      <dd className="text-code mt-1 break-all text-ink">{children}</dd>
    </div>
  );
}
