// A task's bids (while `gig_scope` is on; only for whoever posted it) and its offers for discussion (for the two people of
// each). The layout draws the list and what is open beside it, from the address, so the list stays where it was.
import type { Metadata } from 'next';
import DealRoom from '@/components/deals/DealRoom';

export const metadata: Metadata = { title: 'Compare bids', robots: { index: false, follow: false } };

export default async function DealRoomLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <><DealRoom gigId={id} />{children}</>;
}
