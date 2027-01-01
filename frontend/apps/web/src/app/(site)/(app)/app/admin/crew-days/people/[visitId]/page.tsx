import type { Metadata } from 'next';
import { PeoplePage } from '@/components/crew-day/AdminPeople';

export const metadata: Metadata = { title: 'People and access | Admin' };

export default async function CrewDayPeoplePage({ params, searchParams }: { params: Promise<{ visitId: string }>; searchParams: Promise<{ day?: string | string[] }> }) {
  const { day } = await searchParams;
  return <PeoplePage visitId={(await params).visitId} dayId={typeof day === 'string' && /^[0-9a-f-]{36}$/i.test(day) ? day : null} />;
}
