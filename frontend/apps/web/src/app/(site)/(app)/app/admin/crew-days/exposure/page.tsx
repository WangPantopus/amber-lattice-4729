import type { Metadata } from 'next';
import { ExposurePage } from '@/components/crew-day/AdminExposure';

export const metadata: Metadata = { title: 'Money at risk | Admin' };

export default function CrewDayExposurePage() {
  return <ExposurePage />;
}
