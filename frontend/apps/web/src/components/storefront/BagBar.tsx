'use client';

import { ShoppingBag } from 'lucide-react';
import { formatCents } from '@/components/money/money';
import { useStorefront } from './Storefront';

/** "View bag (3) · $26.50", at the bottom of the page while something is in the bag. */
export default function BagBar({ hidden }: { hidden: boolean }) {
  const store = useStorefront();
  if (!store || store.lines.length === 0) return null;
  const count = store.lines.reduce((sum, line) => sum + line.quantity, 0);
  // Only what can be ordered now; the bag itself says what can't.
  const cents = store.lines.reduce((sum, line) => sum + (line.problem ? 0 : line.cents ?? 0), 0);
  return (
    <>
      {/* The page's end stays reachable above the bar. */}
      <div className="h-24" aria-hidden />
      {/* Signed in on a phone, it stands above the bottom bar. */}
      <div className={`pointer-events-none fixed inset-x-0 bottom-[var(--fab-lift,0px)] z-40 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${hidden ? 'invisible' : ''}`}>
        <button type="button" onClick={store.openBag} data-testid="view-bag"
          className="pointer-events-auto mx-auto flex h-14 w-full max-w-4xl items-center justify-between gap-3 rounded-2xl bg-violet-600 px-5 font-bold text-white shadow-xl hover:bg-violet-700">
          <span className="flex min-w-0 items-center gap-2">
            <ShoppingBag className="h-5 w-5 shrink-0" aria-hidden />
            <span className="truncate">View bag ({count})</span>
          </span>
          {cents > 0 && <span className="tabular-nums">{formatCents(cents)}</span>}
        </button>
      </div>
    </>
  );
}
