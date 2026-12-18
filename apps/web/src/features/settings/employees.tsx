'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Ban, Pencil, RotateCcw, Send, Trash2, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import {
  adminUpdateUserSchema, inviteSchema,
  type AdminUser, type Department, type InviteInput, type InviteResult, type Role, type UserStatus, type UserSummary,
} from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { DataTable, Pagination, type Column } from '@/components/ui/data-table';
import { Badge, Card, EmptyState, PillTabs, QueryBoundary, SkeletonRows, UserCell } from '@/components/ui/display';
import { Checkbox, Field, Input, SearchInput, Select } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { UserPicker } from '@/components/ui/user-picker';
import { useDepartments } from '@/features/directory/directory';
import { api, apiPage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { useDebounced } from '@/lib/hooks';
import { timeAgo } from '@/lib/utils';
import { InviteLinkDialog, SectionHeader, useInvalidatePeople, useRefreshMe, useRoles } from './shared';

type StatusFilter = 'ALL' | UserStatus;
const STATUS: Record<UserStatus, { label: string; tone: 'success' | 'warning' | 'error' }> = {
  ACTIVE: { label: 'Active', tone: 'success' }, INVITED: { label: 'Invited', tone: 'warning' }, SUSPENDED: { label: 'Suspended', tone: 'error' },
};
const emptyToNull = (v: string | null) => v || null;

export function EmployeesSection() {
  const toast = useToast();
  const confirm = useConfirm();
  const invalidate = useInvalidatePeople();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [page, setPage] = useState(1);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [invite, setInvite] = useState<{ name: string; url: string } | null>(null);
  const q = useDebounced(text.trim());

  const users = useQuery({
    queryKey: ['admin', 'users', q, status, page],
    queryFn: () => apiPage<AdminUser>('/admin/users', { q, status: status === 'ALL' ? undefined : status, page, pageSize: 20 }),
    placeholderData: keepPreviousData,
  });

  const setAccountStatus = useMutation({
    mutationFn: ({ user, next }: { user: AdminUser; next: 'ACTIVE' | 'SUSPENDED' }) => api<AdminUser>(`/admin/users/${user.id}`, { method: 'PATCH', body: { status: next } }),
    onSuccess: (_data, { user, next }) => { invalidate(); toast.success(next === 'SUSPENDED' ? `${user.name} was suspended` : `${user.name} was reactivated`); },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (user: AdminUser) => api(`/admin/users/${user.id}`, { method: 'DELETE' }),
    onSuccess: (_data, user) => { invalidate(); toast.success(`${user.name} was removed`); },
    onError: toast.error,
  });
  const resend = useMutation({
    mutationFn: (user: AdminUser) => api<{ inviteUrl: string }>(`/admin/users/${user.id}/resend-invite`, { method: 'POST' }),
    onSuccess: ({ inviteUrl }, user) => setInvite({ name: user.name, url: inviteUrl }),
    onError: toast.error,
  });

  const toggleStatus = async (user: AdminUser) => {
    const suspend = user.status !== 'SUSPENDED';
    const ok = await confirm(suspend
      ? { title: `Suspend ${user.name}?`, message: 'They are signed out everywhere and cannot sign in until you reactivate them. Their content is kept.', confirmLabel: 'Suspend' }
      : { title: `Reactivate ${user.name}?`, message: 'They will be able to sign in again with their existing password.', confirmLabel: 'Reactivate', destructive: false });
    if (ok) setAccountStatus.mutate({ user, next: suspend ? 'SUSPENDED' : 'ACTIVE' });
  };
  const confirmRemove = async (user: AdminUser) => {
    if (await confirm({ title: `Remove ${user.name}?`, message: 'Their account is deleted and they lose access immediately. Messages, documents and tasks they created stay. This cannot be undone.', confirmLabel: 'Remove' })) remove.mutate(user);
  };

  const columns: Column<AdminUser>[] = [
    { key: 'person', header: 'Person', render: (u) => <UserCell user={u} subtitle={u.email} /> },
    { key: 'department', header: 'Department', className: 'hidden lg:table-cell', render: (u) => u.department?.name ?? <span className="text-muted-soft">None</span> },
    { key: 'roles', header: 'Roles', className: 'hidden sm:table-cell', render: (u) => u.roles.map((r) => r.name).join(', ') },
    { key: 'status', header: 'Status', render: (u) => <Badge tone={STATUS[u.status].tone}>{STATUS[u.status].label}</Badge> },
    { key: 'seen', header: 'Last seen', className: 'hidden whitespace-nowrap xl:table-cell', render: (u) => <span className="text-muted">{u.lastSeenAt ? timeAgo(u.lastSeenAt) : 'Never'}</span> },
    // Icon buttons rather than a menu: the table scrolls horizontally, which would clip a dropdown.
    { key: 'actions', header: 'Actions', className: 'text-right', render: (u) => (
      <span className="inline-flex items-center justify-end">
        <IconButton label={`Edit ${u.name}`} onClick={() => setEditing(u)}><Pencil /></IconButton>
        {u.status === 'INVITED'
          ? <IconButton label={`Resend invitation to ${u.name}`} disabled={resend.isPending} onClick={() => resend.mutate(u)}><Send /></IconButton>
          : <IconButton label={u.status === 'SUSPENDED' ? `Reactivate ${u.name}` : `Suspend ${u.name}`} onClick={() => void toggleStatus(u)}>{u.status === 'SUSPENDED' ? <RotateCcw /> : <Ban />}</IconButton>}
        <IconButton label={`Remove ${u.name}`} onClick={() => void confirmRemove(u)}><Trash2 className="text-error" /></IconButton>
      </span>
    ) },
  ];

  return (
    <>
      <SectionHeader
        title="Employees" description="Everyone with an account, including people who have not accepted their invitation yet."
        actions={<Button onClick={() => setInviting(true)}><UserPlus className="size-4" />Invite employee</Button>}
      />
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} placeholder="Search by name or email" aria-label="Search employees" className="min-w-60 flex-1" />
        <PillTabs
          label="Filter by status" value={status} onChange={(v) => { setStatus(v); setPage(1); }}
          tabs={[{ value: 'ALL', label: 'All' }, { value: 'ACTIVE', label: 'Active' }, { value: 'INVITED', label: 'Invited' }, { value: 'SUSPENDED', label: 'Suspended' }]}
        />
      </div>
      <Card>
        <QueryBoundary
          query={users} loading={<SkeletonRows rows={6} className="p-6" />} isEmpty={(d) => d.items.length === 0}
          empty={<EmptyState icon={<Users />} title="No one matches" description="Try a different search, or switch the status filter back to All." />}
        >
          {(d) => (
            <>
              <DataTable columns={columns} rows={d.items} rowKey={(u) => u.id} />
              <Pagination meta={d.meta} onPage={setPage} className="border-t border-hairline-soft" />
            </>
          )}
        </QueryBoundary>
      </Card>

      {inviting && <InviteDialog onClose={() => setInviting(false)} onInvited={(r) => { setInviting(false); setInvite({ name: r.user.name, url: r.inviteUrl }); }} />}
      {editing && <EditDialog key={editing.id} employee={editing} onClose={() => setEditing(null)} />}
      <InviteLinkDialog invite={invite} onClose={() => setInvite(null)} />
    </>
  );
}

