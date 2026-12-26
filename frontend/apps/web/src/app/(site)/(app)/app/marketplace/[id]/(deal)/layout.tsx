// The offers on one item (while `deal_items` is on; only for whoever sells it) and its discussions (for the two people of
// each). The layout draws the list and what is open beside it, from the address, so the list stays where it was. None of it is
// for a search engine.
import type { Metadata } from 'next';
import ItemRoom from '@/components/deals/items/ItemRoom';

export const metadata: Metadata = { title: 'Offers', robots: { index: false, follow: false } };

export default async function ItemRoomLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <><ItemRoom listingId={id} />{children}</>;
}
