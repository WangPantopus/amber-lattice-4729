// The order a card was being typed for (Wave D). The server holds its items, and a coupon, for fifteen minutes; someone
// who reloaded the page, or came back to it, would find their own coupon "in use". So the bag remembers that order (its
// id and nothing else) and settles it the next time it is opened. Only this tab remembers it, as lib/guestPurchase does:
// another tab's bag would otherwise call off the card being typed here.

import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { dropPurchase, keptPurchase } from '@/lib/guestPurchase';
import { asMyself } from './asMyself';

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

/** A guest's own link says only whether the card's side is over (`card_settled`). */
type Known = Pick<BuyerOrder, 'id' | 'status' | 'payment_mode'> & { payment_state?: string | null; card_settled?: boolean };

export function became(order: Known): Became {
  if (order.status === 'pending_payment') return 'open';
  // One paid at pickup that the business declined, or never answered, did reach it.
  if (order.status !== 'cancelled' && !(order.payment_mode === 'prepaid' && (order.status === 'expired' || order.status === 'declined'))) return 'in';
  const state = order.payment_state ?? (order.card_settled ? 'released' : null);
  if (order.payment_mode !== 'prepaid' || state === 'released' || state === 'refunded') return 'over';
  return state === 'paid' || state === 'partially_refunded' ? 'charged' : 'settling';
}

/** The order as the server has it now: null while nobody knows, 'gone' when it isn't there (or isn't theirs). */
export async function asItIs(orderId: string, token: string | null): Promise<BuyerOrder | 'gone' | null> {
  try {
    return (await asMyself(() => storefrontOrders.getOrder(orderId, token))).order;
  } catch (error) {
    return (error as { statusCode?: number } | null)?.statusCode === 404 ? 'gone' : null;
  }
}

/** Calls the order off and answers how it stands. */
export const callOff = (orderId: string, token: string | null): Promise<BuyerOrder | 'gone' | null> =>
  asMyself(() => storefrontOrders.cancelOrder(orderId, token)).then((answer) => answer.order as BuyerOrder, () => asItIs(orderId, token));

/** Nothing of that order is left: this tab forgets it, and the next one gets a request of its own. */
export function letGoOf(businessId: string, orderId: string | null): void {
  forgetCheckout(businessId);
  dropPurchase(`bag:${businessId}`);
  if (orderId) dropPurchase(`order:${orderId}`);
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
  if (order && order !== 'gone' && became(order) === 'open') {
    // Asked of Stripe, through the server, before anything is called off.
    const placed = await storefrontOrders.confirmOrderAuth(orderId, token).then((answer) => answer.order.status !== 'pending_payment', () => false);
    if (placed) { forgetCheckout(businessId); return orderId; }
    order = await callOff(orderId, token);
  }
  if (!order) return null;
  // Stripe told the server before this page could: it was sent.
  if (order !== 'gone' && became(order) === 'in') { forgetCheckout(businessId); return orderId; }
  // Somebody else's order by now (another account on this browser), or gone: nothing of ours to settle.
  if (order === 'gone') forgetCheckout(businessId);
  else if (became(order) === 'over') letGoOf(businessId, null);
  return null;
}
