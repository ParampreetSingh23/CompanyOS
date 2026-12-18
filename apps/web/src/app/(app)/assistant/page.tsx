import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Assistant } from '@/features/assistant/assistant';

export const metadata: Metadata = { title: 'AI Assistant' };

export default function Page() {
  return <Suspense><Assistant /></Suspense>;
}
