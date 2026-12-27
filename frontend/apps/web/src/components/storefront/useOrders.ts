'use client';

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAuthToken, storefrontOrders } from '@pantopus/api';
import type { OrderStatusEvent } from '@pantopus/api/endpoints/storefrontOrders';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { useSocketEvent } from '@/hooks/useSocket';

/** Every read of this person's orders; a change to one reads them all again. */
export const ORDERS_KEY = ['storefront', 'orders'] as const;

export const CLOSED = new Set(['completed', 'declined', 'cancelled', 'expired', 'no_show']);

/** An order of theirs moved (accepted, ready…): whatever shows orders is read again, Needs you too. */
export function useOrderStatusEvents(): void {
  const queryClient = useQueryClient();
  useSocketEvent<OrderStatusEvent>('order:status', useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ORDERS_KEY });
    needsYouChanged(queryClient);
  }, [queryClient]));
}

/**
 * "My orders" in the menu: how many are on their way. `known` is false only against a server that has no orders yet (its
 * route answers 404), and the row is then left out.
 */
export function useMyOrdersRow(enabled = true): { known: boolean; active: number } {
  useOrderStatusEvents();
  const query = useQuery({
    queryKey: [...ORDERS_KEY, 'count'],
    queryFn: async () => {
      try {
        const page = await storefrontOrders.listMyOrders({ status: 'active', limit: 1 });
        return { known: true, active: page.active_count ?? page.orders.length };
      } catch (error) {
        return { known: (error as { statusCode?: number } | null)?.statusCode !== 404, active: 0 };
      }
    },
    enabled: enabled && Boolean(getAuthToken()),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
  return query.data ?? { known: true, active: 0 };
}
