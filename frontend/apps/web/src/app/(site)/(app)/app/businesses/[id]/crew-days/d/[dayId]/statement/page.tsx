import type { Metadata } from 'next';
import StatementPage from '@/components/crew-day/crew/StatementPage';

export const metadata: Metadata = { title: 'Statement | Pantopus' };

export default async function CrewDayStatementPage({ params }: { params: Promise<{ id: string; dayId: string }> }) {
  const { id, dayId } = await params;
  return <StatementPage businessId={id} dayId={dayId} />;
}
