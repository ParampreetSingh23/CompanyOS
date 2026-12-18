'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { announcementSchema, type Announcement } from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { Pagination } from '@/components/ui/data-table';
import { Badge, Card, EmptyState, QueryBoundary, SkeletonRows } from '@/components/ui/display';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { api, apiPage } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { SectionHeader } from './shared';

/** Announcements are shown here and on everyone's home dashboard. */
function useInvalidateAnnouncements() {
  const queryClient = useQueryClient();
  return () => { for (const key of ['announcements', 'dashboard']) void queryClient.invalidateQueries({ queryKey: [key] }); };
}

export function AnnouncementsSection() {
  const toast = useToast();
  const confirm = useConfirm();
  const invalidate = useInvalidateAnnouncements();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null);
  const list = useQuery({
    queryKey: ['announcements', page],
    queryFn: () => apiPage<Announcement>('/organizations/announcements', { page, pageSize: 10 }),
    placeholderData: keepPreviousData,
  });

  const togglePin = useMutation({
    mutationFn: (a: Announcement) => api<Announcement>(`/organizations/announcements/${a.id}`, { method: 'PATCH', body: { pinned: !a.pinned } }),
    onSuccess: (updated) => { invalidate(); toast.success(updated.pinned ? 'Pinned to the top' : 'Unpinned'); },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (a: Announcement) => api(`/organizations/announcements/${a.id}`, { method: 'DELETE' }),
    onSuccess: () => { invalidate(); setPage(1); toast.success('Announcement deleted'); },
    onError: toast.error,
  });
  const confirmRemove = async (a: Announcement) => {
    if (await confirm({ title: 'Delete this announcement?', message: `“${a.title}” is removed from everyone's home page. This cannot be undone.`, confirmLabel: 'Delete' })) remove.mutate(a);
  };

  return (
    <>
      <SectionHeader
        title="Announcements" description="Company-wide news on everyone's home page. Pinned announcements stay at the top."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" />New announcement</Button>}
      />
      <Card>
        <QueryBoundary
          query={list} loading={<SkeletonRows rows={4} className="p-6" />} isEmpty={(d) => d.items.length === 0}
          empty={<EmptyState icon={<Megaphone />} title="No announcements yet" description="Publish one to notify everyone in the organization." action={<Button variant="secondary" onClick={() => setEditing('new')}>New announcement</Button>} />}
        >
          {(d) => (
            <>
              <ul>
                {d.items.map((a) => (
                  <li key={a.id} className="flex items-start gap-4 border-b border-hairline-soft px-6 py-5 last:border-0">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-title-sm text-ink">{a.title}{a.pinned && <Badge>Pinned</Badge>}</p>
                      <p className="text-body-sm mt-1 whitespace-pre-wrap break-words text-body">{a.body}</p>
                      <p className="text-caption mt-2 font-normal text-muted-soft">{a.author.name} · {formatDate(a.createdAt)}</p>
                    </div>
                    <span className="flex shrink-0 items-center">
                      <IconButton label={a.pinned ? `Unpin “${a.title}”` : `Pin “${a.title}” to the top`} aria-pressed={a.pinned} disabled={togglePin.isPending} onClick={() => togglePin.mutate(a)}>{a.pinned ? <PinOff /> : <Pin />}</IconButton>
                      <IconButton label={`Edit “${a.title}”`} onClick={() => setEditing(a)}><Pencil /></IconButton>
                      <IconButton label={`Delete “${a.title}”`} onClick={() => void confirmRemove(a)}><Trash2 className="text-error" /></IconButton>
                    </span>
                  </li>
                ))}
              </ul>
              <Pagination meta={d.meta} onPage={setPage} className="border-t border-hairline-soft" />
            </>
          )}
        </QueryBoundary>
      </Card>
      {editing && <AnnouncementDialog key={editing === 'new' ? 'new' : editing.id} announcement={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function AnnouncementDialog({ announcement, onClose }: { announcement: Announcement | null; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAnnouncements();
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(announcementSchema),
    defaultValues: { title: announcement?.title ?? '', body: announcement?.body ?? '', pinned: announcement?.pinned ?? false },
  });
  const save = useMutation({
    mutationFn: (body: z.input<typeof announcementSchema>) => (announcement
      ? api<Announcement>(`/organizations/announcements/${announcement.id}`, { method: 'PATCH', body })
      : api<Announcement>('/organizations/announcements', { body })),
    onSuccess: () => { invalidate(); toast.success(announcement ? 'Announcement updated' : 'Announcement published to everyone'); onClose(); },
    onError: toast.error,
  });
  return (
    <Modal
      open onClose={onClose} title={announcement ? 'Edit announcement' : 'New announcement'}
      description={announcement ? 'Edits are not announced again.' : 'Everyone in the organization is notified.'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="announcement-form" loading={save.isPending}>{announcement ? 'Save changes' : 'Publish'}</Button></>}
    >
      <form id="announcement-form" noValidate className="flex flex-col gap-4" onSubmit={handleSubmit((values) => save.mutate(values))}>
        <Field label="Title" error={errors.title?.message}>{(a) => <Input autoFocus {...a} {...register('title')} />}</Field>
        <Field label="Message" error={errors.body?.message}>{(a) => <Textarea rows={6} {...a} {...register('body')} />}</Field>
        <Checkbox label="Pin to the top" {...register('pinned')} />
      </form>
    </Modal>
  );
}
