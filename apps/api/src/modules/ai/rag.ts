import { prisma } from '@companyos/database';
import type { Citation } from '@companyos/shared';
import type { AuthUser } from '../../lib/auth';
import { logger } from '../../lib/logger';
import { readObject } from '../../lib/storage';
import { visibleDocuments } from '../documents';

// ---- ingestion: extract -> chunk -> embed -----------------------------------

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Returns plain text, or null for formats we cannot read (images, video, spreadsheets, legacy Office...). */
export async function extractText(data: Buffer, mimeType: string, name: string): Promise<string | null> {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mimeType.startsWith('text/') || ['txt', 'md', 'csv', 'json', 'log', 'vtt', 'srt'].includes(ext)) return data.toString('utf8');
  if (mimeType === 'application/pdf' || ext === 'pdf') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    const { text } = await pdfText(await getDocumentProxy(new Uint8Array(data)), { mergePages: true });
    return text;
  }
  if (mimeType === DOCX || ext === 'docx') {
    const mammoth = await import('mammoth');
    return (await mammoth.extractRawText({ buffer: data })).value;
  }
  return null;
}

/** Splits on paragraph boundaries into ~1200-character chunks with a little overlap for context. */
export function chunkText(text: string, size = 1200, overlap = 150): string[] {
  const clean = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let current = '';
  for (const para of clean.split(/\n\n/)) {
    // A single oversized paragraph is cut on sentence boundaries, then hard-cut as a last resort.
    const pieces = para.length > size ? para.match(new RegExp(`[\\s\\S]{1,${size}}(?:[.!?]\\s|$)|[\\s\\S]{1,${size}}`, 'g')) ?? [para] : [para];
    for (const piece of pieces) {
      if (current && current.length + piece.length + 2 > size) {
        chunks.push(current.trim());
        current = current.slice(-overlap);
      }
      current += (current ? '\n\n' : '') + piece;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

const DIMS = 256;
const STOP = new Set('a an and are as at be but by for from has have i if in into is it its of on or our that the their them they this to was we were what when where which who will with you your'.split(' '));
const tokenize = (text: string) => text.toLowerCase().match(/[a-z0-9]{2,}/g)?.filter((t) => !STOP.has(t)) ?? [];

// ponytail: a local feature-hashing embedding (bag of words -> 256 signed buckets, tf-damped, L2-normalised).
// It needs no credentials and is deterministic, but it matches shared vocabulary, not meaning. To upgrade,
// replace this one function with an embedding-model call and move `embedding` to a pgvector column with an
// ANN index; ingestion and retrieval below stay as they are.
export function embed(text: string): number[] {
  const v = new Array<number>(DIMS).fill(0);
  const counts = new Map<string, number>();
  for (const t of tokenize(text)) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [token, n] of counts) {
    let h = 2166136261; // FNV-1a
    for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 16777619);
    v[(h >>> 1) % DIMS]! += (h & 1 ? 1 : -1) * Math.sqrt(n);
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);

/** Background job: (re)build the retrieval index for a document's current version. */
export async function ingestDocument(documentId: string) {
  const doc = await prisma.document.findFirst({ where: { id: documentId, deletedAt: null }, select: { id: true, name: true, version: true, versions: { orderBy: { version: 'desc' }, take: 1 } } });
  const version = doc?.versions[0];
  if (!doc || !version) return;
  let text: string | null = null;
  try {
    text = await extractText(await readObject(version.storageKey), version.mimeType, doc.name);
  } catch (err) {
    logger.warn({ err, documentId }, 'text extraction failed; document left unindexed');
  }
  const chunks = text ? chunkText(text) : [];
  await prisma.$transaction([
    prisma.documentChunk.deleteMany({ where: { documentId } }),
    prisma.documentChunk.createMany({ data: chunks.map((content, index) => ({ documentId, index, content, embedding: embed(content) })) }),
    // Only stamp the version we actually indexed, in case a newer upload raced this job.
    prisma.document.updateMany({ where: { id: documentId, version: doc.version }, data: { indexedAt: chunks.length ? new Date() : null } }),
  ]);
}

// ---- retrieval --------------------------------------------------------------

export interface Passage extends Omit<Citation, 'index'> { score: number }

/**
 * Permission-aware vector search: only chunks of documents the user may open are ever scored, so an
 * answer can never quote something the asker could not read themselves.
 * ponytail: scores every visible chunk in process (fine to ~50k chunks); the pgvector upgrade above removes this scan.
 */
export async function retrieve(user: AuthUser, query: string, k = 6, documentId?: string): Promise<Passage[]> {
  const q = embed(query);
  const chunks = await prisma.documentChunk.findMany({
    where: { document: { AND: [visibleDocuments(user), documentId ? { id: documentId } : {}] } },
    select: { content: true, embedding: true, document: { select: { id: true, name: true } } },
  });
  return chunks
    .map((c) => ({ documentId: c.document.id, documentName: c.document.name, snippet: c.content, score: dot(q, c.embedding) }))
    .filter((p) => p.score > 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/** Full indexed text of one document the user may open (null when it has no extractable text). */
export async function documentText(user: AuthUser, documentId: string) {
  const doc = await prisma.document.findFirst({ where: { AND: [visibleDocuments(user), { id: documentId }] }, select: { id: true, name: true, chunks: { orderBy: { index: 'asc' }, select: { content: true } } } });
  if (!doc) return null;
  return { id: doc.id, name: doc.name, text: doc.chunks.length ? doc.chunks.map((c) => c.content).join('\n\n') : null };
}
