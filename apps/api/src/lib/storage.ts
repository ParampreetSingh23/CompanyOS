import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../env';
import { logger } from './logger';

/**
 * Object storage. Browsers never receive bucket URLs or credentials: every byte is uploaded to and
 * streamed from the API, which authorizes each request.
 * ponytail: API-proxied transfers cap throughput at the API tier; add short-lived presigned URLs
 * (issued after the same permission check) if large-file traffic demands it.
 */
export interface Storage {
  put(key: string, filePath: string, mimeType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  copy(from: string, to: string): Promise<void>;
  delete(key: string): Promise<void>;
}

function s3Storage(bucket: string): Storage {
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
      ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
      : undefined, // fall back to the SDK's default chain (IAM role, etc.)
  });
  return {
    async put(key, filePath, mimeType) {
      const { size } = await stat(filePath);
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: createReadStream(filePath), ContentLength: size, ContentType: mimeType }));
    },
    async get(key) {
      const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return out.Body as Readable;
    },
    async copy(from, to) {
      await client.send(new CopyObjectCommand({ Bucket: bucket, Key: to, CopySource: `${bucket}/${encodeURIComponent(from)}` }));
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}

/** Development fallback used when S3_BUCKET is not configured. */
function localStorage(root: string): Storage {
  const resolve = (key: string) => {
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error('Invalid storage key');
    return full;
  };
  return {
    async put(key, filePath) {
      const dest = resolve(key);
      await mkdir(path.dirname(dest), { recursive: true });
      await pipeline(createReadStream(filePath), createWriteStream(dest));
    },
    async get(key) {
      const file = resolve(key);
      await stat(file);
      return createReadStream(file);
    },
    async copy(from, to) {
      await mkdir(path.dirname(resolve(to)), { recursive: true });
      await copyFile(resolve(from), resolve(to));
    },
    async delete(key) {
      await rm(resolve(key), { force: true });
    },
  };
}

export const storageDriver = env.S3_BUCKET ? 's3' : 'local';
export const storage: Storage = env.S3_BUCKET ? s3Storage(env.S3_BUCKET) : localStorage(env.storageDir);
if (storageDriver === 'local') {
  const log = env.isProd ? logger.warn.bind(logger) : logger.info.bind(logger);
  log(`S3_BUCKET is not set: storing files on local disk at ${env.storageDir}`);
}

export async function readObject(key: string, maxBytes = 50 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of await storage.get(key)) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Object too large to read into memory');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

// Types a browser may render in place. Everything else (HTML, SVG, scripts...) is forced to download
// so uploaded content can never execute on the API's origin.
const INLINE_SAFE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|mp4)|text\/(plain|csv))$/;

/** Streams a stored object to an already-authorized caller. */
export async function sendObject(res: Response, key: string, file: { name: string; mimeType: string; size: number }, download = false) {
  const stream = await storage.get(key);
  const inline = !download && INLINE_SAFE.test(file.mimeType);
  res.set({
    'Content-Type': inline ? file.mimeType : 'application/octet-stream',
    'Content-Length': String(file.size),
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Cache-Control': 'private, no-store',
  });
  await pipeline(stream, res);
}
