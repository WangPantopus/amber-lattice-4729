import type { Metadata } from 'next';
import GuestVisit from '@/components/crew-day/GuestVisit';

// A guest's private page: whoever has the link. Never listed, and its address is never passed on to another site.
export const metadata: Metadata = { title: 'Your visit | Crew Day', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

export default async function GuestVisitPage({ params }: { params: Promise<{ token: string }> }) {
  return <GuestVisit token={(await params).token} />;
}
