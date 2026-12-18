'use client';

import { Lock, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ButtonLink } from '@/components/ui/button';
import { EmptyState, PageHeader } from '@/components/ui/display';
import { Select } from '@/components/ui/form';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { AnnouncementsSection } from './announcements';
import { AuditSection } from './audit';
import { DepartmentsSection } from './departments';
import { EmployeesSection } from './employees';
import { GROUPS, SECTIONS, sectionHref, type SectionId } from './nav';
import { NotificationsSection } from './notifications';
import { OrganizationSection } from './organization';
import { OverviewSection, StorageSection } from './overview';
import { ProfileSection } from './profile';
import { RolesSection } from './roles';
import { SecuritySection } from './security';

const VIEWS: Record<SectionId, React.ComponentType> = {
  profile: ProfileSection, notifications: NotificationsSection, security: SecuritySection,
  overview: OverviewSection, employees: EmployeesSection, roles: RolesSection, departments: DepartmentsSection,
  organization: OrganizationSection, announcements: AnnouncementsSection, audit: AuditSection, storage: StorageSection,
};

export function Settings({ section }: { section: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const visible = SECTIONS.filter((s) => !s.perms || can(...s.perms));
  const current = SECTIONS.find((s) => s.id === section);
  const allowed = current !== undefined && visible.includes(current);
  const View = current && VIEWS[current.id];

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 p-6 md:p-8">
      <PageHeader title="Settings" description="Your account and, if you administer the workspace, your organization." />
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-10">
        <Select aria-label="Settings section" className="md:hidden" value={allowed ? current.id : ''} onChange={(e) => router.push(sectionHref(e.target.value as SectionId))}>
          {!allowed && <option value="" disabled>Choose a section</option>}
          {GROUPS.map((group) => {
            const items = visible.filter((s) => s.group === group);
            return items.length > 0 && <optgroup key={group} label={group}>{items.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>;
          })}
        </Select>

        <nav aria-label="Settings" className="hidden w-56 shrink-0 flex-col gap-6 md:sticky md:top-8 md:flex">
          {GROUPS.map((group) => {
            const items = visible.filter((s) => s.group === group);
            return items.length > 0 && (
              <div key={group}>
                <h2 className="text-caption px-3 pb-2 text-muted">{group}</h2>
                <ul className="flex flex-col gap-0.5">
                  {items.map((s) => {
                    const active = s.id === current?.id;
                    return (
                      <li key={s.id}>
                        <Link
                          href={sectionHref(s.id)} aria-current={active ? 'page' : undefined}
                          className={cn('text-nav flex h-9 items-center gap-2.5 rounded-md px-3 transition-colors', active ? 'bg-surface-card text-ink' : 'text-muted hover:bg-surface-soft hover:text-ink')}
                        >
                          <s.icon className="size-4 shrink-0" />
                          {s.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {!View ? (
            <EmptyState icon={<SearchX />} title="This settings page doesn't exist" description="The link may be out of date. Pick a section from the menu." action={<ButtonLink href="/settings" variant="secondary">Go to your profile</ButtonLink>} />
          ) : !allowed ? (
            <EmptyState icon={<Lock />} title="You don't have access to this section" description="It is limited to people with the right administrator permissions. Ask a workspace administrator if you need it." action={<ButtonLink href="/settings" variant="secondary">Go to your profile</ButtonLink>} />
          ) : <View />}
        </div>
      </div>
    </div>
  );
}
