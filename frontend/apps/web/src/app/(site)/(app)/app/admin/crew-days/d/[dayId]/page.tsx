import type { Metadata } from 'next';
import { AdminCrewDay } from '@/components/crew-day/AdminCrewDays';

export const metadata: Metadata = { title: 'Crew Day | Admin' };

export default async function AdminCrewDayPage({ params }: { params: Promise<{ dayId: string }> }) {
  return <AdminCrewDay dayId={(await params).dayId} />;
}
