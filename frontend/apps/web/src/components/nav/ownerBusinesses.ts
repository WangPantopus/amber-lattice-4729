'use client';

import { useQueries, useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { storefrontOrders } from '@pantopus/api';
import { isRefusal } from '@/lib/optionalRead';
import { queryKeys } from '@/lib/query-keys';
import { queueKey } from '@/components/business/orders/useOrderQueue';

// The businesses a person owns or works at, for the menu's 1-tap "Open <Business>" chip, the switcher's badges and the
// "Posting for <Business>?" line of Create or ask (navigation simplification, spec 2.2 / NAV-4). Only reads the web
// already makes: GET /api/businesses/my-businesses (the switcher's own read, under the same key) and the business's
// order queue (whose answer carries how many orders wait for a yes; a member who may not handle orders is refused, and
// nothing is drawn for them).

export interface OwnedBusiness {
  id: string;
  name: string;
  username: string | null;
}

const LAST_BUSINESS_KEY = 'pantopus-last-business';

/** The business whose workspace this browser opened last (remembered on the device only). */
export function lastBusinessId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_BUSINESS_KEY);
  } catch {
    return null;
  }
}

export function rememberBusiness(businessId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_BUSINESS_KEY, businessId);
  } catch {
    // Storage may be full or blocked: the chip then shows the first business.
  }
}

/** The person's businesses, from the switcher's read (shared key, so it is made once). */
export function useMyBusinessList(enabled = true): { list: OwnedBusiness[]; known: boolean; answered: boolean; failed: boolean } {
  const query = useQuery({
    queryKey: queryKeys.myBusinesses(),
    queryFn: () => api.businesses.getMyBusinesses(),
    enabled: enabled && Boolean(api.getAuthToken()),
    staleTime: 60_000,
    retry: false,
  });
  const raw = ((query.data as { businesses?: api.BusinessMembership[] } | undefined)?.businesses ?? []);
  const seen = new Set<string>();
  const list = raw
    .filter((m) => m?.business_user_id && !seen.has(m.business_user_id) && (seen.add(m.business_user_id), true))
    .map((m) => ({
      id: m.business_user_id,
      name: (m.business as { name?: string } | undefined)?.name || (m.business as { username?: string } | undefined)?.username || 'Business',
      username: (m.business as { username?: string } | undefined)?.username ?? null,
    }));
  return { list, known: query.isSuccess, answered: query.isFetched, failed: query.isError };
}

/** The business the chip opens: the last one used here, else the only one. Null with none or several and no memory. */
export function pickBusiness(list: OwnedBusiness[]): OwnedBusiness | null {
  if (list.length === 0) return null;
  const last = lastBusinessId();
  return list.find((b) => b.id === last) ?? (list.length === 1 ? list[0] : null);
}

async function readPending(businessId: string): Promise<number | null> {
  try {
    const page = await storefrontOrders.listQueue(businessId, { status: 'active', limit: 1 });
    return typeof page.pending_orders_count === 'number' ? page.pending_orders_count : page.counts ? page.counts.placed ?? null : null;
  } catch (error) {
    // Someone who may not see its orders has an answer too: none for them.
    if (isRefusal(error)) return null;
    throw error;
  }
}

/** The new orders of each of the person's businesses (up to `most`), under the same entries as the chip's. */
export function useBusinessesPending(list: OwnedBusiness[], enabled = true, most = 3): { waiting: { business: OwnedBusiness; pending: number }[]; answered: boolean; failed: boolean } {
  const shown = list.slice(0, most);
  const results = useQueries({
    queries: shown.map((business) => ({
      queryKey: [...queueKey(business.id), 'pending-count'],
      queryFn: () => readPending(business.id),
      enabled: enabled && Boolean(api.getAuthToken()),
      staleTime: 60_000,
      refetchOnWindowFocus: true,
      retry: false,
    })),
  });
  return {
    waiting: shown.map((business, i) => ({ business, pending: results[i]?.data ?? 0 })).filter((row) => row.pending > 0),
    answered: results.every((result) => result.isFetched),
    failed: results.some((result) => result.isError),
  };
}

/** How many of the business's orders wait for a yes; null when the person may not handle its orders (or no answer). */
export function useBusinessPendingOrders(businessId: string | null | undefined, enabled = true): number | null {
  const query = useQuery({
    queryKey: [...queueKey(businessId ?? ''), 'pending-count'],
    queryFn: () => readPending(businessId!),
    enabled: enabled && Boolean(businessId) && Boolean(api.getAuthToken()),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return query.data ?? null;
}
