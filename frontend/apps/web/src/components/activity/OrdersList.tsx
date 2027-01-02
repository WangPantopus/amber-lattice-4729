'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AlertCircle, ChevronRight, Store } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { apiError } from '@/components/money/money';
import { reorder } from '@/components/storefront/bag';
import { badgeOf, headline } from '@/components/storefront/orderWords';
import { CLOSED, ORDERS_KEY, useOrderStatusEvents } from '@/components/storefront/useOrders';
import { HEADING, Spinner } from './transactions';

// "My orders" (Wave D), moved here unchanged: the Orders segment of "Orders, bookings & rewards", and the open orders on its
// Active segment.

export function OrderRow({ order }: { order: BuyerOrder }) {
  const router = useRouter();
  const open = !CLOSED.has(order.status);
  const badge = badgeOf(order);
  // What the badge doesn't say already: for one the shop brings, only when something is to be known or done.
  const words = !open ? order.receipt_line ?? '' : headline(order) !== badge.text ? headline(order) : (order.delivery ?? order.shipping)?.line ?? '';
  const things = order.items.map((line) => `${line.quantity}× ${line.name}`).join(', ');
  const placed = order.placed_at ? new Date(order.placed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
  return (
    <li className={`rounded-xl border bg-app-surface ${open ? 'border-violet-200' : 'border-app-border'}`} data-testid={`my-order-${order.id}`}>
      <Link href={`/app/orders/${order.id}`} className="flex items-center gap-3 rounded-xl p-4 hover:bg-app-hover">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
          {order.business.logo_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={order.business.logo_url} alt="" className="h-full w-full object-cover" />
            : <Store className="h-5 w-5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-app-text">{order.business.name}</span>
          <span className="block truncate text-xs text-app-text-secondary">{things}</span>
          {open && order.scheduled_pickup_text && !headline(order).includes(order.scheduled_pickup_text) && <span className="block text-xs font-medium text-app-text" data-testid="my-order-pickup">{order.delivery ? 'Delivery' : 'Pickup'} {order.scheduled_pickup_text}</span>}
          <span className="block text-[11px] text-app-text-muted">{[order.order_number, placed].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="max-w-[7.5rem] shrink-0 text-right sm:max-w-none">
          <span className="block text-sm font-bold tabular-nums text-app-text">{(order.amount_text || order.total_text).replace(' refunded', '\u00a0refunded')}</span>
          <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.tone}`}>{badge.text}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
      </Link>
      {(words || (!open && order.business.username)) && (
        <div className="flex items-center justify-between gap-3 border-t border-app-border-subtle px-4 py-2.5 text-sm">
          <span className="min-w-0 truncate text-app-text-secondary">{words}</span>
          {!open && order.business.username && (
            <button type="button" onClick={() => { reorder(order); router.push(`/b/${encodeURIComponent(order.business.username!)}?bag=1`); }} className="font-semibold text-violet-700 hover:underline">Order again</button>
          )}
        </div>
      )}
    </li>
  );
}

/** Every order, newest first, read page by page (one entry for the Orders and Active segments). */
export function useMyOrdersList(enabled = true) {
  useOrderStatusEvents();
  const list = useInfiniteQuery({
    queryKey: [...ORDERS_KEY, 'list'],
    queryFn: ({ pageParam }) => storefrontOrders.listMyOrders({ cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const orders = [...new Map((list.data?.pages ?? []).flatMap((page) => page.orders).map((order) => [order.id, order])).values()];
  return { list, orders, active: orders.filter((order) => !CLOSED.has(order.status)), past: orders.filter((order) => CLOSED.has(order.status)) };
}

/** Everything a person ordered from businesses on Pantopus: what is in progress first, then what is done. */
export default function OrdersList({ empty }: { empty: ReactNode }) {
  const { list, orders, active, past } = useMyOrdersList();
  if (list.isPending) return <Spinner tone="violet" />;
  // A server without pickup orders (one older than Wave D) answers 404: it has none to show, so the segment's empty card.
  if (list.isError && !list.data && apiError(list.error).status === 404) return <div data-testid="my-orders-empty">{empty}</div>;
  if (list.isError && !list.data) {
    return (
      <div className="py-16 text-center" role="alert">
        <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
        <p className="text-sm text-app-text-secondary">{apiError(list.error).message}</p>
        <button type="button" onClick={() => void list.refetch()} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Try again</button>
      </div>
    );
  }
  if (orders.length === 0) return <div data-testid="my-orders-empty">{empty}</div>;
  return (
    <>
      {active.length > 0 && <section className="mb-6"><h2 className={HEADING}>In progress</h2><ul className="space-y-2">{active.map((order) => <OrderRow key={order.id} order={order} />)}</ul></section>}
      {past.length > 0 && <section><h2 className={HEADING}>{active.length > 0 ? 'Earlier' : 'Your orders'}</h2><ul className="space-y-2">{past.map((order) => <OrderRow key={order.id} order={order} />)}</ul></section>}
      {list.hasNextPage && (
        <button type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} className="mt-3 h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
          {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  );
}
