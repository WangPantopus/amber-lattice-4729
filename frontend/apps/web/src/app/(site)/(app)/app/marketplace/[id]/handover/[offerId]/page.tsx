// An item changing hands with its buyer's card held (while `deal_reserve` is on): only for its two people, and never for a search
// engine.
import type { Metadata } from 'next';
import HandoverPage from '@/components/deals/items/HandoverPage';

export const metadata: Metadata = { title: 'Handover', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ id: string; offerId: string }> }) {
  const { id, offerId } = await params;
  return <HandoverPage key={offerId} listingId={id} offerId={offerId} />;
}
