import type { BuyerOrder, OrderStatus } from '@pantopus/api/endpoints/storefrontOrders';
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

/** The line under the order's number: where it is now, with the time it should be ready. */
export function headline(order: BuyerOrder): string {
  const at = clockTime(order.ready_by_at);
  // An order for later: the day and time are the business's own.
  if ((order.status === 'accepted' || order.status === 'preparing') && order.scheduled_pickup_text) return `${shortStatus(order.status)} · Pick up ${order.scheduled_pickup_text}`;
  if ((order.status === 'accepted' || order.status === 'preparing') && at) return `${shortStatus(order.status)} · Ready around ${at}`;
  if (order.status === 'ready') return 'Ready for pickup!';
  return order.status_text || shortStatus(order.status);
}

/** How it was, or will be, paid. */
export function paidLine(order: Pick<BuyerOrder, 'payment_mode' | 'payment_state_text'>): string {
  return order.payment_state_text || (order.payment_mode === 'prepaid' ? 'By card' : 'Pay at pickup');
}

/** What an order paid by card, a gift card, or both lets go of when it ends before it is accepted. */
export function holdText(order: Pick<BuyerOrder, 'gift_card' | 'amount_due_cents'>, when = ''): string {
  const then = when ? ` ${when}` : '';
  if (!order.gift_card) return `Your card hold is released${then}.`;
  return order.amount_due_cents === 0 ? `Your gift card gets its money back${then}.` : `Your card hold is released and your gift card gets its money back${then}.`;
}

/** What became of the money when an order is over without being picked up. */
export function closedNote(order: BuyerOrder): string | null {
  if (!['declined', 'expired', 'cancelled', 'no_show'].includes(order.status)) return null;
  const why = order.status === 'declined' ? `${order.business.name} couldn’t take this order${order.decline_reason ? `: ${order.decline_reason}` : ''}.`
    : order.status === 'expired' ? `${order.business.name} didn’t answer in time.`
      : order.status === 'no_show' ? 'This order wasn’t picked up.'
        : `This order was cancelled${order.decline_reason ? `: ${order.decline_reason}` : ''}.`;
  const money = order.payment_mode !== 'prepaid' ? (order.status === 'no_show' ? '' : ' Nothing was charged.')
    : order.payment_state === 'released' ? (!order.gift_card ? ' Your card hold was released.' : order.amount_due_cents === 0 ? ' Your gift card has its money back.' : ' Your card hold was released, and your gift card has its money back.')
      : order.payment_state === 'refunded' || order.payment_state === 'partially_refunded' ? ` ${order.refunded_text ?? 'Your payment'} was refunded${order.gift_card ? ', to your gift card first' : ''}${order.gift_card && order.amount_due_cents === 0 ? '.' : '; your bank can take a few days.'}` : '';
  return `${why}${money}`;
}
