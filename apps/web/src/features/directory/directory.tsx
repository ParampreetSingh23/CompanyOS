'use client';

import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Clock, Mail, MapPin, MessageSquare, Pencil, Phone, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Conversation, Department, DirectoryUser, OrgNode, UserProfile, UserSummary } from '@companyos/shared';
import { Button, ButtonLink } from '@/components/ui/button';
import { Pagination } from '@/components/ui/data-table';
import { Avatar, Badge, Card, CardHeader, EmptyState, PageHeader, PillTabs, QueryBoundary, UserCell, presenceLabel } from '@/components/ui/display';
import { SearchInput, Select } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { api, apiPage } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { useDebounced, useQueryParams } from '@/lib/hooks';
import { usePresence } from '@/lib/socket';
import { formatDate, timeAgo } from '@/lib/utils';

export function useDepartments() {
  return useQuery({ queryKey: ['departments'], queryFn: () => api<Department[]>('/departments'), staleTime: 5 * 60_000 });
}

/** Opens (or creates) the direct conversation with someone and navigates to it. */
export function useStartConversation() {
  const router = useRouter();
  const toast = useToast();
  return useMutation({
    mutationFn: (userId: string) => api<Conversation>('/chat/conversations', { body: { userIds: [userId] } }),
    onSuccess: (c) => router.push(`/chat?dm=${c.id}`),
    onError: toast.error,
  });
}

export function Directory() {
  const params = useQueryParams();
  const view = params.get('view') === 'org' ? 'org' : 'people';
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 p-6 md:p-8">
      <PageHeader title="Company Directory" description="Find colleagues, see who they report to and how to reach them." />
      <PillTabs label="Directory view" value={view} onChange={(v) => params.set({ view: v === 'org' ? 'org' : null })} tabs={[{ value: 'people', label: 'People' }, { value: 'org', label: 'Organization chart' }]} className="self-start" />
      {view === 'people' ? <People /> : <OrgChart />}
    </div>
  );
}

function People() {
  const [text, setText] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(text.trim());
  const departments = useDepartments();
  const people = useQuery({
    queryKey: ['directory', q, departmentId, page],
    queryFn: () => apiPage<DirectoryUser>('/users', { q, departmentId, page, pageSize: 24, order: 'asc' }),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <SearchInput value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} placeholder="Search by name, title or email" aria-label="Search people" className="min-w-60 flex-1" />
        <Select value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setPage(1); }} aria-label="Filter by department" className="w-56">
          <option value="">All departments</option>
          {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.memberCount})</option>)}
        </Select>
      </div>
      <QueryBoundary
        query={people} isEmpty={(d) => d.items.length === 0}
        empty={<EmptyState icon={<Users />} title="No one matches" description="Try a different name or clear the department filter." />}
      >
        {(d) => (
          <>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {d.items.map((p) => <li key={p.id}><PersonCard person={p} /></li>)}
            </ul>
            <Pagination meta={d.meta} onPage={setPage} className="px-0" />
          </>
        )}
      </QueryBoundary>
    </>
  );
}

function PersonCard({ person }: { person: DirectoryUser }) {
  return (
    <Link href={`/directory/${person.id}`} className="flex h-full flex-col gap-4 rounded-lg border border-hairline bg-canvas p-6">
      <div className="flex items-center gap-4">
        <Avatar user={person} size="lg" presence />
        <div className="min-w-0">
          <p className="text-title-sm truncate text-ink">{person.name}</p>
          <p className="text-body-sm truncate text-muted">{person.title ?? 'No title set'}</p>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        {person.department && <Badge>{person.department.name}</Badge>}
        {person.location && <span className="text-caption flex items-center gap-1 font-normal text-muted"><MapPin className="size-3.5" />{person.location}</span>}
      </div>
    </Link>
  );
}

function OrgChart() {
  const chart = useQuery({ queryKey: ['org-chart'], queryFn: () => api<OrgNode[]>('/users/org-chart') });
  return (
    <QueryBoundary query={chart} isEmpty={(d) => d.length === 0} empty={<EmptyState icon={<Users />} title="No reporting lines yet" description="Managers are set by administrators in Settings." />}>
      {(roots) => <Card className="p-6"><ul className="flex flex-col gap-1">{roots.map((n) => <OrgBranch key={n.id} node={n} />)}</ul></Card>}
    </QueryBoundary>
  );
}

