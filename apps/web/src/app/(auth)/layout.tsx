import { CalendarDays, FileText, MessageSquare, Video } from 'lucide-react';
import { Logo } from '@/components/shell/logo';

// Static fragment of the product's own "today" view. The design system shows real product UI inside
// cards instead of illustrations; these rows use the same components and tokens as the app.
const TODAY = [
  { icon: Video, title: 'Engineering standup', meta: '9:30 – 9:45 · 5 people', tag: 'Join' },
  { icon: MessageSquare, title: '#launch-atlas', meta: 'Sofia: Billing migration PR is up', tag: '3 new' },
  { icon: FileText, title: 'Atlas 2.0 Architecture.md', meta: 'Updated 2 hours ago by Sofia', tag: 'v4' },
  { icon: CalendarDays, title: 'Atlas go/no-go', meta: 'Thursday, 3:00 PM', tag: 'Invited' },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-canvas">
      <header className="mx-auto flex h-16 w-full max-w-[1200px] items-center px-6"><Logo /></header>

      <main className="mx-auto grid w-full max-w-[1200px] flex-1 items-center gap-12 px-6 py-12 lg:grid-cols-12 lg:py-24">
        <div className="lg:col-span-6">{children}</div>

        <div className="hidden lg:col-span-6 lg:block" aria-hidden>
          <div className="rounded-xl border border-hairline bg-canvas p-6 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-title-sm text-ink">Today</p>
              <span className="text-caption rounded-pill bg-surface-card px-3 py-1 text-ink">4 items</span>
            </div>
            <ul className="mt-4 flex flex-col">
              {TODAY.map((row) => (
                <li key={row.title} className="flex items-center gap-3 border-t border-hairline-soft py-3.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-card text-muted"><row.icon className="size-[18px]" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-sm font-medium text-ink">{row.title}</span>
                    <span className="block truncate text-caption font-normal text-muted">{row.meta}</span>
                  </span>
                  <span className="text-caption rounded-pill bg-surface-card px-3 py-1 text-ink">{row.tag}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </main>

      {/* The dark footer closes every public page: the one deliberate dark surface in the system. */}
      <footer className="bg-surface-dark">
        <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-16">
          <Logo onDark />
          <p className="text-body-sm text-on-dark-soft">Chat, meetings, documents, projects and calendar in one workspace.</p>
        </div>
      </footer>
    </div>
  );
}
