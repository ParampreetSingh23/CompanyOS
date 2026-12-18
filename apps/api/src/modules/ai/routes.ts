import { prisma } from '@companyos/database';
import { aiMessageSchema, type AiConversationDetail, type AiMessage, type AiStatus, type Citation } from '@companyos/shared';
import type { AuthUser } from '../../lib/auth';
import { badRequest, notFound } from '../../lib/errors';
import { createRouter } from '../../lib/http';
import { visibleDocuments } from '../documents';
import { visibleMeetings } from '../meetings';
import { aiProvider } from './provider';
import { documentText, retrieve, type Passage } from './rag';

export const ai = createRouter('AI', '/ai');

// Keeps a single request comfortably inside the model's context window. Longer sources are rejected
// with an explanation rather than silently truncated.
const MAX_SOURCE_CHARS = 600_000;
const messageSelect = { id: true, role: true, content: true, citations: true, createdAt: true } as const;

const ownConversation = async (user: AuthUser, id: string) => {
  const c = await prisma.aIConversation.findFirst({ where: { id, userId: user.id } });
  if (!c) throw notFound('Conversation');
  return c;
};

ai.get('/status', { summary: 'Which AI provider is active and how much is indexed for you', perm: 'ai.use' }, async ({ user }): Promise<AiStatus> => {
  const [indexedDocuments, indexedChunks] = await Promise.all([
    prisma.document.count({ where: { AND: [visibleDocuments(user), { indexedAt: { not: null } }] } }),
    prisma.documentChunk.count({ where: { document: visibleDocuments(user) } }),
  ]);
  return { provider: aiProvider.name, model: aiProvider.model, indexedDocuments, indexedChunks };
});

ai.get('/conversations', { summary: 'Your assistant conversations', perm: 'ai.use' }, ({ user }) =>
  prisma.aIConversation.findMany({ where: { userId: user.id }, orderBy: { updatedAt: 'desc' }, take: 100, select: { id: true, title: true, updatedAt: true } }));

ai.post('/conversations', { summary: 'Start a conversation', perm: 'ai.use' }, ({ user }) =>
  prisma.aIConversation.create({ data: { userId: user.id, title: 'New conversation' }, select: { id: true, title: true, updatedAt: true } }));

ai.get('/conversations/:id', { summary: 'A conversation with its messages', perm: 'ai.use' }, async ({ user, params }): Promise<AiConversationDetail> => {
  const c = await ownConversation(user, params.id!);
  const messages = await prisma.aIMessage.findMany({ where: { conversationId: c.id }, orderBy: { createdAt: 'asc' }, select: messageSelect });
  return { id: c.id, title: c.title, updatedAt: c.updatedAt.toISOString(), messages: messages.map((m) => ({ ...m, citations: m.citations ?? [] })) as unknown as AiMessage[] };
});

ai.delete('/conversations/:id', { summary: 'Delete a conversation', perm: 'ai.use' }, async ({ user, params }) => {
  const c = await ownConversation(user, params.id!);
  await prisma.aIConversation.delete({ where: { id: c.id } });
});

ai.post('/conversations/:id/messages', { summary: 'Ask a question, or summarize a document / meeting transcript', perm: 'ai.use', body: aiMessageSchema, limit: { max: 30, windowSec: 60 } }, async ({ user, body, params }) => {
  const conversation = await ownConversation(user, params.id!);
  let sources: Passage[];
  let prompt = body.content;

  if (body.mode === 'chat') {
    sources = await retrieve(user, body.content, 6, body.documentId);
  } else {
    // Summaries work on one whole source: a document, or a meeting's stored transcript.
    let source: { documentId: string; name: string; text: string | null } | null = null;
    if (body.meetingId) {
      const m = await prisma.meeting.findFirst({ where: { AND: [visibleMeetings(user), { id: body.meetingId }] }, select: { id: true, title: true, transcript: true } });
      if (!m) throw notFound('Meeting');
      if (!m.transcript) throw badRequest('This meeting has no transcript yet. Add one on the meeting page first.');
      source = { documentId: `meeting:${m.id}`, name: `${m.title} (transcript)`, text: m.transcript };
    } else {
      const d = await documentText(user, body.documentId!);
      if (!d) throw notFound('Document');
      source = { documentId: d.id, name: d.name, text: d.text };
    }
    if (!source.text) throw badRequest('That file has no readable text (it may still be indexing, or its format is not supported for text extraction).');
    if (source.text.length > MAX_SOURCE_CHARS) throw badRequest('That source is too long to summarize in one request. Split it into smaller documents.');
    sources = [{ documentId: source.documentId, documentName: source.name, snippet: source.text, score: 1 }];
    const label = { summarize_document: 'Summarize', meeting_notes: 'Write meeting notes for', action_items: 'Extract action items from' }[body.mode];
    prompt = `${label} “${source.name}”${body.content ? ` — ${body.content}` : ''}`;
  }

  const history = (await prisma.aIMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'desc' }, take: 12, select: { role: true, content: true } }))
    .reverse().map((m) => ({ role: m.role === 'USER' ? ('user' as const) : ('assistant' as const), content: m.content }));
  const answer = await aiProvider.answer({ mode: body.mode, question: body.content, history, sources });

  // Show only the sources the answer actually cites (all of them if it cited none explicitly).
  const cited = new Set([...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]) - 1));
  const citations: Citation[] = sources
    .map((s, i) => ({ index: i + 1, documentId: s.documentId, documentName: s.documentName, snippet: s.snippet.slice(0, 300) }))
    .filter((c) => cited.size === 0 || cited.has(c.index - 1));

  const [userMessage, assistantMessage] = await prisma.$transaction([
    prisma.aIMessage.create({ data: { conversationId: conversation.id, role: 'USER', content: prompt }, select: messageSelect }),
    prisma.aIMessage.create({ data: { conversationId: conversation.id, role: 'ASSISTANT', content: answer, citations: sources.length ? (citations as object[]) : [] }, select: messageSelect }),
    prisma.aIConversation.update({ where: { id: conversation.id }, data: { title: conversation.title === 'New conversation' ? prompt.slice(0, 60) : conversation.title, updatedAt: new Date() } }),
  ]);
  return { messages: [{ ...userMessage, citations: [] }, assistantMessage] as unknown as AiMessage[] };
});
