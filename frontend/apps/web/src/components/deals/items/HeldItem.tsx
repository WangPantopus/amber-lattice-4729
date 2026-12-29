'use client';

// An item's address while the Marketplace is hidden (lib/featureFlags.ts): whoever has their card held for it, or waits for that money,
// comes to the page where they confirm or cancel it. For anybody else there is nothing here, as before.

import { useEffect } from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { CouldNotLoad, PageFrame, RowsWaiting } from '@/components/takenCareOf/parts';
import { ALWAYS, useDealPage } from '../guard';
import { NOT_LOADED, statusOf } from '../words';
import { handoverPath } from './paths';
import { useHandover } from './useHandover';

const ELSEWHERE = '/app/place';

export default function HeldItem() {
  const listingId = String(useParams().id ?? '');
  const router = useRouter();
  const allowed = useDealPage(ALWAYS, usePathname(), ELSEWHERE);
  const { query, offer } = useHandover(listingId, allowed);
  const nothing = query.data ? !offer : [400, 403, 404].includes(statusOf(query.error) ?? 0);
  const to = offer ? handoverPath(listingId, offer.id) : nothing ? ELSEWHERE : null;
  useEffect(() => { if (to) router.replace(to); }, [to, router]);
  const failed = !query.data && !to && (query.isError || query.fetchStatus === 'paused');
  return (
    <PageFrame title="Handover" back={ELSEWHERE} testId="heldItem.screen">
      {failed ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={query.isFetching} onRetry={() => { void query.refetch(); }} testId="heldItem.error" /> : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
}
