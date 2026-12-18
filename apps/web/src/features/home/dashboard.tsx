'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarDays, CircleCheck, FileText, Megaphone, MessageSquare, Pin, Settings2, SquareCheckBig, Upload, Video } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  DASHBOARD_WIDGETS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, announcementSchema,
  type Dashboard, type DashboardWidget, type Me,
} from '@companyos/shared';
import { Button, ButtonLink } from '@/components/ui/button';
import { Avatar, AvatarStack, Badge, Card, CardHeader, EmptyState, PageHeader, QueryBoundary, Skeleton } from '@/components/ui/display';
import { FileIcon } from '@/components/ui/file';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { conversationTitle, describeActivity, plainMentions } from '@/lib/labels';
import { formatDay, formatTime, timeAgo } from '@/lib/utils';

const WIDGET_LABELS: Record<DashboardWidget, string> = {
  meetings: 'Upcoming meetings', tasks: 'Assigned to you', messages: 'Recent messages', documents: 'Recent documents',
  announcements: 'Announcements', activity: 'Team activity', calendar: 'Calendar', approvals: 'Pending approvals',
};

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

/** A list row that is one big link. */
function Row({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="flex items-center gap-3 px-6 py-3 hover:bg-surface-soft">{children}</Link>;
}
const RowText = ({ title, meta }: { title: React.ReactNode; meta?: React.ReactNode }) => (
  <span className="min-w-0 flex-1">
    <span className="block truncate text-body-sm font-medium text-ink">{title}</span>
    {meta && <span className="block truncate text-caption font-normal text-muted">{meta}</span>}
  </span>
);
const ViewAll = ({ href }: { href: string }) => <Link href={href} className="text-caption text-ink">View all</Link>;

export function HomeDashboard() {
  const me = useMe();
  const { can } = useAuth();
  const [customizing, setCustomizing] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const query = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), refetchInterval: 60_000 });
  const hidden = new Set(me.dashboardConfig.hidden);
  const show = (w: DashboardWidget) => !hidden.has(w);

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 p-6 md:p-8">
      <PageHeader
        title={`${greeting()}, ${me.name.split(' ')[0]}`}
        description={new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}
        actions={<>
          {can('meetings.host') && <ButtonLink href="/meetings?new=instant"><Video className="size-4" />Start a meeting</ButtonLink>}
          {can('chat.use') && <ButtonLink href="/chat?new=message" variant="secondary"><MessageSquare className="size-4" />New message</ButtonLink>}
          {can('documents.write') && <ButtonLink href="/documents?new=upload" variant="secondary"><Upload className="size-4" />Upload</ButtonLink>}
          <Button variant="secondary" onClick={() => setCustomizing(true)}><Settings2 className="size-4" />Customize</Button>
        </>}
      />

      <QueryBoundary query={query} loading={<DashboardSkeleton />}>
        {(d) => (
          <>
            {/* Headline numbers: gray feature cards, the system's "summary" surface. */}
            <section aria-label="At a glance" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat href="/chat" icon={<MessageSquare />} value={d.stats.unreadMessages} label="Unread messages" />
              <Stat href="/projects" icon={<SquareCheckBig />} value={d.stats.openTasks} label="Open tasks" />
              <Stat href="/calendar" icon={<CalendarDays />} value={d.stats.meetingsToday} label="On your calendar today" />
              <Stat href="/settings/notifications" icon={<Bell />} value={d.stats.unreadNotifications} label="Unread notifications" />
            </section>

            <div className="grid items-start gap-6 lg:grid-cols-3">
              <div className="flex flex-col gap-6 lg:col-span-2">
                {show('approvals') && d.approvals.length > 0 && (
                  <Card>
                    <CardHeader title="Pending approvals" action={<Badge tone="warning">{d.approvals.length} waiting</Badge>} />
                    <ul className="pb-2">{d.approvals.map((a) => (
                      <li key={a.id}><Row href={a.link}><span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-card text-muted"><CircleCheck className="size-[18px]" /></span><RowText title={a.title} meta={a.subtitle} /></Row></li>
                    ))}</ul>
                  </Card>
                )}

                {show('meetings') && can('meetings.use') && (
                  <Card>
                    <CardHeader title="Upcoming meetings" action={<ViewAll href="/meetings" />} />
                    {d.meetings.length ? <ul className="pb-2">{d.meetings.map((m) => (
                      <li key={m.id} className="flex items-center gap-3 px-6 py-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-card text-muted"><Video className="size-[18px]" /></span>
                        <RowText title={m.title} meta={m.status === 'LIVE' ? 'Happening now' : m.scheduledStart ? `${formatDay(m.scheduledStart)}, ${formatTime(m.scheduledStart)}` : 'Ready to start'} />
                        <AvatarStack users={m.participants.map((p) => p.user)} max={3} />
                        {m.status === 'LIVE' && <Badge tone="success">Live</Badge>}
                        <ButtonLink href={`/meet/${m.code}`} size="sm" variant={m.status === 'LIVE' ? 'primary' : 'secondary'}>Join</ButtonLink>
                      </li>
                    ))}</ul> : <EmptyState icon={<Video />} title="No meetings coming up" description="Meetings you host or are invited to in the next week appear here." className="py-8" />}
                  </Card>
                )}

                {show('tasks') && (
                  <Card>
                    <CardHeader title="Assigned to you" action={<ViewAll href="/projects" />} />
                    {d.tasks.length ? <ul className="pb-2">{d.tasks.map((t) => {
                      const overdue = t.dueDate && new Date(t.dueDate) < new Date();
                      return (
                        <li key={t.id}><Row href={`/projects/${t.projectId}?task=${t.id}`}>
                          <span className="text-caption w-16 shrink-0 text-muted">{t.project.key}-{t.number}</span>
                          <RowText title={t.title} meta={`${TASK_STATUS_LABELS[t.status]}${t.priority !== 'NONE' ? ` · ${TASK_PRIORITY_LABELS[t.priority]}` : ''}`} />
                          {t.dueDate && <Badge tone={overdue ? 'error' : 'neutral'}>{overdue ? 'Overdue' : `Due ${formatDay(t.dueDate)}`}</Badge>}
                        </Row></li>
                      );
                    })}</ul> : <EmptyState icon={<SquareCheckBig />} title="Nothing assigned to you" description="Tasks assigned to you across every project show up here." className="py-8" />}
                  </Card>
                )}

                {show('messages') && can('chat.use') && (
                  <Card>
                    <CardHeader title="Recent messages" action={<ViewAll href="/chat" />} />
                    {d.conversations.length ? <ul className="pb-2">{d.conversations.map((c) => {
                      const other = c.members.find((m) => m.id !== me.id) ?? c.members[0];
                      return (
                        <li key={c.id}><Row href={`/chat?dm=${c.id}`}>
                          {other && <Avatar user={other} presence={c.type === 'DIRECT'} />}
                          <RowText title={conversationTitle(c, me.id)} meta={c.lastMessage ? plainMentions(c.lastMessage.content) || 'Sent an attachment' : 'No messages yet'} />
                          {c.lastMessage && <span className="text-caption shrink-0 font-normal text-muted-soft">{timeAgo(c.lastMessage.createdAt)}</span>}
                          {c.unread > 0 && <span className="text-caption rounded-pill bg-primary px-2 py-0.5 leading-none text-on-primary">{c.unread}</span>}
                        </Row></li>
                      );
                    })}</ul> : <EmptyState icon={<MessageSquare />} title="No conversations yet" description="Start a direct message from Chat." className="py-8" />}
                  </Card>
                )}

                {show('documents') && (
                  <Card>
                    <CardHeader title="Recent documents" action={<ViewAll href="/documents" />} />
                    {d.documents.length ? <ul className="pb-2">{d.documents.map((doc) => (
                      <li key={doc.id}><Row href={`/documents?doc=${doc.id}`}>
                        <FileIcon mimeType={doc.mimeType} name={doc.name} />
                        <RowText title={doc.name} meta={`Updated ${timeAgo(doc.updatedAt)} · ${doc.owner.name}`} />
                      </Row></li>
                    ))}</ul> : <EmptyState icon={<FileText />} title="No documents yet" description="Documents you can access appear here once they are uploaded." className="py-8" />}
                  </Card>
                )}
              </div>

              <div className="flex flex-col gap-6">
                {show('announcements') && (
                  <Card>
                    <CardHeader title="Announcements" action={can('announcements.manage') && <Button size="sm" variant="secondary" onClick={() => setAnnouncing(true)}>New</Button>} />
                    {d.announcements.length ? <ul className="flex flex-col gap-5 px-6 pb-6">{d.announcements.map((a) => (
                      <li key={a.id}>
                        <p className="flex items-center gap-1.5 text-body-sm font-semibold text-ink">{a.pinned && <Pin className="size-3.5 shrink-0 text-muted" aria-label="Pinned" />}{a.title}</p>
                        <p className="text-body-sm mt-1 text-body">{a.body}</p>
                        <p className="text-caption mt-1.5 font-normal text-muted-soft">{a.author.name} · {timeAgo(a.createdAt)}</p>
                      </li>
                    ))}</ul> : <EmptyState icon={<Megaphone />} title="No announcements" className="py-8" />}
                  </Card>
                )}

                {show('calendar') && can('calendar.use') && (
                  <Card>
                    <CardHeader title="Calendar" action={<ViewAll href="/calendar" />} />
                    {d.events.length ? <ul className="pb-2">{d.events.map((e) => (
                      <li key={`${e.id}-${e.occurrenceStart}`}><Row href={`/calendar?event=${e.id}`}>
                        <span className="w-14 shrink-0 text-caption text-muted">{formatDay(e.occurrenceStart).split(',')[0]}</span>
                        <RowText title={e.title} meta={e.allDay ? 'All day' : `${formatTime(e.occurrenceStart)} – ${formatTime(e.occurrenceEnd)}`} />
                      </Row></li>
                    ))}</ul> : <EmptyState icon={<CalendarDays />} title="A clear week" description="Nothing on your calendar for the next seven days." className="py-8" />}
                  </Card>
                )}

                {show('activity') && (
                  <Card>
                    <CardHeader title="Team activity" />
                    {d.activity.length ? <ul className="flex flex-col gap-4 px-6 pb-6">{d.activity.map((a) => (
                      <li key={a.id} className="flex gap-3">
                        {a.actor && <Avatar user={a.actor} size="sm" />}
                        <p className="text-body-sm min-w-0 text-body"><span className="font-medium text-ink">{a.actor?.name ?? 'Someone'}</span> {describeActivity(a)}<span className="block text-caption font-normal text-muted-soft">{timeAgo(a.createdAt)}</span></p>
                      </li>
                    ))}</ul> : <EmptyState title="No recent activity" description="What your team uploads, creates and schedules shows up here." className="py-8" />}
                  </Card>
                )}
              </div>
            </div>
          </>
        )}
      </QueryBoundary>

      <CustomizeModal open={customizing} onClose={() => setCustomizing(false)} me={me} />
      <AnnouncementModal open={announcing} onClose={() => setAnnouncing(false)} />
    </div>
  );
}

