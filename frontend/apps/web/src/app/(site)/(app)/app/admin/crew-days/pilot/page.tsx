import type { Metadata } from 'next';
import { PilotPage } from '@/components/crew-day/AdminPilot';

export const metadata: Metadata = { title: "The pilot's steps | Admin" };

export default function CrewDayPilotPage() {
  return <PilotPage />;
}
