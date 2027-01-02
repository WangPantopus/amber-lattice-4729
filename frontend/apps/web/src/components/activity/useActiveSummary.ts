'use client';

import { useQuery } from '@tanstack/react-query';
import { customerTransactions, getAuthToken, storefrontOrders } from '@pantopus/api';
import { formatCents } from '@/components/money/money';
import { useToPay, TRANSACTIONS_KEY } from '@/components/money/useToPay';
import { CLOSED, ORDERS_KEY, useOrderStatusEvents } from '@/components/storefront/useOrders';
import { dispatchWaits, requestQuoteIds, useMyDispatches } from '@/lib/dispatch';
import { orNothing } from '@/lib/optionalRead';

// What needs the person now, added up on this side from reads the web already makes (navigation simplification, spec
// 2.2): orders ready and in progress, bills to pay (GET /api/money/to-pay), bookings today or waiting on a new time, quotes
// waiting (a business's quote to answer, a "What do you need?" request with quotes to compare) and requests waiting for
// another answer. The same parts in the same words on web, iPhone and Android, each thing in one of them. Every read is
// optional: one that fails or that an older server lacks counts nothing, so its part is simply left out. The menu's
// "Active now" pill, Today's "Needs you" rows and the hub's first segment read this.

type Transaction = customerTransactions.CustomerTransaction;

export interface ActiveSummary {
  /** Bills and money requests to pay. */
  bills: number;
  /** Orders ready to pick up. */
  ordersReady: number;
  /** The other open orders. */
  ordersInProgress: number;
  /** Bookings the business said yes to that start today. */
  bookingsToday: number;
  /** Bookings the business asks to move: the person answers the new time (one of today counts here only). */
  newTimes: number;
  /** Quotes from businesses to answer, and requests with quotes to compare (their quotes don't count again). */
  quotes: number;
  /** Requests that wait for another answer: changed terms, work marked done, a payment. */
  requests: number;
  /** All of these added up. */
  total: number;
  /** Every read has answered (or failed): the total is final. */
  settled: boolean;
  /** One of the reads failed, so there may be more than this. A refusal is an answer. */
  failed: boolean;
  /** For Today's "Needs you" rows: the orders ready to pick up. */
  readyOrders: { id: string; number: string | null; business: string }[];
  /** What the bills come to (null while some of the counted ones aren't in the list), and who asks for the first. */
  owed: { total: string | null; asker: string | null };
  /** Quotes a business sent by itself. A "What do you need?" request has its own row from the server's list. */
  proQuotes: { count: number; business: string | null };
  /** The next booking of today and tomorrow the business said yes to, by the clock where it takes place, as the hub writes it. */
  nextBooking: { title: string; business: string; today: boolean; time: string } | null;
}

function sameDay(iso: string | null, now: Date): boolean {
  if (!iso) return false;
  const when = new Date(iso);
  return !Number.isNaN(when.getTime()) && when.getFullYear() === now.getFullYear() && when.getMonth() === now.getMonth() && when.getDate() === now.getDate();
}

/** "today" or "tomorrow" and "2:30 PM", by the booking's own clock; null for another day or one that has started. */
function soonAt(item: Transaction, now: Date): { today: boolean; time: string } | null {
  const start = item.starts_at ? new Date(item.starts_at) : null;
  if (!start || !(start.getTime() > now.getTime())) return null;
  const read = (timeZone?: string) => {
    const day = (at: Date) => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at));
    const ahead = Math.round((day(start) - day(now)) / 86_400_000);
    return ahead > 1 ? null : { today: ahead === 0, time: start.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }) };
  };
  try {
    return read(item.time_zone ?? undefined);
  } catch {
    // A time zone this browser doesn't know: its own clock.
    return read();
  }
}

