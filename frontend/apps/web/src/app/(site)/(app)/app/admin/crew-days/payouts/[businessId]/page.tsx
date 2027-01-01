import type { Metadata } from 'next';
import { CrewPayoutsPage } from '@/components/crew-day/AdminPayouts';

export const metadata: Metadata = { title: 'When a crew is paid | Admin' };

export default async function CrewDayCrewPayoutsPage({ params }: { params: Promise<{ businessId: string }> }) {
  return <CrewPayoutsPage businessId={(await params).businessId} />;
}
