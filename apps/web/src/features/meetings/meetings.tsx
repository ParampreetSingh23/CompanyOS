'use client';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createMeetingSchema, updateMeetingSchema, type CreateMeetingInput, type Meeting, type MeetingDetail, type UserSummary } from '@companyos/shared';
import { CalendarDays, Clock, Copy, Download, MoreHorizontal, Plus, Video, X } from 'lucide-react';
import { Pagination } from '@/components/ui/data-table';
import { cn, formatDate, formatDay, formatTime, formatDateTime } from '@/lib/utils';
import { Button, ButtonLink, IconButton } from '@/components/ui/button';
import { Avatar, AvatarStack, Badge, Card, EmptyState, PageHeader, PillTabs, QueryBoundary } from '@/components/ui/display';
import { Field, Input, SearchInput, Select, Textarea } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { UserPicker } from '@/components/ui/user-picker';
import { useToast } from '@/components/ui/toast';
import { api, apiPage, apiBlob, saveBlob } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebounced, useQueryParams } from '@/lib/hooks';

export function Meetings() {
  const params = useQueryParams();
  const { can } = useAuth();
  const [scope, setScope] = useState<'upcoming' | 'live' | 'past'>('upcoming');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const meetings = useQuery({ queryKey: ['meetings', scope, q, page], queryFn: () => apiPage<Meeting>('/meetings', { scope, q, page }) });
  return <div className="mx-auto flex max-w-[1200px] flex-col gap-6 p-6 md:p-8">
    <PageHeader title="Meetings" description="Meet now, plan ahead, and revisit your team's conversations." actions={can('meetings.host') && <><Button variant="secondary" onClick={() => params.set({ new: 'scheduled' })}><CalendarDays className="size-4" />Schedule meeting</Button><Button onClick={() => params.set({ new: 'instant' })}><Video className="size-4" />New meeting</Button></>} />
    <div className="flex flex-wrap items-center justify-between gap-4"><PillTabs label="Meeting status" value={scope} onChange={v => { setScope(v); setPage(1); }} tabs={[{value:'upcoming',label:'Upcoming'},{value:'live',label:'Live'},{value:'past',label:'History'}]} />
    <SearchInput className="w-full sm:w-64" aria-label="Search meetings" placeholder="Search meetings" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div>
    <QueryBoundary query={meetings} isEmpty={d => !d.items.length} empty={<EmptyState title="No meetings here" description="Scheduled meetings and invitations will appear here." />}>{d => <>
      <Card className="overflow-hidden">
        <div className="flex h-14 items-center justify-between border-b border-hairline-soft px-6"><h2 className="text-title-sm">{scope === 'past' ? 'Past meetings' : scope === 'live' ? 'Happening now' : 'Your schedule'}</h2><span className="text-[12px] text-muted">{d.meta.total} meetings</span></div>
        <div className="divide-y divide-hairline-soft">{d.items.map(m => {
          const date=m.scheduledStart??m.createdAt;
          const ended=['ENDED','CANCELLED'].includes(m.status);
          return <div key={m.id} className="flex flex-wrap items-center gap-4 px-5 py-5 md:px-6">
            <div className="flex w-14 shrink-0 flex-col overflow-hidden rounded-lg border border-hairline text-center"><span className="bg-surface-soft py-1 text-[10px] font-medium uppercase tracking-wider text-muted">{new Date(date).toLocaleDateString(undefined,{month:'short'})}</span><span className="py-1 text-title-lg text-ink">{new Date(date).getDate()}</span></div>
            <div className="min-w-0 flex-1"><button className="max-w-full truncate text-left text-body-sm font-semibold text-ink" onClick={()=>params.set({meeting:m.id})}>{m.title}</button><div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted"><span className="inline-flex items-center gap-1.5"><Clock className="size-3.5" />{m.scheduledStart?`${formatDay(date)}, ${formatTime(date)}${m.scheduledEnd?` – ${formatTime(m.scheduledEnd)}`:''}`:'Instant meeting'}</span><span className="hidden md:inline">Hosted by {m.host.name}</span></div></div>
            <div className="hidden items-center gap-2 lg:flex"><AvatarStack users={m.participants.map(p=>p.user)} max={3} size="xs" /></div>
            <div className="ml-auto flex items-center gap-2">{m.status==='LIVE'&&<Badge tone="success">Live</Badge>}<Button variant="secondary" size="sm" onClick={()=>params.set({meeting:m.id})}>{ended?'View recap':'Details'}</Button>{!ended&&<ButtonLink size="sm" href={`/meet/${m.code}`}><Video className="size-3.5" />Join</ButtonLink>}</div>
          </div>;
        })}</div><Pagination meta={d.meta} onPage={setPage} className="border-t border-hairline-soft" />
      </Card>
    </>}</QueryBoundary>
    {params.get('new') && <NewMeeting scheduled={params.get('new') !== 'instant'} onClose={() => params.set({ new: null })} onCreated={m => params.set({ new: null, meeting: m.id })} />}
    {params.get('meeting') && <MeetingDetails id={params.get('meeting')!} onClose={() => params.set({ meeting: null })} />}
  </div>;
}