export function useActiveSummary(enabled = true): ActiveSummary {
  const signedIn = enabled && Boolean(getAuthToken());
  const toPay = useToPay(signedIn);
  useOrderStatusEvents();
  const orders = useQuery({
    queryKey: [...ORDERS_KEY, 'summary'],
    queryFn: () => orNothing(() => storefrontOrders.listMyOrders({ status: 'active', limit: 20 })),
    enabled: signedIn,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const waiting = useQuery({
    queryKey: [...TRANSACTIONS_KEY, 'summary', 'action_needed'],
    queryFn: () => orNothing(() => customerTransactions.list({ filter: 'action_needed', limit: 50 })),
    enabled: signedIn,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const upcoming = useQuery({
    queryKey: [...TRANSACTIONS_KEY, 'summary', 'upcoming_bookings'],
    queryFn: () => orNothing(() => customerTransactions.list({ filter: 'upcoming', kind: ['booking'], limit: 20 })),
    enabled: signedIn,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const requests = useMyDispatches(signedIn);

  const open = (orders.data?.orders ?? []).filter((order) => !CLOSED.has(order.status) && order.status !== 'pending_payment');
  const orderCount = orders.data ? Math.max(open.length, orders.data.active_count ?? 0) : 0;
  // One the shop brings or ships is packed, not waiting for them.
  const toPickUp = open.filter((order) => order.status === 'ready' && !order.delivery && !order.shipping);
  const ordersReady = toPickUp.length;
  const now = new Date();
  const waitingItems = waiting.data?.items ?? [];
  const ofRequests = requestQuoteIds(requests.list);
  const quotes = waitingItems.filter((item) => item.kind === 'quote' && item.needs_action && !ofRequests.has(item.id));
  const newTimes = waitingItems.filter((item) => item.kind === 'booking' && item.needs_action && item.action?.key === 'answer_new_time');
  const newTimeKeys = new Set(newTimes.map((item) => item.key));
  // One the business hasn't said yes to is no appointment yet.
  const agreed = (upcoming.data?.items ?? []).filter((item) => item.status === 'confirmed' && !newTimeKeys.has(item.key));
  const next = agreed
    .flatMap((item) => { const at = soonAt(item, now); return at ? [{ item, ...at }] : []; })
    .sort((a, b) => Date.parse(a.item.starts_at!) - Date.parse(b.item.starts_at!))[0];
  const settled = !signedIn || (toPay.answered && !orders.isPending && !waiting.isPending && !upcoming.isPending && requests.known);
  const bills = waitingItems.filter((item) => item.kind === 'invoice' && item.needs_action);
  const parts = {
    ordersReady,
    ordersInProgress: orderCount - ordersReady,
    bills: toPay.count,
    bookingsToday: agreed.filter((item) => sameDay(item.starts_at, now)).length,
    newTimes: newTimes.length,
    quotes: quotes.length + requests.list.filter((request) => dispatchWaits(request) === 'quotes').length,
    requests: requests.list.filter((request) => dispatchWaits(request) === 'answer').length,
  };
  return {
    ...parts,
    total: Object.values(parts).reduce((sum, count) => sum + count, 0),
    settled,
    failed: signedIn && (toPay.failed || orders.isError || waiting.isError || upcoming.isError || requests.failed),
    readyOrders: toPickUp.map((order) => ({ id: order.id, number: order.order_number ?? null, business: order.business.name })),
    owed: {
      total: bills.length > 0 && bills.length === toPay.count ? formatCents(bills.reduce((sum, item) => sum + (item.due_cents || item.amount_cents), 0)) : null,
      asker: bills[0]?.business.name ?? null,
    },
    proQuotes: { count: quotes.length, business: quotes[0]?.business.name ?? null },
    nextBooking: next ? { title: next.item.title, business: next.item.business.name, today: next.today, time: next.time } : null,
  };
}

/** "1 pickup order ready · 1 bill to pay": the parts that are there, in the words and the order the three apps share. */
export function activeSummaryParts(summary: ActiveSummary): string[] {
  const parts: [number, string, string][] = [
    [summary.ordersReady, 'pickup order ready', 'pickup orders ready'],
    [summary.ordersInProgress, 'order in progress', 'orders in progress'],
    [summary.bills, 'bill to pay', 'bills to pay'],
    [summary.bookingsToday, 'booking today', 'bookings today'],
    [summary.newTimes, 'new booking time to answer', 'new booking times to answer'],
    [summary.quotes, 'quote waiting', 'quotes waiting'],
    [summary.requests, 'request to answer', 'requests to answer'],
  ];
  return parts.filter(([count]) => count > 0).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);
}
