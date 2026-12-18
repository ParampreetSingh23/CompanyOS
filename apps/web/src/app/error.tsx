'use client';
import { ButtonLink } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/display';
export default function PageError({ error, retry }: { error: Error; retry: () => void }) {
  return <main className="min-h-screen bg-canvas p-6 text-ink"><ErrorState error={error} onRetry={retry} /><div className="text-center"><ButtonLink href="/">Return to Home</ButtonLink></div></main>;
}