/** Both dialogs need roles and departments before their form mounts, so selects get their default once the options exist. */
function WithRolesAndDepartments({ children }: { children: (roles: Role[], departments: Department[]) => React.ReactNode }) {
  const roles = useRoles();
  const departments = useDepartments();
  return <QueryBoundary query={roles}>{(r) => <QueryBoundary query={departments}>{(d) => children(r, d)}</QueryBoundary>}</QueryBoundary>;
}

function DepartmentOptions({ departments }: { departments: Department[] }) {
  return <><option value="">No department</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</>;
}

// ---- invite -----------------------------------------------------------------

function InviteDialog({ onClose, onInvited }: { onClose: () => void; onInvited: (result: InviteResult) => void }) {
  const toast = useToast();
  const invalidate = useInvalidatePeople();
  const send = useMutation({
    mutationFn: (body: InviteInput) => api<InviteResult>('/admin/invitations', { body }),
    onSuccess: (result) => { invalidate(); toast.success(`Invitation created for ${result.user.email}`); onInvited(result); },
    onError: toast.error,
  });
  return (
    <Modal
      open onClose={onClose} title="Invite employee" description="They get a link to set their password and join the workspace."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="invite-form" loading={send.isPending}>Send invitation</Button></>}
    >
      <WithRolesAndDepartments>{(roles, departments) => <InviteForm roles={roles} departments={departments} onSubmit={send.mutate} />}</WithRolesAndDepartments>
    </Modal>
  );
}

function InviteForm({ roles, departments, onSubmit }: { roles: Role[]; departments: Department[]; onSubmit: (body: InviteInput) => void }) {
  const [manager, setManager] = useState<UserSummary[]>([]);
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', name: '', title: '', departmentId: null, roleId: (roles.find((r) => r.name === 'Employee') ?? roles[0])?.id ?? '' },
  });
  return (
    <form id="invite-form" noValidate className="grid gap-4 sm:grid-cols-2" onSubmit={handleSubmit((values) => onSubmit({ ...values, managerId: manager[0]?.id ?? null }))}>
      <Field label="Work email" error={errors.email && 'Enter a valid email address'} className="sm:col-span-2">{(a) => <Input type="email" autoComplete="off" autoFocus {...a} {...register('email')} />}</Field>
      <Field label="Full name" error={errors.name?.message}>{(a) => <Input autoComplete="off" {...a} {...register('name')} />}</Field>
      <Field label="Job title" error={errors.title?.message}>{(a) => <Input {...a} {...register('title')} />}</Field>
      {/* Above the selects, so the picker's results have room to open inside the dialog. */}
      <Field label="Manager" className="sm:col-span-2">{(a) => <UserPicker {...a} multiple={false} value={manager} onChange={setManager} placeholder="Search for their manager…" />}</Field>
      <Field label="Role" error={errors.roleId && 'Choose a role'} hint="You can only grant roles within your own access.">
        {(a) => <Select {...a} {...register('roleId')}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}
      </Field>
      <Field label="Department">{(a) => <Select {...a} {...register('departmentId', { setValueAs: emptyToNull })}><DepartmentOptions departments={departments} /></Select>}</Field>
    </form>
  );
}