function Stat({ href, icon, value, label }: { href: string; icon: React.ReactNode; value: number; label: string }) {
  return (
    <Link href={href} className="rounded-lg bg-surface-card p-6">
      <span className="text-muted [&_svg]:size-5">{icon}</span>
      <p className="text-display-md mt-3 text-ink">{value}</p>
      <p className="text-body-sm text-muted">{label}</p>
    </Link>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy aria-label="Loading your dashboard">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-36 rounded-lg" />)}</div>
      <div className="grid gap-6 lg:grid-cols-3"><Skeleton className="h-96 rounded-lg lg:col-span-2" /><Skeleton className="h-96 rounded-lg" /></div>
    </div>
  );
}

function CustomizeModal({ open, onClose, me }: { open: boolean; onClose: () => void; me: Me }) {
  const { setUser } = useAuth();
  const toast = useToast();
  const [hidden, setHidden] = useState<DashboardWidget[]>(me.dashboardConfig.hidden);
  const save = useMutation({
    mutationFn: () => api<{ hidden: DashboardWidget[] }>('/users/me/dashboard', { method: 'PUT', body: { hidden } }),
    onSuccess: (config) => { setUser({ ...me, dashboardConfig: config }); toast.success('Dashboard updated'); onClose(); },
    onError: toast.error,
  });
  return (
    <Modal
      open={open} onClose={onClose} title="Customize your dashboard" description="Choose which sections appear on your home page." size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}
    >
      <div className="flex flex-col gap-3">
        {DASHBOARD_WIDGETS.map((w) => (
          <Checkbox key={w} label={WIDGET_LABELS[w]} checked={!hidden.includes(w)} onChange={(e) => setHidden((h) => (e.target.checked ? h.filter((x) => x !== w) : [...h, w]))} />
        ))}
      </div>
    </Modal>
  );
}

function AnnouncementModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(announcementSchema), defaultValues: { title: '', body: '', pinned: false } });
  const publish = useMutation({
    mutationFn: (values: { title: string; body: string; pinned: boolean }) => api('/organizations/announcements', { body: values }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['dashboard'] }); toast.success('Announcement published to everyone'); reset(); onClose(); },
    onError: toast.error,
  });
  return (
    <Modal
      open={open} onClose={onClose} title="New announcement" description="Everyone in the organization is notified."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="announcement-form" loading={publish.isPending}>Publish</Button></>}
    >
      <form id="announcement-form" noValidate className="flex flex-col gap-4" onSubmit={handleSubmit((v) => publish.mutate(v))}>
        <Field label="Title" error={errors.title?.message}>{(a) => <Input {...a} {...register('title')} />}</Field>
        <Field label="Message" error={errors.body?.message}>{(a) => <Textarea rows={5} {...a} {...register('body')} />}</Field>
        <Checkbox label="Pin to the top" {...register('pinned')} />
      </form>
    </Modal>
  );
}
