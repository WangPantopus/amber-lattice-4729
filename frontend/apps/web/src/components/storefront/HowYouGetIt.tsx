'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { CircleCheck } from 'lucide-react';
import type { FulfillmentOption } from '@pantopus/api/endpoints/storefrontOrders';
import { formatCents } from '@/components/money/money';
import { ABOUT_HOME, type BagDelivery, type NotDelivered, type Way } from './useBagDelivery';

/** Whether the focus is on anything: a button that goes, or is switched off, takes it along. */
export const focused = (): boolean => Boolean(document.activeElement && document.activeElement !== document.body);

/** What was tapped is gone once something else takes its place, and the focus with it: then it goes to what took the place. */
export function useKeptFocus<T extends HTMLElement>(what: string) {
  const box = useRef<T>(null);
  useEffect(() => { if (!focused()) box.current?.focus({ preventScroll: true }); }, [what]);
  return box;
}

/** Two words under a way for why not. */
const SHORT: Record<string, string> = {
  below_minimum: 'Order more', item_not_deliverable: 'Not for all of this', item_not_pickup: 'Not for all of this', item_not_shippable: 'Not for all of this', other_state: 'Not to that state', state_unknown: 'Not to that home', too_far: 'Too far', distance_unknown: 'Not to that home', tax_undecided: 'Not to that home', time: 'No time left', closed: 'Not right now',
};
const plain = (text: string) => text.replace(/\.00$/, '');

const NAMES: Record<Way, string> = { pickup: 'Pickup', local_delivery: 'Delivery', shipping: 'Shipping' };

