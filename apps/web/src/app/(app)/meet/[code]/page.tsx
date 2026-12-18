import { MeetingRoom } from '@/features/meetings/room';
export const metadata = { title: 'Meeting room' };
export default async function Page({ params }: { params: Promise<{ code: string }> }) { return <MeetingRoom code={(await params).code} />; }
