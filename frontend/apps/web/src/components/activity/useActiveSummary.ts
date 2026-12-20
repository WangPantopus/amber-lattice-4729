'use client';

import { useQuery } from '@tanstack/react-query';
import { customerTransactions, dispatch as dispatchApi, getAuthToken, storefrontOrders } from '@pantopus/api';
import { useToPayCount, TRANSACTIONS_KEY } from '@/components/money/useToPay';
import { CLOSED, ORDERS_KEY, useOrderStatusEvents } from '@/components/storefront/useOrders';
import { dispatchKeys, useDispatchOn } from '@/lib/dispatch';

// What needs the person now, added up on this side from reads the web already makes (navigation simplification, spec
// 2.2): bills to pay (GET /api/money/to-pay), orders on their way (their orders, open ones), bookings today or waiting on
// a new time, and quotes waiting (a business's quote to answer, a "What do you need?" request with offers). Every read is
// optional: one that fails or that an older server lacks counts nothing, so its part is simply left out. The menu's
// "Active now" pill, Today's "Needs you" rows and the hub's first segment read this.

const DISPATCH_WAITING = new Set(['offers_ready', 'changed', 'reported_done']);

export interface ActiveSummary {
  /** Bills and money requests to pay. */
  bills: number;
  /** Orders not picked up or closed yet. */
  orders: number;
  /** Of those, ready to pick up. */
  ordersReady: number;
  /** Bookings starting today, and bookings waiting on the person's answer to a new time. */
  bookings: number;
  /** Of those, starting today. */
  bookingsToday: number;
  /** Quotes from businesses to answer, and requests with offers to look at. */
  quotes: number;
  total: number;
  /** Every read has answered (or failed): the total is final. */
  settled: boolean;
  /** For Today's "Needs you" rows: the orders ready to pick up, the one bill when there is one, today's bookings. */
  readyOrders: { id: string; number: string | null; business: string }[];
  oneBill: { business: string; amount: string | null } | null;
  /** Bookings today or tomorrow ("Appointment tomorrow at 2:30 PM"). */
  soonBookings: { title: string; when: string | null; business: string; today: boolean }[];
}

function sameDay(iso: string | null, now: Date): boolean {
  if (!iso) return false;
  const when = new Date(iso);
  return !Number.isNaN(when.getTime()) && when.getFullYear() === now.getFullYear() && when.getMonth() === now.getMonth() && when.getDate() === now.getDate();
}

const orNothing = async <T,>(read: () => Promise<T>): Promise<T | null> => {
  try {
    return await read();
  } catch {
    return null;
  }
};

export function useActiveSummary(enabled = true): ActiveSummary {
  const signedIn = enabled && Boolean(getAuthToken());
  const billCount = useToPayCount(signedIn);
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
  const dispatchOn = useDispatchOn(signedIn);
  const requests = useQuery({
    queryKey: dispatchKeys.mine('active'),
    queryFn: () => dispatchApi.listMine({ status: 'active' }),
    enabled: signedIn && dispatchOn,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const open = (orders.data?.orders ?? []).filter((order) => !CLOSED.has(order.status) && order.status !== 'pending_payment');
  const orderCount = orders.data ? Math.max(open.length, orders.data.active_count ?? 0) : 0;
  const ordersReady = open.filter((order) => order.status === 'ready').length;
  const now = new Date();
  const waitingItems = waiting.data?.items ?? [];
  const quoteCount = waitingItems.filter((item) => item.kind === 'quote' && item.needs_action).length
    + (dispatchOn ? (requests.data?.dispatches ?? []).filter((d) => d?.id && DISPATCH_WAITING.has(d.status ?? '')).length : 0);
  const newTimes = waitingItems.filter((item) => item.kind === 'booking' && item.needs_action && item.action?.key === 'answer_new_time');
  const newTimeKeys = new Set(newTimes.map((item) => item.key));
  const today = (upcoming.data?.items ?? []).filter((item) => !newTimeKeys.has(item.key) && sameDay(item.starts_at, now));
  const bookingCount = newTimes.length + today.length;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  const soon = (upcoming.data?.items ?? []).filter((item) => !newTimeKeys.has(item.key) && (sameDay(item.starts_at, now) || sameDay(item.starts_at, tomorrow)));
  const settled = !signedIn || (!orders.isPending && !waiting.isPending && !upcoming.isPending && (!dispatchOn || !requests.isPending));
  const bills = waitingItems.filter((item) => item.kind === 'invoice' && item.needs_action);
  return {
    bills: billCount,
    orders: orderCount,
    ordersReady,
    bookings: bookingCount,
    bookingsToday: today.length,
    quotes: quoteCount,
    total: billCount + orderCount + bookingCount + quoteCount,
    settled,
    readyOrders: open.filter((order) => order.status === 'ready').map((order) => ({ id: order.id, number: order.order_number ?? null, business: order.business.name })),
    oneBill: billCount === 1 && bills.length === 1 ? { business: bills[0].business.name, amount: bills[0].due_text || bills[0].amount_text || null } : null,
    soonBookings: soon.map((item) => ({ title: item.title, when: item.when_text, business: item.business.name, today: sameDay(item.starts_at, now) })),
  };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "1 pickup order ready · 1 bill to pay": the parts that are there, in the order the spec shows them. */
export function activeSummaryParts(summary: ActiveSummary): string[] {
  const parts: string[] = [];
  if (summary.ordersReady > 0) parts.push(plural(summary.ordersReady, 'pickup order ready', 'pickup orders ready'));
  const onTheWay = summary.orders - summary.ordersReady;
  if (onTheWay > 0) parts.push(plural(onTheWay, 'order on the way', 'orders on the way'));
  if (summary.bills > 0) parts.push(plural(summary.bills, 'bill to pay', 'bills to pay'));
  if (summary.bookingsToday > 0) parts.push(plural(summary.bookingsToday, 'booking today', 'bookings today'));
  const newTimes = summary.bookings - summary.bookingsToday;
  if (newTimes > 0) parts.push(plural(newTimes, 'new booking time to answer', 'new booking times to answer'));
  if (summary.quotes > 0) parts.push(plural(summary.quotes, 'quote waiting', 'quotes waiting'));
  return parts;
}
