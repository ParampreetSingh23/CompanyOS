'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, AtSign, Bell, BellOff, CheckCheck, ChevronDown, Hash, Info, Lock, MessageCircle, MessageSquare, MoreHorizontal, Paperclip, Pencil, Plus, Search, Send, SmilePlus, Trash2, X } from 'lucide-react';
import { createChannelSchema, createConversationSchema, sendMessageSchema, editMessageSchema, type Attachment, type Channel, type ChannelDetail, type Conversation, type Message, type UserSummary } from '@companyos/shared';
import { Button, IconButton } from '@/components/ui/button';
import { Avatar, EmptyState, QueryBoundary } from '@/components/ui/display';
import { Field, Input, SearchInput, Select, Textarea } from '@/components/ui/form';
import { Dropdown, MenuItem, Modal, useConfirm } from '@/components/ui/overlay';
import { UserPicker } from '@/components/ui/user-picker';
import { useToast } from '@/components/ui/toast';
import { api, apiBlob, apiUpload, saveBlob } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { useDebounced, useQueryParams } from '@/lib/hooks';
import { useSocket, useSocketEvent } from '@/lib/socket';
import { conversationTitle, plainMentions } from '@/lib/labels';
import { cn, formatDay, formatTime, formatBytes } from '@/lib/utils';

