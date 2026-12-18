import { Suspense } from 'react';
import { Documents } from '@/features/documents/documents';
import { LoadingBlock } from '@/components/ui/display';
export const metadata = { title: 'Documents' };
export default function Page() { return <Suspense fallback={<LoadingBlock />}><Documents /></Suspense>; }
