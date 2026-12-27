import type { Metadata } from 'next';
import { Suspense } from 'react';
import AskForDay from '@/components/crew-day/AskForDay';

export const metadata: Metadata = { title: 'Ask for a Crew Day | Pantopus' };

export default function AskForDayPage() {
  return <Suspense><AskForDay /></Suspense>;
}
