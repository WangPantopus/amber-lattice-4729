'use client';

import { useState } from 'react';
import { BadgeCheck, CalendarClock, Car, Clock, MapPin } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { plural } from '@/components/business/insights/insightsFormat';
import { badgeOf } from '@/components/storefront/orderWords';
import { clockTime, orderProblem } from '@/components/storefront/storeWords';
import ShippingSteps from './ShippingSteps';
import DeliverySteps, { leftOf, type OpenAddresses } from './DeliverySteps';
import HandOver from './HandOver';
import RefundAsk from '@/components/orderHelp/RefundAsk';
import ReturnAsk from './ReturnAsk';
import { refundedOf } from '@/components/money/money';

const PREP = [10, 15, 20, 30];
const WORDS: Record<string, string> = {
  placed: 'New', accepted: 'Accepted', preparing: 'Being made', ready: 'Ready', completed: 'Picked up', declined: 'Declined',
  cancelled: 'Cancelled', expired: 'Not answered in time', no_show: 'Not picked up',
};

/** What a ticket changed: the order as the server now has it, and whether to offer card payments (a first pickup paid at the counter). */
export interface TicketChange { order: QueueOrder; offerCards?: boolean }

/**
 * One order at the counter: its number, first name and how it is paid; what to make; and what to do next. The server says
 * what this person may do (`allowed_actions`), so a button is never drawn that it would refuse.
 */
