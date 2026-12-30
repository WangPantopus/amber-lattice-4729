'use client';

// One other shop that has something like a thing that can't be ordered here now, in the thing's own sheet: below what happened to it, never in its
// place. The person chooses. There it is a bag of its own; nothing goes along. It draws nothing until there is one, so the sheet never waits for it.

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { businesses } from '@pantopus/api';
import { elsewhereHref } from './ItemResults';
import { keepOrigin } from './originMark';

/** `placeId`: the place of this shop it was looked for at; how far the other one is is counted from there. */
export default function Elsewhere({ businessId, itemId, placeId, shopName }: { businessId: string; itemId: string; placeId?: string | null; shopName: string }) {
  const { data } = useQuery({
    queryKey: ['storefront', 'elsewhere', businessId, itemId, placeId ?? null],
    queryFn: ({ signal }) => businesses.itemElsewhere(businessId, itemId, placeId ?? null, { signal }),
    staleTime: 60_000,
    retry: false,
  });
  const item = data?.item;
  if (!item) return null;
  const shop: typeof item.business & { origin_mark?: string | null } = item.business;
  const far = shop.distance_miles == null ? null : `${shop.distance_miles < 0.1 ? 'Under 0.1' : shop.distance_miles} mi from ${shopName}`;
  return (
    <section aria-label="Another shop" className="space-y-2" data-testid="item-elsewhere">
      <h4 className="text-sm font-semibold text-app-text">Another shop has something like it</h4>
      <Link href={elsewhereHref(shop.username, item.id)} onClick={() => keepOrigin(shop.id, shop.origin_mark)}
        className="flex items-center gap-3 rounded-xl border border-app-border p-3 hover:bg-app-hover" data-testid="item-elsewhere-open">
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex items-baseline gap-1.5 text-sm font-semibold text-app-text"><span className="min-w-0 break-words">{item.name}</span>{item.price_text && <span className="shrink-0">{item.price_text}</span>}</span>
          <span className="block break-words text-xs text-app-text-secondary">{[shop.name, shop.town].filter(Boolean).join(', ')}</span>
          {far && <span className="block break-words text-xs text-app-text-secondary">{far}</span>}
          {item.ready_text && <span className="block text-xs font-medium text-app-text">{item.ready_text}</span>}
          {item.order_by_text && <span className="block text-xs text-app-text-secondary">{item.order_by_text}</span>}
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-app-text-secondary" aria-hidden />
      </Link>
      <p className="text-xs text-app-text-secondary">It’s another shop, with its own prices and a bag of its own.</p>
    </section>
  );
}
