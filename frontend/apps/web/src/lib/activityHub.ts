// "Orders, bookings & rewards" (navigation simplification, founder 2026-12-20): one screen at /app/activity with five
// segments for everything a person has with businesses. The older addresses ("Orders & payments" at /app/invoices, "My
// orders" at /app/orders, "Rewards" at /app/rewards, "My bookings" at /app/scheduling/my-bookings) open it on the
// matching segment, keeping their query. Plain functions with no React: the middleware reads them too.

export type ActivityTab = 'active' | 'orders' | 'bookings' | 'receipts' | 'rewards';

export const ACTIVITY_PATH = '/app/activity';

export const ACTIVITY_TABS: { key: ActivityTab; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'orders', label: 'Orders' },
  { key: 'bookings', label: 'Bookings' },
  { key: 'receipts', label: 'Receipts' },
  { key: 'rewards', label: 'Rewards' },
];

/** The lists the Receipts segment keeps from "Orders & payments": its receipts, its quotes and everything. */
export type HistoryView = 'receipts' | 'quotes' | 'all';

export function isActivityTab(value: string | null | undefined): value is ActivityTab {
  return ACTIVITY_TABS.some((tab) => tab.key === value);
}

export function activityHref(tab?: ActivityTab, extra?: Record<string, string>): string {
  const query = new URLSearchParams();
  if (tab) query.set('tab', tab);
  for (const [key, value] of Object.entries(extra ?? {})) query.set(key, value);
  const text = query.toString();
  return text ? `${ACTIVITY_PATH}?${text}` : ACTIVITY_PATH;
}

/**
 * Where an older address goes: the hub, on the segment that shows what the old page showed, with the rest of its query.
 * `/app/invoices?view=…` (the lists of "Orders & payments"): its waiting list and Upcoming are on Active, its Receipts,
 * Quotes and All lists under Receipts. Null for any other address (an order's own page, an invoice's, …).
 */
export function legacyActivityHref(pathname: string, query: URLSearchParams): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const kept = new URLSearchParams(query);
  let tab: ActivityTab;
  switch (path) {
    case '/app/invoices': {
      const view = kept.get('view');
      kept.delete('view');
      if (view === 'receipts') tab = 'receipts';
      else if (view === 'quotes' || view === 'all') { tab = 'receipts'; kept.set('view', view); }
      else tab = 'active';
      break;
    }
    case '/app/orders':
      tab = 'orders';
      break;
    case '/app/rewards':
      tab = 'rewards';
      break;
    case '/app/scheduling/my-bookings':
      tab = 'bookings';
      break;
    default:
      return null;
  }
  kept.delete('tab');
  const rest = kept.toString();
  return `${ACTIVITY_PATH}?tab=${tab}${rest ? `&${rest}` : ''}`;
}
