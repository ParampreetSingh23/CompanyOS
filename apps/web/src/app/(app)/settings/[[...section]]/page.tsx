import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Settings } from '@/features/settings/settings';

export const metadata: Metadata = { title: 'Settings' };

export default async function Page({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section } = await params;
  return <Suspense><Settings section={section?.[0] ?? 'profile'} /></Suspense>;
}
