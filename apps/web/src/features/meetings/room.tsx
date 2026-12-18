'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { LiveKitRoom, VideoConference, useMediaDevices, usePreviewTracks } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { ArrowLeft, Check, Clock, Copy, Mic, MicOff, PhoneOff, ShieldCheck, Users, Video, VideoOff, X } from 'lucide-react';
import '@livekit/components-styles';
import type { JoinResult, MeetingDetail, UserSummary } from '@companyos/shared';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { useSocketEvent } from '@/lib/socket';
import { Button, ButtonLink, IconButton } from '@/components/ui/button';
import { Avatar, AvatarStack, Badge, EmptyState, QueryBoundary } from '@/components/ui/display';
import { Field, Select } from '@/components/ui/form';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { cn, formatDateTime } from '@/lib/utils';

type Devices = { audio: boolean; video: boolean; audioId: string; videoId: string };

export function MeetingRoom({ code }: { code: string }) {
  const toast = useToast(); const confirm = useConfirm();
  const [session,setSession] = useState<JoinResult | null>(null);
  const [devices,setDevices] = useState<Devices>({audio:false,video:false,audioId:'default',videoId:'default'});
  const [manage,setManage] = useState(false);
  const [connected,setConnected] = useState(false);
  const meeting = useQuery({queryKey:['meetings','room',code],queryFn:() => api<MeetingDetail>(`/meetings/${code}`),refetchInterval:10000});
  const join = useMutation({mutationFn:() => api<JoinResult>(`/meetings/${code}/join`,{method:'POST'}),onSuccess:setSession,onError:toast.error});
  const action = useMutation({mutationFn:({path,body,method='POST'}:{path:string;body?:unknown;method?:string}) => api(`/meetings/${code}/${path}`,{method,body}),onSuccess:() => { void meeting.refetch(); void waiting.refetch(); },onError:toast.error});
  const waiting = useQuery({queryKey:['meetings','waiting',code],queryFn:() => api<UserSummary[]>(`/meetings/${code}/waiting`),enabled:meeting.data?.canManage === true,refetchInterval:5000});
  useSocketEvent('meeting:admission', e => { if(e.meetingId === meeting.data?.id) { if(e.admitted) join.mutate(); else setSession({status:'DENIED'}); } });
  useSocketEvent('meeting:ended',e => { if(e.meetingId === meeting.data?.id) { setSession(null); void meeting.refetch(); } });
  const leave = () => { setConnected(false); setSession(null); void api(`/meetings/${code}/leave`,{method:'POST'}).catch(toast.error); };
  return <div className="flex min-h-full flex-col p-6 md:p-8"><QueryBoundary query={meeting}>{m => <>
    <header className="flex flex-wrap items-center justify-between gap-4"><div className="flex items-center gap-3"><ButtonLink href="/meetings" variant="ghost" size="sm"><ArrowLeft className="size-4" />Meetings</ButtonLink><span className="h-5 w-px bg-hairline" /><span className="text-[13px] text-muted">{session?.status==='ADMITTED'?'In meeting':'Meeting lobby'}</span></div><Button variant="secondary" size="sm" onClick={()=>void navigator.clipboard.writeText(location.href).then(()=>toast.success('Meeting link copied')).catch(toast.error)}><Copy className="size-3.5" />Copy invite link</Button></header>
    {['ENDED','CANCELLED'].includes(m.status) ? <div className="flex flex-1 items-center justify-center py-24"><EmptyState icon={<PhoneOff />} title="This meeting has ended" description="You can find its notes, attendance and recordings in meeting history." action={<ButtonLink href={`/meetings?meeting=${m.id}`}>View meeting details</ButtonLink>} /></div> : session?.status === 'ADMITTED' ? <div className="mt-6 flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><h1 className="text-title-lg">{m.title}</h1><Badge tone={connected?'success':'neutral'}>{connected?'Connected':'Connecting…'}</Badge></div>{m.canManage&&<div className="flex gap-2"><Button variant="secondary" size="sm" onClick={()=>setManage(true)}><Users className="size-4" />Participants{waiting.data?.length?` (${waiting.data.length} waiting)`:''}</Button><Button variant="secondary" size="sm" disabled={action.isPending} onClick={()=>action.mutate({path:m.recordings.some(r=>r.status==='RECORDING')?'recording/stop':'recording/start'})}>{m.recordings.some(r=>r.status==='RECORDING')?'Stop recording':'Record'}</Button><Button variant="danger" size="sm" onClick={async()=>{if(await confirm({title:'End for everyone?',message:'All participants will be disconnected.'})){try{await action.mutateAsync({path:'end'});setSession(null);}catch{}}}}>End meeting</Button></div>}</div>
      <LiveKitRoom token={session.token} serverUrl={session.url} connect audio={devices.audio?{deviceId:devices.audioId}:false} video={devices.video?{deviceId:devices.videoId}:false} onConnected={()=>setConnected(true)} onDisconnected={leave} onError={toast.error} data-lk-theme="default" style={{height:'calc(100dvh - 15rem)',minHeight:480}} className="shrink-0 overflow-hidden rounded-xl"><VideoConference /></LiveKitRoom>
    </div> : <MeetingLobby meeting={m} devices={devices} onDevices={setDevices} status={session?.status} joining={join.isPending} onJoin={()=>join.mutate()} />}
    {m.canManage&&manage&&<Modal open onClose={()=>setManage(false)} title="Participants" size="md"><div className="space-y-5">{!!waiting.data?.length&&<section><h3 className="mb-3 text-caption text-muted">Waiting to join</h3>{waiting.data.map(u=><div key={u.id} className="flex items-center gap-3 border-b border-hairline-soft py-3"><Avatar user={u} size="sm" /><span className="flex-1 text-body-sm">{u.name}</span><IconButton label={`Admit ${u.name}`} onClick={()=>action.mutate({path:'admit',body:{userId:u.id,admit:true}})}><Check /></IconButton><IconButton label={`Deny ${u.name}`} onClick={()=>action.mutate({path:'admit',body:{userId:u.id,admit:false}})}><X /></IconButton></div>)}</section>}<section><h3 className="mb-3 text-caption text-muted">In the meeting</h3>{m.participants.filter(p=>p.status==='ADMITTED').map(p=><div key={p.user.id} className="flex items-center gap-3 border-b border-hairline-soft py-3"><Avatar user={p.user} size="sm" /><span className="flex-1 text-body-sm">{p.user.name}</span>{p.role==='HOST'?<Badge>Host</Badge>:<><IconButton label={`Mute ${p.user.name}`} onClick={()=>action.mutate({path:`participants/${p.user.id}/mute`})}><MicOff /></IconButton><IconButton label={`Remove ${p.user.name}`} onClick={async()=>{if(await confirm({title:'Remove participant?',message:`Remove ${p.user.name} from this meeting?`}))action.mutate({path:`participants/${p.user.id}`,method:'DELETE'});}}><X /></IconButton></>}</div>)}</section></div></Modal>}
  </>}</QueryBoundary></div>;
}

