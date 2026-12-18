'use client';

import { useQuery } from '@tanstack/react-query';
import { FileText, FolderKanban, HardDrive, Hash, MailPlus, Network, UserCheck, UserX, Video } from 'lucide-react';
import Link from 'next/link';
import type { AdminOverview, StorageUsage } from '@companyos/shared';
import { Card, CardHeader, EmptyState, QueryBoundary, Skeleton } from '@/components/ui/display';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatBytes } from '@/lib/utils';
import { SECTIONS, sectionHref } from './nav';
import { Meter, SectionHeader, StorageTotal } from './shared';

function Stat({ icon, value, label }: { icon: React.ReactNode; value: number; label: string }) {
  return (
    <Card variant="feature" className="p-6">
      <span className="text-muted [&_svg]:size-5">{icon}</span>
      <p className="text-display-md mt-3 text-ink">{value.toLocaleString()}</p>
      <p className="text-body-sm text-muted">{label}</p>
    </Card>
  );
}

export function OverviewSection() {
  const { can } = useAuth();
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api<AdminOverview>('/admin/overview') });
  const links = SECTIONS.filter((s) => s.group === 'Administration' && s.id !== 'overview' && (!s.perms || can(...s.perms)));
  return (
    <>
      <SectionHeader title="Overview" description="Your organization at a glance." />
      <QueryBoundary
        query={overview}
        loading={<div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-busy aria-label="Loading overview">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-36 rounded-lg" />)}</div>}
      >
        {(d) => (
          <>
            <section aria-label="Totals" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat icon={<UserCheck />} value={d.users.active} label="Active people" />
              <Stat icon={<MailPlus />} value={d.users.invited} label="Invited, not yet joined" />
              <Stat icon={<UserX />} value={d.users.suspended} label="Suspended" />
              <Stat icon={<Network />} value={d.departments} label="Departments" />
              <Stat icon={<Hash />} value={d.channels} label="Channels" />
              <Stat icon={<FolderKanban />} value={d.projects} label="Projects" />
              <Stat icon={<FileText />} value={d.documents} label="Documents" />
              <Stat icon={<Video />} value={d.meetings} label="Meetings" />
            </section>
            <Card>
              <CardHeader title="Storage" action={<Link href={sectionHref('storage')} className="text-caption text-ink">View breakdown</Link>} />
              <div className="px-6 pb-6"><StorageTotal usage={d.storage} /></div>
            </Card>
          </>
        )}
      </QueryBoundary>

      <section aria-label="Administration sections" className="grid gap-4 sm:grid-cols-2">
        {links.map((s) => (
          <Link key={s.id} href={sectionHref(s.id)} className="flex items-start gap-4 rounded-lg border border-hairline bg-canvas p-5 hover:bg-surface-soft">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-card text-muted"><s.icon className="size-[18px]" /></span>
            <span className="min-w-0">
              <span className="block text-title-sm text-ink">{s.label}</span>
              <span className="block text-body-sm text-muted">{s.description}</span>
            </span>
          </Link>
        ))}
      </section>
    </>
  );
}

export function StorageSection() {
  const usage = useQuery({ queryKey: ['documents', 'usage'], queryFn: () => api<StorageUsage>('/documents/usage') });
  return (
    <>
      <SectionHeader title="Storage" description="Space used by documents, including every saved version and anything still in the trash." />
      <QueryBoundary query={usage}>
        {(d) => {
          const libraries = [...d.byDepartment].sort((a, b) => b.bytes - a.bytes);
          const largest = libraries[0]?.bytes ?? 0;
          return (
            <>
              <Card className="p-6">
                <StorageTotal usage={d} />
                <p className="text-body-sm mt-4 text-muted">{d.documentCount.toLocaleString()} {d.documentCount === 1 ? 'document' : 'documents'} · {formatBytes(Math.max(d.quotaBytes - d.usedBytes, 0))} available</p>
              </Card>
              <Card>
                <CardHeader title="By library" />
                {libraries.length ? (
                  <ul className="flex flex-col gap-5 px-6 pb-6">
                    {libraries.map((l) => (
                      <li key={l.departmentId ?? 'company'}>
                        <div className="flex items-baseline justify-between gap-4">
                          <span className="truncate text-body-sm font-medium text-ink">{l.name}</span>
                          <span className="text-caption shrink-0 font-normal text-muted">{formatBytes(l.bytes)}{d.usedBytes > 0 && ` · ${Math.round((l.bytes / d.usedBytes) * 100)}%`}</span>
                        </div>
                        {/* Bars are relative to the largest library so small ones stay comparable. */}
                        <Meter value={l.bytes} max={largest} label={`${l.name}: ${formatBytes(l.bytes)}`} className="mt-2" />
                      </li>
                    ))}
                  </ul>
                ) : <EmptyState icon={<HardDrive />} title="Nothing stored yet" description="Libraries appear here once documents are uploaded." className="py-8" />}
              </Card>
            </>
          );
        }}
      </QueryBoundary>
    </>
  );
}
