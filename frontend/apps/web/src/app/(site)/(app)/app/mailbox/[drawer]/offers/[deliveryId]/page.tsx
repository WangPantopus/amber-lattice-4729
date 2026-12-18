'use client';

import { useParams } from 'next/navigation';
import OfferDetail from '@/components/mailbox/offers/OfferDetail';

/** A Local Offer opened from the Home drawer's shelf (Wave E): beside the list on a wide window, its own screen on a phone. */
export default function LocalOfferPage() {
  const params = useParams<{ drawer: string; deliveryId: string }>();
  return <OfferDetail key={params.deliveryId} deliveryId={params.deliveryId} drawer={params.drawer} />;
}
