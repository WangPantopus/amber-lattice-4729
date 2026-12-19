'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { businesses, type PublicCatalogItem } from '@pantopus/api';
import type { BusinessMomentAction } from '@pantopus/api/endpoints/moments';
import { businessPagePath } from '@/components/business/public/publicEvents';
import { addToBag, useBag } from './bag';
import { OptionsForm } from './OptionsSheet';

/**
 * "Order" on a business's Moment: the item goes into the bag inside the viewer, without leaving what is playing, and
 * "View bag" opens the business's page with it. An item with options is read from that page first.
 */
export default function MomentOrder({ item, onClose }: { item: NonNullable<BusinessMomentAction['item']>; onClose: () => void }) {
  const bag = useBag(item.business_id);
  const [added, setAdded] = useState(false);
  const page = useQuery({
    queryKey: ['storefront', 'item', item.business_username, item.id],
    queryFn: async () => (await businesses.getPublicBusinessPage(item.business_username, { countView: false })).catalog.find((row) => row.id === item.id) ?? null,
    enabled: item.has_modifiers,
    staleTime: 60_000,
    retry: 1,
  });
  const whole = item.has_modifiers ? page.data ?? null
    : ({ id: item.id, name: item.name, price_cents: item.price_cents ?? undefined, is_orderable: true, in_stock: item.in_stock, modifiers: [] } as unknown as PublicCatalogItem);
  const count = bag.lines.reduce((sum, line) => sum + line.quantity, 0);

  if (added) {
    return (
      <div className="space-y-3" role="status" data-testid="moment-added">
        <p className="text-sm font-semibold text-app-text">{item.name} is in your bag.</p>
        <Link href={businessPagePath(item.business_username, 'business_moment', { bag: '1' })} className="flex h-11 w-full items-center justify-center rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700">View bag ({count})</Link>
        <button type="button" onClick={onClose} className="h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Keep watching</button>
      </div>
    );
  }
  if (!whole) {
    return page.isPending ? <p role="status" className="py-4 text-sm text-app-text-secondary">Getting its options…</p> : (
      <p role="alert" className="py-4 text-sm text-app-text-secondary">This can’t be ordered right now. <Link className="font-semibold underline" href={businessPagePath(item.business_username, 'business_moment')}>See the menu</Link></p>
    );
  }
  return <OptionsForm item={whole} onAdd={(quantity, optionIds, note) => {
    if (addToBag(item.business_id, { itemId: item.id, name: item.name, quantity, optionIds, note }, 'business_moment')) setAdded(true);
  }} />;
}
