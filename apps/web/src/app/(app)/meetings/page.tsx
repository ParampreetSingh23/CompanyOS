import { Suspense } from 'react';
import { Meetings } from '@/features/meetings/meetings';
import { LoadingBlock } from '@/components/ui/display';
export const metadata = { title: 'Meetings' };
export default function Page() { return <Suspense fallback={<LoadingBlock />}><Meetings /></Suspense>; }
