'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';

/** What a business's menu says under its name (navigation simplification, spec 3.3). */
export interface BusinessState {
  /** Null when it takes no orders. */
  orders: 'open' | 'paused' | null;
  /** Its public page's address, or null while it isn't published. */
  page: string | null;
}

const useKept = (businessId: string) => useQuery<BusinessState>({ queryKey: ['business-menu-state', businessId], queryFn: skipToken, staleTime: Infinity });

/** The dashboard hands over what it has read about the business; the menu itself reads nothing. */
export function useKeepBusinessState(businessId: string, state: BusinessState | null): void {
  const queryClient = useQueryClient();
  useKept(businessId);
  const orders = state?.orders ?? null;
  const page = state?.page ?? null;
  const known = state !== null;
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
