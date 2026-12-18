'use client';

import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { UserSummary } from '@companyos/shared';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { Avatar, Spinner } from './display';

interface UserPickerProps {
  value: UserSummary[];
  onChange: (users: UserSummary[]) => void;
  /** Allow more than one person (default true). */
  multiple?: boolean;
  /** People who cannot be chosen (e.g. yourself, or existing members). */
  excludeIds?: string[];
  placeholder?: string;
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/** Search-as-you-type people selector backed by GET /users/lookup. Used everywhere someone picks colleagues. */
export function UserPicker({ value, onChange, multiple = true, excludeIds = [], placeholder = 'Search people…', id, ...aria }: UserPickerProps) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = useDebounced(text, 200);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);

  const { data = [], isFetching } = useQuery({
    queryKey: ['users', 'lookup', q],
    queryFn: () => api<UserSummary[]>('/users/lookup', { query: { q } }),
    enabled: open,
  });
  const taken = new Set([...excludeIds, ...value.map((u) => u.id)]);
  const options = data.filter((u) => !taken.has(u.id));
  const full = !multiple && value.length > 0;

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    const onPointer = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, []);

  const pick = (u: UserSummary) => {
    onChange(multiple ? [...value, u] : [u]);
    setText('');
    if (!multiple) setOpen(false);
  };

  return (
    <div ref={root} className="relative">
      <div className={cn('flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-hairline bg-canvas px-2 py-1.5 focus-within:border-ink', aria['aria-invalid'] && 'border-error')}>
        {value.map((u) => (
          <span key={u.id} className="inline-flex items-center gap-1.5 rounded-pill bg-surface-card py-0.5 pl-0.5 pr-2 text-caption text-ink">
            <Avatar user={u} size="xs" />
            {u.name}
            <button type="button" aria-label={`Remove ${u.name}`} onClick={() => onChange(value.filter((v) => v.id !== u.id))} className="text-muted"><X className="size-3" /></button>
          </span>
        ))}
        {!full && (
          <input
            id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" {...aria}
            value={text} placeholder={value.length ? '' : placeholder}
            onChange={(e) => { setText(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === 'Enter' && open && options[active]) { e.preventDefault(); pick(options[active]); }
              else if (e.key === 'Escape') setOpen(false);
              else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
            }}
            className="h-7 min-w-24 flex-1 bg-transparent px-1.5 text-body-sm text-ink placeholder:text-muted-soft focus:outline-none"
          />
        )}
      </div>
      {open && !full && (
        <ul id={listId} role="listbox" className="scroll-quiet absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-hairline bg-canvas p-1.5 shadow-card">
          {options.map((u, i) => (
            <li key={u.id} role="option" aria-selected={i === active}>
              <button type="button" onClick={() => pick(u)} onMouseEnter={() => setActive(i)} className={cn('flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left', i === active && 'bg-surface-card')}>
                <Avatar user={u} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body-sm text-ink">{u.name}</span>
                  <span className="block truncate text-caption font-normal text-muted">{u.title ?? u.email}</span>
                </span>
              </button>
            </li>
          ))}
          {!options.length && <li className="flex items-center gap-2 px-2 py-2 text-body-sm text-muted">{isFetching ? <><Spinner className="size-4" /> Searching…</> : 'No one found'}</li>}
        </ul>
      )}
    </div>
  );
}
