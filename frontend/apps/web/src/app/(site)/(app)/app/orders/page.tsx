'use client';

import ActivityHub from '@/components/activity/ActivityHub';

// "My orders" (Wave D) is the Orders segment of "Orders, bookings & rewards" now (navigation simplification,
// 2026-12-20): the middleware sends this address there. Drawn here as well, on that segment, should it ever be reached.
// An order's own page (/app/orders/<id>) is unchanged; the list lives in components/activity/OrdersList.
export default function MyOrdersPage() {
  return <ActivityHub initialTab="orders" />;
}