export function Chat() {
  const params = useQueryParams();
  const me = useMe();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [settings, setSettings] = useState(false);
  const [filter, setFilter] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const channels = useQuery({ queryKey: ['chat', 'channels'], queryFn: () => api<Channel[]>('/channels') });
  const conversations = useQuery({ queryKey: ['chat', 'conversations'], queryFn: () => api<Conversation[]>('/chat/conversations') });
  const channelId = params.get('channel');
  const conversationId = params.get('dm');
  const threadId = params.get('thread');
  const selected = Boolean(channelId || conversationId);
  const channel = channels.data?.find(c => c.id === channelId);
  const dm = conversations.data?.find(c => c.id === conversationId);
  const title = channel ? channel.name : dm ? conversationTitle(dm, me.id) : 'Conversation';
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['chat'] }); };
  useSocketEvent('message:new', refresh);
  useSocketEvent('chat:read', refresh);
  useSocketEvent('chat:joined', refresh);
  const action = useMutation({
    mutationFn: ({ path, body, method = 'POST' }: { path: string; body?: unknown; method?: string }) => api(path, { method, body }),
    onSuccess: refresh, onError: toast.error,
  });
  const select = (changes: {channel: string | null; dm: string | null}) => {
    setSearchOpen(false);
    params.set({ ...changes, thread: null });
  };
  return (
    <div className="relative flex h-full min-h-0 overflow-hidden bg-canvas" data-chat-workspace>
      <aside aria-label="Conversations" className={cn('min-h-0 w-full shrink-0 flex-col border-r border-hairline bg-surface-soft md:flex md:w-64 xl:w-72', selected ? 'hidden' : 'flex')}>
        <div className="flex h-[76px] shrink-0 items-center justify-between px-5">
          <h1 className="text-display-sm">Chat</h1>
          <IconButton label="New message" variant="outline" onClick={() => params.set({ new: 'message' })}><Pencil /></IconButton>
        </div>
        <div className="px-4 pb-4"><SearchInput aria-label="Find a conversation" placeholder="Find a conversation…" value={filter} onChange={e => setFilter(e.target.value)} /></div>
        <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-3 pb-5">
          <div className="mb-2 flex items-center justify-between px-2"><h2 className="text-caption text-muted">Channels</h2>{can('chat.channels') && <IconButton label="New channel" className="size-7" onClick={() => params.set({ new: 'channel' })}><Plus /></IconButton>}</div>
          <QueryBoundary query={channels}>{list => list.filter(c => c.name.toLowerCase().includes(filter.toLowerCase())).map(c => (
            <button key={c.id} onClick={() => select({ channel: c.id, dm: null })} aria-current={c.id === channelId ? 'page' : undefined} className={cn('mb-1 flex min-h-10 w-full items-center gap-2.5 rounded-md px-3 text-left text-body-sm', c.id === channelId ? 'bg-canvas font-medium text-ink shadow-soft' : 'text-muted hover:bg-canvas/70')}>
              {c.type === 'PRIVATE' ? <Lock className="size-4 shrink-0" /> : <Hash className="size-4 shrink-0" />}<span className="flex-1 truncate">{c.name}</span>
              {c.unread > 0 && <span className="rounded-pill bg-primary px-2 py-0.5 text-[11px] text-on-primary">{c.unread}</span>}{!c.isMember && <Plus className="size-3.5" />}
            </button>
          ))}</QueryBoundary>
          <div className="mb-2 mt-6 flex items-center justify-between px-2"><h2 className="text-caption text-muted">Direct messages</h2><IconButton label="Start a conversation" className="size-7" onClick={() => params.set({ new: 'message' })}><Plus /></IconButton></div>
          <QueryBoundary query={conversations}>{list => list.filter(c => conversationTitle(c, me.id).toLowerCase().includes(filter.toLowerCase())).map(c => {
            const person = c.members.find(u => u.id !== me.id) ?? me;
            return <button key={c.id} onClick={() => select({ dm: c.id, channel: null })} aria-current={c.id === conversationId ? 'page' : undefined} className={cn('mb-1 flex w-full items-center gap-3 rounded-md p-2.5 text-left', c.id === conversationId ? 'bg-canvas shadow-soft' : 'hover:bg-canvas/70')}>
              <Avatar user={person} size="sm" presence /><span className="min-w-0 flex-1"><span className="block truncate text-body-sm font-medium text-ink">{conversationTitle(c, me.id)}</span><span className="mt-0.5 block truncate text-[12px] text-muted">{c.lastMessage ? plainMentions(c.lastMessage.content) : 'Start the conversation'}</span></span>{c.unread > 0 && <span className="size-2 rounded-full bg-primary" aria-label={`${c.unread} unread`} />}
            </button>;
          })}</QueryBoundary>
        </div>
      </aside>
      <section aria-label={title} className={cn('min-h-0 min-w-0 flex-1 flex-col', selected ? 'flex' : 'hidden md:flex')}>
        {selected ? <>
          <header className="flex h-[76px] shrink-0 items-center justify-between gap-3 border-b border-hairline px-4 md:px-6">
            <div className="flex min-w-0 items-center gap-3"><IconButton label="Back to conversations" className="md:hidden" onClick={() => select({ channel: null, dm: null })}><ArrowLeft /></IconButton>
              {channel ? <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-hairline bg-surface-soft"><Hash className="size-5" /></span> : dm && <Avatar user={dm.members.find(u => u.id !== me.id) ?? me} presence />}
              <div className="min-w-0"><h2 className="truncate text-title-sm">{title}</h2><p className="mt-0.5 truncate text-[12px] text-muted">{channel ? `${channel.memberCount} members · ${channel.description || (channel.type === 'PRIVATE' ? 'Private channel' : 'Team conversation')}` : dm?.type === 'GROUP' ? `${dm.members.length} people in this conversation` : 'Direct message'}</p></div>
            </div>
            <div className="flex shrink-0 items-center gap-1"><IconButton label="Search messages" active={searchOpen} onClick={() => setSearchOpen(v => !v)}><Search /></IconButton><IconButton label={(channel?.muted ?? dm?.muted) ? 'Unmute notifications' : 'Mute notifications'} onClick={() => action.mutate({ path: '/chat/preferences', method: 'PATCH', body: { ...(channelId ? {channelId} : {conversationId}), muted: !(channel?.muted ?? dm?.muted) } })}>{(channel?.muted ?? dm?.muted) ? <BellOff /> : <Bell />}</IconButton>{channel?.isMember && <IconButton label="Channel details" onClick={() => setSettings(true)}><Info /></IconButton>}</div>
          </header>
          {channel && !channel.isMember ? <EmptyState icon={<Hash />} title={`Join #${channel.name}`} description="Join this channel to read messages and take part in the conversation." action={<Button onClick={() => action.mutate({ path: `/channels/${channel.id}/join` })}>Join channel</Button>} /> : <ConversationView key={channelId ?? conversationId} channelId={channelId ?? undefined} conversationId={conversationId ?? undefined} readBy={dm?.readBy} searchOpen={searchOpen} title={title} />}
        </> : <div className="flex flex-1 items-center justify-center"><EmptyState icon={<MessageSquare />} title="Your team, one conversation away" description="Pick a channel or send a colleague a message to get started." action={<Button onClick={() => params.set({ new: 'message' })}><Plus className="size-4" />New message</Button>} /></div>}
      </section>
      {selected && threadId && <aside aria-label="Message thread" className="absolute inset-y-0 right-0 z-20 flex w-full min-h-0 flex-col border-l border-hairline bg-canvas shadow-card sm:w-[380px] xl:relative xl:shadow-none">
        <header className="flex h-[76px] shrink-0 items-center justify-between border-b border-hairline px-5"><div><h2 className="text-title-sm">Thread</h2><p className="mt-0.5 max-w-64 truncate text-[12px] text-muted">In {title}</p></div><IconButton label="Close thread" onClick={() => params.set({ thread: null })}><X /></IconButton></header>
        <ConversationView key={threadId} channelId={channelId ?? undefined} conversationId={conversationId ?? undefined} parentId={threadId} title="thread" />
      </aside>}
      {settings && channelId && <ChannelSettings id={channelId} onClose={() => setSettings(false)} onLeave={() => { setSettings(false); select({ channel: null, dm: null }); }} />}
      {params.get('new') && <NewConversation channel={params.get('new') === 'channel'} onClose={() => params.set({ new: null })} onCreated={(id, isChannel) => { refresh(); params.set({ new: null, channel: isChannel ? id : null, dm: isChannel ? null : id, thread: null }); }} />}
    </div>
  );
}

