'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Bell, CalendarClock, FileText, Megaphone, MessageSquare, SquareCheckBig, Video } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { Notification, NotificationType } from '@companyos/shared';
import { api, apiPage } from '@/lib/api';
import { useSocketEvent } from '@/lib/socket';
import { cn, timeAgo } from '@/lib/utils';
import { IconButton } from '../ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '../ui/display';
import { Dropdown } from '../ui/overlay';
import { useToast } from '../ui/toast';

export const NOTIFICATION_ICONS: Record<NotificationType, React.ComponentType<{ className?: string }>> = {
  DIRECT_MESSAGE: MessageSquare, MENTION: AtSign, MEETING_INVITE: Video, MEETING_REMINDER: Video, TASK_ASSIGNED: SquareCheckBig,
  TASK_UPDATED: SquareCheckBig, DOCUMENT_SHARED: FileText, ANNOUNCEMENT: Megaphone, EVENT_INVITE: CalendarClock, EVENT_REMINDER: CalendarClock,
};

/** Bell with unread count, a live in-app notification centre, and a link to notification preferences. */
export function NotificationsMenu() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });

  const count = useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api<{ count: number }>('/notifications/unread-count') });
  const list = useQuery({ queryKey: ['notifications', 'recent'], queryFn: () => apiPage<Notification>('/notifications', { pageSize: 15 }) });
  const markRead = useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) => api('/notifications/read', { body }),
    onSuccess: invalidate,
    onError: toast.error,
  });

  useSocketEvent('notification:new', (n) => {
    void invalidate();
    toast.info(n.title);
  });

  const unread = count.data?.count ?? 0;
  const open = (n: Notification, close: () => void) => {
    if (!n.readAt) markRead.mutate({ ids: [n.id] });
    close();
    if (n.link) router.push(n.link);
  };

  return (
    <Dropdown width="w-[min(380px,calc(100vw-2rem))]" trigger={(p) => (
      <IconButton label={unread ? `Notifications, ${unread} unread` : 'Notifications'} {...p} className="relative">
        <Bell />
        {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-canvas" />}
      </IconButton>
    )}>
      {(close) => (
        <div>
          <div className="flex items-center justify-between px-2.5 py-1.5">
            <h2 className="text-title-sm text-ink">Notifications</h2>
            <button type="button" disabled={!unread || markRead.isPending} onClick={() => markRead.mutate({ all: true })} className="text-caption text-ink disabled:text-muted-soft">Mark all read</button>
          </div>
          <div className="scroll-quiet max-h-[60vh] overflow-y-auto">
            {list.isPending ? <SkeletonRows rows={4} className="p-2" />
              : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
              : !list.data.items.length ? <EmptyState icon={<Bell />} title="You're all caught up" description="Mentions, invitations and task updates will show up here." className="py-10" />
              : list.data.items.map((n) => {
                const Icon = NOTIFICATION_ICONS[n.type];
                return (
                  <button key={n.id} type="button" onClick={() => open(n, close)} className="flex w-full items-start gap-3 rounded-md px-2.5 py-2.5 text-left hover:bg-surface-soft">
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-card text-muted"><Icon className="size-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-body-sm text-ink', !n.readAt && 'font-semibold')}>{n.title}</span>
                      {n.body && <span className="line-clamp-2 text-caption font-normal text-muted">{n.body}</span>}
                      <span className="text-caption font-normal text-muted-soft">{timeAgo(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
                  </button>
                );
              })}
          </div>
          <div className="mt-1.5 border-t border-hairline-soft px-2.5 pt-2.5 pb-1">
            <button type="button" onClick={() => { close(); router.push('/settings/notifications'); }} className="text-caption text-ink">Notification preferences</button>
          </div>
        </div>
      )}
    </Dropdown>
  );
}
