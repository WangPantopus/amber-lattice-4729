import type { Metadata } from 'next';
import ResultsPage from '@/components/crew-day/crew/ResultsPage';

export const metadata: Metadata = { title: 'Results | Pantopus' };

export default async function CrewDayResultsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ day?: string | string[] }> }) {
  const [{ id }, { day }] = await Promise.all([params, searchParams]);
  return <ResultsPage businessId={id} wanted={typeof day === 'string' ? day : null} />;
}
