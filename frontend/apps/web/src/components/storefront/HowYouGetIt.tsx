'use client';

import type { FulfillmentOption } from '@pantopus/api/endpoints/storefrontOrders';
import { CircleCheck } from 'lucide-react';
import { formatCents } from '@/components/money/money';
import { ABOUT_ADDRESS, type BagDelivery, type NotDelivered } from './useBagDelivery';

/** Two words under "Delivery" for why not. */
const SHORT: Record<string, string> = {
  below_minimum: 'Order more', item_not_deliverable: 'Not for all of this', too_far: 'Too far', distance_unknown: 'Not to that address', tax_undecided: 'Not to that address', time: 'No time left', closed: 'Not right now',
};
const plain = (text: string) => text.replace(/\.00$/, '');

/** Pickup or delivery, each with what this very bag costs that way. The amounts are the server's. */
export default function HowYouGetIt({ options, delivery, disabled }: { options: FulfillmentOption[]; delivery: BagDelivery; disabled: boolean }) {
  const { way, not, choose } = delivery;
  const under = (option: FulfillmentOption) => {
    const reason = option.reason ?? (option.mode === 'local_delivery' && way === 'pickup' && not && ABOUT_ADDRESS.has(not.reason) ? not.reason : null);
    if (!reason) return option.tax_known ? option.total_text : `${option.total_text} + tax`;
    const least = reason === 'below_minimum' ? not?.said?.min_order_cents : null;
    return least ? `From ${plain(formatCents(least))}` : SHORT[reason] ?? 'Not right now';
  };
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-app-text" id="bag-how">How you get it</p>
      <div role="radiogroup" aria-labelledby="bag-how" className="grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1" data-testid="bag-how">
        {options.filter((option) => option.mode === 'pickup' || option.mode === 'local_delivery').map((option) => {
          const mode = option.mode as 'pickup' | 'local_delivery';
          return (
            <button key={mode} type="button" role="radio" aria-checked={way === mode} disabled={disabled} onClick={() => choose(mode)} data-testid={`bag-how-${mode}`}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-lg px-2 py-1 text-center ${way === mode ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
              <span className="text-sm font-bold">{mode === 'pickup' ? 'Pickup' : 'Delivery'}</span>
              <span className="text-xs tabular-nums">{under(option)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** What is missing until delivery costs nothing, or that it does. Null where the shop never brings for free. */
export function FreeDeliveryLine({ fulfillment }: { fulfillment: { is_free: boolean; free_from_cents: number | null; remaining_cents: number | null; remaining_text: string | null } }) {
  const { is_free: free, free_from_cents: from, remaining_cents: left, remaining_text: text } = fulfillment;
  if (from === null || left === null) return null;
  if (left === 0 && free) {
    return <p className="flex items-start gap-1.5 text-sm font-semibold text-green-700 dark:text-green-400" data-testid="free-delivery"><CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Free delivery: your items are {formatCents(from)} or more</p>;
  }
  return left > 0 ? <p className="text-sm font-semibold text-app-text" data-testid="free-delivery">{text} more and delivery is free</p> : null;
}

/** Why this bag isn't brought, and at least one way on. */
export function WhyNotDelivered({ not, shop, pickupText, blockedNames, onMore, onAnotherAddress, onTakeOut, onClose }: {
  not: NotDelivered;
  shop: string;
  /** What picking it up comes to. */
  pickupText: string | null;
  /** What of the bag the shop doesn't bring. */
  blockedNames: string[];
  onMore: () => void;
  onAnotherAddress: () => void;
  onTakeOut: () => void;
  onClose: () => void;
}) {
  const { reason, text, said } = not;
  const [title, line] = reason === 'below_minimum' && said && said.to_minimum_cents > 0
    ? [`${formatCents(said.to_minimum_cents)} more and ${shop} can deliver`, said.min_order_cents ? `Their smallest delivery is ${formatCents(said.min_order_cents)}, counted before coupons.` : null]
    : reason === 'too_far' ? ['This address is too far for delivery', said?.max_miles ? `${shop} delivers up to ${said.max_miles} ${said.max_miles === 1 ? 'mile' : 'miles'}.` : null]
      : reason === 'distance_unknown' ? [`We can’t tell whether ${shop} delivers there`, 'Check the address, or pick it up instead.']
        : reason === 'tax_undecided' ? ['We can’t deliver to this address yet', 'We don’t know the sales tax for it.']
          : reason === 'item_not_deliverable' && blockedNames.length > 0 ? [`${shop} doesn’t bring everything in your bag`, `Only for pickup: ${blockedNames.join(', ')}.`]
            : reason === 'time' ? [`${shop} has no delivery time left`, 'They bring orders on set days. You can pick this one up.']
              : reason === 'closed' ? [`${shop} isn’t delivering right now`, 'Your bag is as you left it.'] : [text, null];
  const first = 'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-violet-100 px-4 py-2 text-left text-sm font-bold text-app-text hover:bg-violet-200 dark:bg-violet-900/40 dark:hover:bg-violet-900/60';
  return (
    <div role="alert" className="rounded-2xl border border-app-border p-4" data-testid={`not-delivered-${reason}`}>
      <p className="font-bold text-app-text">{title}</p>
      {line && <p className="mt-0.5 text-sm text-app-text-secondary">{line}</p>}
      <div className="mt-3 space-y-2">
        {reason === 'below_minimum' && <button type="button" onClick={onMore} className={first} data-testid="not-delivered-more">Add something small</button>}
        {ABOUT_ADDRESS.has(reason) && <button type="button" onClick={onAnotherAddress} className={first} data-testid="not-delivered-address">Use another address</button>}
        {reason === 'item_not_deliverable' && blockedNames.length > 0 && <button type="button" onClick={onTakeOut} className={first} data-testid="not-delivered-take-out">Take {blockedNames.length === 1 ? blockedNames[0] : 'these'} out and get the rest delivered</button>}
        <button type="button" onClick={onClose} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-app-border px-4 py-2 text-left text-sm font-bold text-app-text hover:bg-app-hover" data-testid="not-delivered-pickup">
          <span>Pick it up</span>{pickupText && <span className="tabular-nums">{pickupText}</span>}
        </button>
      </div>
    </div>
  );
}
