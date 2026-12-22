'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import OrderTracker from '@/components/storefront/OrderTracker';
import { activityHref } from '@/lib/activityHub';

export default function MyOrderPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="mx-auto max-w-xl px-4 py-6">
      <Link href={activityHref('orders')} className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-app-text-secondary hover:text-app-text"><ArrowLeft className="h-4 w-4" aria-hidden /> Orders, bookings &amp; rewards</Link>
      <OrderTracker id={String(id || '')} />
    </div>
  );
}
