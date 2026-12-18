'use client';

import { AlertCircle, Loader2 } from 'lucide-react';
import type { PresenceState, UserSummary } from '@companyos/shared';
import { errorMessage } from '@/lib/api';
import { usePresence } from '@/lib/socket';
import { cn, initials, pastelFor } from '@/lib/utils';
import { Button } from './button';

// ---- Avatar ({component.avatar-circle}) -------------------------------------

const avatarSizes = { xs: 'size-5 text-[9px]', sm: 'size-7 text-[11px]', md: 'size-9 text-caption', lg: 'size-14 text-title-sm', xl: 'size-24 text-display-sm' };
const presenceColor: Record<PresenceState, string> = { online: 'bg-success', away: 'bg-warning', offline: 'bg-surface-strong' };
export const presenceLabel: Record<PresenceState, string> = { online: 'Online', away: 'Away', offline: 'Offline' };

interface AvatarProps {
  user: Pick<UserSummary, 'id' | 'name' | 'avatarUrl'> & { presence?: PresenceState };
  size?: keyof typeof avatarSizes;
  /** Show the live presence dot. */
  presence?: boolean;
  className?: string;
}

/** Circular photo, or a pastel fill with initials (both treatments are part of the design system). */
export function Avatar({ user, size = 'md', presence, className }: AvatarProps) {
  const state = usePresence(presence ? user.id : undefined, user.presence);
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      {user.avatarUrl
        // eslint-disable-next-line @next/next/no-img-element -- small data URL, nothing for next/image to optimize
        ? <img src={user.avatarUrl} alt="" className={cn('rounded-full object-cover', avatarSizes[size])} />
        : <span aria-hidden className={cn('inline-flex items-center justify-center rounded-full font-medium text-ink', avatarSizes[size], pastelFor(user.id))}>{initials(user.name)}</span>}
      {presence && <span title={presenceLabel[state]} className={cn('absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-canvas', presenceColor[state])}><span className="sr-only">{presenceLabel[state]}</span></span>}
    </span>
  );
}

export function AvatarStack({ users, max = 4, size = 'sm' }: { users: AvatarProps['user'][]; max?: number; size?: AvatarProps['size'] }) {
  const shown = users.slice(0, max);
  return (
    <span className="flex items-center">
      {shown.map((u) => <Avatar key={u.id} user={u} size={size} className="-ml-1.5 rounded-full ring-2 ring-canvas first:ml-0" />)}
      {users.length > max && <span className="text-caption ml-1.5 text-muted">+{users.length - max}</span>}
    </span>
  );
}

/** Avatar with name and a secondary line: the standard way to show a person in lists. */
export function UserCell({ user, subtitle, presence }: { user: AvatarProps['user'] & { title?: string | null }; subtitle?: React.ReactNode; presence?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar user={user} presence={presence} />
      <span className="min-w-0">
        <span className="block truncate text-body-sm font-medium text-ink">{user.name}</span>
        {(subtitle ?? user.title) && <span className="block truncate text-caption font-normal text-muted">{subtitle ?? user.title}</span>}
      </span>
    </span>
  );
}

// ---- Badge ({component.badge-pill}) -----------------------------------------

type Tone = 'neutral' | 'success' | 'warning' | 'error' | 'accent' | 'dark';
const tones: Record<Tone, string> = {
  neutral: 'bg-surface-card text-ink',
  success: 'bg-surface-card text-ink before:bg-success',
  warning: 'bg-surface-card text-ink before:bg-warning',
  error: 'bg-surface-card text-ink before:bg-error',
  accent: 'bg-surface-card text-ink before:bg-accent',
  dark: 'bg-primary text-on-primary',
};
/** Pill label. Status tones add a small colored dot rather than tinting the whole pill, keeping the UI monochrome. */
export function Badge({ tone = 'neutral', className, children }: { tone?: Tone; className?: string; children: React.ReactNode }) {
  const dot = tone !== 'neutral' && tone !== 'dark';
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-pill px-3 py-1 text-caption', tones[tone], dot && "before:size-1.5 before:rounded-full before:content-['']", className)}>
      {children}
    </span>
  );
}

// ---- Cards ------------------------------------------------------------------

/**
 * `product` = white with a hairline (shows real data and controls: {component.product-mockup-card}).
 * `feature` = light gray, borderless (summaries and callouts: {component.feature-card}).
 */
export function Card({ variant = 'product', className, children, ...props }: React.HTMLAttributes<HTMLDivElement> & { variant?: 'product' | 'feature' }) {
  return (
    <div className={cn('rounded-lg', variant === 'product' ? 'border border-hairline bg-canvas' : 'bg-surface-card', className)} {...props}>
      {children}
    </div>
  );
}

export function CardHeader({ title, action, className }: { title: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex h-14 items-center justify-between gap-3 px-6', className)}>
      <h2 className="text-title-sm text-ink">{title}</h2>
      {action}
    </div>
  );
}

// ---- Page chrome ------------------------------------------------------------

/** Page title row. Titles use the display face, as every headline in the design system does. */
export function PageHeader({ title, description, actions, className }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        <h1 className="text-display-sm text-ink">{title}</h1>
        {description && <p className="text-body-sm mt-1 text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** {component.nav-pill-group}: the pill-in-pill segmented control used for every tab or view switch. */
export function PillTabs<T extends string>({ tabs, value, onChange, className, label }: { tabs: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; className?: string; label: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn('inline-flex flex-wrap gap-1 rounded-pill bg-surface-soft p-1.5', className)}>
      {tabs.map((t) => (
        <button
          key={t.value} type="button" role="tab" aria-selected={t.value === value} onClick={() => onChange(t.value)}
          className={cn('text-nav inline-flex items-center gap-1.5 rounded-pill px-3.5 py-1.5 transition-colors', t.value === value ? 'bg-canvas text-ink shadow-soft' : 'text-muted')}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="text-caption text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ---- States: loading, empty, error ------------------------------------------

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return <Loader2 role="status" aria-label={label} className={cn('size-5 animate-spin text-muted', className)} />;
}
export const LoadingBlock = ({ className }: { className?: string }) => <div className={cn('flex items-center justify-center py-16', className)}><Spinner /></div>;
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse rounded-md bg-surface-card', className)} />;
export function SkeletonRows({ rows = 5, className }: { rows?: number; className?: string }) {
  return <div className={cn('flex flex-col gap-3', className)} aria-busy aria-label="Loading">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;
}

export function EmptyState({ icon, title, description, action, className }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      {icon && <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-surface-card text-muted [&_svg]:size-5">{icon}</div>}
      <h3 className="text-title-sm text-ink">{title}</h3>
      {description && <p className="text-body-sm mt-1 max-w-sm text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  return (
    <EmptyState
      className={className} icon={<AlertCircle className="text-error" />} title="This could not be loaded" description={errorMessage(error)}
      action={onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>}
    />
  );
}

/** Standard wrapper for a query: shows loading, error (with retry) or empty states, otherwise the children. */
export function QueryBoundary<T>({ query, isEmpty, empty, loading, children }: {
  query: { data: T | undefined; isPending: boolean; error: unknown; refetch: () => unknown };
  isEmpty?: (data: T) => boolean;
  empty?: React.ReactNode;
  loading?: React.ReactNode;
  children: (data: T) => React.ReactNode;
}) {
  if (query.isPending) return <>{loading ?? <LoadingBlock />}</>;
  if (query.error || query.data === undefined) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (isEmpty?.(query.data)) return <>{empty}</>;
  return <>{children(query.data)}</>;
}
