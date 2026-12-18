import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'md' | 'sm';

// {component.button-*}: near-black primary, white hairline secondary, text-only ghost. The only state
// change is the pressed (active) shade, as the design system specifies.
const base = 'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-button transition-colors disabled:cursor-not-allowed';
const variants: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary active:bg-primary-active disabled:bg-primary-disabled disabled:text-muted',
  secondary: 'border border-hairline bg-canvas text-ink active:bg-surface-soft disabled:text-muted-soft',
  ghost: 'text-ink active:bg-surface-card disabled:text-muted-soft',
  danger: 'border border-hairline bg-canvas text-error active:bg-surface-soft disabled:text-muted-soft',
};
const sizes: Record<Size, string> = { md: 'h-10 px-5', sm: 'h-8 px-3' };

export const buttonClass = (variant: Variant = 'primary', size: Size = 'md', className?: string) => cn(base, variants[variant], sizes[size], className);

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export function Button({ variant = 'primary', size = 'md', loading, disabled, className, children, type = 'button', ...props }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)} {...props}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** A link that looks like a button (navigation, not an action). */
export function ButtonLink({ href, variant = 'primary', size = 'md', className, children }: { href: string; variant?: Variant; size?: Size; className?: string; children: React.ReactNode }) {
  return <Link href={href} className={buttonClass(variant, size, className)}>{children}</Link>;
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: icon-only buttons need an accessible name. */
  label: string;
  /** `outline` is {component.button-icon-circular}; `plain` is for dense toolbars and rows. */
  variant?: 'outline' | 'plain';
  active?: boolean;
}

export function IconButton({ label, variant = 'plain', active, className, children, type = 'button', ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink transition-colors disabled:cursor-not-allowed disabled:text-muted-soft [&_svg]:size-[18px]',
        variant === 'outline' ? 'border border-hairline bg-canvas active:bg-surface-soft' : 'hover:bg-surface-card active:bg-surface-strong',
        active && 'bg-surface-card',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
