import type { Metadata } from 'next';
import MyCrewDays from '@/components/crew-day/MyCrewDays';

export const metadata: Metadata = { title: 'Your Crew Days | Pantopus' };

export default function MyCrewDaysPage() {
  return <MyCrewDays />;
}
