'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, FileSearch, FileText, ListChecks, NotebookPen } from 'lucide-react';
import { useState } from 'react';
import type { AiMode, DocumentItem, Meeting, MeetingDetail } from '@companyos/shared';
import { Button } from '@/components/ui/button';
import { PillTabs, QueryBoundary, SkeletonRows } from '@/components/ui/display';
import { FileIcon } from '@/components/ui/file';
import { Field, SearchInput, Textarea } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { api, apiPage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebounced } from '@/lib/hooks';
import { cn, formatDay, timeAgo } from '@/lib/utils';

/** One request to the assistant. `preview` is how the user's side of it reads in the thread while waiting. */
export interface SendInput { content: string; mode: AiMode; documentId?: string; meetingId?: string; preview: string }

export type QuickAction = 'ask' | 'summarize' | 'meeting_notes' | 'action_items';

interface ActionSpec {
  label: string; icon: React.ReactNode; mode: AiMode; description: string; submit: string;
  /** Prompt prefix the API stores for this mode (see the AI routes), mirrored so the optimistic message matches. */
  verb?: string;
  /** Meeting transcripts are a possible source. */
  meetings?: boolean;
  prompt: { label: string; placeholder: string; required?: boolean };
}
const extra = { label: 'Extra instruction (optional)', placeholder: 'For example: focus on deadlines and owners' };
export const QUICK_ACTIONS: Record<QuickAction, ActionSpec> = {
  ask: { label: 'Ask about a document', icon: <FileSearch />, mode: 'chat', description: 'The answer uses only the document you choose.', submit: 'Ask', prompt: { label: 'Question', placeholder: 'What do you want to know?', required: true } },
  summarize: { label: 'Summarize a document', icon: <FileText />, mode: 'summarize_document', verb: 'Summarize', description: 'A short overview followed by the key points.', submit: 'Summarize', prompt: extra },
  meeting_notes: { label: 'Meeting notes', icon: <NotebookPen />, mode: 'meeting_notes', verb: 'Write meeting notes for', meetings: true, description: 'A summary, the decisions made and the open questions, from a transcript.', submit: 'Write notes', prompt: extra },
  action_items: { label: 'Extract action items', icon: <ListChecks />, mode: 'action_items', verb: 'Extract action items from', meetings: true, description: 'Tasks with their owner and due date where the source states them.', submit: 'Extract', prompt: extra },
};

const preview = (spec: ActionSpec, sourceName: string, content: string) => (spec.verb ? `${spec.verb} “${sourceName}”${content ? ` — ${content}` : ''}` : content);
const transcriptName = (m: Pick<Meeting, 'title'>) => `${m.title} (transcript)`;

const rowClass = 'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-surface-soft';
const RowText = ({ title, meta }: { title: string; meta: string }) => (
  <span className="min-w-0 flex-1">
    <span className="block truncate text-body-sm font-medium text-ink">{title}</span>
    <span className="block truncate text-caption font-normal text-muted">{meta}</span>
  </span>
);

