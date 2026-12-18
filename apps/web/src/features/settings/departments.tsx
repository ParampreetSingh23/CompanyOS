'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Network, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { departmentSchema, type Department, type UserSummary } from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { Card, EmptyState, QueryBoundary, SkeletonRows, UserCell } from '@/components/ui/display';
import { Field, Input, Textarea } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { UserPicker } from '@/components/ui/user-picker';
import { useDepartments } from '@/features/directory/directory';
import { api } from '@/lib/api';
import { SectionHeader, useInvalidatePeople } from './shared';

export function DepartmentsSection() {
  const toast = useToast();
  const confirm = useConfirm();
  const invalidate = useInvalidatePeople();
  const departments = useDepartments();
  const [editing, setEditing] = useState<Department | 'new' | null>(null);

  const remove = useMutation({
    mutationFn: (d: Department) => api(`/departments/${d.id}`, { method: 'DELETE' }),
    onSuccess: (_data, d) => { invalidate(); toast.success(`${d.name} was deleted`); },
    onError: toast.error,
  });
  const confirmRemove = async (d: Department) => {
    if (await confirm({ title: `Delete ${d.name}?`, message: 'Its chat channel is removed with it. A department that still has people or documents cannot be deleted.', confirmLabel: 'Delete department' })) remove.mutate(d);
  };

  const columns: Column<Department>[] = [
    { key: 'name', header: 'Department', render: (d) => <span className="font-medium">{d.name}</span> },
    { key: 'description', header: 'Description', className: 'hidden lg:table-cell', render: (d) => <span className="line-clamp-2 text-muted">{d.description ?? '—'}</span> },
    { key: 'head', header: 'Head', render: (d) => (d.head ? <UserCell user={d.head} /> : <span className="text-muted-soft">Not set</span>) },
    { key: 'members', header: 'Members', className: 'text-right', render: (d) => d.memberCount },
    { key: 'actions', header: 'Actions', className: 'text-right', render: (d) => (
      <span className="inline-flex items-center justify-end">
        <IconButton label={`Edit ${d.name}`} onClick={() => setEditing(d)}><Pencil /></IconButton>
        <IconButton label={`Delete ${d.name}`} onClick={() => void confirmRemove(d)}><Trash2 className="text-error" /></IconButton>
      </span>
    ) },
  ];

  return (
    <>
      <SectionHeader
        title="Departments" description="Each department automatically gets its own chat channel and document library. People are placed in a department from Employees."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" />New department</Button>}
      />
      <Card>
        <QueryBoundary
          query={departments} loading={<SkeletonRows rows={5} className="p-6" />} isEmpty={(d) => d.length === 0}
          empty={<EmptyState icon={<Network />} title="No departments yet" description="Create one to give a team its own channel and document library." action={<Button variant="secondary" onClick={() => setEditing('new')}>New department</Button>} />}
        >
          {(list) => <DataTable columns={columns} rows={list} rowKey={(d) => d.id} />}
        </QueryBoundary>
      </Card>
      {editing && <DepartmentDialog key={editing === 'new' ? 'new' : editing.id} department={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function DepartmentDialog({ department, onClose }: { department: Department | null; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidatePeople();
  const [head, setHead] = useState<UserSummary[]>(department?.head ? [department.head] : []);
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(departmentSchema), defaultValues: { name: department?.name ?? '', description: department?.description ?? '' },
  });
  const save = useMutation({
    mutationFn: (body: z.input<typeof departmentSchema>) => (department
      ? api<Department>(`/departments/${department.id}`, { method: 'PATCH', body })
      : api<Department>('/departments', { body })),
    onSuccess: (saved) => { invalidate(); toast.success(department ? `${saved.name} was updated` : `${saved.name} was created, with its channel and library`); onClose(); },
    onError: toast.error,
  });
  return (
    <Modal
      open onClose={onClose} title={department ? `Edit ${department.name}` : 'New department'}
      description={department ? undefined : 'A chat channel and a document library are created for it automatically.'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="department-form" loading={save.isPending}>{department ? 'Save changes' : 'Create department'}</Button></>}
    >
      <form id="department-form" noValidate className="flex flex-col gap-4" onSubmit={handleSubmit((values) => save.mutate({ ...values, headId: head[0]?.id ?? null }))}>
        <Field label="Name" error={errors.name?.message}>{(a) => <Input autoFocus {...a} {...register('name')} />}</Field>
        {/* Above the description, so the picker's results have room to open inside the dialog. */}
        <Field label="Department head" hint="Optional.">{(a) => <UserPicker {...a} multiple={false} value={head} onChange={setHead} placeholder="Search for a person…" />}</Field>
        <Field label="Description" error={errors.description?.message}>{(a) => <Textarea rows={3} {...a} {...register('description')} />}</Field>
      </form>
    </Modal>
  );
}