/** Pickup, delivery or shipping, each with what this very bag costs that way. The amounts are the server's. */
export default function HowYouGetIt({ options, delivery, disabled, onWay }: { options: FulfillmentOption[]; delivery: BagDelivery; disabled: boolean; onWay: (way: Way) => void }) {
  const { way, not } = delivery;
  // "Pick it up" goes with its card: the focus is on the way that is chosen then.
  const box = useRef<HTMLDivElement>(null);
  const had = useRef(false);
  useEffect(() => { if (had.current && !not && !focused()) box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }); had.current = Boolean(not); }, [not]);
  const under = (option: FulfillmentOption) => {
    const reason = option.reason ?? (way === 'pickup' && not?.way === option.mode && (ABOUT_HOME.has(not.reason) || not.reason === 'time') ? not.reason : null);
    if (!reason) return option.tax_known ? option.total_text : `${option.total_text} + tax`;
    const least = reason === 'below_minimum' ? option.min_order_cents ?? not?.said?.min_order_cents : null;
    return least ? `From ${plain(formatCents(least))}` : SHORT[reason] ?? 'Not right now';
  };
  const shown = options.filter((option) => option.mode in NAMES);
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-app-text" id="bag-how">How you get it</p>
      <div ref={box} role="radiogroup" aria-labelledby="bag-how" className={`grid gap-1 rounded-xl bg-app-surface-sunken p-1 ${shown.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`} data-testid="bag-how">
        {shown.map((option) => {
          const mode = option.mode as Way;
          return (
            <button key={mode} type="button" role="radio" aria-checked={way === mode} disabled={disabled} onClick={() => onWay(mode)} data-testid={`bag-how-${mode}`}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-lg px-2 py-1 text-center ${way === mode ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
              <span className="text-sm font-bold">{NAMES[mode]}</span>
              <span className="text-xs tabular-nums">{under(option)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** What is missing until delivery or shipping costs nothing, or that it does. Null where the shop never does it for free. */
export function FreeDeliveryLine({ fulfillment }: { fulfillment: { mode: string; is_free: boolean; free_from_cents: number | null; remaining_cents: number | null; remaining_text: string | null } }) {
  const { is_free: free, free_from_cents: from, remaining_cents: left, remaining_text: text } = fulfillment;
  if (from === null || left === null) return null;
  const what = fulfillment.mode === 'shipping' ? 'shipping' : 'delivery';
  if (left === 0 && free) {
    return <p className="flex items-start gap-1.5 text-sm font-semibold text-green-700 dark:text-green-400" data-testid="free-delivery"><CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Free {what}: your items are {formatCents(from)} or more</p>;
  }
  return left > 0 ? <p className="text-sm font-semibold text-app-text" data-testid="free-delivery">{text} more and {what} is free</p> : null;
}

/** Why this bag isn't brought, and at least one way on. */
export function WhyNotDelivered({ not, option, shop, pickupText, deliveryText, onDeliver, blockedNames, allBlocked, otherHome, waitingHome, signInHref, onSignIn, onMore, onAnotherHome, onTakeOut, onClose }: {
  not: NotDelivered;
  /** Delivery for the bag as it is now: what is missing follows it. */
  option: FulfillmentOption | null;
  shop: string;
  /** What picking it up comes to. */
  pickupText: string | null;
  /** Of one that can't be shipped: what bringing it comes to, where the shop can. */
  deliveryText: string | null;
  onDeliver: () => void;
  /** What of the bag the shop doesn't bring; all of it. */
  blockedNames: string[];
  allBlocked: boolean;
  /** They have another home to choose. */
  otherHome: boolean;
  /** Their only home still waits for a yes, or for its proof. */
  waitingHome: boolean;
  signInHref: string;
  onSignIn: () => void;
  onMore: () => void;
  onAnotherHome: () => void;
  onTakeOut: () => void;
  onClose: () => void;
}) {
  const { reason, text, said, way } = not;
  const ships = way === 'shipping';
  const box = useKeptFocus<HTMLDivElement>(reason);
  const left = option?.to_minimum_cents ?? said?.to_minimum_cents ?? 0;
  const least = option?.min_order_cents ?? said?.min_order_cents ?? null;
  const words: [string, string | null] = reason === 'below_minimum' ? [left > 0 ? `${formatCents(left)} more and ${shop} can deliver` : `A little more and ${shop} can deliver`, least ? `Their smallest delivery is ${formatCents(least)}, counted before coupons.` : null]
    : reason === 'item_not_deliverable' ? (allBlocked ? [`${shop} doesn’t bring this`, 'You can pick it up.'] : [`${shop} doesn’t bring everything in your bag`, blockedNames.length ? `Only for pickup: ${blockedNames.join(', ')}.` : null])
      : reason === 'too_far' ? ['This home is too far for delivery', said?.max_miles ? `${shop} delivers up to ${said.max_miles} ${said.max_miles === 1 ? 'mile' : 'miles'}.` : null]
        : reason === 'distance_unknown' ? [`We can’t tell whether ${shop} delivers to this home`, null]
          : reason === 'tax_undecided' ? [`We can’t ${ships ? 'ship' : 'deliver'} to this home yet`, 'We don’t know the sales tax for it.']
            : reason === 'item_not_shippable' ? (allBlocked ? [`${shop} doesn’t ship this`, null] : [`${shop} doesn’t ship everything in your bag`, blockedNames.length ? `Can’t be shipped: ${blockedNames.join(', ')}.` : null])
            : reason === 'other_state' ? [`${shop} ships only within its own state`, null]
            : reason === 'state_unknown' ? [`We can’t tell whether ${shop} ships to this home`, null]
            : reason === 'needs_home' ? [`${shop} ${ships ? 'ships' : 'brings'} orders to a home you’ve added in Pantopus`, waitingHome ? 'Your home isn’t confirmed yet. You can choose it once it is.' : 'Add yours, then come back to this bag.']
              : reason === 'needs_account' ? [`${shop} ${ships ? 'ships' : 'brings'} orders to a home you’ve added in Pantopus`, 'Sign in and choose yours.']
                : reason === 'time' ? [`${shop} has no delivery time left`, 'They bring orders on set days.']
                  : reason === 'closed' ? [`${shop} isn’t ${ships ? 'shipping' : 'delivering'} right now`, 'Your bag is as you left it.'] : [text, null];
  const first = 'flex min-h-11 w-full items-center rounded-xl bg-violet-100 px-4 py-2 text-left text-sm font-bold text-app-text hover:bg-violet-200 dark:bg-violet-900/40 dark:hover:bg-violet-900/60';
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label={words[0]} className="rounded-2xl border border-app-border p-4 outline-none focus-visible:ring-2 focus-visible:ring-violet-600" data-testid={`not-delivered-${reason}`}>
      <div role="status">
        <p className="font-bold text-app-text">{words[0]}</p>
        {words[1] && <p className="mt-0.5 text-sm text-app-text-secondary">{words[1]}</p>}
      </div>
      <div className="mt-3 space-y-2">
        {reason === 'below_minimum' && <button type="button" onClick={onMore} className={first} data-testid="not-delivered-more">Add something small</button>}
        {ABOUT_HOME.has(reason) && otherHome && <button type="button" onClick={onAnotherHome} className={first} data-testid="not-delivered-home">Choose another home</button>}
        {deliveryText && reason !== 'needs_home' && reason !== 'needs_account' && <button type="button" onClick={onDeliver} className={`${first} justify-between gap-3`} data-testid="not-shipped-deliver"><span>Get it delivered</span><span className="tabular-nums">{deliveryText}</span></button>}
        {(reason === 'item_not_deliverable' || reason === 'item_not_shippable') && !allBlocked && blockedNames.length > 0 && <button type="button" onClick={onTakeOut} className={first} data-testid="not-delivered-take-out">Take {blockedNames.length === 1 ? blockedNames[0] : 'these'} out and get the rest {reason === 'item_not_shippable' ? 'shipped' : 'delivered'}</button>}
        {/* In a tab of its own: this bag stays open, and finds the home when they come back to it. */}
        {reason === 'needs_home' && <a href={waitingHome ? '/app/homes' : '/app/homes/new'} target="_blank" rel="noopener" className={first} data-testid="not-delivered-add-home">{waitingHome ? 'See how it stands' : 'Add your home'}<span className="sr-only"> (opens a new tab)</span></a>}
        {reason === 'needs_account' && <Link href={signInHref} onClick={onSignIn} className={first} data-testid="not-delivered-sign-in">Sign in</Link>}
        <button type="button" onClick={onClose} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-app-border px-4 py-2 text-left text-sm font-bold text-app-text hover:bg-app-hover" data-testid="not-delivered-pickup">
          <span>Pick it up</span>{pickupText && <span className="tabular-nums">{pickupText}</span>}
        </button>
      </div>
    </div>
  );
}
