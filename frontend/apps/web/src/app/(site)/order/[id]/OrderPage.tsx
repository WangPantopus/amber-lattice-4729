'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getAuthToken } from '@pantopus/api';
import { SocketProvider } from '@/contexts/SocketContext';
import OrderTracker from '@/components/storefront/OrderTracker';
import { activityHref } from '@/lib/activityHub';

/** An order outside the app's own frame: for someone who ordered without an account. */
export default function OrderPage({ id }: { id: string }) {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(getAuthToken() !== null), []);
  return (
    <SocketProvider>
      <main className="min-h-screen bg-app">
        <div className="mx-auto max-w-xl px-4 py-8">
          {signedIn && <Link href={activityHref('orders')} className="mb-4 inline-block text-sm font-semibold text-violet-700 hover:underline">Orders, bookings &amp; rewards</Link>}
          <OrderTracker id={id} />
          <p className="mt-8 text-center text-xs text-app-text-muted">Pantopus sends your order to the business and keeps your receipt. <Link href="/" className="underline">Pantopus</Link></p>
        </div>
      </main>
    </SocketProvider>
  );
}
