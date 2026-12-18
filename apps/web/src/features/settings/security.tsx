'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor, Smartphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { changePasswordSchema, type SessionInfo } from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, QueryBoundary, SkeletonRows } from '@/components/ui/display';
import { Field, Input } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime, timeAgo } from '@/lib/utils';
import { SectionHeader, authApi } from './shared';

const passwordSchema = changePasswordSchema.extend({ confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

// ponytail: substring sniffing, good enough to tell your own devices apart. Swap in a UA parser if exact versions ever matter.
function describeDevice(userAgent: string | null) {
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh|Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  const name = browser ? [browser, os].filter(Boolean).join(' on ') : os ?? (ua.split(/[\s/]/)[0] || 'Unknown device');
  return { name, mobile: os === 'iOS' || os === 'Android' };
}

export function SecuritySection() {
  return (
    <>
      <SectionHeader title="Security" description="Keep your account safe: change your password and review where you are signed in." />
      <ChangePassword />
      <Sessions />
    </>
  );
}

function ChangePassword() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  return (
    <Card className="p-6">
      <h3 className="text-title-sm text-ink">Change password</h3>
      <p className="text-body-sm mt-1 text-muted">Changing your password signs you out on every other device. This device stays signed in.</p>
      <form
        noValidate className="mt-5 flex max-w-md flex-col gap-4"
        onSubmit={handleSubmit(async ({ currentPassword, newPassword }) => {
          try {
            await authApi('/auth/change-password', { body: { currentPassword, newPassword } });
            reset();
            void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
            toast.success('Password changed. Your other devices were signed out.');
          } catch (err) {
            setError('root', { message: errorMessage(err) });
          }
        })}
      >
        <Field label="Current password" error={errors.currentPassword && 'Enter your current password'}>{(a) => <Input type="password" autoComplete="current-password" {...a} {...register('currentPassword')} />}</Field>
        <Field label="New password" error={errors.newPassword?.message} hint="At least 10 characters. A passphrase works well.">{(a) => <Input type="password" autoComplete="new-password" {...a} {...register('newPassword')} />}</Field>
        <Field label="Confirm new password" error={errors.confirm?.message}>{(a) => <Input type="password" autoComplete="new-password" {...a} {...register('confirm')} />}</Field>
        {errors.root?.message && <p role="alert" className="text-body-sm text-error">{errors.root.message}</p>}
        <div><Button type="submit" loading={isSubmitting}>Change password</Button></div>
      </form>
    </Card>
  );
}

function Sessions() {
  const { logout } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: ['auth', 'sessions'], queryFn: () => authApi<SessionInfo[]>('/auth/sessions') });
  const revoke = useMutation({
    mutationFn: (id: string) => authApi(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] }); toast.success('Device signed out'); },
    onError: toast.error,
  });

  const signOut = async (s: SessionInfo) => {
    const { name } = describeDevice(s.userAgent);
    const ok = await confirm(s.current
      ? { title: 'Sign out of this device?', message: 'You will need to sign in again to keep working.', confirmLabel: 'Sign out' }
      : { title: `Sign out ${name}?`, message: 'That device will have to sign in again. Do this if you no longer use it or do not recognise it.', confirmLabel: 'Sign out' });
    if (!ok) return;
    if (!s.current) return revoke.mutate(s.id);
    await logout();
    router.replace('/login');
  };

  return (
    <Card>
      <CardHeader title="Signed-in devices" />
      <QueryBoundary query={sessions} loading={<SkeletonRows rows={3} className="px-6 pb-6" />} isEmpty={(d) => d.length === 0} empty={<EmptyState icon={<Monitor />} title="No active sessions" className="py-8" />}>
        {(list) => (
          <ul className="pb-2">
            {list.map((s) => {
              const device = describeDevice(s.userAgent);
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline-soft px-6 py-3.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-card text-muted">{device.mobile ? <Smartphone className="size-[18px]" /> : <Monitor className="size-[18px]" />}</span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-ink">{device.name}{s.current && <Badge tone="success">This device</Badge>}</p>
                    <p className="text-caption font-normal text-muted">
                      {s.ip ? `IP ${s.ip}` : 'Unknown IP'} · Signed in {formatDateTime(s.createdAt)} · Last used {timeAgo(s.lastUsedAt)}
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" loading={revoke.isPending && revoke.variables === s.id} onClick={() => void signOut(s)}>Sign out</Button>
                </li>
              );
            })}
          </ul>
        )}
      </QueryBoundary>
    </Card>
  );
}
