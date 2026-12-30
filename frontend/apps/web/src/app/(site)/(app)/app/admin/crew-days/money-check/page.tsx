import type { Metadata } from 'next';
import { MoneyCheckPage } from '@/components/crew-day/AdminMoneyCheck';

export const metadata: Metadata = { title: 'The money check | Admin' };

export default function CrewDayMoneyCheckPage() {
  return <MoneyCheckPage />;
}