function ConversationView({ channelId, conversationId, parentId, readBy, searchOpen, title }: { channelId?: string; conversationId?: string; parentId?: string; readBy?: Record<string, string>; searchOpen?: boolean; title: string }) {
  const target = { channelId, conversationId };
  const me = useMe(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast(); const confirm = useConfirm(); const socket = useSocket(); const params = useQueryParams();
  const [search, setSearch] = useState(''); const q = useDebounced(searchOpen ? search.trim() : '');
  const [before, setBefore] = useState<string>();
  const [content, setContent] = useState(''); const [files, setFiles] = useState<Attachment[]>([]); const [uploading, setUploading] = useState(false);
  const [edit, setEdit] = useState<Message | null>(null); const [editText, setEditText] = useState('');
  const [typing, setTyping] = useState(''); const [mentionOpen, setMentionOpen] = useState(false); const [newBelow, setNewBelow] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const history = useRef<HTMLDivElement>(null); const composer = useRef<HTMLTextAreaElement>(null); const fileInput = useRef<HTMLInputElement>(null);
  const stickToBottom = useRef(true); const forceBottom = useRef(false); const loaded = useRef(false);
  const messages = useQuery({ queryKey: ['messages', channelId, conversationId, parentId, q, before], queryFn: () => api<Message[]>('/messages', { query: { ...target, parentId, q: q.length >= 2 ? q : undefined, before } }) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['messages'] }); void qc.invalidateQueries({ queryKey: ['chat'] }); };
  const markRead = () => void api('/chat/read', { body: target }).then(() => qc.invalidateQueries({ queryKey: ['chat'] })).catch(toast.error);
  const scrollToBottom = () => { const el = history.current; if (el) el.scrollTop = el.scrollHeight; stickToBottom.current = true; setNewBelow(false); };
  useEffect(() => {
    markRead();
    const reconnect = () => refresh(); socket.on('connect', reconnect);
    return () => { socket.off('connect', reconnect); if (typingTimer.current) clearTimeout(typingTimer.current); };
  }, [channelId, conversationId]);
  useEffect(() => {
    if (!messages.data) return;
    if (!before && !q && (!loaded.current || stickToBottom.current || forceBottom.current)) scrollToBottom();
    else if (!before && !q) setNewBelow(true);
    loaded.current = true; forceBottom.current = false;
  }, [messages.data, before, q]);
  useEffect(() => {
    const el = composer.current; if (!el) return;
    el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [content]);
  useSocketEvent('message:new', m => { refresh(); if (m.channelId === channelId || m.conversationId === conversationId) markRead(); });
  useSocketEvent('message:updated', refresh); useSocketEvent('message:deleted', refresh);
  useSocketEvent('typing', e => {
    if (e.userId !== me.id && ((channelId && e.channelId === channelId) || (conversationId && e.conversationId === conversationId))) {
      setTyping(e.name); if (typingTimer.current) clearTimeout(typingTimer.current); typingTimer.current = setTimeout(() => setTyping(''), 3000);
    }
  });
  const send = useMutation({ mutationFn: () => api('/messages', { body: sendMessageSchema.parse({ ...target, parentId, content, attachmentIds: files.map(f => f.id) }) }), onSuccess: () => { forceBottom.current = true; setContent(''); setFiles([]); setBefore(undefined); refresh(); composer.current?.focus(); }, onError: toast.error });
  const mutate = useMutation({ mutationFn: ({ path, body, method = 'POST' }: { path: string; body?: unknown; method?: string }) => api(path, { method, body }), onSuccess: () => { setEdit(null); refresh(); }, onError: toast.error });
  const ready = !send.isPending && !uploading && Boolean(content.trim() || files.length);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {searchOpen && <div className="shrink-0 border-b border-hairline-soft px-5 py-3"><SearchInput autoFocus aria-label="Search messages" placeholder="Search in this conversation…" value={search} onChange={e => { setSearch(e.target.value); setBefore(undefined); }} />{search.length === 1 && <p className="mt-1 text-[12px] text-muted">Type at least 2 characters.</p>}</div>}
      <div ref={history} data-message-history={parentId ? 'thread' : 'main'} role="log" aria-label={parentId ? 'Thread messages' : 'Messages'} className="scroll-quiet min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-4 md:px-3" onScroll={e => { const el = e.currentTarget; stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; if (stickToBottom.current) setNewBelow(false); }}>
        <QueryBoundary query={messages} isEmpty={d => !d.length} empty={<EmptyState icon={<MessageCircle />} title={q ? 'No matching messages' : 'Start the conversation'} description={q ? 'Try another word or phrase.' : 'Share an update, ask a question, or just say hello.'} />}>
          {list => <>
            {!parentId && !q && <div className="mb-3 flex justify-center gap-2">{list.length === 40 && <Button size="sm" variant="secondary" onClick={() => { setBefore(list[0]!.createdAt); history.current?.scrollTo({top: 0}); }}>Earlier messages</Button>}{before && <Button size="sm" variant="secondary" onClick={() => { forceBottom.current = true; setBefore(undefined); }}>Back to latest</Button>}</div>}
            {list.map((m, index) => {
              const previous = list[index - 1];
              const newDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
              const grouped = !newDay && previous?.author.id === m.author.id && new Date(m.createdAt).getTime() - new Date(previous.createdAt).getTime() < 300000;
              const seen = m.author.id === me.id && index === list.length - 1 && readBy && Object.entries(readBy).some(([id, at]) => id !== me.id && at >= m.createdAt);
              return <Fragment key={m.id}>
                {newDay && <div className="my-4 flex items-center gap-3 px-3"><span className="h-px flex-1 bg-hairline-soft" /><span className="text-[11px] font-medium text-muted">{formatDay(m.createdAt)}</span><span className="h-px flex-1 bg-hairline-soft" /></div>}
                <article className={cn('group relative flex gap-3 rounded-md px-3 hover:bg-surface-soft focus-within:bg-surface-soft', grouped ? 'py-1' : 'mt-3 py-2')}>
                  <div className="w-8 shrink-0 pt-0.5">{!grouped && <Avatar user={m.author} size="sm" />}</div>
                  <div className="min-w-0 flex-1">
                    {!grouped && <div className="mb-1 flex flex-wrap items-baseline gap-x-2"><span className="text-body-sm font-semibold text-ink">{m.author.name}</span><time title={new Date(m.createdAt).toLocaleString()} className="text-[11px] text-muted-soft">{formatTime(m.createdAt)}</time></div>}
                    <p className={cn('whitespace-pre-wrap break-words text-body-sm leading-relaxed', m.deletedAt ? 'italic text-muted-soft' : 'text-body')}>{m.deletedAt ? 'This message was deleted' : plainMentions(m.content, m.mentionNames)}{m.editedAt && !m.deletedAt && <span className="ml-1.5 text-[10px] text-muted-soft">edited</span>}</p>
                    {!!m.attachments.length && <div className="mt-2 flex flex-wrap gap-2">{m.attachments.map(f => <button key={f.id} className="flex max-w-full items-center gap-2 rounded-md border border-hairline bg-canvas px-3 py-2 text-left" onClick={() => void apiBlob(`/chat/attachments/${f.id}`).then(b => saveBlob(b, f.fileName)).catch(toast.error)}><Paperclip className="size-4 shrink-0 text-muted" /><span className="min-w-0"><span className="block truncate text-[12px] font-medium">{f.fileName}</span><span className="block text-[11px] text-muted">{formatBytes(f.size)}</span></span></button>)}</div>}
                    {!m.deletedAt && (m.reactions.length > 0 || (!parentId && m.replyCount > 0)) && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{m.reactions.map(r => <button key={r.emoji} aria-label={`React ${r.emoji}, ${r.userIds.length} reactions`} aria-pressed={r.userIds.includes(me.id)} className={cn('flex items-center gap-1.5 rounded-pill border px-2 py-0.5 text-[11px]', r.userIds.includes(me.id) ? 'border-ink bg-surface-card' : 'border-hairline bg-canvas')} onClick={() => mutate.mutate({ path: `/messages/${m.id}/reactions`, body: { emoji: r.emoji } })}>{r.emoji}<span>{r.userIds.length}</span></button>)}{!parentId && m.replyCount > 0 && <button className="flex items-center gap-1.5 px-1 py-1 text-[12px] font-medium text-muted" onClick={() => params.set({ thread: m.id })}><MessageCircle className="size-3.5" />{m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}</button>}</div>}
                    {seen && <span className="mt-1 flex items-center gap-1 text-[10px] text-muted"><CheckCheck className="size-3" />Seen</span>}
                  </div>
                  {!m.deletedAt && <div className="absolute -top-3 right-2 z-10 flex items-center rounded-md border border-hairline bg-canvas p-0.5 shadow-soft opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:self-start [@media(hover:none)]:opacity-100">
                    <IconButton label="Like message" className="size-7" onClick={() => mutate.mutate({ path: `/messages/${m.id}/reactions`, body: { emoji: '👍' } })}><SmilePlus /></IconButton>
                    {!parentId && <IconButton label="Reply in thread" className="size-7" onClick={() => params.set({ thread: m.id })}><MessageCircle /></IconButton>}
                    {(m.author.id === me.id || can('chat.manage')) && <Dropdown width="w-40" trigger={p => <IconButton label="Message actions" className="size-7" {...p}><MoreHorizontal /></IconButton>}>
                      {m.author.id === me.id && <MenuItem icon={<Pencil />} onClick={() => { setEdit(m); setEditText(m.content); }}>Edit message</MenuItem>}
                      <MenuItem destructive icon={<Trash2 />} onClick={async () => { if (await confirm({ title: 'Delete message?', message: 'This message will be removed.' })) mutate.mutate({ path: `/messages/${m.id}`, method: 'DELETE' }); }}>Delete message</MenuItem>
                    </Dropdown>}
                  </div>}
                </article>
              </Fragment>;
            })}
          </>}
        </QueryBoundary>
      </div>
      {newBelow && <button onClick={scrollToBottom} className="absolute bottom-40 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-pill border border-hairline bg-canvas px-3 py-2 text-[12px] shadow-card"><ArrowDown className="size-3.5" />Latest messages</button>}
      <div className="shrink-0 bg-canvas px-4 pb-4 pt-1 md:px-5" data-chat-composer={parentId ? 'thread' : 'main'}>
        <div className="h-5 px-1 text-[11px] text-muted" aria-live="polite">{typing && `${typing} is typing…`}</div>
        <form className="relative rounded-lg border border-hairline bg-canvas shadow-soft focus-within:border-muted-soft" onSubmit={e => { e.preventDefault(); if (ready) send.mutate(); }}>
          {mentionOpen && <div className="absolute inset-x-0 bottom-full z-30 mb-2 rounded-lg border border-hairline bg-canvas p-3 shadow-card"><div className="mb-2 flex items-center justify-between"><span className="text-caption">Mention someone</span><IconButton label="Close mentions" className="size-6" onClick={() => setMentionOpen(false)}><X /></IconButton></div><UserPicker value={[]} onChange={users => { const u = users[0]; if (u) { setContent(v => `${v}<@${u.id}> `); setMentionOpen(false); composer.current?.focus(); } }} placeholder="Find a colleague…" multiple={false} /></div>}
          <textarea ref={composer} rows={1} aria-label={parentId ? 'Reply' : 'Message'} placeholder={parentId ? 'Reply to thread…' : `Message ${channelId ? '#' : ''}${title}…`} value={content} maxLength={8000} className="block max-h-[120px] min-h-12 w-full resize-none rounded-t-lg border-0 bg-transparent px-4 pb-2 pt-3 text-body-sm text-ink outline-none placeholder:text-muted-soft focus-visible:outline-none" onChange={e => { setContent(e.target.value); socket.emit('typing', target); }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (ready) send.mutate(); } }} />
          {!!files.length && <div className="flex flex-wrap gap-2 px-3 pb-2">{files.map(f => <span key={f.id} className="inline-flex max-w-full items-center gap-1 rounded-md bg-surface-soft px-2 py-1 text-[12px]"><Paperclip className="size-3 shrink-0" /><span className="truncate">{f.fileName}</span><IconButton label={`Remove ${f.fileName}`} className="size-5" onClick={() => setFiles(v => v.filter(a => a.id !== f.id))}><X /></IconButton></span>)}</div>}
          <div className="flex items-center justify-between px-2 pb-2"><div className="flex items-center gap-0.5"><IconButton label="Attach file" disabled={uploading || files.length >= 10} onClick={() => fileInput.current?.click()}><Paperclip /></IconButton><IconButton label="Mention someone" active={mentionOpen} onClick={() => setMentionOpen(v => !v)}><AtSign /></IconButton>{uploading && <span className="text-[11px] text-muted" role="status">Uploading…</span>}</div><Button type="submit" size="sm" className="px-3" disabled={!ready} aria-label={parentId ? 'Send reply' : 'Send message'}><Send className="size-3.5" /><span className="hidden sm:inline">Send</span></Button></div>
          <input ref={fileInput} className="hidden" aria-label="Attach file" type="file" onChange={async e => { const file = e.target.files?.[0]; e.target.value = ''; if (!file) return; setUploading(true); try { const a = await apiUpload<Attachment>('/chat/attachments', file); setFiles(v => [...v, a]); } catch (err) { toast.error(err); } finally { setUploading(false); } }} />
        </form>
        <p className="mt-1.5 text-right text-[10px] text-muted-soft">Enter to send · Shift + Enter for a new line</p>
      </div>
      {edit && <Modal open onClose={() => setEdit(null)} title="Edit message" footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" form="edit-message" loading={mutate.isPending}>Save changes</Button></>}><form id="edit-message" onSubmit={e => { e.preventDefault(); try { mutate.mutate({ path: `/messages/${edit.id}`, method: 'PATCH', body: editMessageSchema.parse({ content: editText }) }); } catch (err) { toast.error(err); } }}><Textarea aria-label="Message text" value={editText} onChange={e => setEditText(e.target.value)} /></form></Modal>}
    </div>
  );
}
function NewConversation({channel,onClose,onCreated}:{channel:boolean;onClose:()=>void;onCreated:(id:string,channel:boolean)=>void}) {
  const [name,setName]=useState('');const [people,setPeople]=useState<UserSummary[]>([]);const [type,setType]=useState('PUBLIC');const toast=useToast();const me=useMe();
  const create=useMutation({mutationFn:() => api<{id:string}>(channel?'/channels':'/chat/conversations',{body:channel?createChannelSchema.parse({name,type,memberIds:people.map(p=>p.id)}):createConversationSchema.parse({name:name||undefined,userIds:people.map(p=>p.id)})}),onSuccess:r=>onCreated(r.id,channel),onError:toast.error});
  return <Modal open onClose={onClose} title={channel?'New channel':'New message'}><form className="space-y-4" onSubmit={e=>{e.preventDefault();create.mutate();}}><Field label={channel?'Channel name':'Group name (optional)'}>{a=><Input {...a} value={name} required={channel} onChange={e=>setName(e.target.value)} />}</Field>{channel && <Field label="Visibility">{a=><Select {...a} value={type} onChange={e=>setType(e.target.value)}><option value="PUBLIC">Public</option><option value="PRIVATE">Private</option></Select>}</Field>}<Field label="People">{a=><UserPicker {...a} excludeIds={[me.id]} value={people} onChange={setPeople} />}</Field><Button type="submit" disabled={create.isPending}>Create</Button></form></Modal>;
}

