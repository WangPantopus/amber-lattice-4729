'use client';

import { useParams } from 'next/navigation';
import SavingsPage from '@/components/mailbox/offers/SavingsPage';

/** "Your savings", from the Home drawer's Local Offers: beside the list on a wide window, its own screen on a phone. */
export default function LocalOffersSavingsPage() {
  const params = useParams<{ drawer: string }>();
  return <SavingsPage drawer={params.drawer} />;
}