export default function OrderTicket({ businessId, order, now, defaultPrep, addresses, onChanged, onStale, onHold, onDecline, onRefund }: {
  businessId: string;
  order: QueueOrder;
  /** The server's clock. */
  now: number;
  defaultPrep: number;
  addresses: OpenAddresses;
  onChanged: (change: TicketChange) => void;
  /** It moved while it was on screen: the lists are read again. */
  onStale: () => void;
  /** Something is being done here that a jump to another list would lose. */
  onHold?: (held: boolean) => void;
  onDecline: (order: QueueOrder) => void;
  /** `askId`: from the customer's request, not by the shop itself. */
  onRefund: (order: QueueOrder, askId?: string) => void;
}) {
  const [prep, setPrep] = useState<number>(order.prep_minutes ?? defaultPrep);
  const [busy, setBusy] = useState(false);
  const may = (action: string) => order.allowed_actions?.includes(action) ?? false;
  const prepaid = order.payment_mode === 'prepaid';
  // Picked up with the customer's four digits, and not with a tap.
  const coded = order.pickup_code_required === true;
  const { delivery, shipping } = order;
  const badge = badgeOf(order, WORDS);
  // While the customer asks for it, the refund's own button is in what they ask.
  const mayRefund = may('refund') && !order.refund_ask?.actions.some(({ kind }) => kind === 'refund');
  // Who may not refund isn't told how much went back: then no amount stands there at all.
  const amountText = order.payment_state !== 'partially_refunded' ? order.total_text : order.refunded_cents ? refundedOf(order.refunded_cents, order.total_cents) : null;
  const paymentText = [order.payment_state_text || (prepaid ? 'Paid by card' : 'Pay at pickup'), amountText].filter(Boolean).join(' · ');
  const settled = ['authorized', 'paid', 'collected_at_pickup'].includes(order.payment_state ?? '') || (prepaid && !order.payment_state);

  const deadline = order.accept_deadline_at ? Date.parse(order.accept_deadline_at) : null;
  const minutesLeft = order.status === 'placed' && deadline !== null ? Math.max(0, Math.ceil((deadline - now) / 60_000)) : null;
  const noShowAt = order.no_show_available_at && Date.parse(order.no_show_available_at) > now ? clockTime(order.no_show_available_at, new Date(now)) : null;
  // A shipped one leaves within days: nobody waits for it at a minute.
  const dueAt = !shipping && (order.status === 'accepted' || order.status === 'preparing') && !order.scheduled_pickup_text ? clockTime(order.ready_by_at, new Date(now)) : null;

  const run = async (work: () => Promise<TicketChange>, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      onChanged(await work());
      toast.success(done);
    } catch (error) {
      const problem = orderProblem(error);
      // Someone else answered it, or it ran out, a moment ago: the queue shows what it is now, without an alarm.
      if (problem.code === 'ORDER_ALREADY_CLOSED') toast.info(`Order ${order.order_number} already moved on.`);
      else toast.error(problem.text);
      onStale();
    } finally {
      setBusy(false);
    }
  };
  const move = (status: 'preparing' | 'ready' | 'completed' | 'no_show', done: string) => run(async () => {
    const answer = await storefrontOrders.setOrderStatus(businessId, order.id, status);
    return { order: answer.order, offerCards: answer.show_stripe_unlock_prompt === true || answer.order.show_stripe_unlock_prompt };
  }, done);

  const main = 'flex min-h-[48px] flex-1 items-center justify-center rounded-xl px-4 py-2 text-center text-sm font-bold text-white disabled:opacity-50';
  const second = 'flex min-h-[48px] items-center justify-center rounded-xl border border-app-border px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
  const danger = 'flex min-h-[48px] items-center justify-center rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50';
  const fresh = order.status === 'placed';

  return (
    <article className={`flex flex-col rounded-2xl border bg-app-surface p-4 sm:p-5 ${fresh ? 'border-2 border-violet-600' : 'border-app-border'}`} aria-label={`Order ${order.order_number}`} data-testid={`ticket-${order.order_number}`} data-order={order.id} data-status={order.status}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-2xl font-extrabold tracking-tight text-app-text">{order.order_number}</h3>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.tone}`}>{badge.text}</span>
            {minutesLeft !== null && (
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${minutesLeft <= 5 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`} data-testid="accept-countdown">
                <Clock className="h-3 w-3" aria-hidden /> {minutesLeft > 120 ? `Accept by ${clockTime(order.accept_deadline_at, new Date(now), order.pickup_timezone)}` : minutesLeft > 0 ? `Accept within ${minutesLeft} min` : 'Accept now'}
              </span>
            )}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-app-text-secondary">
            <span className="font-semibold text-app-text">{order.customer.first_name || 'Guest'}</span>
            {order.customer.verified_home && <span className="inline-flex items-center gap-0.5 text-violet-700"><BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Verified home</span>}
            {order.customer.is_guest && <span>· No account</span>}
            {order.customer.past_orders_count > 0 && <span>· {plural(order.customer.past_orders_count, 'earlier order', 'earlier orders')}</span>}
            {order.placed_at && <span>· {clockTime(order.placed_at, new Date(now))}</span>}
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold tabular-nums ${order.payment_state === 'refunded' || order.payment_state === 'partially_refunded' ? 'bg-blue-100 text-blue-700' : settled ? 'bg-green-100 text-green-700' : order.payment_state === 'due_at_pickup' || !prepaid ? 'bg-amber-100 text-amber-700' : 'bg-app-surface-sunken text-app-text-secondary'}`}>{paymentText}</span>
      </header>

      {order.pickup_place && (
        <p className="mt-2 flex items-start gap-1.5 text-sm font-semibold text-app-text" data-testid="ticket-place"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-violet-700" aria-hidden /> {order.pickup_place}</p>
      )}

      {order.scheduled_pickup_text && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-app-text" data-testid="ticket-scheduled">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-violet-700" aria-hidden />
          <span>
            <span className="block font-bold">{delivery ? 'Deliver' : 'Pickup'} {order.scheduled_pickup_text}</span>
            {(order.status === 'accepted' || order.status === 'placed') && order.start_prep_at && <span className="text-xs text-app-text-secondary">Start making it at {clockTime(order.start_prep_at, new Date(now), order.pickup_timezone)}</span>}
          </span>
        </p>
      )}

      {delivery && <DeliverySteps.About order={order} now={now} />}
      {shipping && <ShippingSteps.About order={order} now={now} />}
      {delivery && <DeliverySteps.Photos businessId={businessId} order={order} />}

      {order.car_side && ['placed', 'accepted', 'preparing', 'ready'].includes(order.status) && (
        <p role={order.car_side.here_at ? 'status' : undefined} className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-sm text-app-text ${order.car_side.here_at ? 'border-2 border-green-600 bg-green-50' : 'border-app-border'}`} data-testid="ticket-car" data-here={Boolean(order.car_side.here_at)}>
          <Car className={`mt-0.5 h-4 w-4 shrink-0 ${order.car_side.here_at ? 'text-green-700' : 'text-violet-700'}`} aria-hidden />
          {order.car_side.here_at ? (
            <span className="min-w-0">
              <span className="block font-bold">{order.customer.first_name || 'Your customer'} is here, in the car · {clockTime(order.car_side.here_at, new Date(now))}</span>
              <span className="break-words">Look for: <span className="font-semibold">{order.car_side.word}</span></span>
            </span>
          ) : <span className="font-semibold">Bring it out to the car. They tap “I’m here” when they arrive.</span>}
        </p>
      )}

      <ul className="mt-3 space-y-2 rounded-xl bg-app-surface-sunken p-3 text-sm">
        {order.items.map((line) => (
          <li key={line.id} className="text-app-text">
            <span className={`font-bold ${leftOf(order, line.id) === 0 ? 'text-app-text-secondary line-through' : ''}`}>{leftOf(order, line.id) || line.quantity}× {line.name}</span>
            {line.modifiers_summary && <span className="font-medium text-violet-700"> — {line.modifiers_summary}</span>}
            {line.item_note && <span className="block text-xs text-app-text-secondary">Note: {line.item_note}</span>}
          </li>
        ))}
      </ul>
      {order.customer_note && <p className="mt-2 text-sm text-app-text">“{order.customer_note}”</p>}
      {dueAt && <p className="mt-2 text-sm text-app-text-secondary">{delivery ? 'To be packed by' : 'Due at'} {dueAt}</p>}
      {order.loyalty_reward_applied && <p className="mt-2 text-sm text-app-text-secondary" data-testid="ticket-reward">Loyalty reward used: {order.discount_text.replace(/^-/, '−')}</p>}
      {order.gift_card && (
        <p className="mt-2 text-sm text-app-text-secondary" data-testid="ticket-gift-card">
          A gift card ending {order.gift_card.last4} {order.status === 'placed' ? 'pays' : 'paid'} {order.gift_card.applied_text}{order.amount_due_cents ? `, their card ${order.amount_due_text}` : ''}
        </p>
      )}
      {(order.refunded_cents ?? 0) > 0 && <p className="mt-2 text-sm text-app-text-secondary">Refunded {order.refunded_text}</p>}
      {order.returned_note && <p className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-app-text" data-testid="returned-note">{order.returned_note}</p>}
      {order.pickup_proof === 'unconfirmed' && <p className="mt-2 text-sm text-app-text-secondary">Closed after a day: nobody marked it as picked up.</p>}
      {order.decline_reason && <p className="mt-2 text-sm text-app-text-secondary">Reason: {order.decline_reason}</p>}
      {order.external_sync && (order.external_sync.todo || order.external_sync.error || order.external_sync.external_order_id) && (
        <p className={`mt-2 text-xs ${order.external_sync.todo || order.external_sync.error ? 'text-amber-700' : 'text-app-text-secondary'}`} data-testid="register-line">
          {order.external_sync.todo || order.external_sync.error || `Also in ${order.external_sync.provider === 'shopify' ? 'Shopify' : 'Square'}`}
        </p>
      )}

      <RefundAsk businessId={businessId} order={order} onRefund={() => onRefund(order, order.refund_ask?.actions.find(({ kind }) => kind === 'refund')?.ask_id)} onAnswered={(next) => onChanged({ order: next })} onStale={onStale} />
      <ReturnAsk businessId={businessId} order={order} onAnswered={(next) => onChanged({ order: next })} onStale={onStale} />

      <div className="mt-auto pt-4">
        {may('accept') && (
          <>
            {!shipping && <div role="radiogroup" aria-label={order.is_scheduled ? 'Time to make it' : 'Ready in'} className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-app-text">{order.is_scheduled ? 'Time to make it' : 'Ready in'}</span>
              {[...new Set([...PREP, prep, defaultPrep])].sort((a, b) => a - b).map((minutes) => (
                <button key={minutes} type="button" role="radio" aria-checked={prep === minutes} onClick={() => setPrep(minutes)} disabled={busy}
                  className={`h-10 rounded-full border px-4 text-sm font-bold ${prep === minutes ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{minutes} min</button>
              ))}
            </div>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} data-testid="accept-order" className={`${main} bg-violet-600 hover:bg-violet-700`}
                onClick={() => void run(async () => ({ order: (await storefrontOrders.acceptOrder(businessId, order.id, prep)).order }), prepaid && order.amount_due_cents !== 0 ? `Accepted ${order.order_number}. The card was charged.` : `Accepted ${order.order_number}.`)}>
                {busy ? 'One moment…' : prepaid && order.amount_due_cents !== 0 ? `Accept and charge ${order.amount_due_text ?? order.total_text}` : 'Accept order'}
              </button>
              {may('decline') && <button type="button" disabled={busy} onClick={() => onDecline(order)} data-testid="decline-order" className={danger}>Can’t take it</button>}
            </div>
          </>
        )}
        {delivery && order.status !== 'placed' && (
          <DeliverySteps businessId={businessId} order={order} seen={addresses} onChanged={onChanged} onStale={onStale} onHold={onHold}>
            {may('ready') && <button type="button" disabled={busy} onClick={() => void move('ready', `${order.order_number} is packed.`)} data-testid="order-ready" className={`${main} bg-violet-600 hover:bg-violet-700`}>Packed</button>}
          </DeliverySteps>
        )}
        {shipping && order.status !== 'placed' && <ShippingSteps businessId={businessId} order={order} seen={addresses} busyWith={busy} onPacked={may('ready') ? () => void move('ready', `${order.order_number} is packed.`) : undefined} onChanged={onChanged} onStale={onStale} />}
        {coded && <HandOver businessId={businessId} order={order} now={now} onChanged={onChanged} onStale={onStale} />}
        {!delivery && !shipping && (may('ready') || may('preparing') || (may('completed') && !coded) || may('no_show')) && (
          <div className={`flex flex-wrap gap-2 ${coded && order.status === 'ready' ? 'mt-2' : ''}`}>
            {may('ready') && <button type="button" disabled={busy} onClick={() => void move('ready', `${order.customer.first_name || 'Your customer'} knows ${order.order_number} is ready.`)} data-testid="order-ready" className={`${main} bg-emerald-600 hover:bg-emerald-700`}>Ready for pickup</button>}
            {may('preparing') && <button type="button" disabled={busy} onClick={() => void move('preparing', `${order.order_number} is being made.`)} className={second}>Start making it</button>}
            {may('completed') && !coded && (
              <button type="button" disabled={busy} onClick={() => void move('completed', `${order.order_number} is done.`)} data-testid="order-picked-up"
                className={order.status === 'ready' ? `${main} bg-violet-600 hover:bg-violet-700` : second}>
                {prepaid ? 'Picked up' : `Picked up and paid ${order.total_text}`}
              </button>
            )}
            {may('no_show') && (
              <button type="button" disabled={busy} className={second} onClick={async () => {
                if (await confirmStore.open({ title: `${order.order_number} wasn’t picked up?`, description: 'The order is closed and nothing is collected.', confirmLabel: 'Not picked up', variant: 'destructive' })) void move('no_show', `${order.order_number} is closed as not picked up.`);
              }}>Not picked up</button>
            )}
          </div>
        )}
        {order.status === 'ready' && !prepaid && noShowAt && !may('no_show') && <p className="mt-2 text-xs text-app-text-secondary">If nobody comes, you can close it from {noShowAt}.</p>}
        {(may('cancel') || mayRefund) && (
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold">
            {may('cancel') && <button type="button" disabled={busy} onClick={() => onDecline(order)} className="text-red-600 hover:underline">{(delivery ?? shipping)?.is_called_off ? 'Finish cancelling' : 'Cancel this order'}</button>}
            {mayRefund && <button type="button" disabled={busy} onClick={() => onRefund(order)} data-testid="refund-order" className="text-app-text hover:underline">Refund</button>}
          </div>
        )}
      </div>
    </article>
  );
}
