import { Suspense } from 'react';
import { SharedDocument } from '@/features/documents/documents';
export const metadata = { title: 'Shared document' };
export default async function Page({params}:{params:Promise<{token:string}>}) { return <Suspense><SharedDocument token={(await params).token} /></Suspense>; }
