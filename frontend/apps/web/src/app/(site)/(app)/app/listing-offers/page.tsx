'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { offersPath } from '@/components/deals/items/paths';
import ListingOffers from '@/components/trades/ListingOffers';
import { useDealItems } from '@/lib/takenCareOf';

/** With `deal_items` on, one listing's offers are a page of their own; this older address leads there. */
function Offers() {
  const router = useRouter();
  const params = useSearchParams();
  const listingId = params.get('listingId') || '';
  const moved = useDealItems().on && !!listingId;
  useEffect(() => { if (moved) router.replace(offersPath(listingId)); }, [moved, listingId, router]);
  return moved ? null : <ListingOffers listingId={listingId} title={params.get('title') || 'Listing'} />;
}

export default function ListingOffersPage() { return <Suspense><Offers /></Suspense>; }
