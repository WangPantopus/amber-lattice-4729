import type { Metadata } from 'next';
import { Suspense } from 'react';
import MyCrewDays from '@/components/crew-day/MyCrewDays';

export const metadata: Metadata = { title: 'Your Crew Days | Pantopus' };

export default function MyCrewDaysPage() {
  return <Suspense><MyCrewDays /></Suspense>;
}
