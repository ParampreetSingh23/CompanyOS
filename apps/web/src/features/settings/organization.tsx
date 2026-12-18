'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { orgSettingsSchema, type OrgSettings } from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { Card, QueryBoundary } from '@/components/ui/display';
import { Field, Input, Switch } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { SectionHeader, useRefreshMe } from './shared';

/** GET /organizations/current (the shared package has no DTO for it). */
interface Organization { id: string; name: string; slug: string; logoUrl: string | null; settings: OrgSettings; storageQuotaBytes: number; createdAt: string }

const TOGGLES = [
  { name: 'settings.requireWaitingRoom', label: 'Require a waiting room for all meetings', description: 'Every new meeting starts with a waiting room, where the host admits each person.' },
  { name: 'settings.allowGuestInvites', label: 'Allow guest invitations', description: 'Administrators can invite people outside the company with the limited Guest role.' },
  { name: 'settings.documentShareLinks', label: 'Allow document sharing links', description: 'People can create a link to a document and pass it on. Turning this off stops new links being created.' },
] as const;

export function OrganizationSection() {
  const organization = useQuery({ queryKey: ['organization'], queryFn: () => api<Organization>('/organizations/current') });
  return (
    <>
      <SectionHeader title="Organization" description="Your company's name and the security rules that apply to everyone." />
      <QueryBoundary query={organization}>{(org) => <OrganizationForm org={org} />}</QueryBoundary>
    </>
  );
}

function OrganizationForm({ org }: { org: Organization }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const refreshMe = useRefreshMe();
  const { register, control, handleSubmit, reset, formState: { errors, isDirty } } = useForm({ resolver: zodResolver(orgSettingsSchema), defaultValues: { name: org.name, settings: org.settings } });
  const save = useMutation({
    mutationFn: (body: z.input<typeof orgSettingsSchema>) => api<Organization>('/organizations/current', { method: 'PATCH', body }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['organization'], updated);
      reset({ name: updated.name, settings: updated.settings });
      void refreshMe(); // the top bar shows the organization name from the signed-in user
      toast.success('Organization settings saved');
    },
    onError: toast.error,
  });

  return (
    <>
      <Card className="p-6">
        <form noValidate className="flex flex-col gap-6" onSubmit={handleSubmit((values) => save.mutate(values))}>
          <Field label="Organization name" error={errors.name?.message} className="max-w-md">{(a) => <Input autoComplete="organization" {...a} {...register('name')} />}</Field>

          <div className="border-t border-hairline-soft pt-6">
            <h3 className="text-title-sm text-ink">Security</h3>
            <Field
              label="Session length (days)" className="mt-4 max-w-md"
              error={errors.settings?.sessionDays && 'Enter a whole number of days from 1 to 90'}
              hint="How long someone stays signed in on a device. Applies from their next sign-in."
            >
              {(a) => <Input type="number" inputMode="numeric" min={1} max={90} step={1} {...a} {...register('settings.sessionDays', { valueAsNumber: true })} />}
            </Field>
            <div className="mt-3 divide-y divide-hairline-soft">
              {TOGGLES.map((t) => (
                <Controller key={t.name} control={control} name={t.name} render={({ field }) => <Switch label={t.label} description={t.description} checked={Boolean(field.value)} onChange={field.onChange} />} />
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <Button type="submit" disabled={!isDirty} loading={save.isPending}>Save changes</Button>
            {isDirty && <Button variant="secondary" onClick={() => reset()}>Discard</Button>}
          </div>
        </form>
      </Card>

      <Card className="p-6">
        <h3 className="text-title-sm text-ink">About this workspace</h3>
        <dl className="mt-4 grid gap-5 sm:grid-cols-2">
          <div><dt className="text-caption font-normal text-muted">Workspace identifier (slug)</dt><dd className="text-code mt-1 text-ink">{org.slug}</dd></div>
          <div><dt className="text-caption font-normal text-muted">Created</dt><dd className="text-body-sm mt-1 text-ink">{format(new Date(org.createdAt), 'PPP')}</dd></div>
        </dl>
      </Card>
    </>
  );
}
