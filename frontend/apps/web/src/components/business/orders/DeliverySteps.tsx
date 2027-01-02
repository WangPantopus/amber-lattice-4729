'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, MapPin, Phone, Truck } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { DeliveryHow, DeliveryWhy, OrderAddress, QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { DoorPhotoRow, SealRow } from '@/components/storefront/DeliveryPhotos';
import { clockTime, orderProblem } from '@/components/storefront/storeWords';
import { DoorSheet, SealSheet, type SealSaid } from './DeliveryPhotoSheets';
import LeaveOutSheet from './LeaveOutSheet';
import type { TicketChange } from './OrderTicket';

const WHY: { key: DeliveryWhy; label: string }[] = [
  { key: 'nobody_there', label: 'Nobody was there' },
  { key: 'wrong_address', label: 'The address isn’t right' },
  { key: 'not_taken', label: 'They didn’t take it' },
  { key: 'other', label: 'Something else' },
];

/** The addresses that are open on this page, by order, each with the step of the order it was read at. In memory alone. */
export type OpenAddresses = Map<string, { address: OrderAddress; rev: number }>;
type Ask = 'who' | 'done' | 'back' | 'missing' | 'door' | 'seal';

export const main = 'flex min-h-[48px] flex-1 basis-40 items-center justify-center rounded-xl bg-violet-600 px-4 py-2 text-center text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
export const second = 'flex min-h-[48px] items-center justify-center rounded-xl border border-app-border px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
export const quiet = 'min-h-11 text-left text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50';

