import { Suspense } from 'react';
import { Chat } from '@/features/chat/chat';
import { LoadingBlock } from '@/components/ui/display';
export const metadata = { title: 'Chat' };
export default function Page() { return <Suspense fallback={<LoadingBlock />}><Chat /></Suspense>; }
