// Compare bids (while `gig_scope` is on; only for whoever posted the task). The layout draws the list and the opened bid,
// from the address, so the list stays where it was when one opens beside it.
import type { Metadata } from 'next';
import CompareBids from '@/components/deals/CompareBids';

export const metadata: Metadata = { title: 'Compare bids', robots: { index: false, follow: false } };

export default async function CompareBidsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <><CompareBids gigId={id} />{children}</>;
}
