import type { Metadata } from 'next';
import { WhatIfPage } from '@/components/crew-day/AdminWhatIf';

export const metadata: Metadata = { title: 'What if | Admin' };

export default function CrewDayWhatIfPage() {
  return <WhatIfPage />;
}
