import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Directory } from '@/features/directory/directory';

export const metadata: Metadata = { title: 'Company Directory' };

export default function Page() {
  return <Suspense><Directory /></Suspense>;
}
