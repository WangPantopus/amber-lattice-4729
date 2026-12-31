import type { Metadata } from 'next';
import { AlarmsPage } from '@/components/crew-day/AdminAlarms';

export const metadata: Metadata = { title: 'Alarms | Admin' };

export default function CrewDayAlarmsPage() {
  return <AlarmsPage />;
}