function NewMeeting({ scheduled, onClose, onCreated }: { scheduled: boolean; onClose: () => void; onCreated: (m: Meeting) => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [people, setPeople] = useState<UserSummary[]>([]);
  const form = useForm<CreateMeetingInput>({ resolver: zodResolver(createMeetingSchema), defaultValues: { title: '', visibility: 'PRIVATE', waitingRoom: true, participantIds: [] } });
  const create = useMutation({ mutationFn: (body: CreateMeetingInput) => api<Meeting>('/meetings', { body }), onError: toast.error, onSuccess: m => { void qc.invalidateQueries({queryKey:['meetings']}); void qc.invalidateQueries({queryKey:['dashboard']}); onCreated(m); } });
  return <Modal open onClose={onClose} title={scheduled ? 'Schedule meeting' : 'New meeting'} description={scheduled?'Set a time and bring the right people together.':'Create a private space to talk with your team.'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="new-meeting" loading={create.isPending}>{scheduled?'Schedule meeting':'Create meeting'}</Button></>}><form id="new-meeting" className="space-y-5" onSubmit={form.handleSubmit(v => create.mutate(v))}>
    <Field label="Title" error={form.formState.errors.title?.message}>{a => <Input {...a} {...form.register('title')} autoFocus />}</Field>
    <Field label="Description">{a => <Textarea {...a} {...form.register('description')} />}</Field>
    {scheduled && <div className="grid gap-4 sm:grid-cols-2"><Field label="Starts" error={form.formState.errors.scheduledStart?.message}>{a => <Input {...a} type="datetime-local" required {...form.register('scheduledStart', { setValueAs: v => v ? new Date(v).toISOString() : undefined })} />}</Field><Field label="Ends" error={form.formState.errors.scheduledEnd?.message}>{a => <Input {...a} type="datetime-local" required {...form.register('scheduledEnd', { setValueAs: v => v ? new Date(v).toISOString() : undefined })} />}</Field></div>}
    <Field label="Visibility">{a => <Select {...a} {...form.register('visibility')}><option value="PRIVATE">Invited people</option><option value="TEAM">Company team</option></Select>}</Field>
    <Field label="Invite people">{a => <UserPicker {...a} value={people} onChange={v => { setPeople(v); form.setValue('participantIds',v.map(p => p.id)); }} />}</Field>
    <label className="flex items-start gap-3 rounded-lg bg-surface-soft p-4 text-body-sm"><input className="mt-1 accent-ink" type="checkbox" {...form.register('waitingRoom')} /><span><span className="block font-medium text-ink">Waiting room</span><span className="mt-0.5 block text-[12px] text-muted">Approve people before they enter the meeting.</span></span></label>
  </form></Modal>;
}

function MeetingDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast(); const confirm = useConfirm(); const qc = useQueryClient();
  const [tab,setTab]=useState('overview');
  const meeting = useQuery({queryKey:['meetings','detail',id],queryFn:() => api<MeetingDetail>(`/meetings/${id}`)});
  const cancel = useMutation({mutationFn:() => api(`/meetings/${id}`,{method:'DELETE'}),onError:toast.error,onSuccess:() => { void qc.invalidateQueries({queryKey:['meetings']}); onClose(); }});
  const m=meeting.data;
  const active=!!m&&!['ENDED','CANCELLED'].includes(m.status);
  return <Modal open onClose={onClose} title={m?.title??'Meeting details'} description={m?.scheduledStart?formatDateTime(m.scheduledStart):'Instant meeting'} size="lg" footer={<>
    {m?.canManage&&active&&<Button variant="ghost" className="mr-auto text-error" disabled={cancel.isPending} onClick={async()=>{if(await confirm({title:'Cancel meeting?',message:'Invitees will be notified.'}))cancel.mutate();}}>Cancel meeting</Button>}
    {m&&<Button variant="secondary" onClick={()=>void navigator.clipboard.writeText(`${location.origin}/meet/${m.code}`).then(()=>toast.success('Link copied')).catch(toast.error)}><Copy className="size-4" />Copy link</Button>}
    {active&&<ButtonLink href={`/meet/${m!.code}`}><Video className="size-4" />Join meeting</ButtonLink>}
  </>}><QueryBoundary query={meeting}>{m=><div className="space-y-5">
    <PillTabs label="Meeting details" value={tab} onChange={setTab} tabs={[{value:'overview',label:'Overview'},{value:'people',label:'People',count:m.participants.length},{value:'notes',label:'Notes'},{value:'recordings',label:'Recordings',count:m.recordings.length}]} />
    {tab==='overview'&&<div className="space-y-5"><div className="grid gap-4 rounded-lg bg-surface-soft p-5 sm:grid-cols-2"><div><p className="mb-2 text-[12px] text-muted">Hosted by</p><div className="flex items-center gap-2"><Avatar user={m.host} size="sm" /><span className="text-body-sm font-medium">{m.host.name}</span></div></div><div><p className="mb-2 text-[12px] text-muted">Status</p><Badge tone={m.status==='LIVE'?'success':'neutral'}>{m.status[0]+m.status.slice(1).toLowerCase()}</Badge></div><div><p className="mb-2 text-[12px] text-muted">When</p><p className="flex items-center gap-2 text-body-sm"><CalendarDays className="size-4 text-muted" />{m.scheduledStart?formatDay(m.scheduledStart):'Meet anytime'}</p>{m.scheduledStart&&<p className="ml-6 mt-1 text-[12px] text-muted">{formatTime(m.scheduledStart)}{m.scheduledEnd&&` – ${formatTime(m.scheduledEnd)}`}</p>}</div><div><p className="mb-2 text-[12px] text-muted">Access</p><p className="text-body-sm">{m.visibility==='PRIVATE'?'Invited people':'Team meeting'}</p><p className="mt-1 text-[12px] text-muted">{m.waitingRoom?'Waiting room enabled':'No waiting room'}</p></div></div>{m.description&&<section><h3 className="mb-2 text-title-sm">About this meeting</h3><p className="whitespace-pre-wrap text-body-sm leading-relaxed text-muted">{m.description}</p></section>}<div className="flex items-center justify-between gap-3 rounded-lg border border-hairline p-4"><div className="flex items-center gap-3"><AvatarStack users={m.participants.map(p=>p.user)} max={4} size="sm" /><span className="text-[12px] text-muted">{m.participants.length} invited</span></div><Button size="sm" variant="ghost" onClick={()=>setTab('people')}>View people</Button></div></div>}
    {tab==='people'&&<div><div className="mb-3 flex items-center justify-between"><h3 className="text-title-sm">Participants</h3><span className="text-[12px] text-muted">{m.participants.length} people</span></div><div className="scroll-quiet max-h-[340px] overflow-y-auto rounded-lg border border-hairline">{m.participants.map(p=><div key={p.user.id} className="flex items-center gap-3 border-b border-hairline-soft px-4 py-3 last:border-0"><Avatar user={p.user} size="sm" /><div className="min-w-0 flex-1"><p className="truncate text-body-sm font-medium">{p.user.name}</p><p className="mt-0.5 text-[11px] text-muted">{p.role==='HOST'?'Meeting host':p.joinedAt?`Joined at ${formatTime(p.joinedAt)}`:p.user.title??'Invited participant'}</p></div><Badge tone={p.status==='ADMITTED'?'success':'neutral'}>{p.status==='ADMITTED'?'In meeting':p.status[0]+p.status.slice(1).toLowerCase()}</Badge></div>)}</div></div>}
    {tab==='notes'&&(m.canManage?<MeetingNotes meeting={m} />:<div className="space-y-5">{m.summary?<section><h3 className="mb-2 text-title-sm">Summary</h3><p className="whitespace-pre-wrap text-body-sm text-muted">{m.summary}</p></section>:<EmptyState title="No notes yet" description="Notes shared by the host will appear here." />}{m.transcript&&<section><h3 className="mb-2 text-title-sm">Transcript</h3><p className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg bg-surface-soft p-4 text-body-sm">{m.transcript}</p></section>}</div>)}
    {tab==='recordings'&&(m.recordings.length?<div className="divide-y divide-hairline-soft rounded-lg border border-hairline">{m.recordings.map(r=><div key={r.id} className="flex items-center gap-3 p-4"><span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-soft"><Video className="size-4 text-muted" /></span><div className="flex-1"><p className="text-body-sm font-medium">Meeting recording</p><p className="mt-1 text-[12px] text-muted">{formatDateTime(r.startedAt)} · {r.status.toLowerCase()}</p></div>{r.status==='READY'&&<IconButton label="Download recording" onClick={()=>void apiBlob(`/meetings/${id}/recordings/${r.id}`).then(b=>saveBlob(b,`${m.title}.mp4`)).catch(toast.error)}><Download /></IconButton>}</div>)}</div>:<EmptyState icon={<Video />} title="No recordings" description="Recordings will appear here once they have finished processing." />)}
  </div>}</QueryBoundary></Modal>;
}

function MeetingNotes({meeting}:{meeting:MeetingDetail}) {
  const toast=useToast();const qc=useQueryClient();
  const form=useForm({resolver:zodResolver(updateMeetingSchema),defaultValues:{summary:meeting.summary??'',transcript:meeting.transcript??''}});
  const save=useMutation({mutationFn:(body:unknown)=>api(`/meetings/${meeting.id}`,{method:'PATCH',body}),onError:toast.error,onSuccess:()=>{void qc.invalidateQueries({queryKey:['meetings']});toast.success('Notes saved');}});
  return <form className="space-y-4" onSubmit={form.handleSubmit(v=>save.mutate(v))}><Field label="Summary" error={form.formState.errors.summary?.message}>{a=><Textarea {...a} {...form.register('summary')} />}</Field><Field label="Transcript" error={form.formState.errors.transcript?.message}>{a=><Textarea {...a} {...form.register('transcript')} />}</Field><div className="flex justify-end"><Button type="submit" loading={save.isPending}>Save notes</Button></div></form>;
}
