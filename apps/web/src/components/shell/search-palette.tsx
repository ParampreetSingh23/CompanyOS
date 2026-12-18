'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarClock, FileText, FolderKanban, MessageSquare, Search, SquareCheckBig, User } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { SearchHit, SearchResults, SearchType } from '@companyos/shared';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { ErrorState, Spinner } from '../ui/display';

const GROUPS: { type: SearchType; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { type: 'people', label: 'People', icon: User },
  { type: 'documents', label: 'Documents', icon: FileText },
  { type: 'messages', label: 'Messages', icon: MessageSquare },
  { type: 'projects', label: 'Projects', icon: FolderKanban },
  { type: 'tasks', label: 'Tasks', icon: SquareCheckBig },
  { type: 'meetings', label: 'Meetings', icon: CalendarClock },
];

/** Global search (⌘K). Results come from GET /search, which only returns what the signed-in user may see. */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const q = useDebounced(text.trim(), 200);

  const search = useQuery({
    queryKey: ['search', q],
    queryFn: ({ signal }) => api<SearchResults>('/search', { query: { q }, signal }),
    enabled: open && q.length >= 2,
  });
  const groups = GROUPS.map((g) => ({ ...g, hits: search.data?.[g.type] ?? [] })).filter((g) => g.hits.length);
  const flat = groups.flatMap((g) => g.hits);

  useEffect(() => {
    if (open) { dialog.current?.showModal(); setText(''); }
    else dialog.current?.close();
  }, [open]);
  useEffect(() => setActive(0), [q]);

  const go = (hit: SearchHit) => { onClose(); router.push(hit.link); };

  return (
    <dialog
      ref={dialog} onClose={onClose} aria-label="Search" onClick={(e) => { if (e.target === dialog.current) onClose(); }}
      className="mx-auto mb-auto mt-[12vh] w-[calc(100vw-2rem)] max-w-xl rounded-xl border border-hairline bg-canvas p-0 shadow-card"
    >
      <div className="flex items-center gap-3 border-b border-hairline-soft px-4">
        <Search className="size-4 shrink-0 text-muted" />
        <input
          autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Search documents, messages, people, projects, tasks, meetings"
          role="combobox" aria-expanded={flat.length > 0} aria-controls="search-results" aria-label="Search"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, flat.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter' && flat[active]) go(flat[active]);
          }}
          className="h-14 flex-1 bg-transparent text-body-md text-ink placeholder:text-muted-soft focus:outline-none"
        />
        {search.isFetching && <Spinner className="size-4" />}
      </div>
      <div id="search-results" role="listbox" className="scroll-quiet max-h-[52vh] overflow-y-auto p-2">
        {q.length < 2 && <p className="text-body-sm px-3 py-8 text-center text-muted">Type at least two characters. You only see results you have access to.</p>}
        {search.error ? <ErrorState error={search.error} onRetry={() => void search.refetch()} /> : null}
        {q.length >= 2 && search.data && !flat.length && <p className="text-body-sm px-3 py-8 text-center text-muted">Nothing matches “{q}”.</p>}
        {groups.map((g) => (
          <section key={g.type} aria-label={g.label}>
            <h3 className="text-caption px-3 pb-1 pt-3 text-muted">{g.label}</h3>
            {g.hits.map((hit) => {
              const index = flat.indexOf(hit);
              return (
                <button
                  key={`${hit.type}-${hit.id}`} type="button" role="option" aria-selected={index === active}
                  onClick={() => go(hit)} onMouseEnter={() => setActive(index)}
                  className={cn('flex w-full items-center gap-3 rounded-md px-3 py-2 text-left', index === active && 'bg-surface-card')}
                >
                  <g.icon className="size-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-sm text-ink">{hit.title}</span>
                    {hit.subtitle && <span className="block truncate text-caption font-normal text-muted">{hit.subtitle}</span>}
                  </span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </dialog>
  );
}
