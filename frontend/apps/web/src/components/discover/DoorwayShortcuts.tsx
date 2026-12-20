'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Gift, RotateCcw } from 'lucide-react';
import { getAuthToken, storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { reorder } from '@/components/storefront/bag';
import { ORDERS_KEY } from '@/components/storefront/useOrders';
import { useMyLoyaltyCards } from '@/components/loyalty/useRewards';
import { activityHref } from '@/lib/activityHub';

// "Order again" and "Your punch cards" over Order, book & shop (spec 2.1b): only while the person has any, so a beginner
// sees nothing here. Past orders (GET /api/orders/mine, as My orders reads it) and punch cards (as Rewards reads them).

const MOST = 3;

export default function DoorwayShortcuts() {
  const router = useRouter();
  const signedIn = Boolean(getAuthToken());
  const past = useQuery({
    queryKey: [...ORDERS_KEY, 'again'],
    queryFn: async () => {
      try {
        return (await storefrontOrders.listMyOrders({ status: 'past', limit: 20 })).orders;
      } catch {
        return [] as BuyerOrder[];
      }
    },
    enabled: signedIn,
    staleTime: 60_000,
  });
  const cards = useMyLoyaltyCards({ enabled: signedIn, staleTime: 5 * 60_000 });

  // One "Order again" a business: its last order that was picked up, from a business with a page.
  const seen = new Set<string>();
  const again = (past.data ?? []).filter((order) => order.status === 'completed' && order.business.username && !seen.has(order.business.id)
    && (seen.add(order.business.id), true)).slice(0, MOST);
  const punch = (Array.isArray(cards.data) ? cards.data : []).filter((card) => card.program.is_active).slice(0, MOST);
  if (again.length === 0 && punch.length === 0) return null;

  const pill = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition';
  return (
    <div className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Your shortcuts" data-testid="doorway-shortcuts">
      {again.map((order) => (
        <button key={order.id} type="button" data-testid={`order-again-${order.business.id}`}
          onClick={() => { reorder(order); router.push(`/b/${encodeURIComponent(order.business.username!)}?bag=1`); }}
          className={`${pill} border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-900/30 dark:text-violet-200`}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Order again · {order.business.name}
        </button>
      ))}
      {punch.map((card) => (
        <button key={card.id} type="button" data-testid={`punch-card-${card.id}`} onClick={() => router.push(activityHref('rewards'))}
          className={`${pill} border-app-border bg-app-surface text-app-text hover:bg-app-hover`}>
          <Gift className="h-3.5 w-3.5 text-violet-600 dark:text-violet-300" aria-hidden /> {card.business.name} · {card.progress_text}
        </button>
      ))}
    </div>
  );
}
