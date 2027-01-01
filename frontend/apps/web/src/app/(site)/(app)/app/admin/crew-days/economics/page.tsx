import type { Metadata } from 'next';
import { EconomicsPage } from '@/components/crew-day/AdminEconomics';

export const metadata: Metadata = { title: 'What days leave Pantopus | Admin' };

export default async function CrewDayEconomicsPage({ searchParams }: { searchParams: Promise<{ day?: string | string[] }> }) {
  const { day } = await searchParams;
  return <EconomicsPage dayId={typeof day === 'string' && /^[0-9a-f-]{36}$/i.test(day) ? day : null} />;
}
