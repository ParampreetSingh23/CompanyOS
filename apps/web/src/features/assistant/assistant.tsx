'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Info, MessageSquare, Plus, SendHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiConversation, AiConversationDetail, AiMessage, AiStatus } from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { Badge, EmptyState, QueryBoundary, Skeleton, SkeletonRows, Spinner } from '@/components/ui/display';
import { Textarea } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useQueryParams } from '@/lib/hooks';
import { cn, timeAgo } from '@/lib/utils';
import { Message, UserBubble } from './message';
import { MeetingShortcut, QUICK_ACTIONS, QuickActionDialog, type QuickAction, type SendInput } from './quick-actions';

const LIST_KEY = ['ai', 'conversations'] as const;
const threadKey = (id: string) => ['ai', 'conversation', id] as const;
const createConversation = () => api<AiConversation>('/ai/conversations', { method: 'POST' });

// Questions the seeded company documents can answer.
const EXAMPLES = [
  'How many days of annual leave do we get?',
  'What is the expense limit for hotels?',
  'What happens during a database failover?',
  'What is the rollout plan for Atlas 2.0?',
];

export function Assistant() {
  const params = useQueryParams();
  const conversationId = params.get('c');
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [text, setText] = useState('');
  const [action, setAction] = useState<QuickAction | null>(null);
  const [shortcutMeeting, setShortcutMeeting] = useState<string | null>(null);
  // The request in flight: shown as the user's message plus a "Thinking…" placeholder until the API answers.
  const [pending, setPending] = useState<{ conversationId: string | null; text: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const conversations = useQuery({ queryKey: LIST_KEY, queryFn: () => api<AiConversation[]>('/ai/conversations') });
  const thread = useQuery({
    queryKey: threadKey(conversationId ?? ''),
    queryFn: () => api<AiConversationDetail>(`/ai/conversations/${conversationId}`),
    enabled: Boolean(conversationId),
  });

  // Deep link from Meetings: remember the meeting, then clean the URL.
  const meetingParam = params.get('meeting');
  useEffect(() => {
    if (!meetingParam) return;
    setShortcutMeeting(meetingParam);
    params.set({ meeting: null }, { replace: true });
  }, [meetingParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({
    mutationFn: createConversation,
    onSuccess: (c) => {
      queryClient.setQueryData<AiConversation[]>(LIST_KEY, (list) => list && [c, ...list]);
      params.set({ c: c.id });
    },
    onError: toast.error,
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/ai/conversations/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      queryClient.setQueryData<AiConversation[]>(LIST_KEY, (list) => list?.filter((c) => c.id !== id));
      queryClient.removeQueries({ queryKey: threadKey(id) });
      if (id === conversationId) params.set({ c: null }, { replace: true });
    },
    onError: toast.error,
  });
  const confirmRemove = async (c: AiConversation) => {
    if (await confirm({ title: 'Delete this conversation?', message: `“${c.title}” and its answers are deleted for good.`, confirmLabel: 'Delete' })) remove.mutate(c.id);
  };

  const send = useMutation({
    mutationFn: async ({ preview, ...body }: SendInput) => {
      let id = conversationId;
      setPending({ conversationId: id, text: preview });
      if (!id) {
        const created = await createConversation();
        id = created.id;
        // Seed the thread so opening the new conversation does not flash a loading state.
        queryClient.setQueryData<AiConversationDetail>(threadKey(id), { ...created, messages: [] });
        setPending({ conversationId: id, text: preview });
        params.set({ c: id }, { replace: true });
      }
      const { messages } = await api<{ messages: AiMessage[] }>(`/ai/conversations/${id}/messages`, { body });
      return { id, messages };
    },
    onSuccess: ({ id, messages }) => {
      const fresh = new Set(messages.map((m) => m.id));
      queryClient.setQueryData<AiConversationDetail>(threadKey(id), (d) => d && { ...d, messages: [...d.messages.filter((m) => !fresh.has(m.id)), ...messages] });
    },
    onError: (err, input) => {
      toast.error(err);
      // Give a typed question back rather than losing it.
      if (input.mode === 'chat' && !input.documentId) setText((t) => t || input.content);
    },
    onSettled: () => {
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: LIST_KEY }); // title and order change with the first message
    },
  });

  const ask = (content: string) => send.mutate({ content, mode: 'chat', preview: content });
  const submit = () => {
    const content = text.trim();
    if (!content || send.isPending) return;
    setText('');
    ask(content);
  };

  // While a brand-new conversation is being created the URL has no id yet, so the request belongs to "none selected" too.
  const waiting = pending && (!conversationId || pending.conversationId === conversationId) ? pending : null;
  const messageCount = thread.data?.messages.length;
  useEffect(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight }), [messageCount, waiting, conversationId]);

  const title = conversations.data?.find((c) => c.id === conversationId)?.title ?? thread.data?.title ?? 'New conversation';
  const renderThread = (messages: AiMessage[]) => (messages.length === 0 && !waiting ? <Welcome onAsk={ask} disabled={send.isPending} /> : (
    <ol className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {messages.map((m) => <li key={m.id}><Message message={m} /></li>)}
      {waiting && <>
        <li><UserBubble>{waiting.text}</UserBubble></li>
        <li role="status" className="flex items-center gap-2 text-body-sm text-muted"><Spinner className="size-4" label="Waiting for the answer" />Thinking…</li>
      </>}
    </ol>
  ));

  return (
    <div className="flex h-full">
      {/* Conversations. On small screens the list and the thread take turns. */}
      <aside className={cn('w-full shrink-0 flex-col border-hairline md:flex md:w-72 md:border-r', conversationId ? 'hidden' : 'flex')}>
        <div className="flex shrink-0 flex-col gap-4 p-4 pt-6">
          <h1 className="text-display-sm text-ink">AI Assistant</h1>
          <Button variant="secondary" loading={create.isPending} onClick={() => create.mutate()}><Plus className="size-4" />New conversation</Button>
        </div>
        <nav aria-label="Conversations" className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <QueryBoundary
            query={conversations} loading={<SkeletonRows rows={4} className="px-2" />} isEmpty={(list) => list.length === 0}
            empty={<EmptyState icon={<MessageSquare />} title="No conversations yet" description="Ask a question and it is kept here so you can come back to it." className="py-10" />}
          >
            {(list) => (
              <ul className="flex flex-col gap-0.5">
                {list.map((c) => (
                  <li key={c.id} className={cn('flex items-center rounded-md hover:bg-surface-soft', c.id === conversationId && 'bg-surface-card hover:bg-surface-card')}>
                    <button type="button" aria-current={c.id === conversationId ? 'page' : undefined} onClick={() => params.set({ c: c.id })} className="min-w-0 flex-1 rounded-md py-2 pl-3 text-left">
                      <span className="block truncate text-body-sm font-medium text-ink">{c.title}</span>
                      <span className="block text-caption font-normal text-muted">{timeAgo(c.updatedAt)}</span>
                    </button>
                    <IconButton label={`Delete ${c.title}`} className="mr-1 text-muted" onClick={() => void confirmRemove(c)}><Trash2 /></IconButton>
                  </li>
                ))}
              </ul>
            )}
          </QueryBoundary>
        </nav>
      </aside>

      <section aria-label="Conversation" className={cn('min-w-0 flex-1 flex-col md:flex', conversationId ? 'flex' : 'hidden')}>
        <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-hairline-soft px-4 py-2 md:px-8">
          <IconButton label="Back to conversations" className="-ml-2 md:hidden" onClick={() => params.set({ c: null })}><ArrowLeft /></IconButton>
          <h2 className="text-title-sm min-w-0 flex-1 truncate text-ink">{title}</h2>
          <StatusStrip status={status.data} failed={Boolean(status.error)} />
        </header>
        {status.data?.provider === 'offline' && (
          <p className="flex shrink-0 items-start gap-2 border-b border-hairline-soft bg-surface-soft px-4 py-2.5 text-body-sm text-body md:px-8">
            <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
            No AI provider is configured for this workspace, so answers are passages extracted from your documents rather than written answers.
          </p>
        )}

        <div ref={scroller} className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
          {conversationId ? <QueryBoundary query={thread}>{(d) => renderThread(d.messages)}</QueryBoundary> : renderThread([])}
        </div>

        <div className="shrink-0 border-t border-hairline-soft px-4 py-3 md:px-8">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(QUICK_ACTIONS) as QuickAction[]).map((a) => (
                <Button key={a} size="sm" variant="secondary" disabled={send.isPending} onClick={() => setAction(a)} className="[&_svg]:size-4 [&_svg]:text-muted">{QUICK_ACTIONS[a].icon}{QUICK_ACTIONS[a].label}</Button>
              ))}
            </div>
            <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <Textarea
                rows={2} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Ask the assistant" placeholder="Ask about your company’s documents…" className="resize-none"
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
              />
              <Button type="submit" disabled={!text.trim()} loading={send.isPending}><SendHorizontal className="size-4" />Send</Button>
            </form>
          </div>
        </div>
      </section>

      {action && <QuickActionDialog key={action} action={action} onClose={() => setAction(null)} onSend={send.mutate} />}
      {shortcutMeeting && <MeetingShortcut meetingId={shortcutMeeting} onClose={() => setShortcutMeeting(null)} onSend={send.mutate} />}
    </div>
  );
}

