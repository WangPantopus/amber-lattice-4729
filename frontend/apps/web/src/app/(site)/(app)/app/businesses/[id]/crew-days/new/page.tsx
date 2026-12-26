import type { Metadata } from 'next';
import { Suspense } from 'react';
import DayEditor from '@/components/crew-day/crew/DayEditor';

export const metadata: Metadata = { title: 'Create a Crew Day | Pantopus' };

export default async function NewCrewDayPage({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense><DayEditor businessId={(await params).id} /></Suspense>;
}
