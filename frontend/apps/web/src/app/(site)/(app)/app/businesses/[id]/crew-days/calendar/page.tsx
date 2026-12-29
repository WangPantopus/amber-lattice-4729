import type { Metadata } from 'next';
import CalendarPage from '@/components/crew-day/crew/CalendarPage';

export const metadata: Metadata = { title: 'Your calendar | Pantopus' };

export default async function CrewDayCalendarPage({ params }: { params: Promise<{ id: string }> }) {
  return <CalendarPage businessId={(await params).id} />;
}
