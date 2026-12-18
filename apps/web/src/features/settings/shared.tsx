'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import type { Me, Role, StorageUsage } from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { ApiError, api, refreshSession } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatBytes } from '@/lib/utils';

/**
 * `api()` for the authenticated /auth/* endpoints (me, sessions, change-password). lib/api skips its
 * transparent token renewal for every /auth/ path, so an expired access token is renewed here instead.
 */
export async function authApi<T = void>(path: string, opts?: Parameters<typeof api>[1]): Promise<T> {
  try {
    return await api<T>(path, opts);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && (await refreshSession())) return api<T>(path, opts);
    throw err;
  }
}

/** Re-reads the signed-in user after a change that affects them (organization name, their role's permissions). */
export function useRefreshMe() {
  const { setUser } = useAuth();
  return () => authApi<Me>('/auth/me').then((me) => setUser(me)).catch(() => undefined);
}

export const useRoles = () => useQuery({ queryKey: ['admin', 'roles'], queryFn: () => api<Role[]>('/admin/roles') });

/** After a change to people, roles or departments: every admin list plus the directory views that show the same data. */
export function useInvalidatePeople() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ['admin', 'departments', 'directory', 'org-chart', 'profile']) void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

export function SectionHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-title-lg text-ink">{title}</h2>
        {description && <p className="text-body-sm mt-1 max-w-2xl text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Horizontal bar: `value` out of `max`. A non-zero value always shows at least a sliver. */
export function Meter({ value, max, label, className }: { value: number; max: number; label: string; className?: string }) {
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)} className={cn('h-2 overflow-hidden rounded-pill bg-surface-card', className)}>
      <div className="h-full rounded-pill bg-primary" style={{ width: `${value > 0 ? Math.max(percent, 1) : 0}%` }} />
    </div>
  );
}

export function StorageTotal({ usage }: { usage: StorageUsage }) {
  const percent = usage.quotaBytes > 0 ? (usage.usedBytes / usage.quotaBytes) * 100 : 0;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-title-md text-ink">{formatBytes(usage.usedBytes)} <span className="text-body-sm text-muted">of {formatBytes(usage.quotaBytes)} used</span></p>
        <p className="text-caption font-normal text-muted">{percent > 0 && percent < 0.1 ? 'Less than 0.1%' : `${percent.toFixed(1)}%`}</p>
      </div>
      <Meter value={usage.usedBytes} max={usage.quotaBytes} label="Storage used" className="mt-3" />
    </div>
  );
}

/** Shows a fresh invitation link so the admin can pass it on when email delivery is not set up. */
export function InviteLinkDialog({ invite, onClose }: { invite: { name: string; url: string } | null; onClose: () => void }) {
  const toast = useToast();
  const copy = () => navigator.clipboard.writeText(invite?.url ?? '').then(() => toast.success('Invitation link copied'), () => toast.error('Could not copy. Select the link and copy it manually.'));
  return (
    <Modal
      open={Boolean(invite)} onClose={onClose} title="Invitation link"
      description={`Email delivery may not be set up for your workspace, so you can send ${invite?.name ?? 'them'} this link yourself. It works once, expires in 7 days and replaces any earlier link.`}
      footer={<><Button variant="secondary" onClick={onClose}>Done</Button><Button onClick={copy}><Copy className="size-4" />Copy link</Button></>}
    >
      <Input readOnly aria-label="Invitation link" value={invite?.url ?? ''} onFocus={(e) => e.target.select()} className="text-code" />
    </Modal>
  );
}
