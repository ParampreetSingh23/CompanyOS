import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Projects } from '@/features/projects/projects';

export const metadata: Metadata = { title: 'Projects' };

export default function Page() {
  return <Suspense><Projects /></Suspense>;
}
