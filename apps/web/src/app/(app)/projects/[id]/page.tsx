import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectView } from '@/features/projects/project';

export const metadata: Metadata = { title: 'Project' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense><ProjectView id={id} /></Suspense>;
}