/** Under an order's number: that it goes to the customer, and where it is now. */
function About({ order, now }: { order: QueueOrder; now: number }) {
  const delivery = order.delivery!;
  const at = (iso: string | null) => clockTime(iso, new Date(now), order.pickup_timezone);
  const who = delivery.by?.first_name ?? 'Somebody on your team';
  const ended = ['cancelled', 'declined', 'expired'].includes(order.status);
  const said = ended ? (delivery.to_bring_back ? `This order is cancelled. ${who} left with it and has to bring it back to the shop.` : 'This order isn’t delivered.')
    : order.status === 'completed' ? [delivery.how_text ?? 'Delivered', at(delivery.delivered_at)].filter(Boolean).join(' at ')
    : delivery.is_called_off ? (delivery.state === 'out' ? `This order is being cancelled. ${who} has to bring it back to the shop.` : 'This order is being cancelled. Don’t deliver it.')
      : delivery.state === 'out' ? `${who} left with it${at(delivery.left_at) ? ` at ${at(delivery.left_at)}` : ''}`
        : delivery.state === 'back' ? `${delivery.why_text ?? 'It came back'}. ${who} tried${at(delivery.back_at) ? ` at ${at(delivery.back_at)}` : ''}.`
          : 'Your shop brings this one';
  const warns = delivery.to_bring_back || delivery.is_called_off || delivery.address_changed || delivery.state === 'back' || (delivery.is_late && order.status !== 'completed' && !ended);
  return (
    <div tabIndex={-1} className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-sm text-app-text outline-none focus-visible:ring-2 focus-visible:ring-violet-600/40 ${warns ? 'border-amber-300 bg-amber-50' : 'border-violet-200 bg-violet-50'}`} data-testid="ticket-delivery">
      <Truck className={`mt-0.5 h-4 w-4 shrink-0 ${warns ? 'text-amber-700' : 'text-violet-700'}`} aria-hidden />
      <div className="min-w-0">
        <p className="font-bold">Delivery</p>
        <p>{said}</p>
        {delivery.is_late && !delivery.is_called_off && order.status !== 'completed' && !ended && <p className="mt-1 font-semibold">It should have been delivered by now.</p>}
        {delivery.address_changed && <p className="mt-1 font-semibold" data-testid="address-changed">Your customer changed the address. Look before you leave.</p>}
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
function DeliverySteps({ businessId, order, seen, onChanged, onStale, onHold, children }: {
  businessId: string;
  order: QueueOrder;
  /** So an open address stays open as its ticket moves to another list. */
  seen: OpenAddresses;
  onChanged: (change: TicketChange) => void;
  onStale: () => void;
  /** Somebody took a photo here, or typed a number: the list leaves this ticket where it is until that is sent or closed. */
  onHold?: (held: boolean) => void;
  /** What comes before it leaves: "Packed". */
  children?: ReactNode;
}) {
  const delivery = order.delivery!;
  const [busy, setBusy] = useState(false);
  /** Which question is open, and what the order was when it was asked: an answer is for that, never for what a colleague did meanwhile. */
  const [sheet, setSheet] = useState<{ ask: Ask; rev: number; out: boolean } | null>(null);
  const open = (ask: Ask) => setSheet({ ask, rev: delivery.rev, out: delivery.state === 'out' });
  const acting = useRef(false);
  const [over, setOver] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // "Something is missing" is as true on its way as at the shop: it looks after itself.
    if (!sheet || sheet.ask === 'missing' || sheet.rev === delivery.rev || acting.current) return;
    setSheet(null);
    toast.info(`${order.order_number} just changed. Look at it again.`);
  }, [sheet, delivery.rev, order.order_number]);
  const holds = sheet?.ask === 'door' || sheet?.ask === 'seal';
  useEffect(() => {
    if (!holds) return undefined;
    onHold?.(true);
    return () => onHold?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holds]);
  const may = (action: string) => order.allowed_actions?.includes(action) ?? false;
  const { order_number: number } = order;
  const customer = order.customer.first_name || 'Your customer';

  const step = async (data: { step: 'leave' | 'hand_on' | 'back' | 'done'; by?: string; why?: DeliveryWhy; how?: DeliveryHow; seal?: SealSaid }, done: string) => {
    if (busy) return;
    const rev = sheet?.rev ?? delivery.rev;
    setBusy(true);
    acting.current = true;
    try {
      const answer = await storefrontOrders.moveDelivery(businessId, order.id, { ...data, seen: rev });
      setSheet(null);
      // An address that is open stays so through this person's own step, and through no other. Delivered, or with somebody else now: it goes at once.
      const shown = seen.get(order.id);
      if (shown?.rev === rev && answer.order.delivery && data.step !== 'done' && !data.by) seen.set(order.id, { ...shown, rev: answer.order.delivery.rev });
      else seen.delete(order.id);
      if (data.step === 'done') setOver(true);
      onChanged({ order: answer.order });
      toast.success(done);
      // The button that was pressed is gone: what it did stands in the box above.
      // On this ticket, or on the one it became in another list.
      setTimeout(() => (root.current?.closest('article') ?? document.querySelector(`[data-order="${order.id}"]`))?.querySelector<HTMLElement>('[data-testid=ticket-delivery]')?.focus({ preventScroll: true }), 60);
    } catch (error) {
      const problem = orderProblem(error);
      // A colleague was faster, or it was called off: the ticket shows how it stands.
      if (problem.status === 409) { setSheet(null); toast.info(problem.text); } else toast.error(problem.text);
      onStale();
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };
  const collected = async () => {
    if (await confirmStore.open({ title: `Did ${customer} collect ${number} at the shop?`, description: 'This finishes the order. You can’t undo it.', confirmLabel: 'Yes, collected', cancelLabel: 'Not yet', givesUp: true })) void step({ step: 'done', how: 'collected' }, `${number} is done.`);
  };

  if (over || !['accepted', 'preparing', 'ready'].includes(order.status)) return null;
  const packed = !may('ready');
  // At a shop that seals what it brings, nothing leaves before.
  const leaves = may('delivery_leave') && !delivery.needs_seal;
  const toCheck = delivery.seal?.check ? delivery.seal.number : null;
  const sealed = toCheck === null ? [undefined] : (['unbroken', 'broken'] as const);
  /** One tap for how it was delivered, and with a seal for how that was, too: both answers look alike. */
  const delivered = (words: string, how: DeliveryHow, id: string, look: string) => sealed.map((seal) => (
    <button key={`${id}-${seal ?? ''}`} type="button" disabled={busy} data-testid={seal ? `${id}-${seal}` : id} className={seal ? second : look} onClick={() => void step({ step: 'done', how, ...(seal ? { seal } : {}) }, `${number} is delivered.`)}>{words}{seal && `. Its seal is ${seal}`}</button>
  ));
  const moved = (words: string) => { setSheet(null); toast.info(words); onStale(); };
  return (
    <div ref={root} data-testid="delivery-steps">
      {delivery.has_address && <Address key={order.id} businessId={businessId} order={order} seen={seen} />}
      <div className="mt-3 flex flex-wrap gap-2">
        {children}
        {delivery.needs_seal && <button type="button" disabled={busy} data-testid="delivery-seal" className={packed ? main : second} onClick={() => open('seal')}>{delivery.seal ? 'Seal it again' : 'Photo and seal'}</button>}
        {leaves && <button type="button" disabled={busy} data-testid="delivery-leave" className={packed ? main : second} onClick={() => void step({ step: 'leave' }, `${customer} knows ${number} is on its way.`)}>{busy ? 'One moment…' : delivery.state === 'back' ? 'I’m bringing it again' : 'I’m on my way with it'}</button>}
        {may('delivery_done') && <button type="button" disabled={busy} data-testid="delivery-done" className={main} onClick={() => open('done')}>Delivered</button>}
        {may('delivery_back') && <button type="button" disabled={busy} data-testid="delivery-back" className={second} onClick={() => (delivery.is_called_off ? void step({ step: 'back', why: 'other' }, `${number} is back at the shop.`) : open('back'))}>{delivery.is_called_off ? 'It’s back at the shop' : 'Couldn’t deliver'}</button>}
      </div>
      {delivery.needs_seal && <p className="mt-2 text-sm text-app-text-secondary">{delivery.seal && !delivery.seal.stands ? 'Something was left out since it was sealed. Take a new photo and seal it again.' : 'It can’t leave without a photo of what’s in it and the number of its seal.'}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {leaves && delivery.seal && <button type="button" disabled={busy} data-testid="delivery-seal-again" className={quiet} onClick={() => open('seal')}>Seal it again</button>}
        {leaves && <button type="button" disabled={busy} data-testid="delivery-who" className={quiet} onClick={() => open('who')}>Somebody else left with it</button>}
        {may('delivery_hand_on') && <button type="button" disabled={busy} data-testid="delivery-hand-on" className={quiet} onClick={() => open('who')}>Somebody else has it now</button>}
        {may('delivery_collected') && <button type="button" disabled={busy} data-testid="delivery-collected" className={quiet} onClick={() => void collected()}>{customer} came for it</button>}
        {may('delivery_leave_out') && order.items.some((line) => leftOf(order, line.id) > 0) && <button type="button" disabled={busy} data-testid="delivery-missing" className={quiet} onClick={() => open('missing')}>Something is missing</button>}
      </div>

      {sheet?.ask === 'who' && <WhoSheet businessId={businessId} order={order} out={sheet.out} busy={busy} onClose={() => setSheet(null)}
        onPick={(by, name) => void step({ step: sheet.out ? 'hand_on' : 'leave', by }, sheet.out ? `${name} has ${number} now.` : `${name} brings ${number}. ${customer} knows it is on its way.`)} />}
      {sheet?.ask === 'done' && (
        <BottomSheet open overTable onClose={() => { if (!busy) setSheet(null); }} title={`How was ${number} delivered?`} subhead={`${toCheck === null ? '' : `Look at seal ${toCheck} first. `}${customer} is told. If you left it at the door, add a photo of it there.`}>
          <div className="grid gap-2 pb-2 sm:grid-cols-2">
            {delivered('I handed it to somebody', 'handed', 'done-handed', main)}
            {/* Sent on this trip, and only the step after it was lost. */}
            {delivery.proof && delivered(`I left it at the door, use the photo from ${clockTime(delivery.proof.taken_at ?? delivery.proof.at, new Date(), order.pickup_timezone)}`, 'at_door', 'done-door-photo', second)}
            {/* A server that doesn't know photos of a door yet asks for none. */}
            <button type="button" disabled={busy} data-testid="done-door" className={second} onClick={() => (delivery.proof === undefined ? void step({ step: 'done', how: 'at_door' }, `${number} is delivered.`) : setSheet({ ...sheet, ask: 'door' }))}>{delivery.proof ? 'Add another photo at the door' : 'I left it at the door'}</button>
          </div>
        </BottomSheet>
      )}
      {sheet?.ask === 'back' && (
        <BottomSheet open overTable onClose={() => { if (!busy) setSheet(null); }} title={`Why couldn’t ${number} be delivered?`} subhead={`${customer} is told. Bring it back to the shop: then you can bring it again or cancel it.`}>
          <div className="grid gap-2 pb-2 sm:grid-cols-2">
            {WHY.map((why) => <button key={why.key} type="button" disabled={busy} data-testid={`back-${why.key}`} className={second} onClick={() => void step({ step: 'back', why: why.key }, `${customer} knows ${number} couldn’t be delivered.`)}>{why.label}</button>)}
          </div>
          <button type="button" disabled={busy} data-testid="delivery-slip" className={`${quiet} mb-2`} onClick={() => void step({ step: 'back', why: 'not_left' }, `${number} is back to packed. ${customer} hears that it hasn’t left yet.`)}>It never left the shop. That was a slip.</button>
        </BottomSheet>
      )}
      {sheet?.ask === 'door' && <DoorSheet businessId={businessId} order={order} rev={sheet.rev} onClose={() => setSheet(null)} onRefused={moved}
        onSent={(seal) => step({ step: 'done', how: 'at_door', ...(seal ? { seal } : {}) }, `${number} is delivered.`)} />}
      {sheet?.ask === 'seal' && <SealSheet businessId={businessId} order={order} rev={sheet.rev} onLook={onStale} onClose={() => setSheet(null)} onRefused={moved}
        onDone={(next) => { setSheet(null); onChanged({ order: next }); toast.success(`${number} is sealed with ${next.delivery?.seal?.number}.`); }} />}
      {sheet?.ask === 'missing' && <LeaveOutSheet businessId={businessId} order={order} onClose={() => setSheet(null)} onStale={onStale}
        onDone={(next, words) => { setSheet(null); onChanged({ order: next }); toast.success(words); }} />}
    </div>
  );
}

/** How many of a line are still to be brought or shipped: all of them in an order that is picked up. */
export const leftOf = (order: QueueOrder, lineId: string): number => (order.items.find((line) => line.id === lineId)?.quantity ?? 0)
  - ((order.delivery ?? order.shipping)?.left_out ?? []).flatMap((entry) => entry.items).filter((item) => item.line_id === lineId).reduce((sum, item) => sum + item.quantity, 0);

/** Where it goes: asked for on a tap, and shown on this ticket until it is hidden or the order moves on without this person. */
export function Address({ businessId, order, seen }: { businessId: string; order: QueueOrder; seen: OpenAddresses }) {
  const rev = (order.delivery ?? order.shipping)?.rev ?? 0;
  const [, redraw] = useState(0);
  const keep = (address: OrderAddress | null) => {
    if (address) seen.set(order.id, { address, rev }); else seen.delete(order.id);
    redraw((count) => count + 1);
  };
  // Read at another step, it may be the one from before the customer changed it.
  const opened = seen.get(order.id);
  const address = opened?.rev === rev ? opened.address : null;
  const [state, setState] = useState<'idle' | 'busy' | string>('idle');
  const heading = useRef<HTMLParagraphElement>(null);
  const tapped = useRef(false);
  // Once, for the tap that asked for it: not when it is drawn again after a step.
  useEffect(() => {
    if (!address || !tapped.current) return;
    tapped.current = false;
    heading.current?.focus({ preventScroll: true });
  }, [address]);
  const show = async () => {
    tapped.current = true;
    setState('busy');
    try {
      const answer = await storefrontOrders.showOrderAddress(businessId, order.id);
      keep(answer.address);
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
      await navigator.clipboard.writeText(order.shipping ? lines.join('\n') : lines.slice(1).join(', '));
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
        <button type="button" onClick={() => keep(null)} className={quiet}>Hide</button>
      </div>
      <p className="mt-1 text-xs text-app-text-secondary">{order.shipping ? 'Only for shipping this order. It closes for you once it’s shipped.' : 'Only for bringing this order.'} Pantopus notes who looked.</p>
    </div>
  );
}

/** Who on the team brings it, or has it now. */
function WhoSheet({ businessId, order, out, busy, onPick, onClose }: { businessId: string; order: QueueOrder; out: boolean; busy: boolean; onPick: (id: string, name: string) => void; onClose: () => void }) {
  const team = useQuery({ queryKey: ['business-orders', businessId, 'delivery-people'], queryFn: () => storefrontOrders.listDeliveryPeople(businessId), staleTime: 0, retry: false });
  const people = (team.data?.people ?? []).filter((person) => (out ? person.id !== order.delivery?.by?.id : !person.is_you));
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={out ? `Who has ${order.order_number} now?` : `Who left with ${order.order_number}?`}
      subhead={out ? 'They’re told, and can open the address.' : `${order.customer.first_name || 'Your customer'} is told now that it’s on its way. Whoever you choose is told too, and can open the address.`}>
      {team.isPending ? <p className="py-4 text-sm text-app-text-secondary">Loading your team…</p>
        : team.isError ? <div className="py-2"><p role="alert" className="text-sm text-red-600">{orderProblem(team.error).text}</p><button type="button" className={quiet} onClick={() => void team.refetch()}>Try again</button></div>
          : people.length === 0 ? <p className="py-4 text-sm text-app-text">Nobody else on your team handles orders. You can change that in Team.</p>
            : <ul className="space-y-2 pb-2">{people.map((person) => <li key={person.id}><button type="button" disabled={busy} data-testid={`person-${person.id}`} className={`${second} w-full justify-start`} onClick={() => onPick(person.id, person.first_name)}>{person.first_name}{person.is_you && ' (you)'}</button></li>)}</ul>}
    </BottomSheet>
  );
}

/** The photos of one the shop brings: what was packed with its seal, and once it is delivered the door. */
function Photos({ businessId, order }: { businessId: string; order: QueueOrder }) {
  const { proof, seal } = order.delivery!;
  const zone = order.pickup_timezone;
  const door = proof && order.status === 'completed' ? <DoorPhotoRow proof={proof} zone={zone} testId="ticket-door-photo" load={() => storefrontOrders.getDeliveryPhoto(businessId, order.id)} /> : null;
  if (!seal && !door) return null;
  return (
    <div className="mt-2">
      {seal && <SealRow seal={seal} stands={seal.stands} zone={zone} testId="ticket-seal" door={door} waits={Boolean(order.refund_ask?.actions.length)} load={() => storefrontOrders.getDeliverySeal(businessId, order.id)} />}
      {door}
    </div>
  );
}

export default Object.assign(DeliverySteps, { About, Photos });
