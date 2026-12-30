'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, MapPin, Phone, Truck } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { DeliveryHow, DeliveryWhy, OrderAddress, QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { clockTime, orderProblem } from '@/components/storefront/storeWords';
import LeaveOutSheet from './LeaveOutSheet';
import type { TicketChange } from './OrderTicket';

const WHY: { key: DeliveryWhy; label: string }[] = [
  { key: 'nobody_there', label: 'Nobody was there' },
  { key: 'wrong_address', label: 'The address isn’t right' },
  { key: 'not_taken', label: 'They didn’t take it' },
  { key: 'other', label: 'Something else' },
];

const main = 'flex min-h-[48px] flex-1 basis-40 items-center justify-center rounded-xl bg-violet-600 px-4 py-2 text-center text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
const second = 'flex min-h-[48px] items-center justify-center rounded-xl border border-app-border px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
const quiet = 'min-h-11 text-left text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50';

/** Under an order's number: that it goes to the customer, and where it is now. */
function About({ order, now }: { order: QueueOrder; now: number }) {
  const delivery = order.delivery!;
  const at = (iso: string | null) => clockTime(iso, new Date(now), order.pickup_timezone);
  const who = delivery.by?.first_name ?? 'Somebody on your team';
  const said = order.status === 'completed' ? [delivery.how_text ?? 'Delivered', at(delivery.delivered_at)].filter(Boolean).join(' at ')
    : delivery.is_called_off ? (delivery.state === 'out' ? `Its money is going back. ${who} has to bring it back to the shop.` : 'Its money is going back. Don’t deliver it.')
      : delivery.state === 'out' ? `${who} left with it${at(delivery.left_at) ? ` at ${at(delivery.left_at)}` : ''}`
        : delivery.state === 'back' ? `${delivery.why_text ?? 'It came back'}. ${who} brought it back${at(delivery.back_at) ? ` at ${at(delivery.back_at)}` : ''}`
          : 'Your shop brings this one';
  const warns = delivery.is_called_off || delivery.state === 'back' || (delivery.is_late && order.status !== 'completed');
  return (
    <div className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-sm text-app-text ${warns ? 'border-amber-300 bg-amber-50' : 'border-violet-200 bg-violet-50'}`} data-testid="ticket-delivery">
      <Truck className={`mt-0.5 h-4 w-4 shrink-0 ${warns ? 'text-amber-700' : 'text-violet-700'}`} aria-hidden />
      <div className="min-w-0">
        <p className="font-bold">Delivery</p>
        <p>{said}</p>
        {delivery.is_late && !delivery.is_called_off && order.status !== 'completed' && <p className="mt-1 font-semibold">It should be there by now. Tell your customer when it comes.</p>}
        {delivery.left_out.map((entry, index) => (
          <p key={index} className="mt-1" data-testid="ticket-left-out"><span className="font-semibold">Not in it:</span> {entry.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}{entry.text && ` · ${entry.text}`}</p>
        ))}
      </div>
    </div>
  );
}

/**
 * What to do next with an order the shop brings: where it goes, on a tap; that it leaves, was delivered or came back; somebody else on the
 * team; something that isn't in it. The server says what this person may do, and refuses a step from a screen that is behind.
 */
function DeliverySteps({ businessId, order, onChanged, onStale, children }: {
  businessId: string;
  order: QueueOrder;
  onChanged: (change: TicketChange) => void;
  onStale: () => void;
  /** What comes before it leaves: "Packed". */
  children?: ReactNode;
}) {
  const delivery = order.delivery!;
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'who' | 'done' | 'back' | 'missing' | null>(null);
  const may = (action: string) => order.allowed_actions?.includes(action) ?? false;
  const { order_number: number } = order;
  const customer = order.customer.first_name || 'Your customer';

  const step = async (data: { step: 'leave' | 'hand_on' | 'back' | 'done'; by?: string; why?: DeliveryWhy; how?: DeliveryHow }, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const answer = await storefrontOrders.moveDelivery(businessId, order.id, { ...data, seen: delivery.rev });
      setSheet(null);
      onChanged({ order: answer.order });
      toast.success(done);
    } catch (error) {
      const problem = orderProblem(error);
      // A colleague was faster, or it was called off: the ticket shows how it stands.
      if (problem.status === 409) { setSheet(null); toast.info(problem.text); } else toast.error(problem.text);
      onStale();
    } finally {
      setBusy(false);
    }
  };
  const slip = () => step({ step: 'back', why: 'not_left' }, `${number} is back to packed. ${customer} hears that it hasn’t left yet.`);

  const out = delivery.state === 'out';
  const open = ['accepted', 'preparing', 'ready'].includes(order.status);
  if (!open) return null;
  return (
    <div data-testid="delivery-steps">
      {delivery.has_address && <Address key={`${order.id}:${delivery.rev}`} businessId={businessId} order={order} />}
      <div className="mt-3 flex flex-wrap gap-2">
        {children}
        {may('delivery_leave') && <button type="button" disabled={busy} data-testid="delivery-leave" className={main} onClick={() => void step({ step: 'leave' }, `${customer} knows ${number} is on its way.`)}>{busy ? 'One moment…' : delivery.state === 'back' ? 'I’m bringing it again' : 'I’m on my way with it'}</button>}
        {may('delivery_done') && <button type="button" disabled={busy} data-testid="delivery-done" className={main} onClick={() => setSheet('done')}>Delivered</button>}
        {may('delivery_back') && <button type="button" disabled={busy} data-testid="delivery-back" className={second} onClick={() => (delivery.is_called_off ? void step({ step: 'back', why: 'other' }, `${number} is back at the shop.`) : setSheet('back'))}>{delivery.is_called_off ? 'It’s back at the shop' : 'Couldn’t deliver'}</button>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {may('delivery_leave') && <button type="button" disabled={busy} data-testid="delivery-who" className={quiet} onClick={() => setSheet('who')}>Somebody else brings it</button>}
        {may('delivery_hand_on') && <button type="button" disabled={busy} data-testid="delivery-hand-on" className={quiet} onClick={() => setSheet('who')}>Somebody else has it now</button>}
        {may('delivery_back') && !delivery.is_called_off && <button type="button" disabled={busy} data-testid="delivery-slip" className={quiet} onClick={() => void slip()}>It hasn’t left yet</button>}
        {may('delivery_collected') && <button type="button" disabled={busy} data-testid="delivery-collected" className={quiet} onClick={() => void step({ step: 'done', how: 'collected' }, `${number} is done.`)}>{customer} came for it</button>}
        {may('delivery_leave_out') && order.items.some((line) => leftOf(order, line.id) > 0) && <button type="button" disabled={busy} data-testid="delivery-missing" className={quiet} onClick={() => setSheet('missing')}>Something is missing</button>}
      </div>

      {sheet === 'who' && <WhoSheet businessId={businessId} order={order} busy={busy} onClose={() => setSheet(null)}
        onPick={(by, name) => void step({ step: out ? 'hand_on' : 'leave', by }, out ? `${name} has ${number} now.` : `${name} brings ${number}. ${customer} knows it is on its way.`)} />}
      {sheet === 'done' && (
        <BottomSheet open overTable onClose={() => { if (!busy) setSheet(null); }} title={`How was ${number} delivered?`} subhead={`${customer} is told.`}>
          <div className="grid gap-2 pb-2 sm:grid-cols-2">
            <button type="button" disabled={busy} data-testid="done-handed" className={main} onClick={() => void step({ step: 'done', how: 'handed' }, `${number} is delivered.`)}>I handed it to somebody</button>
            <button type="button" disabled={busy} data-testid="done-door" className={second} onClick={() => void step({ step: 'done', how: 'at_door' }, `${number} is delivered.`)}>I left it at the door</button>
          </div>
        </BottomSheet>
      )}
      {sheet === 'back' && (
        <BottomSheet open overTable onClose={() => { if (!busy) setSheet(null); }} title={`Why couldn’t ${number} be delivered?`} subhead={`${customer} is told. It comes back to the shop, and you can bring it again or cancel it.`}>
          <div className="grid gap-2 pb-2 sm:grid-cols-2">
            {WHY.map((why) => <button key={why.key} type="button" disabled={busy} data-testid={`back-${why.key}`} className={second} onClick={() => void step({ step: 'back', why: why.key }, `${customer} knows ${number} couldn’t be delivered.`)}>{why.label}</button>)}
          </div>
        </BottomSheet>
      )}
      {sheet === 'missing' && <LeaveOutSheet businessId={businessId} order={order} onClose={() => setSheet(null)} onStale={onStale}
        onDone={(next, words) => { setSheet(null); onChanged({ order: next }); toast.success(words); }} />}
    </div>
  );
}

/** How many of a line are still to be brought: all of them in an order that is picked up. */
export const leftOf = (order: QueueOrder, lineId: string): number => (order.items.find((line) => line.id === lineId)?.quantity ?? 0)
  - (order.delivery?.left_out ?? []).flatMap((entry) => entry.items).filter((item) => item.line_id === lineId).reduce((sum, item) => sum + item.quantity, 0);

/** Where it goes: asked for on a tap, each time anew, and shown on this ticket until it is hidden or the order moves. */
function Address({ businessId, order }: { businessId: string; order: QueueOrder }) {
  const [address, setAddress] = useState<OrderAddress | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | string>('idle');
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (address) heading.current?.focus({ preventScroll: true }); }, [address]);
  const show = async () => {
    setState('busy');
    try {
      const answer = await storefrontOrders.showOrderAddress(businessId, order.id);
      setAddress(answer.address);
      setState(answer.address ? 'idle' : 'The address isn’t shown for this order any more.');
    } catch (error) {
      setState(orderProblem(error).text);
    }
  };
  if (!address) {
    return (
      <div>
        <button type="button" disabled={state === 'busy'} onClick={() => void show()} data-testid="show-address" className={`${second} w-full gap-2`}><MapPin className="h-4 w-4 text-violet-700" aria-hidden /> {state === 'busy' ? 'Opening…' : 'Show the address'}</button>
        {!['idle', 'busy'].includes(state) && <p role="alert" className="mt-2 text-sm text-red-600">{state}</p>}
      </div>
    );
  }
  const lines = [address.recipient, [address.street, address.unit].filter(Boolean).join(', '), `${address.city}, ${address.state} ${address.zip}`];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.slice(1).join(', '));
      toast.success('Address copied.');
    } catch {
      toast.error('Your browser didn’t copy it. Select the address and copy it.');
    }
  };
  return (
    <div className="rounded-xl border border-app-border p-3 text-sm text-app-text" data-testid="address-shown">
      <p ref={heading} tabIndex={-1} className="font-bold outline-none">{lines[0]}</p>
      <p className="break-words text-base">{lines[1]}</p>
      <p className="break-words text-base">{lines[2]}</p>
      {address.way_in && <p className="mt-2 break-words rounded-lg bg-app-surface-sunken p-2"><span className="font-semibold">Note:</span> {address.way_in}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <button type="button" onClick={() => void copy()} className={`${quiet} inline-flex items-center gap-1.5`}><Copy className="h-4 w-4" aria-hidden /> Copy</button>
        {address.phone && <a href={`tel:${address.phone}`} className={`${quiet} inline-flex items-center gap-1.5`}><Phone className="h-4 w-4" aria-hidden /> Call</a>}
        <button type="button" onClick={() => setAddress(null)} className={quiet}>Hide</button>
      </div>
      <p className="mt-1 text-xs text-app-text-secondary">Only for bringing this order. Pantopus notes who looked.</p>
    </div>
  );
}

/** Who on the team brings it, or has it now. */
function WhoSheet({ businessId, order, busy, onPick, onClose }: { businessId: string; order: QueueOrder; busy: boolean; onPick: (id: string, name: string) => void; onClose: () => void }) {
  const out = order.delivery?.state === 'out';
  const team = useQuery({ queryKey: ['business-orders', businessId, 'delivery-people'], queryFn: () => storefrontOrders.listDeliveryPeople(businessId), staleTime: 0, retry: false });
  const people = (team.data?.people ?? []).filter((person) => (out ? person.id !== order.delivery?.by?.id : !person.is_you));
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={out ? `Who has ${order.order_number} now?` : `Who brings ${order.order_number}?`} subhead="They’re told, and can open the address.">
      {team.isPending ? <p className="py-4 text-sm text-app-text-secondary">Loading your team…</p>
        : team.isError ? <div className="py-2"><p role="alert" className="text-sm text-red-600">{orderProblem(team.error).text}</p><button type="button" className={quiet} onClick={() => void team.refetch()}>Try again</button></div>
          : people.length === 0 ? <p className="py-4 text-sm text-app-text">Nobody else on your team handles orders. You can change that in Team.</p>
            : <ul className="space-y-2 pb-2">{people.map((person) => <li key={person.id}><button type="button" disabled={busy} data-testid={`person-${person.id}`} className={`${second} w-full justify-start`} onClick={() => onPick(person.id, person.first_name)}>{person.first_name}{person.is_you && ' (you)'}</button></li>)}</ul>}
    </BottomSheet>
  );
}

export default Object.assign(DeliverySteps, { About });
