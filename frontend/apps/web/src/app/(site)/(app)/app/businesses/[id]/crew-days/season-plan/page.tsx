import type { Metadata } from 'next';
import SeasonPlanPage from '@/components/crew-day/crew/SeasonPlanPage';

export const metadata: Metadata = { title: 'Season plan | Pantopus' };

export default async function CrewDaySeasonPlanPage({ params }: { params: Promise<{ id: string }> }) {
  return <SeasonPlanPage businessId={(await params).id} />;
}
