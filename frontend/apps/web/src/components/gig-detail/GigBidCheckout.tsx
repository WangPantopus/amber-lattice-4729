'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import BookingSummary from '@/components/deals/BookingSummary';
import StripeProvider from '@/components/payments/StripeProvider';
import GigPaymentSetup from '@/components/payments/GigPaymentSetup';

type Bid = { id: string; user_id?: string; bid_amount: number; status: string; counter_status?: string; counter_amount?: number; pending_payment_expires_at?: string | null };

type Expected = { amount_cents: number; updated_at: string };
/** `seen`: the bid as Compare bids showed it. When it has moved since, nothing begins. */
export const gigBidCheckoutUrl = (gigId: string, bidId: string, seen?: Expected): string =>
  `/app/gigs/${encodeURIComponent(gigId)}?action=payment_setup&bid=${encodeURIComponent(bidId)}${seen ? `&seen=${seen.amount_cents}-${Date.parse(seen.updated_at)}` : ''}#payment-checkout`;
const expectedOf = (seen: string | null): Expected | undefined => {
  const parts = /^(\d{1,10})-(\d{1,16})$/.exec(seen ?? '');
  return parts ? { amount_cents: Number(parts[1]), updated_at: new Date(Number(parts[2])).toISOString() } : undefined;
};

/** The backend retains checkout identity. URLs carry only the selected bid;
 * payment secrets are fetched after current owner authorization and kept in memory. */
type Props = {
  gigId: string;
  actorId: string;
  onAccepted?: () => void;
};

