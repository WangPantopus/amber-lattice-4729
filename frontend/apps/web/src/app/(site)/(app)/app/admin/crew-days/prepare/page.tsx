import type { Metadata } from 'next';
import { PrepareCrewDay } from '@/components/crew-day/AdminCrewDays';

export const metadata: Metadata = { title: 'Set up a Crew Day | Admin' };

export default async function PrepareCrewDayPage({ searchParams }: { searchParams: Promise<{ request?: string | string[] }> }) {
  const { request } = await searchParams;
  return <PrepareCrewDay requestId={typeof request === 'string' ? request : null} />;
}
