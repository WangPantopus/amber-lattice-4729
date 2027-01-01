import type { Metadata } from 'next';
import { Suspense } from 'react';
import CrewDayPage from '@/components/crew-day/crew/CrewDayPage';

export const metadata: Metadata = { title: 'Crew Day | Pantopus' };

export default async function CrewDayForCrewPage({ params }: { params: Promise<{ id: string; dayId: string }> }) {
  const { id, dayId } = await params;
  return <Suspense><CrewDayPage businessId={id} dayId={dayId} /></Suspense>;
}
