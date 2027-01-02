import type { BuyerOrder, OrderStatus } from '@pantopus/api/endpoints/storefrontOrders';
import { refundedOf } from '@/components/money/money';
import { clockTime } from './storeWords';

type Known = OrderStatus | (string & {});

/** How a status is coloured, on both sides of the counter. */
export const STATUS_TONE: Record<string, string> = {
  pending_payment: 'bg-amber-100 text-amber-700',
  placed: 'bg-amber-100 text-amber-700',
  accepted: 'bg-violet-100 text-violet-700',
  preparing: 'bg-violet-100 text-violet-700',
  ready: 'bg-green-100 text-green-700',
  completed: 'bg-green-100 text-green-700',
  declined: 'bg-red-100 text-red-700',
  expired: 'bg-red-100 text-red-700',
  cancelled: 'bg-app-surface-sunken text-app-text-secondary',
  no_show: 'bg-app-surface-sunken text-app-text-secondary',
};

const SHORT: Record<string, string> = {
  pending_payment: 'Not placed yet', placed: 'Sent', accepted: 'Accepted', preparing: 'Being made', ready: 'Ready for pickup',
  completed: 'Picked up', declined: 'Declined', expired: 'Not answered', cancelled: 'Cancelled', no_show: 'Not picked up',
};
export const shortStatus = (status: Known) => SHORT[status] ?? status.replace(/_/g, ' ');

type Sent = { state: string; is_called_off?: boolean };
/** Where one stands that comes to them, brought by the shop or sent by a carrier. Undefined for one that is picked up. */
export const sentOf = <D extends Sent, S extends Sent>(order: { delivery?: D; shipping?: S }): D | S | undefined => order.delivery ?? order.shipping;

/** The steps an order goes through, and which it is at (4: all done; undefined: it ended another way). */
export function stepsOf(order: { status: Known; pickup_proof?: string | null; delivery?: Sent; shipping?: Sent }): { steps: string[]; at: number | undefined } {
  const at = { placed: 0, accepted: 1, preparing: 1, ready: 2, completed: 4 }[order.status as string];
  // One that was lost is still with the carrier, as far as anybody knows.
  if (order.shipping) return { steps: ['Sent', 'Accepted', 'Shipped', 'Delivered'], at: at === 2 && !['out', 'lost'].includes(order.shipping.state) ? 1 : at };
  if (!order.delivery) return { steps: ['Sent', 'Accepted', 'Ready', 'Picked up'], at };
  // Packed, or back at the shop: it isn't on its way, whatever happened before.
  return { steps: ['Sent', 'Accepted', 'On its way', 'Delivered'], at: at === 2 && order.delivery.state !== 'out' ? 1 : at };
}

/** The word on a small badge, on both sides of the counter: an order the shop brings or ships has the server's own ("On its way"). */
export const badgeOf = (order: { status: Known; status_text?: string; pickup_proof?: string | null; delivery?: Sent; shipping?: Sent }, words: Record<string, string> = SHORT): { text: string; tone: string } => {
  if (order.pickup_proof === 'unconfirmed') return { text: 'Closed', tone: 'bg-app-surface-sunken text-app-text-secondary' };
  const tone = STATUS_TONE[order.status] ?? 'bg-app-surface-sunken text-app-text-secondary';
  const sent = sentOf(order);
  if (sent && order.status_text && (['ready', 'completed'].includes(order.status) || sent.is_called_off)) {
    return { text: order.status_text, tone: order.status === 'completed' ? tone : sent.is_called_off || ['back', 'lost'].includes(sent.state) ? STATUS_TONE.placed : STATUS_TONE.accepted };
  }
  return { text: words[order.status] ?? shortStatus(order.status), tone };
};