export default function GigBidCheckout(props: Props) {
  const search = useSearchParams();
  const requestedBid = search.get('bid');
  useEffect(() => {
    // The provider appends its secret to redirect URLs. Recover by bid identity
    // through our API, then remove those parameters from history and share URLs.
    const url = new URL(window.location.href);
    const providerKeys = ['payment_intent', 'payment_intent_client_secret', 'setup_intent', 'setup_intent_client_secret', 'redirect_status'];
    if (providerKeys.some((key) => url.searchParams.has(key))) {
      providerKeys.forEach((key) => url.searchParams.delete(key));
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, [search]);
  const seen = search.get('seen');
  return <Checkout key={`${props.actorId}:${props.gigId}:${requestedBid ?? ''}:${seen ?? ''}`} {...props} requestedBid={requestedBid} seen={seen} />;
}

function Checkout({ gigId, actorId, onAccepted, requestedBid, seen }: Props & { requestedBid: string | null; seen: string | null }) {
  /** It isn't the bid they looked at any more: they compare again before anything is paid. */
  const [moved, setMoved] = useState(false);
  const [bid, setBid] = useState<Bid | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [needsFinalize, setNeedsFinalize] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const flight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    // Retire the old unscoped secret cache without reading or reusing it.
    try { window.sessionStorage.removeItem(`gig_payment_setup_${gigId}`); } catch { /* Storage may be disabled. */ }
    void api.gigs.getGigBids(gigId).then(({ bids }) => {
      if (!active) return;
      const rows = bids as unknown as Bid[];
      const pending = rows.filter((row) => row.status === 'pending_payment');
      const chosen = requestedBid ? rows.find((row) => row.id === requestedBid) : pending.length === 1 ? pending[0] : null;
      if (requestedBid && !chosen) { setError('This bid is no longer available. Refresh the offers.'); if (seen) setMoved(true); }
      else if (!requestedBid && pending.length > 1) setError('Payment progress needs review before another bid can be accepted.');
      else if (chosen?.status === 'accepted') setCompleted(true);
      else if (chosen && ['pending', 'countered', 'pending_payment'].includes(chosen.status)) setBid(chosen);
      // Pantopus asks the poster's bank for it by itself: there is no payment of theirs to go on with.
      else if (chosen?.status === 'checking') setError('Pantopus is booking this one right now. Look again in a moment.');
      else if (chosen) { setError(seen && chosen.status === 'expired' ? 'This one expired before it was booked.' : 'This bid cannot be accepted. Refresh the offers.'); if (seen) setMoved(true); }
      setLoaded(true);
    }).catch(() => {
      if (active) { setError('Could not load payment progress. Refresh to retry.'); setLoaded(true); }
    });
    return () => { active = false; };
  }, [gigId, actorId, requestedBid, seen]);

  const finish = async (bidId: string) => {
    if (!mounted.current) return;
    const result = await api.gigs.finalizeAccept(gigId, bidId);
    if (result.bid?.id !== bidId || result.bid.status !== 'accepted') {
      throw new Error('Payment confirmation is incomplete. Continue to retry the same bid.');
    }
    if (!mounted.current) return;
    setCompleted(true);
    setNeedsFinalize(false);
    setSecret(null);
    onAccepted?.();
  };

  /** They can't be booked any more: nothing is held, nobody is booked, and the other offers wait. In the server's words. */
  const helperGone = (failure: unknown) => {
    if ((failure as { code?: string } | null)?.code !== 'BIDDER_NOT_ELIGIBLE') return false;
    setBid(null);
    setSecret(null);
    setNeedsFinalize(false);
    setMoved(true);
    setError(failure instanceof Error ? failure.message : 'This helper isn’t available any more. Choose someone else.');
    onAccepted?.();
    return true;
  };

  const continueCheckout = async () => {
    if (!mounted.current || !bid || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (needsFinalize) {
        await finish(bid.id);
        return;
      }
      const expected = requestedBid === bid.id ? expectedOf(seen) : undefined;
      const result = await (expected ? api.gigs.acceptBid(gigId, bid.id, expected) : api.gigs.acceptBid(gigId, bid.id));
      if (!mounted.current) return;
      if (result.bid?.id !== bid.id) throw new Error('Could not confirm this selected bid. Refresh to check its progress.');
      if (result.authorizationReady === true) {
        setNeedsFinalize(true);
        await finish(bid.id);
        return;
      }
      if (result.bid?.id === bid.id && result.bid.status === 'accepted') {
        setCompleted(true);
        onAccepted?.();
        return;
      }
      const exactAmount = result.amountCents;
      const clientSecret = result.clientSecret ?? result.payment?.clientSecret;
      if (!Number.isSafeInteger(exactAmount) || (exactAmount ?? 0) < 50
        || result.currency?.toLowerCase() !== 'usd' || !clientSecret || result.isSetupIntent === true) {
        throw new Error('Could not confirm the agreed payment. Continue to retry the same bid.');
      }
      setBid({ ...bid, bid_amount: exactAmount! / 100, counter_status: undefined, status: 'pending_payment', pending_payment_expires_at: result.bid.pending_payment_expires_at });
      setAmountCents(exactAmount!);
      setSecret(clientSecret);
    } catch (failure) {
      if (mounted.current && !helperGone(failure)) {
        setError(failure instanceof Error ? failure.message : 'Payment progress is unconfirmed. Please retry.');
        setMoved(['BID_CHANGED', 'BID_OUTDATED', 'COUNTER_WAITING'].includes((failure as { code?: string } | null)?.code ?? ''));
      }
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const authorizationFinished = async () => {
    if (!mounted.current || !bid || flight.current) return;
    flight.current = true;
    setBusy(true);
    setSecret(null);
    setNeedsFinalize(true);
    try { await finish(bid.id); }
    catch (failure) {
      if (mounted.current && !helperGone(failure)) setError('Authorization may be complete. Continue to confirm this same bid.');
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const cancelCheckout = async () => {
    if (!mounted.current || !bid || flight.current) return;
    flight.current = true;
    setBusy(true);
    setSecret(null);
    setError(null);
    try {
      const result = await api.gigs.abortAccept(gigId, bid.id);
      if (result.bid?.id !== bid.id || result.bid.status !== 'pending') throw new Error('Cancellation is not confirmed.');
      if (!mounted.current) return;
      setBid(null);
      setNeedsFinalize(false);
      onAccepted?.();
    } catch {
      if (mounted.current) setError('Cancellation could not be confirmed. Retry canceling to check the same payment.');
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  // Opened from Compare bids: the page's top is not where they were sent, so the step comes into sight and takes the keyboard.
  const arrived = !!seen && loaded;
  useEffect(() => {
    if (!arrived) return;
    const step = document.getElementById('payment-checkout');
    step?.scrollIntoView({ block: 'center' });
    step?.focus({ preventScroll: true });
  }, [arrived]);

  if (!loaded || (!bid && !error && !completed)) return null;
  const selectedAmount = bid?.counter_status === 'accepted' ? bid.counter_amount : bid?.bid_amount;
  return (
    <section id="payment-checkout" tabIndex={seen ? -1 : undefined} aria-label="Bid payment" className="outline-none rounded-xl border border-app-border bg-app-surface p-5 space-y-3">
      <h3 className="font-semibold text-app-text">{completed ? 'Offer accepted' : 'Confirm this offer'}</h3>
      {seen && requestedBid ? <BookingSummary gigId={gigId} bidId={requestedBid} /> : null}
      {completed ? <p>Bid acceptance is confirmed. See the current gig status above.</p> : bid && (
        <>
          <p>{Number.isFinite(Number(selectedAmount)) && Number(selectedAmount) > 0
            ? `The offer is $${Number(selectedAmount).toFixed(2)}. It’s held on your card now, and charged when you confirm the work. If you don’t answer or report a problem within three days after it’s marked done, it counts as confirmed.`
            : 'Confirm the selected offer to assign this task.'}</p>
          {bid.status === 'pending_payment' && !needsFinalize && bid.pending_payment_expires_at && (
            <p className="text-sm text-app-text-secondary">
              Finish paying by {new Date(bid.pending_payment_expires_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. After that the payment is canceled and nothing is charged. You can still pick them again.
            </p>
          )}
          {moved ? <Link href={`/app/gigs/${encodeURIComponent(gigId)}/bids`} className="inline-block rounded-lg bg-emerald-600 px-4 py-2 text-white">Compare bids again</Link> : <button disabled={busy} onClick={() => void continueCheckout()} className="rounded-lg bg-emerald-600 px-4 py-2 text-white disabled:opacity-50">
            {busy ? 'Confirming…' : needsFinalize ? 'Confirm authorization' : bid.status === 'pending_payment' ? 'Resume payment' : 'Continue'}
          </button>}
          {(bid.status === 'pending_payment' || needsFinalize) && (
            <button disabled={busy} onClick={() => void cancelCheckout()} className="ml-3 rounded-lg border border-app-border px-4 py-2 disabled:opacity-50">
              Cancel payment setup
            </button>
          )}
        </>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {moved && !bid ? <Link href={`/app/gigs/${encodeURIComponent(gigId)}/bids`} className="inline-block rounded-lg bg-emerald-600 px-4 py-2 text-white">See the offers</Link> : null}
      {secret && amountCents !== null && bid && (
        <StripeProvider clientSecret={secret}>
          <GigPaymentSetup clientSecret={secret} isSetupIntent={false} gigId={gigId} bidId={bid.id}
            amount={amountCents} onSuccess={authorizationFinished} onClose={cancelCheckout}
            onError={() => setError('Payment authorization is unconfirmed. You can retry or cancel this setup.')} />
        </StripeProvider>
      )}
    </section>
  );
}
