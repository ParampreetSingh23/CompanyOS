import { ChevronDown, Search } from 'lucide-react';
import { useId } from 'react';
import { cn } from '@/lib/utils';

// {component.text-input}: 40px tall, 8px radius, hairline border that turns ink on focus.
const control = 'w-full rounded-md border border-hairline bg-canvas px-3.5 text-body-sm text-ink placeholder:text-muted-soft focus:border-ink focus:outline-none disabled:bg-surface-soft disabled:text-muted aria-[invalid=true]:border-error';

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(control, 'h-10', className)} {...props} />;
}

export function Textarea({ className, rows = 4, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={rows} className={cn(control, 'py-2.5 leading-normal', className)} {...props} />;
}

/** Native select, styled to match the other controls. */
export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn('relative block', className)}>
      <select className={cn(control, 'h-10 appearance-none pr-9')} {...props}>{children}</select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
    </span>
  );
}

export function SearchInput({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={cn('relative block', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input type="search" className={cn(control, 'h-10 pl-9 [&::-webkit-search-cancel-button]:hidden')} {...props} />
    </span>
  );
}

interface FieldProps {
  label: string;
  /** Validation message; also marks the control invalid for assistive tech. */
  error?: string;
  hint?: string;
  className?: string;
  /** Render prop receives the ids to wire the control to its label and message. */
  children: (a11y: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => React.ReactNode;
}

/** Label + control + hint/error. Usage: <Field label="Name" error={errors.name?.message}>{(a) => <Input {...a} {...register('name')} />}</Field> */
export function Field({ label, error, hint, className, children }: FieldProps) {
  const id = useId();
  const messageId = `${id}-message`;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-caption text-ink">{label}</label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': error || hint ? messageId : undefined })}
      {(error || hint) && <p id={messageId} className={cn('text-caption font-normal', error ? 'text-error' : 'text-muted')}>{error ?? hint}</p>}
    </div>
  );
}

export function Checkbox({ label, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode }) {
  return (
    <label className={cn('flex items-center gap-2.5 text-body-sm text-ink', className)}>
      <input type="checkbox" className="size-4 rounded-xs accent-primary" {...props} />
      {label}
    </label>
  );
}

/** On/off setting. Renders a real checkbox with role="switch" so it works with forms and keyboards. */
export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 py-3">
      <label htmlFor={id} className="flex flex-col">
        <span className="text-body-sm font-medium text-ink">{label}</span>
        {description && <span className="text-caption font-normal text-muted">{description}</span>}
      </label>
      <span className="relative mt-0.5 inline-flex h-6 w-10 shrink-0">
        <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer absolute inset-0 z-10 cursor-pointer opacity-0 disabled:cursor-not-allowed" />
        <span className="absolute inset-0 rounded-pill bg-surface-strong transition-colors peer-checked:bg-primary peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink" />
        <span className="absolute left-0.5 top-0.5 size-5 rounded-full bg-canvas shadow-soft transition-transform peer-checked:translate-x-4" />
      </span>
    </div>
  );
}
