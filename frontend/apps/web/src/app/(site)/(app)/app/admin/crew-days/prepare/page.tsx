import type { Metadata } from 'next';
import { PrepareCrewDay } from '@/components/crew-day/AdminCrewDays';

export const metadata: Metadata = { title: 'Set up a Crew Day | Admin' };

export default function PrepareCrewDayPage() {
  return <PrepareCrewDay />;
}
