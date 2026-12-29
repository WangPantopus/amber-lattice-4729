import type { Metadata } from 'next';
import TemplatesPage from '@/components/crew-day/crew/TemplatesPage';

export const metadata: Metadata = { title: 'Crew Day templates | Pantopus' };

export default async function CrewDayTemplatesPage({ params }: { params: Promise<{ id: string }> }) {
  return <TemplatesPage businessId={(await params).id} />;
}
