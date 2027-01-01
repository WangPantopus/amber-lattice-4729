import type { Metadata } from 'next';
import { Suspense } from 'react';
import DayEditor from '@/components/crew-day/crew/DayEditor';

export const metadata: Metadata = { title: 'Edit a Crew Day | Pantopus' };

export default async function EditCrewDayPage({ params }: { params: Promise<{ id: string; dayId: string }> }) {
  const { id, dayId } = await params;
  return <Suspense><DayEditor businessId={id} dayId={dayId} /></Suspense>;
}
