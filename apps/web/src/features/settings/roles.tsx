'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { PERMISSIONS, PERMISSION_KEYS, roleSchema, type Role } from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, QueryBoundary } from '@/components/ui/display';
import { Checkbox, Field, Input } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { useQueryParams } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { SectionHeader, useInvalidatePeople, useRefreshMe, useRoles } from './shared';

const MODULE_LABELS: Record<string, string> = {
  chat: 'Chat', meetings: 'Meetings', documents: 'Documents', projects: 'Projects', calendar: 'Calendar',
  directory: 'Directory', ai: 'AI assistant', announcements: 'Announcements', admin: 'Administration',
};
const modules = [...new Set(PERMISSION_KEYS.map((k) => k.split('.')[0]!))]
  .map((prefix) => ({ prefix, label: MODULE_LABELS[prefix] ?? prefix, keys: PERMISSION_KEYS.filter((k) => k.startsWith(`${prefix}.`)) }));

type RoleInput = z.input<typeof roleSchema>;
// Kept in catalogue order, which is also the order the checkboxes report in, so "unchanged" compares equal.
const formValues = (role: Role | null): RoleInput => ({ name: role?.name ?? '', description: role?.description ?? '', permissions: PERMISSION_KEYS.filter((k) => role?.permissions.includes(k)) });

