// The order a card was being typed for (Wave D). The server holds its items, and a coupon, for fifteen minutes; someone
// who reloaded the page, or came back to it, would find their own coupon "in use". So the bag remembers that order (its
// id and nothing else) and settles it the next time it is opened. Only this tab remembers it, as lib/guestPurchase does:
// another tab's bag would otherwise call off the card being typed here.

import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { dropPurchase, keptPurchase, keptScopes } from '@/lib/guestPurchase';
import { asMyself } from './asMyself';
import { bagOf, contentsOf, emptyBag } from './bag';

const key = (businessId: string) => `pantopus.bag-checkout.${businessId}`;

export function rememberCheckout(businessId: string, orderId: string): void {
  try { window.sessionStorage.setItem(key(businessId), orderId); } catch { /* The server lets it go by itself. */ }
}
export function forgetCheckout(businessId: string): void {
  try { window.sessionStorage.removeItem(key(businessId)); } catch { /* Nothing was kept. */ }
}
export function unfinishedCheckout(businessId: string): string | null {
  try { return window.sessionStorage.getItem(key(businessId)); } catch { return null; }
}

/** What became of an order that was started from a bag before. */
export type Became =
  /** Its card isn't authorized yet. */
  | 'open'
  /** The business has it, or had it. */
  | 'in'
  /** It came to nothing, and nothing of it is left on a card. */
  | 'over'
  /** It came to nothing, and nobody knows yet that its card hold is gone. */
  | 'settling'
  /** It came to nothing, and money that was charged isn't all back. */
  | 'charged';

/** A guest's link says how far it is and nothing of the card. */
export type Known = Pick<BuyerOrder, 'id' | 'status' | 'payment_mode'> & { payment_state?: string | null; placed_at?: string | null };

export function became(order: Known): Became {
  if (order.status === 'pending_payment') return 'open';
  // One paid at pickup that the business declined, or never answered, did reach it.
  if (order.status !== 'cancelled' && !(order.payment_mode === 'prepaid' && (order.status === 'expired' || order.status === 'declined'))) return 'in';
  const state = order.payment_state;
  // It never reached the business, which alone can take the money: nothing can be charged for it any more.
  if (state === undefined && order.placed_at === null) return 'over';
  if (order.payment_mode !== 'prepaid' || state === 'released' || state === 'refunded') return 'over';
  return state === 'paid' || state === 'partially_refunded' ? 'charged' : 'settling';
}

/** What this tab keeps of one person's order here: their account's own, or a guest's. */
export const bagScopeOf = (businessId: string, account: string | null) => (account ? `bag:${businessId}:${account}` : `bag:${businessId}`);

/**
 * The order as the server has it now; null while nobody knows, also when it can't be read as whoever is here now. A guest who
 * confirmed their email for it on this tab hears all of it.
 */
export async function asItIs(orderId: string, token: string | null): Promise<Known | null> {
  try {
    if (!token) return (await asMyself(() => storefrontOrders.getOrder(orderId))).order;
    const proof = keptPurchase(`order:${orderId}`)?.proof;
    return (await asMyself<{ order: unknown }>(() => (proof ? storefrontOrders.openGuestOrder(token, proof) : storefrontOrders.getGuestOutline(orderId, token)))).order as Known;
  } catch {
    return null;
  }
}

/** Calls the order off and answers how it stands. */
export const callOff = (orderId: string, token: string | null): Promise<Known | null> =>
  asMyself(() => storefrontOrders.cancelOrder(orderId, token)).then((answer) => answer.order as Known, () => asItIs(orderId, token));

/**
 * That order stands in nobody's way: this tab forgets the request it was made with, and only that one. Another that was begun
 * meanwhile stays. `over`: nothing of it is left to open either.
 */
export function letGoOf(businessId: string, orderId: string, over = true): void {
  if (unfinishedCheckout(businessId) === orderId) forgetCheckout(businessId);
  for (const scope of keptScopes(`bag:${businessId}`)) if (keptPurchase(scope)?.orderId === orderId) dropPurchase(scope);
  if (over) dropPurchase(`order:${orderId}`);
}

/**
 * The business has that order: the bag it came from is done with. False when the bag holds something else by now: that one stays.
 */
export function finishBag(businessId: string, orderId: string): boolean {
  const sent = [`order:${orderId}`, ...keptScopes(`bag:${businessId}`)].map(keptPurchase)
    .find((kept) => kept?.contents !== undefined && kept.orderId === orderId)?.contents;
  const itsOwn = sent === contentsOf(bagOf(businessId));
  // Begun somewhere else, nothing here says which bag it was: what is in this one stays.
  if (itsOwn) emptyBag(businessId);
  letGoOf(businessId, orderId, false);
  return itsOwn || sent === undefined;
}

/**
 * What became of this tab's last checkout. If the card was authorized after all, the order went through: its id, to show
 * it. Otherwise it is let go, with what it held (null). It stays remembered until nothing of it is left on a card: the bag's
 * next order is then that same request, and the server says how it stands.
 */
export async function settleCheckout(businessId: string): Promise<string | null> {
  const orderId = unfinishedCheckout(businessId);
  if (!orderId) return null;
  const token = keptPurchase(`order:${orderId}`)?.receiptToken ?? null;
  let order = await asItIs(orderId, token);
  if (order && became(order) === 'open') {
    // Asked of Stripe, through the server, before anything is called off.
    const placed = await storefrontOrders.confirmOrderAuth(orderId, token).then((answer) => answer.order.status !== 'pending_payment', () => false);
    if (placed) return orderId;
    order = await callOff(orderId, token);
  }
  if (!order) return null;
  // Stripe told the server before this page could: it was sent.
  if (became(order) === 'in') return orderId;
  if (became(order) === 'over') letGoOf(businessId, orderId, false);
  return null;
}
