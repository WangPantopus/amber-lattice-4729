'use client';

import { useRouter } from 'next/navigation';
import { useActiveSummary } from '@/components/activity/useActiveSummary';
import { useBusinessesPending, useMyBusinessList } from '@/components/nav/ownerBusinesses';
import { activityHref } from '@/lib/activityHub';
import type { NeedsYouRow } from './TodayHouse';

// The live rows of Today's "Needs you" (navigation simplification, spec 2.1), each only while there is something, in the
// words and the order the three apps share: a business's new orders (for its owner or team), an order ready to pick up,
// bills to pay, quotes waiting, and the next appointment of today or tomorrow.

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
/** More ready pickups than this share one row. */
const PICKUP_ROWS = 2;

/** The rows, whether more of them may still come (`reading`), and whether one of the reads failed, so that there may be more. */
export function useCommerceNeedsRows(enabled: boolean): { rows: NeedsYouRow[]; reading: boolean; failed: boolean } {
  const router = useRouter();
  const summary = useActiveSummary(enabled);
  const mine = useMyBusinessList(enabled);
  const pending = useBusinessesPending(mine.list, enabled);
  if (!enabled) return { rows: [], reading: false, failed: false };
  const reading = !(summary.settled && mine.answered && pending.answered);
  const failed = summary.failed || mine.failed || pending.failed;
  const rows: NeedsYouRow[] = pending.waiting.map(({ business, pending: count }) => ({
    key: `business-orders:${business.id}`, testId: 'needsYou.row.business_orders', type: 'business_orders',
    title: `${business.name} · ${plural(count, 'new order', 'new orders')} waiting`, subtitle: 'Open its orders',
    onOpen: () => router.push(`/app/businesses/${business.id}/dashboard?tab=orders`),
  }));
  if (!summary.settled) return { rows, reading, failed };
  const ready = summary.readyOrders;
  if (ready.length > PICKUP_ROWS) {
    rows.push({
      key: 'orders-ready', testId: 'needsYou.row.commerce_order', type: 'commerce_order',
      title: `${ready.length} pickup orders ready · Show codes`, subtitle: [...new Set(ready.map((order) => order.business))].join(', '),
      onOpen: () => router.push(activityHref('active')),
    });
  } else {
    rows.push(...ready.map((order) => ({
      key: `order-ready:${order.id}`, testId: 'needsYou.row.commerce_order', type: 'commerce_order',
      title: `Pickup order${order.number ? ` ${order.number}` : ''} ready · Show code`, subtitle: order.business,
      onOpen: () => router.push(`/app/orders/${order.id}`),
    })));
  }
  if (summary.bills > 0) {
    rows.push({
      key: 'bills', testId: 'needsYou.row.commerce_bill', type: 'commerce_bill',
      title: `${plural(summary.bills, 'bill', 'bills')} to pay${summary.owed.total ? ` (${summary.owed.total})` : ''}`,
      subtitle: summary.owed.asker ?? 'Pay & Wallet',
      onOpen: () => router.push('/app/wallet'),
    });
  }
  if (summary.proQuotes.count > 0) {
    rows.push({
      key: 'quotes', testId: 'needsYou.row.commerce_quote', type: 'commerce_quote',
      title: plural(summary.proQuotes.count, 'quote waiting from a local pro', 'quotes waiting from local pros'), subtitle: summary.proQuotes.business,
      onOpen: () => router.push(activityHref('active')),
    });
  }
  const booking = summary.nextBooking;
  if (booking) {
    rows.push({
      key: 'booking-soon', testId: 'needsYou.row.commerce_booking', type: 'commerce_booking',
      title: `Appointment ${booking.today ? 'today' : 'tomorrow'} at ${booking.time}`, subtitle: [booking.title, booking.business].filter(Boolean).join(' · '),
      onOpen: () => router.push(activityHref('bookings')),
    });
  }
  return { rows, reading, failed };
}
