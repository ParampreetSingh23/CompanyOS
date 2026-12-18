'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiBlob } from './api';

export function useDebounced<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Reads and writes URL query parameters, so selections (open channel, folder, task...) are linkable
 * and survive a reload. `set({ task: id })` adds or replaces; `set({ task: null })` removes.
 */
export function useQueryParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = useCallback((changes: Record<string, string | null | undefined>, opts: { replace?: boolean } = {}) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    const url = `${pathname}${next.size ? `?${next}` : ''}`;
    if (opts.replace) router.replace(url, { scroll: false });
    else router.push(url, { scroll: false });
  }, [router, pathname, params]);
  return { get: (key: string) => params.get(key), set };
}

/**
 * Loads a protected file as an object URL for <img>, <video>, <iframe>. Files are only reachable
 * with the access token, so they cannot be referenced by plain URL.
 */
export function useObjectUrl(path: string | null, mimeType?: string) {
  const [state, setState] = useState<{ url: string | null; error: unknown; loading: boolean }>({ url: null, error: null, loading: Boolean(path) });
  useEffect(() => {
    if (!path) return setState({ url: null, error: null, loading: false });
    let revoked = false, url: string | null = null;
    setState({ url: null, error: null, loading: true });
    apiBlob(path, undefined, mimeType)
      .then((blob) => {
        if (revoked) return;
        url = URL.createObjectURL(blob);
        setState({ url, error: null, loading: false });
      })
      .catch((error: unknown) => { if (!revoked) setState({ url: null, error, loading: false }); });
    return () => { revoked = true; if (url) URL.revokeObjectURL(url); };
  }, [path, mimeType]);
  return state;
}