function MeetingLobby({meeting,devices,onDevices,status,joining,onJoin}:{meeting:MeetingDetail;devices:Devices;onDevices:(v:Devices)=>void;status?:JoinResult['status'];joining:boolean;onJoin:()=>void}) {
  const me=useMe(); const [deviceError,setDeviceError]=useState<string|null>(null);
  const onError=useCallback((e:Error)=>setDeviceError(e.message),[]);
  const tracks=usePreviewTracks({audio:devices.audio?{deviceId:devices.audioId}:false,video:devices.video?{deviceId:devices.videoId}:false},onError);
  const cameras=useMediaDevices({kind:'videoinput',onError}); const microphones=useMediaDevices({kind:'audioinput',onError});
  const video=useRef<HTMLVideoElement>(null);
  const videoTrack=tracks?.find(t=>t.kind===Track.Kind.Video);
  useEffect(()=>{const el=video.current;if(!el||!videoTrack||!devices.video)return;videoTrack.attach(el);return()=>{videoTrack.detach(el);};},[videoTrack,devices.video]);
  const change=(values:Partial<Devices>)=>{setDeviceError(null);onDevices({...devices,...values});};
  return <div className="mx-auto grid w-full max-w-[1100px] flex-1 items-center gap-8 py-10 lg:grid-cols-[1.4fr_1fr] lg:gap-12 lg:py-16">
    <section aria-label="Camera and microphone preview" className="min-w-0">
      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-surface-dark text-on-dark">
        {devices.video&&videoTrack&&!deviceError?<video ref={video} autoPlay muted playsInline className="absolute inset-0 h-full w-full -scale-x-100 object-cover" />:<div className="flex flex-col items-center gap-4"><Avatar user={me} size="xl" /><span className="text-[13px] text-on-dark-soft">{deviceError?'Camera unavailable':devices.video?'Starting your camera…':'Your camera is off'}</span></div>}
        <span className="absolute left-4 top-4 rounded-md bg-surface-dark-elevated px-2.5 py-1 text-[12px]">You</span>
        <div className="absolute inset-x-0 bottom-5 flex items-center justify-center gap-3"><button aria-label={devices.audio?'Turn microphone off':'Turn microphone on'} aria-pressed={devices.audio} onClick={()=>change({audio:!devices.audio})} className={cn('flex size-11 items-center justify-center rounded-full border',devices.audio?'border-on-dark-soft/30 bg-surface-dark-elevated text-on-dark':'border-hairline bg-canvas text-ink')}>{devices.audio?<Mic className="size-5" />:<MicOff className="size-5" />}</button><button aria-label={devices.video?'Turn camera off':'Turn camera on'} aria-pressed={devices.video} onClick={()=>change({video:!devices.video})} className={cn('flex size-11 items-center justify-center rounded-full border',devices.video?'border-on-dark-soft/30 bg-surface-dark-elevated text-on-dark':'border-hairline bg-canvas text-ink')}>{devices.video?<Video className="size-5" />:<VideoOff className="size-5" />}</button></div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2"><Field label="Microphone">{a=><Select {...a} value={devices.audioId} onChange={e=>change({audioId:e.target.value})}><option value="default">Default microphone</option>{microphones.filter(d=>d.deviceId&&d.deviceId!=='default').map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`Microphone ${i+1}`}</option>)}</Select>}</Field><Field label="Camera">{a=><Select {...a} value={devices.videoId} onChange={e=>change({videoId:e.target.value})}><option value="default">Default camera</option>{cameras.filter(d=>d.deviceId&&d.deviceId!=='default').map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`Camera ${i+1}`}</option>)}</Select>}</Field></div>
      {deviceError&&<p role="alert" className="mt-3 rounded-md bg-surface-soft p-3 text-[12px] text-error">Could not access your device: {deviceError}. Check browser permissions or join with your camera and microphone off.</p>}
    </section>
    <section className="flex flex-col items-start"><span className="mb-4 inline-flex items-center gap-1.5 rounded-pill bg-surface-soft px-3 py-1 text-[12px] text-muted"><ShieldCheck className="size-3.5" />{meeting.waitingRoom?'Waiting room enabled':'Team meeting'}</span><h1 className="text-display-md">{status==='WAITING'?'You’re in the waiting room':status==='DENIED'?'Unable to join':'Ready when you are'}</h1><p className="mt-4 text-title-md text-ink">{meeting.title}</p><p className="mt-1 text-body-sm text-muted">Hosted by {meeting.host.name}</p>{meeting.scheduledStart&&<p className="mt-3 flex items-center gap-2 text-[12px] text-muted"><Clock className="size-3.5" />{formatDateTime(meeting.scheduledStart)}</p>}
      {meeting.participants.length>0&&<div className="mt-6 flex items-center gap-3"><AvatarStack users={meeting.participants.map(p=>p.user)} max={4} size="sm" /><span className="text-[12px] text-muted">{meeting.participants.length} invited</span></div>}
      <p className="mb-5 mt-6 max-w-sm text-body-sm leading-relaxed text-muted">{status==='WAITING'?'The host has been notified. You’ll enter automatically once admitted.':status==='DENIED'?'The host declined your request to join this meeting.':'Check your camera and microphone before joining. You can change these settings during the call.'}</p>
      <Button className="min-w-40" loading={joining} disabled={status==='DENIED'} onClick={onJoin}><Video className="size-4" />{status==='WAITING'?'Check admission':'Join meeting'}</Button>
      <p className="mt-4 text-[11px] text-muted-soft">Joining as {me.name}</p>
    </section>
  </div>;
}
