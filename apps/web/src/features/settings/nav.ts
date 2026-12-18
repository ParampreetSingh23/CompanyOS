import { Bell, Building2, HardDrive, KeyRound, LayoutDashboard, Megaphone, Network, ScrollText, ShieldCheck, User, Users } from 'lucide-react';
import type { PermissionKey } from '@companyos/shared';

export type SectionId =
  | 'profile' | 'notifications' | 'security'
  | 'overview' | 'employees' | 'roles' | 'departments' | 'organization' | 'announcements' | 'audit' | 'storage';

export interface SectionMeta {
  id: SectionId;
  label: string;
  description: string;
  group: (typeof GROUPS)[number];
  icon: React.ComponentType<{ className?: string }>;
  /** Holding any one of these shows the section. The API enforces the real rule. */
  perms?: PermissionKey[];
}

export const GROUPS = ['Your account', 'Administration'] as const;
const ANY_ADMIN: PermissionKey[] = ['admin.users', 'admin.roles', 'admin.org', 'admin.audit'];

export const SECTIONS: SectionMeta[] = [
  { id: 'profile', label: 'Profile', description: 'Your photo, contact details and bio.', group: 'Your account', icon: User },
  { id: 'notifications', label: 'Notifications', description: 'What you are notified about, and everything you have received.', group: 'Your account', icon: Bell },
  { id: 'security', label: 'Security', description: 'Your password and signed-in devices.', group: 'Your account', icon: KeyRound },
  { id: 'overview', label: 'Overview', description: 'Organization totals at a glance.', group: 'Administration', icon: LayoutDashboard, perms: ANY_ADMIN },
  { id: 'employees', label: 'Employees', description: 'Invite people and manage their roles, department and status.', group: 'Administration', icon: Users, perms: ['admin.users'] },
  { id: 'roles', label: 'Roles & access', description: 'What each role is allowed to do.', group: 'Administration', icon: ShieldCheck, perms: ['admin.users', 'admin.roles'] },
  { id: 'departments', label: 'Departments', description: 'Teams, their heads and members.', group: 'Administration', icon: Network, perms: ['admin.users'] },
  { id: 'organization', label: 'Organization', description: 'Company name and security settings.', group: 'Administration', icon: Building2, perms: ['admin.org'] },
  { id: 'announcements', label: 'Announcements', description: 'Publish and pin company-wide news.', group: 'Administration', icon: Megaphone, perms: ['announcements.manage'] },
  { id: 'audit', label: 'Audit log', description: 'Who did what, and when.', group: 'Administration', icon: ScrollText, perms: ['admin.audit'] },
  { id: 'storage', label: 'Storage', description: 'Document storage used by each library.', group: 'Administration', icon: HardDrive, perms: ANY_ADMIN },
];

export const sectionHref = (id: SectionId) => (id === 'profile' ? '/settings' : `/settings/${id}`);
