import type { Metadata } from 'next';
import GrowPage from '@/components/crew-day/crew/GrowPage';

export const metadata: Metadata = { title: 'Grow my Crew Day | Pantopus' };

export default async function CrewDayGrowPage({ params }: { params: Promise<{ id: string }> }) {
  return <GrowPage businessId={(await params).id} />;
}