function OrgBranch({ node }: { node: OrgNode }) {
  return (
    <li>
      <Link href={`/directory/${node.id}`} className="flex items-center justify-between gap-3 rounded-md px-3 py-2 hover:bg-surface-soft">
        <UserCell user={node} presence />
        {node.reports.length > 0 && <span className="text-caption shrink-0 font-normal text-muted">{node.reports.length} direct {node.reports.length === 1 ? 'report' : 'reports'}</span>}
      </Link>
      {node.reports.length > 0 && (
        // The hairline rule is the reporting line.
        <ul className="ml-[30px] flex flex-col gap-1 border-l border-hairline pl-4">{node.reports.map((r) => <OrgBranch key={r.id} node={r} />)}</ul>
      )}
    </li>
  );
}

// ---- profile ----------------------------------------------------------------

const PersonLink = ({ user }: { user: UserSummary }) => (
  <Link href={`/directory/${user.id}`} className="-mx-3 block rounded-md px-3 py-2 hover:bg-surface-soft"><UserCell user={user} presence /></Link>
);

function Fact({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 text-muted [&_svg]:size-4">{icon}</span>
      <div className="min-w-0"><dt className="text-caption font-normal text-muted">{label}</dt><dd className="text-body-sm break-words text-ink">{children}</dd></div>
    </div>
  );
}

export function Profile({ id }: { id: string }) {
  const me = useMe();
  const { can } = useAuth();
  const start = useStartConversation();
  const profile = useQuery({ queryKey: ['profile', id], queryFn: () => api<UserProfile>(`/users/${id}`) });
  const state = usePresence(id, profile.data?.presence);
  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 p-6 md:p-8">
      <Link href="/directory" className="text-caption self-start text-muted">← Company Directory</Link>
      <QueryBoundary query={profile}>
        {(p) => (
          <>
            <header className="flex flex-wrap items-center gap-6">
              <Avatar user={p} size="xl" />
              <div className="min-w-0 flex-1">
                <h1 className="text-display-sm text-ink">{p.name}</h1>
                <p className="text-body-md text-muted">{[p.title, p.department?.name].filter(Boolean).join(' · ') || 'No title set'}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge tone={state === 'online' ? 'success' : state === 'away' ? 'warning' : 'neutral'}>{presenceLabel[state]}</Badge>
                  {p.roles.map((r) => <Badge key={r.id}>{r.name}</Badge>)}
                  {state === 'offline' && p.lastSeenAt && <span className="text-caption font-normal text-muted-soft">Last seen {timeAgo(p.lastSeenAt)}</span>}
                </div>
              </div>
              <div className="flex gap-2">
                {p.id === me.id
                  ? <ButtonLink href="/settings" variant="secondary"><Pencil className="size-4" />Edit profile</ButtonLink>
                  : can('chat.use') && <Button loading={start.isPending} onClick={() => start.mutate(p.id)}><MessageSquare className="size-4" />Message</Button>}
              </div>
            </header>

            <div className="grid items-start gap-6 md:grid-cols-5">
              <Card className="p-6 md:col-span-3">
                <h2 className="text-title-sm text-ink">About</h2>
                <p className="text-body-sm mt-2 whitespace-pre-wrap text-body">{p.bio || 'No bio yet.'}</p>
                <dl className="mt-6 grid gap-5 sm:grid-cols-2">
                  <Fact icon={<Mail />} label="Email"><a href={`mailto:${p.email}`} className="underline-offset-2 hover:underline">{p.email}</a></Fact>
                  <Fact icon={<Phone />} label="Phone">{p.phone ? <a href={`tel:${p.phone}`} className="underline-offset-2 hover:underline">{p.phone}</a> : 'Not provided'}</Fact>
                  <Fact icon={<MapPin />} label="Location">{p.location ?? 'Not provided'}</Fact>
                  <Fact icon={<Clock />} label="Timezone">{p.timezone ?? 'Not provided'}</Fact>
                </dl>
                <p className="text-caption mt-6 font-normal text-muted-soft">Joined {formatDate(p.createdAt)}</p>
              </Card>

              <div className="flex flex-col gap-6 md:col-span-2">
                <Card>
                  <CardHeader title="Reports to" />
                  <div className="px-6 pb-4">{p.manager ? <PersonLink user={p.manager} /> : <p className="text-body-sm pb-2 text-muted">No manager set.</p>}</div>
                </Card>
                <Card>
                  <CardHeader title={`Direct reports${p.reports.length ? ` (${p.reports.length})` : ''}`} />
                  <div className="px-6 pb-4">{p.reports.length ? p.reports.map((r) => <PersonLink key={r.id} user={r} />) : <p className="text-body-sm pb-2 text-muted">No direct reports.</p>}</div>
                </Card>
              </div>
            </div>
          </>
        )}
      </QueryBoundary>
    </div>
  );
}
