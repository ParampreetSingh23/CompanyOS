import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ForgotPasswordForm } from '@/features/auth/forms';

export const metadata: Metadata = { title: 'Reset password' };

export default function Page() {
  // Suspense: the form reads URL search params on the client.
  return <Suspense><ForgotPasswordForm /></Suspense>;
}
