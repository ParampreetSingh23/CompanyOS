'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen, CalendarDays, CalendarPlus, Check, ChevronsUpDown, CircleHelp, FolderOpen, FolderKanban, House, Keyboard, LogOut, Menu,
  MessageSquare, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sparkles, SquareCheckBig, Upload, User, Users, Video,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { PermissionKey } from '@companyos/shared';
import { API_URL, api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { usePresence, useSocket, useSocketEvent } from '@/lib/socket';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '../ui/button';
import { Avatar, LoadingBlock, presenceLabel } from '../ui/display';
import { Dropdown, MenuItem, MenuLabel, MenuSeparator, Modal } from '../ui/overlay';
import { Logo } from './logo';
import { NotificationsMenu } from './notifications-menu';
import { SearchPalette } from './search-palette';

interface NavItem { href: string; label: string; icon: React.ComponentType<{ className?: string }>; perm?: PermissionKey; badge?: 'chat' }
const NAV: NavItem[] = [
  { href: '/', label: 'Home', icon: House },
  { href: '/chat', label: 'Chat', icon: MessageSquare, perm: 'chat.use', badge: 'chat' },
  { href: '/meetings', label: 'Meetings', icon: Video, perm: 'meetings.use' },
  { href: '/documents', label: 'Documents', icon: FolderOpen },
  { href: '/projects', label: 'Projects', icon: FolderKanban },
  { href: '/calendar', label: 'Calendar', icon: CalendarDays, perm: 'calendar.use' },
  { href: '/directory', label: 'Company Directory', icon: Users, perm: 'directory.read' },
  { href: '/assistant', label: 'AI Assistant', icon: Sparkles, perm: 'ai.use' },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const QUICK_CREATE: { href: string; label: string; icon: React.ComponentType; perm?: PermissionKey }[] = [
  { href: '/chat?new=message', label: 'New message', icon: MessageSquarePlus, perm: 'chat.use' },
  { href: '/meetings?new=instant', label: 'Start a meeting', icon: Video, perm: 'meetings.host' },
  { href: '/calendar?new=event', label: 'New event', icon: CalendarPlus, perm: 'calendar.use' },
  { href: '/projects?new=task', label: 'New task', icon: SquareCheckBig, perm: 'projects.write' },
  { href: '/projects?new=project', label: 'New project', icon: FolderKanban, perm: 'projects.write' },
  { href: '/documents?new=upload', label: 'Upload document', icon: Upload, perm: 'documents.write' },
];

const SHORTCUTS: [keys: string, what: string][] = [
  ['⌘ K  /  Ctrl K', 'Search everything'],
  ['Esc', 'Close a dialog or menu'],
  ['Enter', 'Send a message'],
  ['Shift Enter', 'New line in a message'],
  ['↑ ↓', 'Move through search results and pickers'],
];

const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

/** The authenticated frame shared by every module: collapsible sidebar, top bar, and the page. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  // The proxy already redirects visitors without a session; this covers a session that ends while the app is open.
  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, router, pathname]);

  if (status !== 'authenticated') return <div className="flex h-full items-center justify-center"><LoadingBlock /></div>;
  return <Shell>{children}</Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const { can } = useAuth();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => setCollapsed(localStorage.getItem('sidebar') === 'collapsed'), []);
  useEffect(() => setDrawer(false), [pathname]);
  const toggleCollapsed = () => setCollapsed((c) => { localStorage.setItem('sidebar', c ? 'open' : 'collapsed'); return !c; });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const chatEnabled = can('chat.use');
  const unread = useQuery({ queryKey: ['chat', 'unread'], queryFn: () => api<{ total: number }>('/chat/unread'), enabled: chatEnabled });
  useSocketEvent('message:new', (m) => { if (m.author.id !== me.id) void queryClient.invalidateQueries({ queryKey: ['chat', 'unread'] }); });

  const items = NAV.filter((n) => !n.perm || can(n.perm));
  const nav = (compact: boolean) => (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        const count = item.badge === 'chat' ? unread.data?.total ?? 0 : 0;
        return (
          <Link
            key={item.href} href={item.href} aria-current={active ? 'page' : undefined} title={compact ? item.label : undefined}
            // Active state is the design system's category-tab-active: a white pill with a soft shadow on the soft surface.
            className={cn('text-nav relative flex h-10 items-center gap-3 rounded-md px-3 transition-colors', active ? 'bg-canvas text-ink shadow-soft' : 'text-muted hover:text-ink', compact && 'justify-center px-0')}
          >
            <item.icon className="size-[18px] shrink-0" />
            {!compact && <span className="flex-1 truncate">{item.label}</span>}
            {count > 0 && (compact
              ? <span className="absolute right-2 top-2 size-2 rounded-full bg-primary"><span className="sr-only">{count} unread</span></span>
              : <span className="text-caption rounded-pill bg-primary px-2 py-0.5 leading-none text-on-primary">{count > 99 ? '99+' : count}<span className="sr-only"> unread</span></span>)}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex h-full bg-canvas">
      {/* Desktop sidebar */}
      <aside className={cn('hidden shrink-0 flex-col border-r border-hairline bg-surface-soft transition-[width] duration-200 md:flex', collapsed ? 'w-16' : 'w-64')}>
        <div className={cn('flex h-16 shrink-0 items-center', collapsed ? 'justify-center' : 'justify-between pl-5 pr-3')}>
          {!collapsed && <Link href="/" aria-label="Rabbitt AI home"><Logo /></Link>}
          <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggleCollapsed} className="text-muted">{collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}</IconButton>
        </div>
        {nav(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button aria-label="Close menu" className="absolute inset-0 bg-ink/40" onClick={() => setDrawer(false)} />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col border-r border-hairline bg-surface-soft">
            <div className="flex h-16 shrink-0 items-center px-5"><Logo /></div>
            {nav(false)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-hairline-soft bg-canvas px-4 md:px-6">
          <IconButton label="Open menu" onClick={() => setDrawer(true)} className="md:hidden"><Menu /></IconButton>
          <OrgSwitcher />
          <div className="flex flex-1 justify-center px-2">
            <button
              type="button" onClick={() => setSearchOpen(true)} aria-label="Search"
              className="flex h-10 w-full max-w-md items-center gap-2.5 rounded-md border border-hairline bg-canvas px-3.5 text-body-sm text-muted-soft"
            >
              <Search className="size-4 shrink-0 text-muted" />
              <span className="flex-1 truncate text-left">Search documents, messages, people…</span>
              <kbd className="text-caption hidden rounded-sm bg-surface-card px-1.5 py-0.5 font-sans text-muted sm:block">⌘K</kbd>
            </button>
          </div>
          <QuickCreate />
          <Dropdown width="w-60" trigger={(p) => <IconButton label="Help" {...p}><CircleHelp /></IconButton>}>
            <MenuItem icon={<Keyboard />} onClick={() => setShortcutsOpen(true)}>Keyboard shortcuts</MenuItem>
            <MenuItem icon={<BookOpen />} onClick={() => window.open(`${API_URL}/api/v1/docs`, '_blank', 'noopener')}>API documentation</MenuItem>
          </Dropdown>
          <NotificationsMenu />
          <UserMenu />
        </header>
        <main className="scroll-quiet min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>

      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Modal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} title="Keyboard shortcuts" size="sm">
        <dl className="flex flex-col gap-3">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="flex items-center justify-between gap-4">
              <dt className="text-body-sm text-body">{what}</dt>
              <dd><kbd className="text-caption rounded-sm bg-surface-card px-2 py-1 font-sans text-ink">{keys}</kbd></dd>
            </div>
          ))}
        </dl>
      </Modal>
    </div>
  );
}

