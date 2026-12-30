import type { Metadata } from 'next';
import Link from 'next/link';
import FindMyOrder from '@/components/storefront/FindMyOrder';
import { activityHref } from '@/lib/activityHub';

// The way back to an order without its link. Like an order's own page, never indexed.
export const metadata: Metadata = { title: 'Find your order · Pantopus', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function Page() {
  return (
    <main className="min-h-screen bg-app">
      <div className="mx-auto max-w-xl px-4 py-8">
        <h1 className="mb-4 text-2xl font-bold tracking-tight text-app-text">Find your order</h1>
        <FindMyOrder />
        <p className="mt-6 text-sm text-app-text-secondary">Ordered with an account? <Link href={activityHref('orders')} className="font-semibold text-violet-700 hover:underline">See your orders</Link></p>
      </div>
    </main>
  );
}
