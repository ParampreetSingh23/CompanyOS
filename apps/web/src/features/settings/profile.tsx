'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Camera, Trash2 } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { updateProfileSchema, type Me } from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { Avatar, Badge, Card } from '@/components/ui/display';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { toAvatarDataUrl } from '@/lib/utils';
import { SectionHeader, useInvalidatePeople } from './shared';

const formValues = (me: Me) => ({ name: me.name, title: me.title ?? '', phone: me.phone ?? '', location: me.location ?? '', timezone: me.timezone ?? '', bio: me.bio ?? '' });

export function ProfileSection() {
  const me = useMe();
  const { setUser } = useAuth();
  const toast = useToast();
  const invalidate = useInvalidatePeople(); // the directory and profile pages show the same details
  const fileInput = useRef<HTMLInputElement>(null);
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm({ resolver: zodResolver(updateProfileSchema), defaultValues: formValues(me) });

  const save = useMutation({
    mutationFn: (body: z.input<typeof updateProfileSchema>) => api<Me>('/users/me', { method: 'PATCH', body }),
    onSuccess: (user) => { setUser(user); invalidate(); },
    onError: toast.error,
  });

  const timezones = useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone');
    return me.timezone && !all.includes(me.timezone) ? [me.timezone, ...all] : all;
  }, [me.timezone]);

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so choosing the same file again still fires a change
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast.error('Choose an image file.');
    try {
      save.mutate({ avatarUrl: await toAvatarDataUrl(file) }, { onSuccess: () => toast.success('Photo updated') });
    } catch {
      toast.error('That image could not be read. Try a PNG or JPEG.');
    }
  };

  return (
    <>
      <SectionHeader title="Profile" description="How you appear to colleagues in the directory, chat and meetings." />

      <Card className="p-6">
        <div className="flex flex-wrap items-center gap-6">
          <Avatar user={me} size="xl" />
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <input ref={fileInput} type="file" accept="image/*" hidden onChange={onPhoto} />
              <Button variant="secondary" loading={save.isPending && save.variables?.avatarUrl != null} onClick={() => fileInput.current?.click()}><Camera className="size-4" />Change photo</Button>
              {me.avatarUrl && (
                <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ avatarUrl: null }, { onSuccess: () => toast.success('Photo removed') })}><Trash2 className="size-4" />Remove photo</Button>
              )}
            </div>
            <p className="text-caption font-normal text-muted">Any image works. It is cropped to a square and resized.</p>
          </div>
        </div>

        <form
          noValidate className="mt-8 grid gap-4 border-t border-hairline-soft pt-6 sm:grid-cols-2"
          onSubmit={handleSubmit((values) => save.mutate(values, { onSuccess: (user) => { reset(formValues(user)); toast.success('Profile saved'); } }))}
        >
          <Field label="Full name" error={errors.name?.message}>{(a) => <Input autoComplete="name" {...a} {...register('name')} />}</Field>
          <Field label="Job title" error={errors.title?.message}>{(a) => <Input autoComplete="organization-title" {...a} {...register('title')} />}</Field>
          <Field label="Phone" error={errors.phone?.message}>{(a) => <Input type="tel" autoComplete="tel" {...a} {...register('phone')} />}</Field>
          <Field label="Location" error={errors.location?.message}>{(a) => <Input placeholder="City or office" {...a} {...register('location')} />}</Field>
          <Field label="Timezone" error={errors.timezone?.message} className="sm:col-span-2">
            {(a) => (
              <Select {...a} {...register('timezone')}>
                <option value="">Not set</option>
                {timezones.map((tz) => <option key={tz} value={tz}>{tz.replaceAll('_', ' ')}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Bio" error={errors.bio?.message} hint="A few lines about what you do. Up to 1,000 characters." className="sm:col-span-2">{(a) => <Textarea {...a} {...register('bio')} />}</Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={!isDirty} loading={save.isPending && save.variables?.avatarUrl === undefined}>Save changes</Button>
            {isDirty && <Button variant="secondary" onClick={() => reset()}>Discard</Button>}
          </div>
        </form>
      </Card>

      <Card className="p-6">
        <h3 className="text-title-sm text-ink">Managed by your administrator</h3>
        <p className="text-body-sm mt-1 text-muted">Ask a workspace administrator to change any of these.</p>
        <dl className="mt-5 grid gap-5 sm:grid-cols-2">
          <ReadOnly label="Email">{me.email}</ReadOnly>
          <ReadOnly label="Department">{me.department?.name ?? 'None'}</ReadOnly>
          <ReadOnly label="Manager">{me.manager?.name ?? 'None'}</ReadOnly>
          <ReadOnly label="Roles"><span className="flex flex-wrap gap-1.5">{me.roles.map((r) => <Badge key={r.id}>{r.name}</Badge>)}</span></ReadOnly>
        </dl>
      </Card>
    </>
  );
}

function ReadOnly({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption font-normal text-muted">{label}</dt>
      <dd className="text-body-sm mt-1 break-words text-ink">{children}</dd>
    </div>
  );
}