export function RolesSection() {
  const { can } = useAuth();
  const canEdit = can('admin.roles');
  const params = useQueryParams();
  const roles = useRoles();
  const selectedId = params.get('role');
  const select = (id: string | null) => params.set({ role: id }, { replace: true });

  return (
    <>
      <SectionHeader
        title="Roles & access" description="A role is a named set of permissions. People can hold more than one role and get the combined access."
        actions={canEdit && <Button onClick={() => select('new')}><Plus className="size-4" />Create role</Button>}
      />
      {!canEdit && <p className="text-body-sm rounded-lg bg-surface-card px-4 py-3 text-body">Roles are read-only for you. Changing them needs the “Manage roles and access control” permission.</p>}
      <QueryBoundary query={roles} isEmpty={(d) => d.length === 0} empty={<EmptyState icon={<ShieldCheck />} title="No roles yet" />}>
        {(list) => {
          const creating = canEdit && selectedId === 'new';
          const selected = creating ? null : list.find((r) => r.id === selectedId) ?? list[0]!;
          return (
            <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
              <Card className="p-1.5">
                <ul aria-label="Roles" className="flex flex-col gap-0.5">
                  {list.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button" onClick={() => select(r.id)} aria-current={r.id === selected?.id ? 'true' : undefined}
                        className={cn('flex w-full flex-col gap-0.5 rounded-md px-3 py-2.5 text-left', r.id === selected?.id ? 'bg-surface-card' : 'hover:bg-surface-soft')}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-body-sm font-medium text-ink">{r.name}</span>
                          <span className="text-caption shrink-0 font-normal text-muted">{r.userCount} {r.userCount === 1 ? 'person' : 'people'}</span>
                        </span>
                        {r.description && <span className="line-clamp-2 text-caption font-normal text-muted">{r.description}</span>}
                        {r.isSystem && <span className="text-caption font-normal text-muted-soft">Built-in</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
              <RoleEditor key={selected?.id ?? 'new'} role={selected} canEdit={canEdit} onSelect={select} />
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}

function RoleEditor({ role, canEdit, onSelect }: { role: Role | null; canEdit: boolean; onSelect: (id: string | null) => void }) {
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const invalidate = useInvalidatePeople();
  const refreshMe = useRefreshMe();
  const superAdmin = role?.name === 'Super Admin';
  const locked = !canEdit || superAdmin;
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm({ resolver: zodResolver(roleSchema), defaultValues: formValues(role) });

  const save = useMutation({
    // Built-in roles keep their name, so it is left out of the request.
    mutationFn: ({ name, ...rest }: RoleInput) => (role
      ? api<Role>(`/admin/roles/${role.id}`, { method: 'PATCH', body: role.isSystem ? rest : { name, ...rest } })
      : api<Role>('/admin/roles', { body: { name, ...rest } })),
    onSuccess: (saved) => {
      toast.success(role ? `${saved.name} was updated` : `${saved.name} was created`);
      // A new role is listed at once, so it is what the selection lands on while the list refetches.
      if (!role) queryClient.setQueryData<Role[]>(['admin', 'roles'], (list) => list && [...list, saved]);
      invalidate();
      if (!role) return onSelect(saved.id);
      reset(formValues(saved));
      // Editing a role you hold changes what you can do, straight away.
      if (me.roles.some((r) => r.id === saved.id)) void refreshMe();
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (r: Role) => api(`/admin/roles/${r.id}`, { method: 'DELETE' }),
    onSuccess: (_data, r) => { invalidate(); toast.success(`${r.name} was deleted`); onSelect(null); },
    onError: toast.error,
  });
  const confirmRemove = async (r: Role) => {
    if (await confirm({ title: `Delete the ${r.name} role?`, message: 'This cannot be undone. Nobody holds this role, so no one loses access.', confirmLabel: 'Delete role' })) remove.mutate(r);
  };

  return (
    <Card className="p-6">
      <form noValidate className="flex flex-col gap-6" onSubmit={handleSubmit((values) => save.mutate(values))}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-title-md text-ink">{role?.name ?? 'New role'}</h3>
          {role?.isSystem && <Badge>Built-in</Badge>}
          {role && <Badge>{role.userCount} {role.userCount === 1 ? 'person' : 'people'}</Badge>}
        </div>
        {superAdmin && <p className="text-body-sm rounded-lg bg-surface-card px-4 py-3 text-body">Super Admin always has every permission and cannot be changed.</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={errors.name?.message} hint={role?.isSystem ? 'Built-in roles cannot be renamed.' : undefined}>
            {/* readOnly, not disabled: a disabled field would drop out of the submitted values. */}
            {(a) => <Input readOnly={locked || role?.isSystem} className="read-only:text-muted" autoFocus={!role} {...a} {...register('name')} />}
          </Field>
          <Field label="Description" error={errors.description?.message}>{(a) => <Input readOnly={locked} className="read-only:text-muted" {...a} {...register('description')} />}</Field>
        </div>

        <div className="flex flex-col gap-6">
          {modules.map((m) => (
            // The rule sits on a wrapper: a border on the fieldset itself would be broken by its legend.
            <div key={m.prefix} className="border-t border-hairline-soft pt-5"><fieldset>
              <legend className="text-title-sm text-ink">{m.label}</legend>
              <div className="mt-3 flex flex-col gap-3">
                {m.keys.map((key) => (
                  <Checkbox
                    key={key} value={key} disabled={locked} {...register('permissions')}
                    label={<span>{PERMISSIONS[key]} <code className="text-caption ml-1 font-normal text-muted-soft">{key}</code></span>}
                  />
                ))}
              </div>
            </fieldset></div>
          ))}
        </div>

        {!locked && (
          <div className="flex flex-wrap items-center gap-2 border-t border-hairline-soft pt-5">
            <Button type="submit" disabled={!isDirty} loading={save.isPending}>{role ? 'Save changes' : 'Create role'}</Button>
            {role ? isDirty && <Button variant="secondary" onClick={() => reset()}>Discard</Button> : <Button variant="secondary" onClick={() => onSelect(null)}>Cancel</Button>}
            {role && !role.isSystem && (
              <span className="ml-auto flex flex-wrap items-center gap-3">
                {role.userCount > 0 && <span className="text-caption font-normal text-muted">Reassign the people holding this role before deleting it.</span>}
                <Button variant="danger" disabled={role.userCount > 0} loading={remove.isPending} onClick={() => void confirmRemove(role)}><Trash2 className="size-4" />Delete role</Button>
              </span>
            )}
          </div>
        )}
      </form>
    </Card>
  );
}