/** Future-ready: accounts belong to one organization today, and the menu is where more will appear. */
function OrgSwitcher() {
  const { organization } = useMe();
  return (
    <Dropdown align="left" width="w-64" trigger={(p) => (
      <button type="button" {...p} className="text-nav flex h-10 min-w-0 max-w-48 items-center gap-2 rounded-md px-2 text-ink active:bg-surface-card">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-sm bg-primary text-[11px] font-semibold text-on-primary">{organization.name[0]?.toUpperCase()}</span>
        <span className="hidden truncate sm:block">{organization.name}</span>
        <ChevronsUpDown className="hidden size-3.5 shrink-0 text-muted sm:block" />
      </button>
    )}>
      <MenuLabel>Organizations</MenuLabel>
      <MenuItem icon={<Check />}>{organization.name}</MenuItem>
      <MenuSeparator />
      <p className="text-caption px-2.5 py-1.5 font-normal text-muted">Your account belongs to one organization.</p>
    </Dropdown>
  );
}

function QuickCreate() {
  const { can } = useAuth();
  const router = useRouter();
  const items = QUICK_CREATE.filter((i) => !i.perm || can(i.perm));
  if (!items.length) return null;
  return (
    <Dropdown trigger={(p) => <Button size="sm" {...p} className="px-2.5 sm:px-3"><Plus className="size-4" /><span className="hidden sm:inline">Create</span></Button>}>
      {items.map((i) => <MenuItem key={i.href} icon={<i.icon />} onClick={() => router.push(i.href)}>{i.label}</MenuItem>)}
    </Dropdown>
  );
}

function UserMenu() {
  const me = useMe();
  const { logout } = useAuth();
  const router = useRouter();
  const socket = useSocket();
  const state = usePresence(me.id, 'online');
  return (
    <Dropdown width="w-64" trigger={(p) => (
      <button type="button" {...p} aria-label="Account menu" className="ml-1 rounded-full"><Avatar user={me} presence /></button>
    )}>
      <div className="px-2.5 pb-2 pt-1.5">
        <p className="text-body-sm truncate font-medium text-ink">{me.name}</p>
        <p className="text-caption truncate font-normal text-muted">{me.email}</p>
      </div>
      <MenuSeparator />
      <MenuItem icon={<User />} onClick={() => router.push(`/directory/${me.id}`)}>View profile</MenuItem>
      <MenuItem icon={<Settings />} onClick={() => router.push('/settings')}>Settings</MenuItem>
      <MenuItem
        icon={<span className={cn('m-1 block size-2 rounded-full', state === 'away' ? 'bg-success' : 'bg-warning')} />}
        onClick={() => socket.emit('presence:set', state === 'away' ? 'online' : 'away')}
      >
        Set yourself as {presenceLabel[state === 'away' ? 'online' : 'away'].toLowerCase()}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<LogOut />} onClick={() => void logout().then(() => router.replace('/login'))}>Sign out</MenuItem>
    </Dropdown>
  );
}