/** The line under the order's number: where it is now, with the time it should be ready. */
export function headline(order: BuyerOrder): string {
  // One the shop brings or ships: when it is ready says nothing about when it comes.
  if (sentOf(order)) return order.status_text || shortStatus(order.status);
  const at = clockTime(order.ready_by_at);
  // An order for later: the day and time are the business's own.
  if ((order.status === 'accepted' || order.status === 'preparing') && order.scheduled_pickup_text) return `${shortStatus(order.status)} · Pick up ${order.scheduled_pickup_text}`;
  if ((order.status === 'accepted' || order.status === 'preparing') && at) return `${shortStatus(order.status)} · Ready around ${at}`;
  if (order.pickup_proof === 'unconfirmed') return 'Closed';
  if (order.status === 'ready') return 'Ready for pickup!';
  return order.status_text || shortStatus(order.status);
}

/** How it was, or will be, paid. */
export function paidLine(order: Pick<BuyerOrder, 'payment_mode' | 'payment_state_text'> & Partial<Pick<BuyerOrder, 'payment_state' | 'refunded_cents' | 'total_cents'>>): string {
  if (order.payment_state === 'partially_refunded' && order.refunded_cents && order.total_cents) return `${order.payment_state_text || 'Partly refunded'} · ${refundedOf(order.refunded_cents, order.total_cents)}`;
  return order.payment_state_text || (order.payment_mode === 'prepaid' ? 'By card' : 'Pay at pickup');
}

type Held = Pick<BuyerOrder, 'gift_card' | 'amount_due_cents' | 'loyalty_reward_applied'>;

/** "Your card hold is released, your gift card gets its money back and your reward comes back": what of these the order held. */
function held(order: Held, [card, gift, reward]: [string, string, string]): string {
  const parts = [order.amount_due_cents === 0 ? '' : card, order.gift_card ? gift : '', order.loyalty_reward_applied ? reward : ''].filter(Boolean);
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? 'nothing is charged';
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** What an order not accepted yet gives back when it is called off. */
export const holdText = (order: Held, when = '') =>
  `${held(order, ['your card hold is released', 'your gift card gets its money back', 'your reward comes back'])}${when ? ` ${when}` : ''}.`;

/** What became of the money when an order is over without being picked up. */
export function closedNote(order: BuyerOrder): string | null {
  if (order.pickup_proof === 'unconfirmed') return 'Nobody marked this order as picked up, so it was closed after a day. If you didn’t get it, ask the business.';
  if (!['declined', 'expired', 'cancelled', 'no_show'].includes(order.status)) return null;
  const why = order.status === 'declined' ? `${order.business.name} couldn’t take this order${order.decline_reason ? `: ${order.decline_reason}` : ''}.`
    : order.status === 'expired' ? `${order.business.name} didn’t answer in time.`
      : order.status === 'no_show' ? 'This order wasn’t picked up.'
        : `This order was cancelled${order.decline_reason ? `: ${order.decline_reason}` : ''}.`;
  // Once a bank sent the refund back, the server's own words say all of it. Else its words for how it ended, which the notice says too; an older
  // answer without them is worked out here.
  const money = order.refund ? '' : order.ended_text ? ` ${order.ended_text}` : order.payment_mode !== 'prepaid' ? (order.status === 'no_show' ? '' : ' Nothing was charged.')
    : order.payment_state === 'released' ? ` ${held(order, ['your card hold was released', 'your gift card has its money back', 'your reward is back'])}.`
      : order.payment_state === 'releasing' ? ' We’re letting go of your card hold. This page says when it’s done.'
      // Charged, and none of it back yet: a refund that is still to come, or a question at the bank.
      : order.payment_state === 'paid' ? ' Your card was charged, and nothing has come back yet. This page says when it does.'
      : order.payment_state === 'refunded' || order.payment_state === 'partially_refunded' ? ` ${order.refunded_text ?? 'Your payment'} was refunded${!order.gift_card ? '' : order.amount_due_cents === 0 ? ' to your gift card' : order.gift_card.refunded_text ? `, ${order.gift_card.refunded_text} of it to your gift card` : ''}${order.gift_card && order.amount_due_cents === 0 ? '.' : '; your bank can take a few days.'}` : '';
  return `${why}${money}`;
}