function StatusStrip({ status, failed }: { status: AiStatus | undefined; failed: boolean }) {
  if (!status) return failed ? <span className="text-caption font-normal text-muted">Assistant status unavailable</span> : <Skeleton className="h-6 w-56" />;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {status.provider === 'anthropic' ? <Badge tone="success">Anthropic · {status.model}</Badge> : <Badge>Offline · no AI provider</Badge>}
      <span className="text-caption font-normal text-muted">{status.indexedDocuments} {status.indexedDocuments === 1 ? 'document' : 'documents'} indexed for you</span>
    </div>
  );
}

function Welcome({ onAsk, disabled }: { onAsk: (question: string) => void; disabled: boolean }) {
  return (
    <div className="mx-auto flex h-full w-full max-w-xl flex-col justify-center gap-6 py-6">
      <div>
        <h3 className="text-title-lg text-ink">Ask about your company’s documents</h3>
        <p className="text-body-sm mt-2 text-body">Answers only draw on documents you have access to, and every answer lists the sources it used so you can check them.</p>
      </div>
      <ul className="flex flex-col gap-2" aria-label="Example questions">
        {EXAMPLES.map((q) => (
          <li key={q}><button type="button" disabled={disabled} onClick={() => onAsk(q)} className="w-full rounded-md border border-hairline bg-canvas px-4 py-3 text-left text-body-sm text-ink hover:bg-surface-soft">{q}</button></li>
        ))}
      </ul>
    </div>
  );
}
