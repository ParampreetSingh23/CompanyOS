'use client';

import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Button, IconButton } from './button';

// ---- Modal ------------------------------------------------------------------

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Buttons row. For forms, pass `form="<form id>"` on the submit button. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}
const widths = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };

/** Built on the native <dialog>: focus trapping, Escape and the backdrop come from the platform. */
export function Modal({ open, onClose, title, description, size = 'md', footer, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cn('m-auto w-[calc(100vw-2rem)] rounded-xl border border-hairline bg-canvas p-0 shadow-card', widths[size])}
    >
      <div className="flex max-h-[min(85vh,820px)] flex-col">
        <header className="flex items-start justify-between gap-4 px-6 pb-2 pt-5">
          <div>
            <h2 id={titleId} className="text-title-md text-ink">{title}</h2>
            {description && <p className="text-body-sm mt-1 text-muted">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-1"><X /></IconButton>
        </header>
        <div className="scroll-quiet flex-1 overflow-y-auto px-6 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-hairline-soft px-6 py-4">{footer}</footer>}
      </div>
    </dialog>
  );
}

// ---- Confirm (destructive actions) -----------------------------------------

interface ConfirmOptions { title: string; message: string; confirmLabel?: string; destructive?: boolean }
const ConfirmContext = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), []);
  const finish = (ok: boolean) => { state?.resolve(ok); setState(null); };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={Boolean(state)} onClose={() => finish(false)} title={state?.title ?? ''} size="sm"
        footer={<>
          <Button variant="secondary" onClick={() => finish(false)}>Cancel</Button>
          <Button variant={state?.destructive === false ? 'primary' : 'danger'} onClick={() => finish(true)} autoFocus>{state?.confirmLabel ?? 'Confirm'}</Button>
        </>}
      >
        <p className="text-body-sm text-body">{state?.message}</p>
      </Modal>
    </ConfirmContext.Provider>
  );
}

/** `if (await confirm({ title, message, confirmLabel }))` — every destructive action goes through this. */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside ConfirmProvider');
  return ctx;
}

// ---- Dropdown menu ----------------------------------------------------------

interface DropdownProps {
  /** The trigger. Receives the props that make it a menu button. */
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' }) => React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
  /** Menu width utility, e.g. "w-56". */
  width?: string;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

export function Dropdown({ trigger, align = 'right', className, width = 'w-56', children }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open, close]);
  return (
    <div ref={ref} className={cn('relative', className)}>
      {trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': 'menu' })}
      {open && (
        <div role="menu" className={cn('absolute top-full z-50 mt-2 rounded-lg border border-hairline bg-canvas p-1.5 shadow-card', width, align === 'right' ? 'right-0' : 'left-0')}>
          {typeof children === 'function' ? children(close) : <div onClick={close}>{children}</div>}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, destructive, className, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: React.ReactNode; destructive?: boolean }) {
  return (
    <button
      type="button" role="menuitem"
      className={cn('flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-body-sm hover:bg-surface-card disabled:text-muted-soft disabled:hover:bg-transparent [&_svg]:size-4 [&_svg]:shrink-0', destructive ? 'text-error' : 'text-ink', className)}
      {...props}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}
export const MenuSeparator = () => <div role="separator" className="my-1.5 h-px bg-hairline-soft" />;
export const MenuLabel = ({ children }: { children: React.ReactNode }) => <div className="text-caption px-2.5 pb-1 pt-1.5 text-muted">{children}</div>;
