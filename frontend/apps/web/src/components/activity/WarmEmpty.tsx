import Link from 'next/link';
import { ShoppingBag } from 'lucide-react';
import { doorwayHref } from '@/lib/doorway';

/** The two things a person can do from an empty segment of "Orders, bookings & rewards" (spec 2.4). */
export function EmptyWays() {
  return (
    <div className="mx-auto mt-5 grid max-w-md gap-2 sm:grid-cols-2">
      <Link href={doorwayHref()} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700">Explore local shops &amp; services</Link>
      <Link href="/app/wallet" className="rounded-xl border border-app-border bg-app-surface px-4 py-2.5 text-sm font-semibold text-app-text transition hover:bg-app-hover">Pay or request money</Link>
    </div>
  );
}

/** One warm card instead of an empty list. */
export default function WarmEmpty({ title, body, icon: Icon = ShoppingBag, testId }: { title: string; body: string; icon?: typeof ShoppingBag; testId?: string }) {
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface px-6 py-10 text-center" data-testid={testId ?? 'activity-empty'}>
      <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-app-business-bg text-app-business" aria-hidden>
        <Icon className="h-6 w-6" />
      </span>
      <p className="text-base font-semibold text-app-text">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-app-text-secondary">{body}</p>
      <EmptyWays />
    </div>
  );
}