// ---- edit -------------------------------------------------------------------

type UpdateInput = z.input<typeof adminUpdateUserSchema>;

function EditDialog({ employee, onClose }: { employee: AdminUser; onClose: () => void }) {
  const me = useMe();
  const toast = useToast();
  const invalidate = useInvalidatePeople();
  const refreshMe = useRefreshMe();
  const save = useMutation({
    mutationFn: (body: UpdateInput) => api<AdminUser>(`/admin/users/${employee.id}`, { method: 'PATCH', body }),
    onSuccess: (updated) => {
      invalidate();
      if (updated.id === me.id) void refreshMe(); // your own roles, department or title just changed
      toast.success(`${updated.name} was updated`);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open onClose={onClose} title={`Edit ${employee.name}`} description={employee.email}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="employee-form" loading={save.isPending}>Save changes</Button></>}
    >
      <WithRolesAndDepartments>
        {(roles, departments) => <EditForm employee={employee} roles={roles} departments={departments} onSubmit={(body) => (Object.keys(body).length ? save.mutate(body) : onClose())} />}
      </WithRolesAndDepartments>
    </Modal>
  );
}

function EditForm({ employee, roles, departments, onSubmit }: { employee: AdminUser; roles: Role[]; departments: Department[]; onSubmit: (changes: UpdateInput) => void }) {
  // null = untouched. The current manager is looked up only for display, so one who can no longer be found is never cleared by accident.
  const [manager, setManager] = useState<UserSummary[] | null>(null);
  const currentManager = useQuery({
    queryKey: ['users', 'lookup', 'ids', employee.managerId],
    queryFn: () => api<UserSummary[]>('/users/lookup', { query: { ids: employee.managerId } }),
    enabled: Boolean(employee.managerId),
  });
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(adminUpdateUserSchema),
    defaultValues: { roleIds: employee.roles.map((r) => r.id), departmentId: employee.departmentId, title: employee.title ?? '' },
  });

  const managerHint = !employee.managerId || manager ? undefined
    : currentManager.isPending ? 'Loading their current manager…'
    : currentManager.data?.length === 0 ? 'Their current manager is not an active account. Choose a replacement, or leave this empty to keep it as it is.'
    : undefined;

  // Only what changed is sent, so the API's access checks apply to the change actually being made.
  const submit = handleSubmit((values) => {
    const changes: UpdateInput = {};
    const roleIds = values.roleIds ?? [];
    if ([...roleIds].sort().join() !== employee.roles.map((r) => r.id).sort().join()) changes.roleIds = roleIds;
    if ((values.departmentId ?? null) !== employee.departmentId) changes.departmentId = values.departmentId ?? null;
    if ((values.title ?? null) !== employee.title) changes.title = values.title;
    if (manager && (manager[0]?.id ?? null) !== employee.managerId) changes.managerId = manager[0]?.id ?? null;
    onSubmit(changes);
  });

  return (
    <form id="employee-form" noValidate className="flex flex-col gap-5" onSubmit={submit}>
      <fieldset>
        <legend className="text-caption text-ink">Roles</legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
          {roles.map((r) => <Checkbox key={r.id} label={r.name} value={r.id} aria-describedby={errors.roleIds ? 'employee-roles-error' : undefined} {...register('roleIds')} />)}
        </div>
        {errors.roleIds
          ? <p id="employee-roles-error" role="alert" className="text-caption mt-2 font-normal text-error">Choose at least one role.</p>
          : <p className="text-caption mt-2 font-normal text-muted">You can only assign roles within your own access.</p>}
      </fieldset>
      <Field label="Manager" hint={managerHint}>
        {(a) => <UserPicker {...a} multiple={false} excludeIds={[employee.id]} value={manager ?? currentManager.data ?? []} onChange={setManager} placeholder="Search for their manager…" />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Department">{(a) => <Select {...a} {...register('departmentId', { setValueAs: emptyToNull })}><DepartmentOptions departments={departments} /></Select>}</Field>
        <Field label="Job title" error={errors.title?.message}>{(a) => <Input {...a} {...register('title')} />}</Field>
      </div>
    </form>
  );
}
