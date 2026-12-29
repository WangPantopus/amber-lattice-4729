import type { Metadata } from 'next';
import OfferPage from '@/components/crew-day/crew/OfferPage';

export const metadata: Metadata = { title: 'Your offer | Pantopus' };

export default async function CrewDayOfferPage({ params }: { params: Promise<{ id: string; offerId: string }> }) {
  const { id, offerId } = await params;
  return <OfferPage businessId={id} offerId={offerId} />;
}
