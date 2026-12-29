import type { Metadata } from 'next';
import { Suspense } from 'react';
import TemplatesPage from '@/components/crew-day/crew/TemplatesPage';

export const metadata: Metadata = { title: 'Crew Day templates | Pantopus' };

export default async function CrewDayTemplatesPage({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense><TemplatesPage businessId={(await params).id} /></Suspense>;
}