/** Recent documents, or a search by name. Only documents the user can open are ever returned. */
function DocumentPicker({ value, onChange }: { value: DocumentItem | null; onChange: (doc: DocumentItem | null) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const docs = useQuery({
    queryKey: ['documents', 'picker', q],
    queryFn: () => apiPage<DocumentItem>('/documents', q ? { q, pageSize: 8 } : { view: 'recent', pageSize: 8 }),
    placeholderData: keepPreviousData,
  });
  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-md border border-hairline p-2.5">
        <FileIcon mimeType={value.mimeType} name={value.name} />
        <RowText title={value.name} meta={`Updated ${timeAgo(value.updatedAt)} · ${value.owner.name}`} />
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>Change</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <SearchInput value={text} onChange={(e) => setText(e.target.value)} placeholder="Search documents by name" aria-label="Search documents" />
      <QueryBoundary
        query={docs} loading={<SkeletonRows rows={3} />} isEmpty={(d) => d.items.length === 0}
        empty={<p className="text-body-sm py-4 text-center text-muted">{q ? 'No documents match that name.' : 'There are no documents you can open yet.'}</p>}
      >
        {(d) => (
          <ul aria-label={q ? 'Matching documents' : 'Recent documents'}>
            {d.items.map((doc) => (
              <li key={doc.id}>
                <button type="button" onClick={() => onChange(doc)} className={rowClass}>
                  <FileIcon mimeType={doc.mimeType} name={doc.name} />
                  <RowText title={doc.name} meta={`Updated ${timeAgo(doc.updatedAt)} · ${doc.owner.name}`} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </QueryBoundary>
    </div>
  );
}

/** Past meetings that have a transcript to work from. */
function MeetingPicker({ value, onChange }: { value: Meeting | null; onChange: (m: Meeting) => void }) {
  // ponytail: looks at the 100 most recent past meetings only; add a title search (GET /meetings?q=) if people need older ones.
  const meetings = useQuery({ queryKey: ['meetings', 'past', 'for-assistant'], queryFn: () => apiPage<Meeting>('/meetings', { scope: 'past', pageSize: 100 }) });
  return (
    <QueryBoundary query={meetings} loading={<SkeletonRows rows={3} />}>
      {(d) => {
        const usable = d.items.filter((m) => m.hasTranscript);
        if (!usable.length) return <p className="text-body-sm rounded-md bg-surface-soft p-4 text-body">None of your past meetings has a transcript yet. Add one on the meeting’s page in Meetings, or switch to Document and use a file instead.</p>;
        return (
          <ul aria-label="Past meetings with a transcript">
            {usable.map((m) => (
              <li key={m.id}>
                <button type="button" aria-pressed={value?.id === m.id} onClick={() => onChange(m)} className={cn(rowClass, value?.id === m.id && 'bg-surface-card')}>
                  <RowText title={m.title} meta={`${formatDay(m.endedAt ?? m.scheduledStart ?? m.createdAt)} · hosted by ${m.host.name}`} />
                  {value?.id === m.id && <Check className="size-4 shrink-0 text-ink" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        );
      }}
    </QueryBoundary>
  );
}

/** Dialog behind each quick action: choose the source, optionally add an instruction, send. Mount it only while open. */
export function QuickActionDialog({ action, onClose, onSend }: { action: QuickAction; onClose: () => void; onSend: (input: SendInput) => void }) {
  const spec = QUICK_ACTIONS[action];
  const { can } = useAuth();
  const canMeet = Boolean(spec.meetings) && can('meetings.use');
  const [source, setSource] = useState<'meeting' | 'document'>(canMeet ? 'meeting' : 'document');
  const [doc, setDoc] = useState<DocumentItem | null>(null);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [content, setContent] = useState('');

  const text = content.trim();
  const chosen = source === 'meeting' ? meeting : doc;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen || (spec.prompt.required && !text)) return;
    onSend({
      content: text, mode: spec.mode,
      ...(source === 'meeting' ? { meetingId: chosen.id, preview: preview(spec, transcriptName(meeting!), text) } : { documentId: chosen.id, preview: preview(spec, doc!.name, text) }),
    });
    onClose();
  };

  return (
    <Modal
      open onClose={onClose} title={spec.label} description={spec.description}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="quick-action-form" disabled={!chosen || (spec.prompt.required && !text)}>{spec.submit}</Button></>}
    >
      <form id="quick-action-form" className="flex flex-col gap-4" onSubmit={submit}>
        {canMeet && <PillTabs label="Source" className="self-start" value={source} onChange={setSource} tabs={[{ value: 'meeting', label: 'Meeting transcript' }, { value: 'document', label: 'Document' }]} />}
        {source === 'meeting' ? <MeetingPicker value={meeting} onChange={setMeeting} /> : <DocumentPicker value={doc} onChange={setDoc} />}
        <Field label={spec.prompt.label}>
          {(a) => <Textarea {...a} rows={2} maxLength={8000} value={content} onChange={(e) => setContent(e.target.value)} placeholder={spec.prompt.placeholder} />}
        </Field>
      </form>
    </Modal>
  );
}

/** Arriving from a meeting (`/assistant?meeting=<id>`): one click to notes or action items for that meeting. */
export function MeetingShortcut({ meetingId, onClose, onSend }: { meetingId: string; onClose: () => void; onSend: (input: SendInput) => void }) {
  const meeting = useQuery({ queryKey: ['meetings', 'detail', meetingId], queryFn: () => api<MeetingDetail>(`/meetings/${meetingId}`) });
  const run = (action: 'meeting_notes' | 'action_items') => {
    if (!meeting.data) return;
    const spec = QUICK_ACTIONS[action];
    onSend({ content: '', mode: spec.mode, meetingId: meeting.data.id, preview: preview(spec, transcriptName(meeting.data), '') });
    onClose();
  };
  return (
    <Modal
      open onClose={onClose} title="Work from this meeting" size="sm"
      footer={meeting.data?.hasTranscript
        ? <><Button variant="secondary" onClick={() => run('action_items')}>Action items</Button><Button autoFocus onClick={() => run('meeting_notes')}>Meeting notes</Button></>
        : <Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <QueryBoundary query={meeting}>
        {(m) => (
          <p className="text-body-sm text-body">
            {m.hasTranscript
              ? <>The assistant can write notes or pull out the action items from the transcript of <span className="font-medium text-ink">{m.title}</span>.</>
              : <><span className="font-medium text-ink">{m.title}</span> has no transcript yet. Add one on the meeting’s page first, then come back.</>}
          </p>
        )}
      </QueryBoundary>
    </Modal>
  );
}
