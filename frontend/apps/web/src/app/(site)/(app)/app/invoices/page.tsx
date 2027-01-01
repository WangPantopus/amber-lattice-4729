'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ActivityHub from '@/components/activity/ActivityHub';

// "Orders & payments" (Phase A) is the Active and Receipts segments of "Orders, bookings & rewards" now (navigation
// simplification, 2026-12-20): the middleware sends this address there, keeping its query. Drawn here as well, on the
// matching segment, should it ever be reached: its waiting list and Upcoming on Active, its Receipts, Quotes and All
// lists under Receipts. Its rows live in components/activity.
function Legacy() {
  const view = useSearchParams().get('view');
  return <ActivityHub initialTab={view === 'receipts' || view === 'quotes' || view === 'all' ? 'receipts' : 'active'} />;
}

export default function OrdersPage() { return <Suspense><Legacy /></Suspense>; }
