'use client';

// A helper's side of a task with a set price: say yes to it, or suggest a higher one once.
// Words and rules: docs/product/gigs-set-prices/README.md.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import ReservedForYou from '@/components/deals/ReservedForYou';
import { askingAdult } from '@/lib/askingAdult';
import { toast } from '@/components/ui/toast-store';
import { errorText, isPayoutError, money, pickBy } from './priceWords';

interface MyOffer {
  id: string;
  bid_amount: number | string;
  posted_price?: number | string | null;
  is_suggested_price?: boolean;
  status: string;
  expires_at?: string | null;
  /** While somebody pays: only then, and only where the server says so, it can still be taken back. */
  can_withdraw?: boolean;
}

interface SetPriceOfferProps {
  gigId: string;
  gigStatus: string;
  price: number;
  currentUserId?: string;
  /** Which version of the task the page shows. */
  readKey?: string;
  onChanged: () => void;
  onOpenChat: () => void;
  /** Increment to read the offer again (a socket event). */
  refreshKey?: number;
}

export default function SetPriceOffer({ gigId, gigStatus, price, currentUserId, readKey, onChanged, onOpenChat, refreshKey }: SetPriceOfferProps) {
  const [offer, setOffer] = useState<MyOffer | null>(null);
  const [reservation, setReservation] = useState<api.deals.ReservedForMe | null>(null);
  const [ended, setEnded] = useState<api.deals.EndedReservation | null>(null);
  const [booking, setBooking] = useState<api.deals.AutomaticBooking | null>(null);
  /** What they had read when they opened the form for another price. */
  const [readThen, setReadThen] = useState<string | undefined>();
  const [suggested, setSuggested] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPayout, setNeedsPayout] = useState(false);

  const load = useCallback(async () => {
    if (!currentUserId) return;
    try {
      const reply = await api.gigs.getMyBidForGig(gigId) as unknown as { bid: MyOffer | null; price_suggested?: boolean; reservation?: api.deals.ReservedForMe | null; ended_reservation?: api.deals.EndedReservation | null; automatic_booking?: api.deals.AutomaticBooking | null };
      setOffer(reply.bid);
      setReservation(reply.reservation ?? null);
      setEnded(reply.ended_reservation ?? null);
      setBooking(reply.automatic_booking ?? null);
      setSuggested(reply.price_suggested === true);
    } catch { /* the buttons still work; the server refuses a second offer */ }
  }, [gigId, currentUserId]);
  useEffect(() => { void load(); }, [load, gigStatus, refreshKey]);

  const run = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNeedsPayout(false);
    try {
      await work();
      setSuggesting(false);
      toast.success(done);
      onChanged();
    } catch (failure) {
      setNeedsPayout(isPayoutError(failure));
      setError(errorText(failure, 'That didn’t go through. Please try again.'));
    } finally {
      await load();
      setBusy(false);
    }
  };
  const read = (key: string | undefined) => (key ? { read_key: key } : {});
  const sayYes = () => run(() => askingAdult(() => api.gigs.placeBid({ gig_id: gigId, amount: price, at_posted_price: true, ...read(readKey) })), 'They’ll see your yes.');
  const suggest = () => run(() => askingAdult(() => api.gigs.placeBid({ gig_id: gigId, amount: Number(amount), message: reason.trim(), ...read(readThen) })), 'They’ll see your price.');
  const backToPrice = (id: string) => run(() => api.gigs.updateBid(gigId, id, { amount: price, message: null, ...read(readKey) }), `You said yes to ${money(price)}.`);
  const takeBack = (id: string) => run(() => api.gigs.withdrawBid(gigId, id), 'You took your offer back.');

  if (!currentUserId) return null;
  const waiting = offer && ['pending', 'countered', 'pending_payment'].includes(offer.status) ? offer : null;
  if (gigStatus !== 'open' && !offer) return null;

  const button = 'w-full rounded-lg bg-primary-600 py-3 font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
  const quiet = 'w-full rounded-lg py-2 text-sm font-semibold text-primary-600 hover:underline disabled:opacity-50';
  const sum = Number(amount);
  const canSend = sum > price && reason.trim().length >= 5;

  return (
    <section className="space-y-3 rounded-xl border border-app-border bg-app-surface p-6" aria-label="Your offer" data-testid="set-price-offer">
      {waiting ? (
        <>
          <p className="font-semibold text-app-text">
            {waiting.is_suggested_price ? `You suggested ${money(waiting.bid_amount)}.` : `You said yes to ${money(waiting.bid_amount)}.`}
          </p>
          {!reservation && ended ? <ReservedForYou ended={ended} /> : null}
          {reservation ? <ReservedForYou reservation={reservation} />
            : waiting.status === 'pending_payment' ? <p className="text-sm text-app-text-secondary">They’re booking you now.</p>
              : waiting.expires_at ? <p className="text-sm text-app-text-secondary">They have until {pickBy(waiting.expires_at)} to pick.</p> : null}
          {/* While somebody pays, only where the server says that it still goes. */}
          {gigStatus === 'open' && (waiting.status !== 'pending_payment' || waiting.can_withdraw) && (
            <>
              {waiting.status !== 'pending_payment' && waiting.is_suggested_price && !reservation && (
                <button type="button" disabled={busy} onClick={() => backToPrice(waiting.id)} className={button}>Do it for {money(price)} instead</button>
              )}
              <button type="button" disabled={busy} onClick={() => takeBack(waiting.id)} className={quiet}>Take it back</button>
            </>
          )}
        </>
      ) : offer?.status === 'accepted' ? (
        <>
          <p className="font-semibold text-app-text">{booking?.title ?? `You were picked, for ${money(offer.bid_amount)}.`}</p>
          <button type="button" onClick={onOpenChat} className={button}>Open chat</button>
        </>
      ) : gigStatus !== 'open' ? (
        <p className="text-sm text-app-text-secondary">Someone else was picked for this one.</p>
      ) : (
        <>
          {offer?.status === 'rejected' && offer.is_suggested_price && (
            <p className="text-sm text-app-text-secondary">They passed on {money(offer.bid_amount)}. You can still do it for {money(price)}.</p>
          )}
          <button type="button" disabled={busy} onClick={sayYes} className={button}>I’ll do it for {money(price)}</button>
          {!suggested && !suggesting && (
            <button type="button" disabled={busy} onClick={() => { setReadThen(readKey); setSuggesting(true); }} className={quiet}>Suggest a different price</button>
          )}
          {suggesting && (
            <form className="space-y-3 border-t border-app-border-subtle pt-3" onSubmit={(event) => { event.preventDefault(); if (canSend) void suggest(); }}>
              <label className="block text-sm font-medium text-app-text-strong">
                Your price ($)
                <input type="number" inputMode="decimal" step="0.01" min={price} value={amount} onChange={(event) => setAmount(event.target.value)}
                  className="mt-1 block w-32 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-app-text" />
              </label>
              {amount && !(sum > price) && <p className="text-sm text-app-text-secondary">Enter more than {money(price)}.</p>}
              <label className="block text-sm font-medium text-app-text-strong">
                Why?
                <textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
                  className="mt-1 block w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2 text-app-text" />
              </label>
              <p className="text-sm text-app-text-secondary">You can do this once. They’ll say yes or pass.</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => setSuggesting(false)} className={quiet}>Cancel</button>
                <button type="submit" disabled={busy || !canSend} className={button}>{sum > price ? `Suggest ${money(sum)}` : 'Suggest'}</button>
              </div>
            </form>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {needsPayout ? <>Add your bank account first. <Link href="/app/settings/payments" className="font-semibold underline">Open payments</Link></> : error}
        </p>
      )}
    </section>
  );
}