function ChannelSettings({id,onClose,onLeave}:{id:string;onClose:()=>void;onLeave:()=>void}) {
  const me=useMe();const {can}=useAuth();const qc=useQueryClient();const toast=useToast();const confirm=useConfirm();const [people,setPeople]=useState<UserSummary[]>([]);const [name,setName]=useState('');
  const detail=useQuery({queryKey:['chat','channel',id],queryFn:()=>api<ChannelDetail>(`/channels/${id}`)});
  const change=useMutation({mutationFn:({suffix='',body,method='POST'}:{suffix?:string;body?:unknown;method?:string})=>api(`/channels/${id}${suffix}`,{method,body}),onSuccess:()=>{void qc.invalidateQueries({queryKey:['chat']});setPeople([]);},onError:toast.error});
  return <Modal open onClose={onClose} title="Channel details"><QueryBoundary query={detail}>{c=><div className="space-y-4"><h2 className="text-title-md"># {c.name}</h2><p>{c.description}</p>{c.members.map(u=><div key={u.id} className="flex items-center gap-3"><Avatar user={u} presence /><span className="flex-1">{u.name}</span>{c.type!=='DEPARTMENT'&&(can('chat.manage')||c.createdById===me.id)&&<Button variant="ghost" onClick={async()=>{if(await confirm({title:'Remove member?',message:`Remove ${u.name} from this channel?`}))change.mutate({suffix:`/members/${u.id}`,method:'DELETE'});}}>Remove</Button>}</div>)}
    {c.type!=='DEPARTMENT'&&<><UserPicker value={people} onChange={setPeople} excludeIds={c.members.map(u=>u.id)} /><Button disabled={!people.length||change.isPending} onClick={()=>change.mutate({suffix:'/members',body:{userIds:people.map(u=>u.id)}})}>Add members</Button>
    {(can('chat.manage')||c.createdById===me.id)&&<><form className="flex gap-2" onSubmit={e=>{e.preventDefault();const parsed=createChannelSchema.shape.name.safeParse(name);if(!parsed.success)return toast.error(parsed.error.issues[0]?.message);change.mutate({method:'PATCH',body:{name:parsed.data}});}}><Input aria-label="Channel name" placeholder={c.name} value={name} onChange={e=>setName(e.target.value)} required /><Button type="submit" variant="secondary">Rename</Button></form><Button variant="danger" onClick={async()=>{if(await confirm({title:'Archive channel?',message:'This channel will no longer appear in the workspace.'})){try{await change.mutateAsync({method:'DELETE'});onLeave();}catch{}}}}>Archive channel</Button></>}
    <Button variant="secondary" onClick={async()=>{if(await confirm({title:'Leave channel?',message:'You will stop receiving messages from this channel.',destructive:false})){try{await change.mutateAsync({suffix:'/leave'});onLeave();}catch{}}}}>Leave channel</Button></>}
  </div>}</QueryBoundary></Modal>;
}
