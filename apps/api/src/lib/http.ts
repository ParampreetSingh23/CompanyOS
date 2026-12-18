import { rm } from 'node:fs/promises';
import os from 'node:os';
import { Router, type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { Prisma } from '@companyos/database';
import type { PageMeta, PermissionKey } from '@companyos/shared';
import { env } from '../env';
import { authenticateToken, type AuthUser } from './auth';
import { AppError, forbidden, unauthorized } from './errors';
import { logger } from './logger';
import { rateLimit } from './redis';

export interface Ctx<B = undefined, Q = undefined> {
  req: Request;
  res: Response;
  /** Undefined only on routes declared `public`. */
  user: AuthUser;
  body: B;
  query: Q;
  params: Record<string, string>;
  /** Present on `upload` routes: a temp file on disk, removed after the handler returns. */
  file?: Express.Multer.File;
}

interface RouteOpts<B, Q> {
  summary: string;
  body?: z.ZodType<B>;
  query?: z.ZodType<Q>;
  /** Module-level permission; any one of the listed keys is enough. Resource-level checks happen in the handler. */
  perm?: PermissionKey | PermissionKey[];
  public?: boolean;
  upload?: boolean;
  limit?: { max: number; windowSec: number };
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export interface RouteDoc extends Omit<RouteOpts<unknown, unknown>, 'limit'> { method: Method; path: string; tag: string }
/** Every registered route, consumed by the OpenAPI generator. */
export const routeDocs: RouteDoc[] = [];

export class Page<T> {
  meta: PageMeta;
  constructor(public items: T[], total: number, page: number, pageSize: number) {
    this.meta = { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }
}
export const skipTake = (q: { page: number; pageSize: number }) => ({ skip: (q.page - 1) * q.pageSize, take: q.pageSize });

const uploader = multer({ dest: os.tmpdir(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  req.user = await authenticateToken(header.slice(7));
  next();
};

/**
 * Thin route builder: one declaration wires authentication, the module permission, rate limiting,
 * Zod validation, the response envelope and the OpenAPI entry.
 */
export function createRouter(tag: string, mount: string) {
  const router = Router();
  const add = (method: Method) =>
    <B = undefined, Q = undefined>(path: string, opts: RouteOpts<B, Q>, handler: (ctx: Ctx<B, Q>) => unknown) => {
      routeDocs.push({ ...opts, method, path: mount + (path === '/' ? '' : path), tag });
      const chain: RequestHandler[] = [];
      if (!opts.public) chain.push(authenticate);
      if (opts.limit) {
        const { max, windowSec } = opts.limit;
        chain.push(async (req, _res, next) => {
          await rateLimit(`${method}:${mount}${path}:${req.user?.id ?? req.ip}`, max, windowSec);
          next();
        });
      }
      if (opts.perm) {
        const perms = Array.isArray(opts.perm) ? opts.perm : [opts.perm];
        chain.push((req, _res, next) => {
          if (!req.user!.can(...perms)) throw forbidden('Your role does not allow this action');
          next();
        });
      }
      if (opts.upload) chain.push(uploader.single('file'));
      chain.push(async (req, res) => {
        try {
          const result = await handler({
            req, res,
            user: req.user as AuthUser,
            body: (opts.body ? opts.body.parse(req.body ?? {}) : undefined) as B,
            query: (opts.query ? opts.query.parse(req.query) : undefined) as Q,
            params: req.params as Record<string, string>,
            file: req.file,
          });
          if (res.headersSent) return; // the handler streamed its own response
          if (result instanceof Page) res.json({ success: true, data: result.items, meta: result.meta });
          else res.json({ success: true, data: result ?? null });
        } finally {
          if (req.file) await rm(req.file.path, { force: true });
        }
      });
      router[method](path, ...chain);
    };
  return { mount, router, get: add('get'), post: add('post'), put: add('put'), patch: add('patch'), delete: add('delete') };
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let status = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong', details: unknown;
  if (err instanceof AppError) ({ status, code, message, details } = err);
  else if (err instanceof z.ZodError) {
    [status, code, message] = [400, 'VALIDATION_ERROR', 'Some fields are invalid'];
    details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  } else if (err instanceof multer.MulterError) {
    [status, code, message] = err.code === 'LIMIT_FILE_SIZE'
      ? [413, 'FILE_TOO_LARGE', `Files can be at most ${env.MAX_UPLOAD_MB} MB`]
      : [400, 'UPLOAD_ERROR', err.message];
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    [status, code, message] = [409, 'CONFLICT', 'That already exists'];
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
    [status, code, message] = [404, 'NOT_FOUND', 'Resource not found'];
  } else if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    [status, code, message] = [err.status ?? 400, 'BAD_REQUEST', 'Malformed request body'];
  }
  if (status >= 500) logger.error({ err, path: req.path }, 'unhandled error');
  if (res.headersSent) return void res.end();
  res.status(status).json({ success: false, error: { code, message, details } });
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: AuthUser }
  }
}
