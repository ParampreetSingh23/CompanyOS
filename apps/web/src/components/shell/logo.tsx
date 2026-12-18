import { cn } from '@/lib/utils';

/** The supplied Rabbitt AI artwork, kept unchanged on both light and dark surfaces. */
export function Logo({ className }: { className?: string; onDark?: boolean }) {
  return <img src={process.env.NEXT_PUBLIC_LOGO_SRC || '/rabbitt-logo.png'} alt="Rabbitt AI" width={334} height={110} className={cn('h-9 w-auto object-contain', className)} />;
}
