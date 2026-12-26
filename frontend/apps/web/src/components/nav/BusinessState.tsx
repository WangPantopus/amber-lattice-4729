'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';

/** What a business's menu says under its name (navigation simplification, spec 3.3). */
export interface BusinessState {
  /** Null while nobody can order from it: ordering is off, nothing on its page can be ordered, there is no way to pay yet, or its page isn't published. */
  orders: 'open' | 'paused' | null;
  /** Its public page's address, or null while it isn't published. */
  page: string | null;
}

const useKept = (businessId: string) => useQuery<BusinessState>({ queryKey: ['business-menu-state', businessId], queryFn: skipToken, staleTime: Infinity });

/** Whether the settings let people order now, by the phones' rule. A pause that has run out is over, read again or not. */
function useOrdersNow(settings: CommerceSettings | null): BusinessState['orders'] {
  const until = settings?.paused ? Date.parse(settings.pause_orders_until ?? '') : NaN;
  const [over, setOver] = useState<number | null>(null);
  useEffect(() => {
    const left = until - Date.now();
    if (!(left > 0)) return undefined;
    const timer = window.setTimeout(() => setOver(until), left);
    return () => window.clearTimeout(timer);
  }, [until]);
  const canPay = settings?.pay_at_pickup_enabled || (settings?.prepaid_enabled && settings.payout_ready);
  // Nor while nothing on its page can be ordered (0; unsaid by an older server).
  if (!settings?.ordering_enabled || !canPay || settings.orderable_items === 0) return null;
  return settings.paused && over !== until ? 'paused' : 'open';
}

/** The dashboard hands over what it has read about the business (null: not yet); the menu itself reads nothing. */
export function useKeepBusinessState(businessId: string, read: { ordering: CommerceSettings | null; page: string | null } | null): void {
  const queryClient = useQueryClient();
  useKept(businessId);
  const now = useOrdersNow(read?.ordering ?? null);
  const page = read?.page ?? null;
  const orders = page ? now : null;
  const known = read !== null;
  useEffect(() => {
    if (known) queryClient.setQueryData<BusinessState>(['business-menu-state', businessId], { orders, page });
  }, [queryClient, businessId, known, orders, page]);
}

/** "● Open for orders · Live page ↗": nothing at all until the business's dashboard has been read, its line kept free. */
export function BusinessStateLine({ businessId }: { businessId: string }) {
  const { data } = useKept(businessId);
  return (
    <div className="mt-1.5 flex min-h-[20px] flex-wrap items-center gap-x-1.5 px-2.5 text-xs font-medium" data-testid="business-state">
      {data?.orders && (
        <>
          <span className={`inline-flex items-center gap-1.5 ${data.orders === 'open' ? 'text-green-700 dark:text-green-300' : 'text-amber-700 dark:text-amber-300'}`}>
            <span className={`h-2 w-2 rounded-full ${data.orders === 'open' ? 'bg-green-600' : 'bg-amber-500'}`} aria-hidden />
            {data.orders === 'open' ? 'Open for orders' : 'Orders paused'}
          </span>
          <span className="text-app-muted" aria-hidden>·</span>
        </>
      )}
      {data && (data.page
        ? <Link href={data.page} target="_blank" className="text-violet-700 hover:underline dark:text-violet-300">Live page <span aria-hidden>↗</span></Link>
        : <span className="text-app-secondary">Not published</span>)}
    </div>
  );
}
