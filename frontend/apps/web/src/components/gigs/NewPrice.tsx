'use client';

// "Bigger than described": before starting, the assigned helper asks once for a new price, and the poster agrees or keeps
// the first one. Words and rules: docs/product/gigs-set-prices/README.md.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { gigBidCheckoutUrl } from '@/components/gig-detail/GigBidCheckout';
import GigStopDialog from '@/components/gig-detail/GigStopDialog';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { errorText, money } from './priceWords';

interface Order {
  id: string;
  status: string;
  description: string;
  amount_change?: number | string | null;
  requested_by?: string | null;
  requester?: { displayName?: string; handle?: string } | null;
}

interface NewPriceProps {
  gigId: string;
  price: number;
  /** The task is assigned and not started yet. */
  assigned: boolean;
  isPoster: boolean;
  isWorker: boolean;
  /** Agreed between two people (`private_visit`): it keeps its price. */
  keepsPrice?: boolean;
  currentUserId?: string;
  onChanged: () => void;
  refreshKey?: number;
}

const sleep = (ms: number) => new Promise((done) => { setTimeout(done, ms); });

export default function NewPrice({ gigId, price, assigned, isPoster, isWorker, keepsPrice = false, currentUserId, onChanged, refreshKey }: NewPriceProps) {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [total, setTotal] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { change_orders: rows } = await api.gigs.getChangeOrders(gigId);
      setOrders((rows as unknown as Order[]).filter((order) => Number(order.amount_change) > 0));
    } catch { /* the rest of the page says when the task can't be read */ }
  }, [gigId]);
  const shown = assigned && (isPoster || isWorker);
  useEffect(() => { if (shown) void load(); }, [shown, load, refreshKey]);
  if (!shown || !orders) return null;

  const mine = orders.filter((order) => String(order.requested_by) === String(currentUserId));
  const ask = isWorker ? mine.find((order) => order.status === 'pending') : orders.find((order) => order.status === 'pending');
  const refused = isWorker && mine.some((order) => order.status === 'rejected');
  const asked = ask ? price + Number(ask.amount_change) : 0;

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await work(); } catch (failure) {
      setError(errorText(failure, 'That didn’t go through. Please try again.'));
    } finally {
      await load();
      setBusy(false);
    }
  };
  const send = () => run(async () => {
    await api.gigs.createChangeOrder(gigId, { type: 'price_increase', amount_change: Math.round((Number(total) - price) * 100) / 100, description: reason.trim() });
    setAsking(false);
    toast.success('They’ll see your new price.');
    onChanged();
  });
  const takeBack = (id: string) => run(async () => { await api.gigs.withdrawChangeOrder(gigId, id); onChanged(); });
  const keep = (id: string) => run(async () => { await api.gigs.rejectChangeOrder(gigId, id); toast.success(`You’re keeping it at ${money(price)}.`); onChanged(); });
  const agree = (order: Order) => run(async () => {
    const yes = await confirmStore.open({ title: `Agree to ${money(asked)}?`, confirmLabel: `Agree to ${money(asked)}`,
      description: `We’ll release the ${money(price)} and ask you to approve ${money(asked)}.` });
    if (!yes) return;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const reply = await api.gigs.approveChangeOrder(gigId, order.id);
      if (reply.next) { router.push(gigBidCheckoutUrl(gigId, reply.next.bid_id)); onChanged(); return; }
      if (reply.code !== 'HOLD_RELEASING') { onChanged(); return; }
      await sleep(2000);
    }
    throw new Error('The first amount is still being released. Try again in a minute.');
  });

  const button = 'flex-1 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
  const plain = 'flex-1 rounded-lg border border-app-border bg-app-surface px-4 py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50';
  const link = 'text-sm font-semibold text-primary-600 hover:underline disabled:opacity-50';
  const sum = Number(total);

  let body = null;
  if (ask && isPoster) {
    body = (
      <>
        <p className="font-semibold text-app-text">{ask.requester?.displayName || ask.requester?.handle || 'Your helper'} asks for {money(asked)}</p>
        <p className="text-sm text-app-text-strong">{ask.description}</p>
        {keepsPrice && <p className="text-sm text-app-text-secondary">Price changes aren’t available for this task. It keeps its agreed price.</p>}
        <div className="flex gap-2">
          <button type="button" disabled={busy} className={plain} onClick={() => void keep(ask.id)}>Keep {money(price)}</button>
          {!keepsPrice && <button type="button" disabled={busy} className={button} onClick={() => void agree(ask)}>{busy ? 'One moment…' : `Agree to ${money(asked)}`}</button>}
        </div>
      </>
    );
  } else if (ask) {
    body = (
      <>
        <p className="text-app-text">You asked for {money(asked)}. Waiting for an answer.</p>
        <button type="button" disabled={busy} className={link} onClick={() => void takeBack(ask.id)}>Take it back</button>
      </>
    );
  } else if (refused) {
    body = (
      <>
        <p className="text-app-text">They’re keeping it at {money(price)}. You can do it for that, or leave without a mark against you.</p>
        <button type="button" className={link} onClick={() => setLeaving(true)}>Leave this task</button>
      </>
    );
  } else if (isWorker && !keepsPrice && !mine.length && asking) {
    body = (
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <p className="font-semibold text-app-text">Bigger than described?</p>
        <label className="block text-sm font-medium text-app-text-strong">New total ($)
          <input type="number" inputMode="decimal" step="0.01" min={price} value={total} onChange={(event) => setTotal(event.target.value)}
            className="mt-1 block w-32 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-app-text" />
        </label>
        <label className="block text-sm font-medium text-app-text-strong">Why?
          <textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
            className="mt-1 block w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2 text-app-text" />
        </label>
        <p className="text-sm text-app-text-secondary">You can ask once, before you start.</p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} className={plain} onClick={() => setAsking(false)}>Cancel</button>
          <button type="submit" disabled={busy || !(sum > price) || reason.trim().length < 5} className={button}>{sum > price ? `Ask for ${money(sum)}` : 'Ask'}</button>
        </div>
      </form>
    );
  } else if (isWorker && !keepsPrice && !mine.length) {
    body = <button type="button" className={link} onClick={() => setAsking(true)}>Bigger than described?</button>;
  }
  if (!body && !leaving) return null;

  return (
    <section className="space-y-3 rounded-xl border border-app-border bg-app-surface p-5" aria-label="New price" data-testid="new-price">
      {body}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {leaving && currentUserId && (
        <GigStopDialog key={`${currentUserId}:${gigId}:bigger`} actorId={currentUserId} gigId={gigId} action="worker_release" isOwner={false}
          initialReason="bigger_than_described" onClose={() => setLeaving(false)} onCompleted={onChanged} />
      )}
    </section>
  );
}
