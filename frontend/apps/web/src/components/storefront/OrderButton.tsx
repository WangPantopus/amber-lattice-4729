'use client';

import type { PublicCatalogItem } from '@pantopus/api';
import { setQuantity } from './bag';
import { batchOf, orderLine, pickupLine, whyNot, WHY_NOT_WORDS } from './batch';
import { useStorefront } from './Storefront';
import Stepper from './Stepper';

/**
 * An item's "+ Add" (or "Options" where it has some, or "Sold out"), under its card on a business's page. Nothing where
 * the business doesn't take orders, or for something that isn't ordered (a service is booked, or asked about).
 */
export default function OrderButton({ item }: { item: PublicCatalogItem }) {
  const store = useStorefront();
  if (!store || item.is_orderable !== true) return null;
  const why = whyNot(item);
  if (why) {
    return (
      <p className="mt-3 flex min-h-[40px] items-center justify-center rounded-lg bg-app-surface-sunken px-1 text-center text-sm font-semibold text-app-text-secondary" data-testid={`sold-out-${item.id}`}>
        {WHY_NOT_WORDS[why]}
      </p>
    );
  }
  const batch = batchOf(item);
  const when = batch && <p className="mt-2 text-xs text-app-text" data-testid={`batch-${item.id}`}><span className="font-semibold">{pickupLine(batch)}</span><br />{orderLine(batch)}</p>;
  const mine = store.bag.lines.filter((line) => line.itemId === item.id);
  const count = mine.reduce((sum, line) => sum + line.quantity, 0);
  const options = Boolean(item.modifiers?.length);
  // One plain line of it in the bag is counted here; with options each kind is its own line, counted in the bag.
  if (!options && mine.length === 1) {
    return (
      <>
        {when}
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-violet-700">In your bag</span>
          <Stepper value={mine[0].quantity} min={0} label={item.name} onChange={(quantity) => setQuantity(store.businessId, mine[0].key, quantity)} />
        </div>
      </>
    );
  }
  return (
    <>
      {when}
      <button type="button" onClick={() => store.add(item)} data-testid={`order-${item.id}`} aria-label={options ? `Options for ${item.name}` : `Add ${item.name} to your bag`}
        className="mt-3 flex h-10 w-full items-center justify-center rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">
        {options ? `Options${count ? ` · ${count} in your bag` : ''}` : `+ Add${count ? ` · ${count} in your bag` : ''}`}
      </button>
    </>
  );
}
