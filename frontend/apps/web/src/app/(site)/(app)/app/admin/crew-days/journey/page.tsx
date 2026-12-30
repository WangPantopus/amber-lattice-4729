import type { Metadata } from 'next';
import { JourneyPage } from '@/components/crew-day/AdminJourney';

export const metadata: Metadata = { title: 'The journey | Admin' };

export default function CrewDayJourneyPage() {
  return <JourneyPage />;
}
