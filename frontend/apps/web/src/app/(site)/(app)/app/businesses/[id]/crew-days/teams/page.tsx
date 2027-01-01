import type { Metadata } from 'next';
import TeamsPage from '@/components/crew-day/crew/TeamsPage';

export const metadata: Metadata = { title: 'Crew Day teams | Pantopus' };

export default async function CrewDayTeamsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamsPage key={id} businessId={id} />;
}
