// The order a card was being typed for (Wave D). The server holds its items, and a coupon, for fifteen minutes; someone
// who reloaded the page, or came back to it, would find their own coupon "in use". So the bag remembers that order (its
// id and nothing else) and settles it the next time it is opened. Only this tab remembers it, as lib/guestPurchase does:
// another tab's bag would otherwise call off the card being typed here.

import { storefrontOrders } from '@pantopus/api';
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

const ENDED = new Set(['cancelled', 'expired', 'declined']);

/**
 * What became of this tab's last checkout. If the card was authorized after all, the order went through: its id, to show
 * it. Otherwise it is let go, with what it held, and the bag starts afresh (null).
 */
export async function settleCheckout(businessId: string): Promise<string | null> {
  const orderId = unfinishedCheckout(businessId);
  if (!orderId) return null;
  const token = keptPurchase(`order:${orderId}`)?.receiptToken ?? null;
  try {
    const { order } = await asMyself<{ order: { status: string } }>(() => (token ? storefrontOrders.getGuestOutline(orderId, token) : storefrontOrders.getOrder(orderId)));
    if (order.status === 'pending_payment') {
      // Asked of Stripe, through the server, before anything is called off.
      const placed = await storefrontOrders.confirmOrderAuth(orderId, token).then((answer) => answer.order.status !== 'pending_payment', () => false);
      if (placed) { forgetCheckout(businessId); return orderId; }
      await storefrontOrders.cancelOrder(orderId, token);
    } else if (!ENDED.has(order.status)) {
      // Stripe told the server before this page could: it was sent.
      forgetCheckout(businessId);
      return orderId;
    }
    forgetCheckout(businessId);
    // Its request id belongs to the order that was let go.
    dropPurchase(`bag:${businessId}`);
    return null;
  } catch (error) {
    // Somebody else's order by now (another account on this browser), or gone: nothing of ours to settle.
    if ((error as { statusCode?: number } | null)?.statusCode === 404) forgetCheckout(businessId);
    return null;
  }
}
