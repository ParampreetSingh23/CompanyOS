'use client';

import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Toast { id: number; kind: 'success' | 'error' | 'info'; message: string }
interface ToastApi {
  success: (message: string) => void;
  info: (message: string) => void;
  /** Accepts a message or a caught error. */
  error: (error: unknown) => void;
}
const ToastContext = createContext<ToastApi | null>(null);
let nextId = 1;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = nextId++;
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000);
  }, [dismiss]);
  const api = useMemo<ToastApi>(() => ({
    success: (m) => push('success', m),
    info: (m) => push('info', m),
    error: (e) => push('error', typeof e === 'string' ? e : errorMessage(e)),
  }), [push]);

  // Shown as a manual popover so toasts sit in the top layer, above any open modal dialog.
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = region.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (toasts.length) el.showPopover(); // re-showing moves it above a dialog opened since the last toast
  }, [toasts]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div ref={region} popover="manual" className="pointer-events-none fixed inset-auto bottom-4 right-4 m-0 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2 overflow-visible border-0 bg-transparent p-0" role="region" aria-label="Notifications">
        {toasts.map((t) => (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex items-start gap-3 rounded-lg border border-hairline bg-canvas p-4 shadow-card">
            {t.kind === 'error' ? <AlertCircle className="mt-0.5 size-4 shrink-0 text-error" /> : <CheckCircle2 className={cn('mt-0.5 size-4 shrink-0', t.kind === 'success' ? 'text-success' : 'text-muted')} />}
            <p className="text-body-sm flex-1 text-ink">{t.message}</p>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="rounded-sm text-muted"><X className="size-4" /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
