import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AcceptInviteForm } from '@/features/auth/forms';

export const metadata: Metadata = { title: 'Accept invitation' };

export default function Page() {
  // Suspense: the form reads URL search params on the client.
  return <Suspense><AcceptInviteForm /></Suspense>;
}
