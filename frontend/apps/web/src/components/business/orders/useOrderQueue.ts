'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder, QueueOrderEvent } from '@pantopus/api/endpoints/storefrontOrders';
import { useSocket, useSocketConnected } from '@/contexts/SocketContext';

export const queueKey = (businessId: string) => ['business-orders', businessId] as const;
const MOST_PAGES = 10;

/** The server doesn't show them the business's orders (any more): what an earlier answer showed goes from the screen as well. */
export const mayNotSee = (error: unknown) => [401, 403, 404].includes((error as { statusCode?: number } | null)?.statusCode ?? 0);

/** The orders still to finish, oldest first: one read for New, In progress and Ready, so a ticket never falls between two. */
export function useActiveQueue(businessId: string, live: boolean) {
  return useQuery({
    queryKey: [...queueKey(businessId), 'active'],
    queryFn: async () => {
      const page = await storefrontOrders.listQueue(businessId, { status: 'active', limit: 100 });
      // Every open order, however many: they come oldest first, so a new one is on the last page.
      const orders = [...page.orders];
      let cursor = page.next_cursor;
      for (let read = 1; cursor && read < MOST_PAGES; read += 1) {
        const next = await storefrontOrders.listQueue(businessId, { status: 'active', limit: 100, cursor });
        orders.push(...next.orders);
        cursor = next.next_cursor;
      }
      // The countdowns run on the server's clock, whatever this computer's says.
      return { ...page, orders: [...new Map(orders.map((order) => [order.id, order])).values()], next_cursor: cursor,
        clockAhead: page.server_time ? Date.parse(page.server_time) - Date.now() : 0 };
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    // New orders arrive over the socket; this is the net under it, and all there is while it is down.
    refetchInterval: live ? 60_000 : 10_000,
    refetchIntervalInBackground: true,
    retry: 1,
  });
}

export function useClosedQueue(businessId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...queueKey(businessId), 'completed'],
    queryFn: ({ pageParam }) => storefrontOrders.listQueue(businessId, { status: 'completed', cursor: pageParam, limit: 30 }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled,
    staleTime: 0,
  });
}

/** The orders whose customer asks for the money back, or sends something back, the first to run out first (contract 14, section 8). */
export function useAsksQueue(businessId: string, status: 'refund_asks' | 'return_asks', enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...queueKey(businessId), status],
    queryFn: ({ pageParam }) => storefrontOrders.listQueue(businessId, { status, cursor: pageParam, limit: 50 }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled,
    staleTime: 0,
    refetchInterval: 60_000,
  });
}

/** The orders for later, the next pickup first (Phase C1). */
export function useScheduledQueue(businessId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...queueKey(businessId), 'scheduled'],
    queryFn: ({ pageParam }) => storefrontOrders.listQueue(businessId, { status: 'scheduled', cursor: pageParam, limit: 50 }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled,
    staleTime: 0,
    refetchInterval: 60_000,
  });
}

/**
 * The business's orders as they happen, for anyone on its dashboard who may handle them: joins the business's room (again
 * after every reconnect), keeps the number waiting for an answer, and has every list read again when one moves.
 */
export function useBusinessOrdersLive(businessId: string, enabled: boolean, initialPending: number | null | undefined, onNew?: (order: QueueOrder) => void, onEnded?: () => void) {
  const socket = useSocket();
  const connected = useSocketConnected();
  const queryClient = useQueryClient();
  const [live, setLive] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const tell = useRef(onNew);
  useEffect(() => { tell.current = onNew; }, [onNew]);
  const ended = useRef(onEnded);
  useEffect(() => { ended.current = onEnded; }, [onEnded]);
  useEffect(() => setPending(null), [businessId, initialPending]);

  useEffect(() => {
    if (!socket || !connected || !enabled) return undefined;
    let gone = false;
    const readAgain = () => { void queryClient.invalidateQueries({ queryKey: queueKey(businessId) }); };
    const moved = (event: QueueOrderEvent) => {
      if (typeof event?.pending_orders_count === 'number') setPending(event.pending_orders_count);
      readAgain();
    };
    const fresh = (event: QueueOrderEvent) => {
      moved(event);
      if (event?.order) tell.current?.(event.order);
    };
    // Their place on the team ended, or no longer has the orders: what was read goes at once, and the page is read again.
    const over = (event: { business_id?: string }) => {
      if (event?.business_id !== businessId) return;
      setLive(false);
      void queryClient.resetQueries({ queryKey: queueKey(businessId) });
      ended.current?.();
    };
    socket.on('business:orders:ended', over);
    socket.on('business:order:new', fresh);
    socket.on('business:order:updated', moved);
    socket.emit('business:orders:join', { businessId }, (answer?: { ok?: boolean; pending_orders_count?: number }) => {
      if (gone || !answer?.ok) return;
      setLive(true);
      if (typeof answer.pending_orders_count === 'number') setPending(answer.pending_orders_count);
      // Whatever came while this page wasn't listening.
      readAgain();
    });
    return () => {
      gone = true;
      setLive(false);
      socket.off('business:orders:ended', over);
      socket.off('business:order:new', fresh);
      socket.off('business:order:updated', moved);
      socket.emit('business:orders:leave', { businessId });
    };
  }, [socket, connected, enabled, businessId, queryClient]);

  const readAgain = useCallback(() => queryClient.invalidateQueries({ queryKey: queueKey(businessId) }), [queryClient, businessId]);
  return { live, pending: enabled ? pending ?? initialPending ?? 0 : 0, setPending, readAgain };
}
