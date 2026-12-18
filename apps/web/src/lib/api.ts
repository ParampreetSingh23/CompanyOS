import type { ApiFailure, ApiSuccess, AuthResult, Paged } from '@companyos/shared';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const BASE = `${API_URL}/api/v1`;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

// The access token lives only in memory. A page reload re-creates it from the HTTP-only refresh cookie.
let accessToken: string | null = null;
let refreshing: Promise<AuthResult | null> | null = null;
let onSessionLost: () => void = () => {};

export const getAccessToken = () => accessToken;
export const setAccessToken = (token: string | null) => { accessToken = token; };
export const setSessionLostHandler = (fn: () => void) => { onSessionLost = fn; };

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<AuthResult | null> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as ApiSuccess<AuthResult>;
      accessToken = body.data.accessToken;
      return body.data;
    })
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

type Query = Record<string, string | number | boolean | null | undefined>;
interface Options { method?: string; body?: unknown; query?: Query; signal?: AbortSignal }

function url(path: string, query?: Query) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  const qs = params.toString();
  return `${BASE}${path}${qs ? `?${qs}` : ''}`;
}

async function send(path: string, opts: Options, retry = true): Promise<Response> {
  const isForm = opts.body instanceof FormData;
  const res = await fetch(url(path, opts.query), {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    credentials: 'include',
    signal: opts.signal,
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(opts.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
  });
  // An expired access token is renewed once, transparently; if that fails the session is over.
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return send(path, opts, false);
    onSessionLost();
  }
  return res;
}

async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => null)) as ApiFailure | null;
  throw new ApiError(res.status, body?.error.code ?? 'ERROR', body?.error.message ?? 'Something went wrong. Please try again.', body?.error.details);
}

/** JSON request. Resolves to the envelope's `data`; rejects with ApiError. */
export async function api<T = void>(path: string, opts: Options = {}): Promise<T> {
  const res = await send(path, opts);
  if (!res.ok) return fail(res);
  return ((await res.json()) as ApiSuccess<T>).data;
}

/** Paginated list request. */
export async function apiPage<T>(path: string, query?: Query): Promise<Paged<T>> {
  const res = await send(path, { query });
  if (!res.ok) return fail(res);
  const body = (await res.json()) as ApiSuccess<T[]>;
  return { items: body.data, meta: body.meta ?? { page: 1, pageSize: body.data.length, total: body.data.length, totalPages: 1 } };
}

/** Authenticated file download (files are never reachable by plain URL). `type` restores the real MIME type for previews. */
export async function apiBlob(path: string, query?: Query, type?: string): Promise<Blob> {
  const res = await send(path, { query });
  if (!res.ok) return fail(res);
  const blob = await res.blob();
  return type ? new Blob([blob], { type }) : blob;
}

/** Multipart upload of one file plus optional text fields. */
export function apiUpload<T>(path: string, file: File, fields: Record<string, string | null | undefined> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v) form.append(k, v);
  form.append('file', file);
  return api<T>(path, { method: 'POST', body: form });
}

/** Saves a blob through the browser's download flow. */
export function saveBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
