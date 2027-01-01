import type { Metadata } from 'next';
import AccountVisit from '@/components/crew-day/AccountVisit';

export const metadata: Metadata = { title: 'Your visit | Crew Day' };

export default async function CrewDayVisitPage({ params }: { params: Promise<{ id: string }> }) {
  return <AccountVisit id={(await params).id} />;
}
