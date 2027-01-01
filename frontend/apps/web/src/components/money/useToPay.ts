'use client';

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { useSocketEvent } from '@/hooks/useSocket';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { orNothing } from '@/lib/optionalRead';

/** What a person owes now (invoices and requests sent to them), for the "To pay" row. */
export const TO_PAY_KEY = ['money', 'to-pay'] as const;
/** The lists on "Orders & payments". */
export const TRANSACTIONS_KEY = ['money', 'transactions'] as const;

// A notification of these types may change what is owed.
const MONEY_NOTIFICATIONS = new Set(['invoice_received', 'money_request_received', 'money_request_refunded', 'invoice_paid', 'money_request_paid']);

/**
 * The "To pay" count (GET /api/money/to-pay): read when the shell opens, again when the window comes back, and when a
 * money notification arrives. An older server without the route counts nothing (the row still shows, without a number).
 * `answered`: the read is over; `failed`: it couldn't be made, so the count isn't known (the last known one stays).
 */
export function useToPay(enabled = true): { count: number; answered: boolean; failed: boolean } {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: TO_PAY_KEY,
    queryFn: async () => (await orNothing(() => api.money.getToPayCount()))?.count || 0,
    enabled: enabled && Boolean(api.getAuthToken()),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  useSocketEvent('notification:new', useCallback((notification: { type?: string } | null) => {
    if (notification?.type && MONEY_NOTIFICATIONS.has(notification.type)) void queryClient.invalidateQueries({ queryKey: TO_PAY_KEY });
  }, [queryClient]));
  return { count: query.data ?? 0, answered: query.isFetched, failed: query.isError };
}

/** The count alone. */
export const useToPayCount = (enabled = true): number => useToPay(enabled).count;

/** After a payment, a decline or a new request: the count and every card are read again. */
export function refreshMoney(queryClient: ReturnType<typeof useQueryClient>, invoiceId?: string) {
  void queryClient.invalidateQueries({ queryKey: TO_PAY_KEY });
  void queryClient.invalidateQueries({ queryKey: TRANSACTIONS_KEY });
  needsYouChanged(queryClient);
  if (invoiceId) void queryClient.invalidateQueries({ queryKey: ['money', 'card', invoiceId] });
  // Paying a business may have made something to review (components/reviews/useReviewOpening).
  void queryClient.invalidateQueries({ queryKey: ['business-reviews'] });
}
