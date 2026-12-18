import Link from 'next/link';

export default function NotFound() {
  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas p-6 text-ink">
    <h1 className="text-display-sm">Page not found</h1>
    <p className="text-body-sm text-muted">This address does not match a Rabbitt AI page.</p>
    <Link href="/" className="underline">Return to Home</Link>
  </main>;
}
