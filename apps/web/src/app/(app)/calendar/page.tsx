import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Calendar } from '@/features/calendar/calendar';

export const metadata: Metadata = { title: 'Calendar' };

export default function Page() {
  return <Suspense><Calendar /></Suspense>;
}
