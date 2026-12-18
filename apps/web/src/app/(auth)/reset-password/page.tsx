import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordForm } from '@/features/auth/forms';

export const metadata: Metadata = { title: 'Choose a new password' };

export default function Page() {
  // Suspense: the form reads URL search params on the client.
  return <Suspense><ResetPasswordForm /></Suspense>;
}
