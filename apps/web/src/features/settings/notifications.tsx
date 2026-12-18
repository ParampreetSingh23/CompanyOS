'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { NOTIFICATION_LABELS, NOTIFICATION_TYPES, type Me, type Notification, type NotificationType } from '@companyos/shared';
import { NOTIFICATION_ICONS } from '@/components/shell/notifications-menu';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/data-table';
import { Card, CardHeader, EmptyState, PillTabs, QueryBoundary, SkeletonRows } from '@/components/ui/display';
import { Switch } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { api, apiPage } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { cn, timeAgo } from '@/lib/utils';
import { SectionHeader } from './shared';

const DESCRIPTIONS: Record<NotificationType, string> = {
  DIRECT_MESSAGE: 'Someone sends you a direct message.',
  MENTION: 'Someone @mentions you in a channel or conversation.',
  MEETING_INVITE: 'You are invited to a meeting.',
  MEETING_REMINDER: 'A meeting you are part of is about to start.',
  TASK_ASSIGNED: 'A task is assigned to you.',
  TASK_UPDATED: 'A task you are involved in changes.',
  DOCUMENT_SHARED: 'A document is shared with you.',
  ANNOUNCEMENT: 'A company-wide announcement is published.',
  EVENT_INVITE: 'You are invited to a calendar event.',
  EVENT_REMINDER: 'An event on your calendar is coming up.',
};

export function NotificationsSection() {
  return (
    <>
      <SectionHeader title="Notifications" description="Choose what you are notified about, and review everything you have received." />
      <Preferences />
      <NotificationCentre />
    </>
  );
}

function Preferences() {
  const me = useMe();
  const { setUser } = useAuth();
  const toast = useToast();
  // Optimistic: the switch moves at once and snaps back if the save fails.
  const save = useMutation({
    mutationFn: (prefs: Me['notificationPrefs']) => api<Me['notificationPrefs']>('/users/me/notification-preferences', { method: 'PUT', body: prefs }),
    onMutate: (prefs) => {
      const previous = me.notificationPrefs;
      setUser({ ...me, notificationPrefs: prefs });
      return { previous };
    },
    onError: (err, _prefs, context) => {
      if (context) setUser({ ...me, notificationPrefs: context.previous });
      toast.error(err);
    },
  });
  return (
    <Card>
      <CardHeader title="Notify me when" />
      <div className="divide-y divide-hairline-soft px-6 pb-3">
        {NOTIFICATION_TYPES.map((type) => (
          <Switch
            key={type} label={NOTIFICATION_LABELS[type]} description={DESCRIPTIONS[type]} disabled={save.isPending}
            checked={me.notificationPrefs[type] !== false}
            onChange={(on) => save.mutate({ ...me.notificationPrefs, [type]: on }, { onSuccess: () => toast.success(`${NOTIFICATION_LABELS[type]}: notifications turned ${on ? 'on' : 'off'}`) })}
          />
        ))}
      </div>
    </Card>
  );
}

function NotificationCentre() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);

  const list = useQuery({
    queryKey: ['notifications', 'list', filter, page],
    queryFn: () => apiPage<Notification>('/notifications', { page, pageSize: 20, unread: filter === 'unread' ? true : undefined }),
    placeholderData: keepPreviousData,
  });
  // Same key as the bell in the top bar, so both stay in step.
  const count = useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api<{ count: number }>('/notifications/unread-count') });
  const markRead = useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) => api('/notifications/read', { body }),
    onSuccess: (_data, body) => {
      if (filter === 'unread') setPage(1); // the unread list just got shorter
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (body.all) toast.success('All notifications marked as read');
    },
    onError: toast.error,
  });

  const open = (n: Notification) => {
    if (!n.readAt) markRead.mutate({ ids: [n.id] });
    if (n.link) router.push(n.link);
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <h3 className="text-title-sm text-ink">All notifications</h3>
        <div className="flex flex-wrap items-center gap-2">
          <PillTabs label="Filter notifications" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} tabs={[{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread', count: count.data?.count }]} />
          <Button variant="secondary" size="sm" disabled={!count.data?.count} loading={markRead.isPending && markRead.variables?.all === true} onClick={() => markRead.mutate({ all: true })}><CheckCheck className="size-4" />Mark all as read</Button>
        </div>
      </div>
      <QueryBoundary
        query={list} loading={<SkeletonRows rows={5} className="px-6 pb-6" />} isEmpty={(d) => d.items.length === 0}
        empty={<EmptyState icon={<Bell />} title={filter === 'unread' ? 'Nothing unread' : 'No notifications yet'} description={filter === 'unread' ? "You're all caught up." : 'Mentions, invitations and task updates will show up here.'} />}
      >
        {(d) => (
          <>
            <ul className="border-t border-hairline-soft">
              {d.items.map((n) => {
                const Icon = NOTIFICATION_ICONS[n.type];
                return (
                  <li key={n.id} className="border-b border-hairline-soft last:border-0">
                    <button type="button" onClick={() => open(n)} className="flex w-full items-start gap-3 px-6 py-3.5 text-left hover:bg-surface-soft">
                      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-card text-muted"><Icon className="size-[18px]" /></span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-body-sm text-ink', !n.readAt && 'font-semibold')}>{n.title}</span>
                        {n.body && <span className="line-clamp-2 text-body-sm text-muted">{n.body}</span>}
                        <span className="text-caption font-normal text-muted-soft">{NOTIFICATION_LABELS[n.type]} · {timeAgo(n.createdAt)}</span>
                      </span>
                      {!n.readAt && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            <Pagination meta={d.meta} onPage={setPage} className="border-t border-hairline-soft" />
          </>
        )}
      </QueryBoundary>
    </Card>
  );
}
