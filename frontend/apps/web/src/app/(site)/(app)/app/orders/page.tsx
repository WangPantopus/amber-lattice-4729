'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AlertCircle, ChevronRight, ShoppingBag, Store } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { apiError } from '@/components/money/money';
import { reorder } from '@/components/storefront/bag';
import { headline, shortStatus, STATUS_TONE } from '@/components/storefront/orderWords';
import { CLOSED, ORDERS_KEY, useOrderStatusEvents } from '@/components/storefront/useOrders';

function Row({ order }: { order: BuyerOrder }) {
  const router = useRouter();
  const open = !CLOSED.has(order.status);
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
          {open && order.scheduled_pickup_text && !headline(order).includes(order.scheduled_pickup_text) && <span className="block text-xs font-medium text-app-text" data-testid="my-order-pickup">Pickup {order.scheduled_pickup_text}</span>}
          <span className="block text-[11px] text-app-text-muted">{[order.order_number, placed].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-sm font-bold tabular-nums text-app-text">{order.total_text}</span>
          <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[order.status] || 'bg-app-surface-sunken text-app-text-secondary'}`}>{shortStatus(order.status)}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
      </Link>
      {(open || order.business.username) && (
        <div className="flex items-center justify-between gap-3 border-t border-app-border-subtle px-4 py-2.5 text-sm">
          <span className="min-w-0 truncate text-app-text-secondary">{open ? headline(order) : ''}</span>
          {!open && order.business.username && (
            <button type="button" onClick={() => { reorder(order); router.push(`/b/${encodeURIComponent(order.business.username!)}?bag=1`); }} className="font-semibold text-violet-700 hover:underline">Order again</button>
          )}
        </div>
      )}
    </li>
  );
}

/** Everything a person ordered from businesses on Pantopus: what is on its way first, then what is done. */
export default function MyOrdersPage() {
  useOrderStatusEvents();
  const list = useInfiniteQuery({
    queryKey: [...ORDERS_KEY, 'list'],
    queryFn: ({ pageParam }) => storefrontOrders.listMyOrders({ cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const orders = [...new Map((list.data?.pages ?? []).flatMap((page) => page.orders).map((order) => [order.id, order])).values()];
  const active = orders.filter((order) => !CLOSED.has(order.status));
  const past = orders.filter((order) => CLOSED.has(order.status));
  const heading = 'mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary';
  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="mb-5 text-xl font-bold text-app-text">My orders</h1>
      {list.isPending ? (
        <div className="flex min-h-[40vh] items-center justify-center" aria-label="Loading"><div className="h-8 w-8 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" /></div>
      ) : list.isError && !list.data ? (
        <div className="py-16 text-center" role="alert">
          <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
          <p className="text-sm text-app-text-secondary">{apiError(list.error).message}</p>
          <button type="button" onClick={() => void list.refetch()} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Try again</button>
        </div>
      ) : orders.length === 0 ? (
        <div className="py-16 text-center" data-testid="my-orders-empty">
          <ShoppingBag className="mx-auto mb-3 h-12 w-12 text-app-text-muted" aria-hidden />
          <p className="text-sm font-semibold text-app-text">No orders yet</p>
          <p className="mt-1 text-sm text-app-text-secondary">Order for pickup from a business’s page, and follow it here.</p>
          <Link href="/app/discover" className="mt-4 inline-block rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Find a business</Link>
        </div>
      ) : (
        <>
          {active.length > 0 && <section className="mb-6"><h2 className={heading}>On the way</h2><ul className="space-y-2">{active.map((order) => <Row key={order.id} order={order} />)}</ul></section>}
          {past.length > 0 && <section><h2 className={heading}>{active.length > 0 ? 'Earlier' : 'Your orders'}</h2><ul className="space-y-2">{past.map((order) => <Row key={order.id} order={order} />)}</ul></section>}
          {list.hasNextPage && (
            <button type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} className="mt-3 h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
              {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
