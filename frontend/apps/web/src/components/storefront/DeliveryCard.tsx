'use client';

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { House, PackageMinus } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder, OrderAddress } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { asMyself } from './asMyself';
import { DoorPhotoRow, SealRow } from './DeliveryPhotos';
import { orderProblem } from './storeWords';
import { ORDERS_KEY } from './useOrders';

type Key = keyof OrderAddress;
const FIELDS: { key: Key; label: string; max: number; complete: string; optional?: boolean; half?: boolean }[] = [
  { key: 'recipient', label: 'Who is it for', max: 80, complete: 'name' },
  { key: 'street', label: 'Street address', max: 120, complete: 'address-line1' },
  { key: 'unit', label: 'Apartment', max: 40, complete: 'address-line2', optional: true },
  { key: 'city', label: 'City', max: 80, complete: 'address-level2', half: true },
  { key: 'phone', label: 'Phone', max: 20, complete: 'tel', optional: true, half: true },
];

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

/**
 * Where an order goes that the shop brings or ships, for whoever ordered it: read by itself, only here, and gone from this page's memory with it. While it
 * isn't on its way it can be put right here, in the same ZIP code. Below it, what the shop left out.
 */
export default function DeliveryCard({ order, guest, onChanging, onMissing }: { order: BuyerOrder; guest: { token: string; proof?: string } | null; /** While somebody types here, the page leaves this card where it is. */ onChanging: (open: boolean) => void; /** "What was missing?", while that can be said item by item. */ onMissing?: () => void }) {
  const queryClient = useQueryClient();
  const [changing, setOpen] = useState(false);
  const setChanging = (open: boolean) => { setOpen(open); onChanging(open); };
  const ships = Boolean(order.shipping);
  const delivery = (order.delivery ?? order.shipping)!;
  // Only one the shop brings itself has these.
  const { how, proof, seal } = order.delivery ?? { how: null, proof: null, seal: null };
  // Called for at the shop after all: where it was to go says nothing any more.
  const over = ['declined', 'expired', 'cancelled'].includes(order.status) || how === 'collected';
  const key = [...ORDERS_KEY, 'address', order.id];
  const read = useQuery({
    queryKey: key,
    queryFn: () => asMyself(() => storefrontOrders.getOrderAddress(order.id, guest?.token, guest?.proof)),
    enabled: !over,
    retry: false,
    gcTime: 0,
    staleTime: 60_000,
  });
  const address = read.data?.address ?? null;
  const removed = read.data?.removed_at;
  if (over && !delivery.left_out.length) return null;
  const title = address ? [address.street, address.unit].filter(Boolean).join(', ') : removed ? 'The address was removed' : read.isError ? 'We couldn’t show the address' : 'Your address';
  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="delivery-card">
      {!over && (
        <div className="flex items-start gap-3">
          <House className="mt-0.5 h-5 w-5 shrink-0 text-app-business" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-xs font-semibold text-app-text-secondary">{order.status === 'completed' ? 'Delivered to' : ships ? 'Ships to' : 'Goes to'}</h2>
            <p className="break-words font-semibold text-app-text" data-testid="delivery-address" aria-busy={read.isPending}>{title}</p>
            {address && <p className="break-words text-sm text-app-text">{address.city}, {address.state} {address.zip}</p>}
            {address?.way_in && <p className="mt-2 break-words text-sm text-app-text"><span className="font-semibold">Delivery note:</span> {address.way_in}</p>}
            <p className="mt-1 text-sm text-app-text-secondary">
              {removed ? `On ${day(removed)}, as it is for every order.` : read.isError ? orderProblem(read.error).text
                : order.status === 'completed' ? 'The shop doesn’t see it any more. It’s erased 30 days after delivery, or later while a refund is open.' : ships && delivery.state === 'out' ? 'The shop doesn’t see it while it’s on its way.' : 'Only staff filling this order see it.'}
            </p>
            {read.isError && <button type="button" onClick={() => void read.refetch()} className="min-h-11 text-sm font-semibold text-violet-700 hover:underline">Try again</button>}
            {address && delivery.can_change_address && (
              <button type="button" onClick={() => setChanging(true)} data-testid="change-address" className="min-h-11 text-left text-sm font-semibold text-violet-700 hover:underline">Change the address or note</button>
            )}
          </div>
        </div>
      )}
      {!over && order.status === 'completed' && (proof || seal) && (
        <div className="mt-4 border-t border-app-border-subtle pt-2">
          {proof && <DoorPhotoRow proof={proof} testId="delivery-door-photo" load={() => asMyself(() => storefrontOrders.getOwnDeliveryPhoto(order.id, guest?.token, guest?.proof))} />}
          {seal && <SealRow seal={seal} testId="delivery-seal-row" load={() => asMyself(() => storefrontOrders.getOwnDeliverySeal(order.id, guest?.token, guest?.proof))} />}
          {onMissing && <button type="button" onClick={onMissing} data-testid="report-missing" className="min-h-11 text-left text-sm font-semibold text-violet-700 hover:underline">Report something missing</button>}
        </div>
      )}
      {delivery.left_out.length > 0 && (
        <div className={over ? '' : 'mt-4 border-t border-app-border-subtle pt-4'} data-testid="left-out">
          <div className="flex items-start gap-3">
            <PackageMinus className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-app-text">Not in this order</h2>
              <ul className="mt-1 space-y-1 text-sm text-app-text">
                {delivery.left_out.map((entry, index) => (
                  <li key={index}>{entry.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}{entry.text && <span className="block text-app-text-secondary">{entry.text}</span>}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
      {changing && address && (
        <AddressSheet order={order} address={address} onClose={() => setChanging(false)}
          send={(next) => asMyself(() => storefrontOrders.changeOrderAddress(order.id, next, guest?.token, guest?.proof))}
          onDone={(next) => { queryClient.setQueryData(key, (was: typeof next | undefined) => (was ? next : undefined)); setChanging(false); toast.success('Your new address is saved.'); void queryClient.invalidateQueries({ queryKey: ORDERS_KEY }); }}
          onStale={() => void queryClient.invalidateQueries({ queryKey: ORDERS_KEY })} />
      )}
    </section>
  );
}

function AddressSheet({ order, address, send, onDone, onClose, onStale }: {
  order: BuyerOrder;
  address: OrderAddress;
  send: (next: OrderAddress) => ReturnType<typeof storefrontOrders.changeOrderAddress>;
  onDone: (next: Awaited<ReturnType<typeof storefrontOrders.changeOrderAddress>>) => void;
  onClose: () => void;
  onStale: () => void;
}) {
  const id = useId();
  const [form, setForm] = useState<OrderAddress>(address);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      onDone(await send(form));
    } catch (error) {
      const said = orderProblem(error);
      setProblem({ text: said.text, field: (error as { data?: { field?: string } } | null)?.data?.field });
      if (said.status === 409) onStale();
      setBusy(false);
    }
  };
  const box = 'w-full rounded-xl border bg-app-surface px-3 text-base text-app-text focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30 sm:text-sm';
  const edge = (key: string) => (problem?.field === key ? 'border-red-600' : 'border-app-border-strong');
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title="Change the address" subhead={`${order.business.name} ${order.shipping ? 'ships' : 'brings'} order ${order.order_number} here. The price stays the same.`}
      footer={(
        <div className="flex gap-3">
          <button type="button" disabled={busy} onClick={onClose} className="h-11 flex-1 rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Keep it</button>
          <button type="submit" form={`${id}-form`} disabled={busy} data-testid="address-save" className="h-11 flex-1 rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      )}>
      <form id={`${id}-form`} noValidate onSubmit={(event) => { event.preventDefault(); if (!busy) void save(); }} className="grid grid-cols-2 gap-x-3 gap-y-3">
        {FIELDS.map(({ key, label, max, complete, optional, half }) => (
          <div key={key} className={half ? 'col-span-2 sm:col-span-1' : 'col-span-2'}>
            <label htmlFor={`${id}-${key}`} className="mb-1 block text-sm font-semibold text-app-text">{label}{optional && <span className="font-normal text-app-text-secondary"> (optional)</span>}</label>
            <input id={`${id}-${key}`} value={form[key] ?? ''} maxLength={max} autoComplete={complete} inputMode={key === 'phone' ? 'tel' : undefined} readOnly={busy}
              aria-invalid={problem?.field === key || undefined} aria-describedby={problem ? `${id}-problem` : undefined} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setProblem(null); }} className={`h-11 ${box} ${edge(key)}`} />
          </div>
        ))}
        <div className="col-span-2">
          <label htmlFor={`${id}-way_in`} className="mb-1 block text-sm font-semibold text-app-text">Delivery note<span className="font-normal text-app-text-secondary"> (optional)</span></label>
          <textarea id={`${id}-way_in`} rows={2} maxLength={300} value={form.way_in ?? ''} readOnly={busy} placeholder="How to get in, or where to leave it" onChange={(event) => { setForm({ ...form, way_in: event.target.value }); setProblem(null); }} className={`py-2 ${box} border-app-border-strong`} />
        </div>
        <p className="col-span-2 text-sm text-app-text-secondary">Another street can change the tax and the way there. Then it needs a new order: ask {order.business.name} to cancel this one, and all your money goes back.</p>
        {problem && <p id={`${id}-problem`} role="alert" className="col-span-2 text-sm text-red-600">{problem.text}</p>}
      </form>
    </BottomSheet>
  );
}
