import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/features/auth/forms';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  // Suspense: the form reads URL search params on the client.
  return <Suspense><LoginForm /></Suspense>;
}
