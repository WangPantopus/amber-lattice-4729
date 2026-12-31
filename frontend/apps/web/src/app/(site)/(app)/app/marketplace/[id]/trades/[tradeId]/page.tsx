import type { Metadata } from 'next';
import TradePage from '@/components/trades/TradePage';

export const metadata: Metadata = { title: 'Trade offer', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ id: string; tradeId: string }> }) {
  const { id, tradeId } = await params;
  return <TradePage listingId={id} tradeId={tradeId} />;
}
