import type { Metadata } from 'next';
import { Profile } from '@/features/directory/directory';

export const metadata: Metadata = { title: 'Profile' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Profile id={(await params).id} />;
}
