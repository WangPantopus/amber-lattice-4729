'use client';

import { useRouter } from 'next/navigation';
import { useActiveSummary } from '@/components/activity/useActiveSummary';
import { useBusinessesPending, useMyBusinessList } from '@/components/nav/ownerBusinesses';
import { activityHref } from '@/lib/activityHub';
import type { NeedsYouRow } from './TodayHouse';

// Today's "Needs you", widened (navigation simplification, spec 2.1): beside what is already there (mail, plans, tasks,
// requests), what waits with businesses, each row only while there is something: an order ready to pick up, a bill to pay,
// quotes waiting, a booking today, and, for an owner or team member, a business's new orders (one tap to its Orders).

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function useCommerceNeedsRows(enabled: boolean): NeedsYouRow[] {
  const router = useRouter();
  const summary = useActiveSummary(enabled);
  const { list } = useMyBusinessList(enabled);
  const pending = useBusinessesPending(list, enabled);
  if (!enabled) return [];
  const rows: NeedsYouRow[] = [];
  for (const { business, pending: count } of pending) {
    rows.push({
      key: `business-orders:${business.id}`, testId: 'needsYou.row.business_orders', type: 'business_orders',
      title: `${business.name} · ${plural(count, 'new order', 'new orders')} waiting`, subtitle: 'Open its Orders',
      onOpen: () => router.push(`/app/businesses/${business.id}/dashboard?tab=orders`),
    });
  }
  if (!summary.settled) return rows;
  if (summary.readyOrders.length === 1) {
    const order = summary.readyOrders[0];
    rows.push({
      key: `order-ready:${order.id}`, testId: 'needsYou.row.commerce_order', type: 'commerce_order',
      title: `Pickup order${order.number ? ` ${order.number}` : ''} ready`, subtitle: `${order.business} · Show your code at the counter`,
      onOpen: () => router.push(`/app/orders/${order.id}`),
    });
  } else if (summary.readyOrders.length > 1) {
    rows.push({
      key: 'orders-ready', testId: 'needsYou.row.commerce_order', type: 'commerce_order',
      title: `${plural(summary.readyOrders.length, 'pickup order', 'pickup orders')} ready`, subtitle: 'Show your codes at the counter',
      onOpen: () => router.push(activityHref('active')),
    });
  }
  if (summary.bills > 0) {
    rows.push({
      key: 'bills', testId: 'needsYou.row.commerce_bill', type: 'commerce_bill',
      title: `${plural(summary.bills, 'bill', 'bills')} to pay${summary.oneBill?.amount ? ` · ${summary.oneBill.amount}` : ''}`,
      subtitle: summary.oneBill ? summary.oneBill.business : 'Pay & Wallet',
      onOpen: () => router.push('/app/wallet'),
    });
  }
  if (summary.quotes > 0) {
    rows.push({
      key: 'quotes', testId: 'needsYou.row.commerce_quote', type: 'commerce_quote',
      title: `${plural(summary.quotes, 'quote', 'quotes')} waiting for you`, subtitle: 'Orders, bookings & rewards',
      onOpen: () => router.push(activityHref('active')),
    });
  }
  if (summary.soonBookings.length === 1) {
    const booking = summary.soonBookings[0];
    rows.push({
      key: 'booking-soon', testId: 'needsYou.row.commerce_booking', type: 'commerce_booking',
      title: `${booking.title || 'Appointment'} ${booking.today ? 'today' : 'tomorrow'}`, subtitle: [booking.business, booking.when].filter(Boolean).join(' · '),
      onOpen: () => router.push(activityHref('bookings')),
    });
  } else if (summary.soonBookings.length > 1) {
    rows.push({
      key: 'bookings-soon', testId: 'needsYou.row.commerce_booking', type: 'commerce_booking',
      title: `${plural(summary.soonBookings.length, 'booking', 'bookings')} today and tomorrow`, subtitle: 'Orders, bookings & rewards',
      onOpen: () => router.push(activityHref('bookings')),
    });
  }
  return rows;
}
