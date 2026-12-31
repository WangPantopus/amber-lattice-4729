import type { Metadata } from 'next';
import { RiskPage } from '@/components/crew-day/AdminRisk';

export const metadata: Metadata = { title: 'Risk preview | Admin' };

export default function CrewDayRiskPage() {
  return <RiskPage />;
}
