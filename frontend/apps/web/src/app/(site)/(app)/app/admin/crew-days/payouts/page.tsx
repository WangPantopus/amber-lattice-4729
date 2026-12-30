import type { Metadata } from 'next';
import { PayoutsPage } from '@/components/crew-day/AdminPayouts';

export const metadata: Metadata = { title: 'When crews are paid | Admin' };

export default function CrewDayPayoutsPage() {
  return <PayoutsPage />;
}
