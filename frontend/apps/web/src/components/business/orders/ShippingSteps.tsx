'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Package } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { Carrier, QueueOrder, ShippingWhy } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { orderProblem } from '@/components/storefront/storeWords';
import { Address, leftOf, main, quiet, second, type OpenAddresses } from './DeliverySteps';
import LeaveOutSheet from './LeaveOutSheet';
import type { TicketChange } from './OrderTicket';

const CARRIERS: [Carrier, string][] = [['usps', 'USPS'], ['ups', 'UPS'], ['fedex', 'FedEx'], ['dhl', 'DHL'], ['other', 'Another carrier']];
const WHY: [ShippingWhy, string][] = [['undeliverable', 'The carrier couldn’t deliver it'], ['refused', 'They didn’t take it'], ['wrong_address', 'The address isn’t right'], ['damaged', 'It was damaged on the way'], ['other', 'Something else']];
const day = (iso: string | null, zone?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(zone ? { timeZone: zone } : {}) }) : null);

/** Under an order's number: that it is sent by a carrier, and where it is now. */
function About({ order }: { order: QueueOrder; now: number }) {
  const shipping = order.shipping!;
  const on = (iso: string | null) => day(iso, order.pickup_timezone);
  const ended = ['cancelled', 'declined', 'expired'].includes(order.status);
  const carrier = shipping.carrier_name && shipping.carrier !== 'other' ? ` with ${shipping.carrier_name}` : '';
  const said = ended ? 'This order isn’t shipped.'
    : order.status === 'completed' ? `Arrived${on(shipping.delivered_at) ? ` ${on(shipping.delivered_at)}` : ''}. Your money follows 48 hours after that.`
      : shipping.is_called_off ? (['out', 'lost'].includes(shipping.state) ? 'This order is being cancelled. It’s with the carrier: ask them to send it back.' : 'This order is being cancelled. Don’t ship it.')
        : shipping.state === 'out' ? `Shipped${on(shipping.shipped_at) ? ` ${on(shipping.shipped_at)}` : ''}${carrier}.`
          : shipping.state === 'back' ? `${shipping.why_text ?? 'It came back'}. Ship it again, or cancel the order.`
            : shipping.state === 'lost' ? 'It was lost on the way. Ship it again, or cancel the order.'
              : order.status === 'placed' ? 'You ship this one.' : shipping.leaves_by_text ? `${shipping.leaves_by_text}.` : 'You ship this one.';
  const warns = shipping.is_called_off || shipping.address_changed || ['back', 'lost'].includes(shipping.state) || (shipping.is_late && !ended);
  return (
    <div tabIndex={-1} className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-sm text-app-text outline-none focus-visible:ring-2 focus-visible:ring-violet-600/40 ${warns ? 'border-amber-300 bg-amber-50' : 'border-violet-200 bg-violet-50'}`} data-testid="ticket-delivery">
      <Package className={`mt-0.5 h-4 w-4 shrink-0 ${warns ? 'text-amber-700' : 'text-violet-700'}`} aria-hidden />
      <div className="min-w-0">
        <p className="font-bold">Shipping</p>
        <p>{said}</p>
        {shipping.tracking_number && <p className="mt-0.5 break-all" data-testid="ticket-tracking">{shipping.tracking_url ? <a href={shipping.tracking_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-violet-700 hover:underline">{shipping.tracking_number}<span className="sr-only"> (opens the carrier’s page in a new tab)</span></a> : shipping.tracking_number}</p>}
        {shipping.waits_for_buyer && <p className="mt-1">Your customer is asked whether it arrived. You’re paid 48 hours after they say yes.</p>}
        {shipping.is_late && !shipping.is_called_off && !ended && <p className="mt-1 font-semibold">It should have left by now.</p>}
        {shipping.address_changed && <p className="mt-1 font-semibold" data-testid="address-changed">Your customer changed the address. Look before you ship it.</p>}
        {shipping.left_out.map((entry, index) => (
          <p key={index} className="mt-1" data-testid="ticket-left-out"><span className="font-semibold">Not in it:</span> {entry.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}{entry.text && ` · ${entry.text}`}</p>
        ))}
      </div>
    </div>
  );
}

/** Who carries it, and its number: as it is shipped, or put right afterwards. */
function CarrierSheet({ order, changes, busy, problem, onSend, onClose }: {
  order: QueueOrder;
  /** It is with the carrier already, and only its number changes. */
  changes: boolean;
  busy: boolean;
  problem: { field?: string; text: string } | null;
  onSend: (carrier: Carrier, number: string) => void;
  onClose: () => void;
}) {
  const id = useId();
  const shipping = order.shipping!;
  const [carrier, setCarrier] = useState<Carrier | null>(changes ? (shipping.carrier as Carrier | null) : null);
  const [number, setNumber] = useState(changes ? shipping.tracking_number ?? '' : '');
  const customer = order.customer.first_name || 'Your customer';
  const ready = carrier !== null && (!changes || number.trim() !== '');
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={changes ? `The tracking number of ${order.order_number}` : `Mark ${order.order_number} as shipped`}
      subhead={changes ? `${customer} sees the new one on their order.` : `${customer} is told that it’s on its way. The address closes for you once it’s shipped.`}
      footer={(
        <div className="flex gap-3">
          <button type="button" disabled={busy} onClick={onClose} className="h-11 flex-1 rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">{changes ? 'Keep it' : 'Not yet'}</button>
          <button type="submit" form={`${id}-form`} disabled={busy || !ready} data-testid="ship-send" className="h-11 flex-1 rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : changes ? 'Save' : 'Mark as shipped'}</button>
        </div>
      )}>
      <form id={`${id}-form`} noValidate onSubmit={(event) => { event.preventDefault(); if (!busy && carrier && ready) onSend(carrier, number.trim()); }} className="space-y-4 pb-2">
        <fieldset disabled={busy}>
          <legend className="mb-1.5 text-sm font-semibold text-app-text">Who carries it</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CARRIERS.map(([key, label]) => (
              <label key={key} className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border px-3 text-center text-sm font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-violet-600 ${carrier === key ? 'border-violet-600 bg-violet-50 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                <input type="radio" name={`${id}-carrier`} className="sr-only" checked={carrier === key} onChange={() => setCarrier(key)} data-testid={`carrier-${key}`} />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor={`${id}-number`} className="mb-1.5 block text-sm font-semibold text-app-text">Tracking number{!changes && <span className="font-normal text-app-text-secondary"> (optional)</span>}</label>
          <input id={`${id}-number`} value={number} maxLength={60} readOnly={busy} autoComplete="off" autoCapitalize="characters" spellCheck={false} data-testid="tracking-input" onChange={(event) => setNumber(event.target.value)}
            aria-invalid={problem?.field === 'number' || undefined} aria-describedby={`${id}-about`} className={`h-11 w-full rounded-xl border bg-app-surface px-3 text-base text-app-text focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30 sm:text-sm ${problem?.field === 'number' ? 'border-red-600' : 'border-app-border-strong'}`} />
          <p id={`${id}-about`} className="mt-1.5 text-sm text-app-text-secondary">{changes ? 'As it stands on the label.' : 'As it stands on the label. Without a number nobody can follow it.'}</p>
        </div>
        {problem && <p role="alert" className="text-sm text-red-600">{problem.text}</p>}
      </form>
    </BottomSheet>
  );
}

type Ask = 'ship' | 'number' | 'back' | 'missing';

/**
 * What to do next with an order the shop ships: where it goes, on a tap; that it is shipped, came back or was lost; its number; something that
 * isn't in it. Only the customer, or Pantopus's staff, says that it arrived. The server says what this person may do, and refuses a step from a
 * screen that is behind.
 */
function ShippingSteps({ businessId, order, seen, busyWith, onPacked, onChanged, onStale }: {
  businessId: string;
  order: QueueOrder;
  seen: OpenAddresses;
  /** The ticket itself is saving something. */
  busyWith: boolean;
  onPacked?: () => void;
  onChanged: (change: TicketChange) => void;
  onStale: () => void;
}) {
  const shipping = order.shipping!;
  const [working, setWorking] = useState(false);
  const busy = working || busyWith;
  /** Which question is open, and what the order was when it was asked. */
  const [sheet, setSheet] = useState<{ ask: Ask; rev: number } | null>(null);
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  const acting = useRef(false);
  const open = (ask: Ask) => { setProblem(null); setSheet({ ask, rev: shipping.rev }); };
  const { order_number: number } = order;
  const customer = order.customer.first_name || 'Your customer';
  const may = (action: string) => order.allowed_actions?.includes(action) ?? false;
  useEffect(() => {
    if (!sheet || sheet.ask === 'missing' || sheet.rev === shipping.rev || acting.current) return;
    setSheet(null);
    toast.info(`${number} just changed. Look at it again.`);
  }, [sheet, shipping.rev, number]);

  const step = async (data: Omit<Parameters<typeof storefrontOrders.moveShipping>[2], 'seen'>, done: string) => {
    if (busy) return;
    setWorking(true);
    setProblem(null);
    acting.current = true;
    try {
      const answer = await storefrontOrders.moveShipping(businessId, order.id, { ...data, seen: sheet?.rev ?? shipping.rev });
      setSheet(null);
      seen.delete(order.id);
      onChanged({ order: answer.order });
      toast.success(done);
      setTimeout(() => document.querySelector<HTMLElement>(`[data-order="${order.id}"] [data-testid=ticket-delivery]`)?.focus({ preventScroll: true }), 60);
    } catch (error) {
      const said = orderProblem(error);
      const field = (error as { data?: { field?: string } } | null)?.data?.field;
      // Something on the sheet isn't right: it is said there, and nothing else changed.
      if (said.status === 400 && sheet) { setProblem({ field, text: said.text }); return; }
      if (said.status === 409) { setSheet(null); toast.info(said.text); } else toast.error(said.text);
      onStale();
    } finally {
      acting.current = false;
      setWorking(false);
    }
  };
  const saidSo = async () => {
    if (await confirmStore.open({ title: `Does the carrier say ${number} was delivered?`, description: `${customer} is asked whether it arrived. You’re paid 48 hours after they say yes.`, confirmLabel: 'Yes, ask them', cancelLabel: 'Not yet' })) void step({ step: 'said' }, `${customer} is asked whether ${number} arrived.`);
  };
  const lost = async () => {
    if (await confirmStore.open({ title: `Was ${number} lost?`, description: `${customer} is told. Then you can ship it again, or cancel it and give the money back.`, confirmLabel: 'Yes, it was lost', cancelLabel: 'Not yet', variant: 'destructive' })) void step({ step: 'lost' }, `${customer} knows ${number} was lost.`);
  };

  if (!['accepted', 'preparing', 'ready'].includes(order.status)) return null;
  const ships = may('shipping_ship');
  return (
    <div data-testid="shipping-steps">
      {shipping.has_address && <Address key={order.id} businessId={businessId} order={order} seen={seen} />}
      <div className="mt-3 flex flex-wrap gap-2">
        {onPacked && <button type="button" disabled={busy} onClick={onPacked} data-testid="order-ready" className={second}>Packed</button>}
        {ships && <button type="button" disabled={busy} data-testid="shipping-ship" className={main} onClick={() => open('ship')}>{['back', 'lost'].includes(shipping.state) ? 'Ship it again' : 'Mark as shipped'}</button>}
        {may('shipping_said') && <button type="button" disabled={busy} data-testid="shipping-said" className={main} onClick={() => void saidSo()}>The carrier says it was delivered</button>}
        {may('shipping_number') && !shipping.tracking_number && <button type="button" disabled={busy} data-testid="shipping-number" className={main} onClick={() => open('number')}>Add the tracking number</button>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {may('shipping_number') && shipping.tracking_number && <button type="button" disabled={busy} data-testid="shipping-number" className={quiet} onClick={() => open('number')}>Change the tracking number</button>}
        {may('shipping_back') && <button type="button" disabled={busy} data-testid="shipping-back" className={quiet} onClick={() => (shipping.is_called_off ? void step({ step: 'back', why: 'other' }, `${number} is back at the shop.`) : open('back'))}>{shipping.is_called_off ? 'It’s back at the shop' : 'It came back'}</button>}
        {may('shipping_lost') && <button type="button" disabled={busy} data-testid="shipping-lost" className={quiet} onClick={() => void lost()}>It was lost</button>}
        {may('delivery_leave_out') && order.items.some((line) => leftOf(order, line.id) > 0) && <button type="button" disabled={busy} data-testid="delivery-missing" className={quiet} onClick={() => open('missing')}>Something isn’t in it</button>}
      </div>

      {(sheet?.ask === 'ship' || sheet?.ask === 'number') && (
        <CarrierSheet order={order} changes={sheet.ask === 'number'} busy={busy} problem={problem} onClose={() => setSheet(null)}
          onSend={(carrier, typed) => void step({ step: sheet.ask as 'ship' | 'number', carrier, ...(typed ? { number: typed } : {}) }, sheet.ask === 'ship' ? `${customer} knows ${number} is on its way.` : 'Saved.')} />
      )}
      {sheet?.ask === 'back' && (
        <BottomSheet open overTable onClose={() => { if (!busy) setSheet(null); }} title={`Why did ${number} come back?`} subhead={`${customer} is told. Then you can ship it again or cancel it.`}>
          <div className="grid gap-2 pb-2 sm:grid-cols-2">
            {WHY.map(([why, label]) => <button key={why} type="button" disabled={busy} data-testid={`back-${why}`} className={second} onClick={() => void step({ step: 'back', why }, `${customer} knows ${number} came back.`)}>{label}</button>)}
          </div>
          <button type="button" disabled={busy} data-testid="shipping-slip" className={`${quiet} mb-2`} onClick={() => void step({ step: 'back', why: 'not_sent' }, `${number} is back to packed. ${customer} hears that it hasn’t left yet.`)}>It hasn’t left after all</button>
          {problem && <p role="alert" className="mb-2 text-sm text-red-600">{problem.text}</p>}
        </BottomSheet>
      )}
      {sheet?.ask === 'missing' && <LeaveOutSheet businessId={businessId} order={order} onClose={() => setSheet(null)} onStale={onStale} onDone={(next, words) => { setSheet(null); onChanged({ order: next }); toast.success(words); }} />}
    </div>
  );
}

export default Object.assign(ShippingSteps, { About });
