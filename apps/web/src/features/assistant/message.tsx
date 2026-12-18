'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import type { AiMessage, Citation } from '@companyos/shared';
import { cn } from '@/lib/utils';
import { parseBlocks, parseInline, type Inline } from './markdown';

const MEETING_PREFIX = 'meeting:';
const sourceHref = (c: Citation) => (c.documentId.startsWith(MEETING_PREFIX) ? `/meetings?meeting=${c.documentId.slice(MEETING_PREFIX.length)}` : `/documents?doc=${c.documentId}`);

export function UserBubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-surface-card px-4 py-2.5 text-body-sm text-ink">
      <span className="sr-only">You: </span>{children}
    </div>
  );
}

interface Cite { known: Set<number>; onCite: (index: number) => void }

/** Only markers that match a listed source become chips; anything else stays as written. */
function renderInline(nodes: Inline[], cite: Cite): React.ReactNode[] {
  return nodes.map((n, i) => {
    if (typeof n === 'string') return n;
    if (n.type === 'code') return <code key={i} className="rounded-xs bg-surface-card px-1 font-mono text-[13px] text-ink">{n.text}</code>;
    if (n.type !== 'cite') return n.type === 'bold' ? <strong key={i} className="font-semibold text-ink">{renderInline(n.children, cite)}</strong> : <em key={i}>{renderInline(n.children, cite)}</em>;
    if (!cite.known.has(n.index)) return `[${n.index}]`;
    return (
      <sup key={i}>
        <button type="button" aria-label={`Source ${n.index}`} onClick={() => cite.onCite(n.index)} className="mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-pill bg-surface-card px-1 text-[10px] font-medium leading-none text-ink">
          {n.index}
        </button>
      </sup>
    );
  });
}

export function Message({ message }: { message: AiMessage }) {
  const baseId = useId();
  const [highlighted, setHighlighted] = useState<number | null>(null);
  if (message.role === 'USER') return <UserBubble>{message.content}</UserBubble>;

  const cite: Cite = {
    known: new Set(message.citations.map((c) => c.index)),
    onCite: (index) => {
      setHighlighted(index);
      document.getElementById(`${baseId}-${index}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
  };
  const inline = (text: string) => renderInline(parseInline(text), cite);

  return (
    <article aria-label="Assistant answer" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 break-words text-body-sm text-body">
        {parseBlocks(message.content).map((b, i) =>
          b.type === 'list' ? <ul key={i} className="flex list-disc flex-col gap-1 pl-5 marker:text-muted-soft">{b.items.map((item, j) => <li key={j}>{inline(item)}</li>)}</ul>
          : b.type === 'quote' ? <blockquote key={i} className="whitespace-pre-line border-l-2 border-hairline pl-4">{inline(b.text)}</blockquote>
          : b.type === 'heading' ? <p key={i} className="text-title-sm text-ink">{inline(b.text)}</p>
          : <p key={i} className="whitespace-pre-line">{inline(b.text)}</p>)}
      </div>

      {message.citations.length > 0 && (
        <section aria-label="Sources" className="flex flex-col gap-1">
          <h3 className="text-caption text-muted">Sources</h3>
          <ol className="flex flex-col">
            {message.citations.map((c) => (
              <li key={c.index} id={`${baseId}-${c.index}`} className={cn('-mx-2 rounded-md px-2 py-1.5 transition-colors', highlighted === c.index && 'bg-surface-card')}>
                <div className="flex items-baseline gap-2">
                  <span className="text-caption shrink-0 text-muted">[{c.index}]</span>
                  <Link href={sourceHref(c)} className="min-w-0 truncate text-body-sm font-medium text-ink underline-offset-2 hover:underline">{c.documentName}</Link>
                </div>
                <details className="ml-7">
                  <summary className="text-caption font-normal text-muted">Passage</summary>
                  <p className="mt-1 whitespace-pre-line text-body-sm text-body">{c.snippet}</p>
                </details>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
