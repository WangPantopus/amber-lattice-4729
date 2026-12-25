'use client';

// Paying for a spot in a business's plan without an account (Phase A), where the server says it takes guests: an email,
// a name (the business sees who is coming) and the party, the server's own lines, then the same payment form as everyone
// else. The spot is held for 10 minutes while they pay. Paid, this tab keeps the spot: its time and place, the receipt,
// saving it to an account, and leaving it by the plan's own rule. A guest has no place in the plan's chat.

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { guestCheckout } from '@pantopus/api';
import GuestDetails, { guestEmailOk, type GuestPerson } from '@/components/money/GuestDetails';
import GuestReceiptActions from '@/components/money/GuestReceiptActions';
import PayWithStripe from '@/components/money/PayWithStripe';
import { apiError, formatCents, requestId } from '@/components/money/money';
import { fieldClass } from '@/components/plans/PlansWorkspace';
import { confirmStore } from '@/components/ui/confirm-store';
import { dropPurchase, keepPurchase, keptPurchase, type GuestPurchase } from '@/lib/guestPurchase';
import RefundNote from '@/components/money/RefundNote';

const BUTTON =
  'flex h-12 w-full items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white transition hover:bg-primary-700 disabled:opacity-60';
// What was being paid for is gone (it filled, it stopped taking people, or the spot isn't theirs any more): the server
// says whether the card was charged.
const OVER = ['full', 'ended', 'gone'] as const;

type Started = Awaited<ReturnType<typeof guestCheckout.paySpots>>;

/** Where this tab keeps a guest's purchase for a plan (lib/guestPurchase). */
export const guestSpotScope = (planId: string) => `plan:${planId}`;

export default function GuestSpot({ planId, priceText, refundText, kidsWelcome, signInHref, place }: {
  planId: string;
  priceText: string;
  refundText: string | null;
  kidsWelcome: boolean;
  signInHref: string;
  place: string;
}) {
  const scope = guestSpotScope(planId);
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<GuestPerson>({ email: '', name: '' });
  const [party, setParty] = useState(1);
  const [kids, setKids] = useState(0);
  const [started, setStarted] = useState<Started | null>(null);
  const [spot, setSpot] = useState<guestCheckout.GuestPlanSpot | null>(null);
  const [claimToken, setClaimToken] = useState<string | undefined>();
  const [receiptToken, setReceiptToken] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsAccount, setNeedsAccount] = useState(false);
  const wanted = { party_size: party, ...(kids > 0 ? { kids_count: kids } : {}) };
  const quote = useQuery({
    queryKey: ['plans', 'guest-quote', planId, party, kids],
    queryFn: () => guestCheckout.quoteSpots(planId, wanted),
    enabled: open && !started && !spot,
    retry: false,
  });

  const confirm = async (token: string) => {
    const result = await guestCheckout.confirmSpots(planId, token);
    setReceiptToken(token);
    setClaimToken(result.claim_token);
    setSpot(result.spot);
    setStarted(null);
    return result;
  };

  // The spot this tab paid for: a refresh, or the bank's own page coming back. Nothing is charged by asking.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const kept = keptPurchase(scope);
    if (!kept) return;
    setPerson({ email: kept.email, name: kept.name });
    if (!kept.receiptToken) return;
    const back = new URLSearchParams(window.location.search).has('payment_intent');
    void confirm(kept.receiptToken)
      .catch((error) => {
        const problem = apiError(error);
        // Not paid: the form is there, filled in. Over: that checkout is finished with, and its words are said.
        if (problem.code && (OVER as readonly string[]).includes(problem.code)) dropPurchase(scope);
        if (back || problem.code !== 'payment_not_complete') setMessage(problem.message);
        setOpen(true);
      })
      .finally(() => { if (back) window.history.replaceState(window.history.state, '', window.location.pathname); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const ready = guestEmailOk(person.email) && person.name.trim() !== '' && Boolean(quote.data);
  const pay = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setMessage('');
    const email = person.email.trim();
    const name = person.name.trim();
    // One checkout for this plan in this tab: a retry, another party size or a corrected email changes the spot it holds,
    // and never holds a second one beside it.
    const purchase: GuestPurchase = { ...(keptPurchase(scope) ?? { requestId: requestId(), what: '' }), email, name };
    keepPurchase(scope, purchase);
    try {
      const answer = await guestCheckout.paySpots(planId, { ...wanted, guest_email: email, guest_name: name, client_request_id: purchase.requestId });
      keepPurchase(scope, { ...purchase, receiptToken: answer.guest_receipt_token });
      setReceiptToken(answer.guest_receipt_token);
      setStarted(answer);
    } catch (error) {
      const problem = apiError(error);
      if (problem.code === 'GUEST_CHECKOUT_OFF' || problem.code === 'sign_in_needed') setNeedsAccount(true);
      // Paid for already (in another press, or before a refresh): its spot is shown.
      if (problem.code === 'already_in' && purchase.receiptToken && await confirm(purchase.receiptToken).then(() => true, () => false)) return;
      // That checkout is finished with: the next press starts a new one. Full for this party size isn't: it may still hold
      // the spots of a smaller one.
      if (problem.code && ['ended', 'already_in', 'start_again'].includes(problem.code)) dropPurchase(scope);
      setMessage(problem.message);
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    if (!receiptToken || !spot?.leave_text) return;
    const sure = await confirmStore.open({ title: 'Leave this plan?', description: spot.leave_text, confirmLabel: 'Leave', variant: 'destructive' });
    if (!sure) return;
    setBusy(true);
    setMessage('');
    try {
      setSpot((await guestCheckout.leaveSpots(planId, receiptToken)).spot);
      // Joining again is a checkout of its own.
      dropPurchase(scope);
    } catch (error) {
      setMessage(apiError(error).message);
    } finally {
      setBusy(false);
    }
  };

  if (spot && receiptToken) {
    return (
      <div>
        <section aria-label={spot.status === 'in' ? "You're in" : 'You left'} data-testid="guest-spot"
          className="flex flex-col gap-3 rounded-[20px] border border-app-border bg-app-surface p-4">
          <p className={`text-lg font-semibold ${spot.status === 'in' ? 'text-emerald-700 dark:text-emerald-400' : 'text-app-text'}`}>{spot.text}</p>
          {spot.status === 'in' && <p className="text-sm leading-5 text-app-text-strong">{spot.place ? [spot.place.name, spot.place.address].filter(Boolean).join(', ') : place}</p>}
          {spot.paid_text && <p className="text-sm font-semibold leading-5 text-app-text">{spot.paid_text}</p>}
          {spot.refunded_cents > 0 && <p className="text-sm leading-5 text-app-text">Refunded {formatCents(spot.refunded_cents)}</p>}
          <RefundNote note={spot.refund_note} className="text-sm leading-5" />
          {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
          {spot.status === 'in' && spot.leave_text && (
            <button type="button" disabled={busy} onClick={() => void leave()} className="self-start text-sm font-semibold text-app-text-secondary underline disabled:opacity-60">
              {busy ? 'Leaving…' : 'Leave this plan'}
            </button>
          )}
        </section>
        <GuestReceiptActions receiptToken={receiptToken} claimToken={claimToken} email={person.email}
          saveText="Join the plan's chat, keep the receipt, and review the business afterwards." />
      </div>
    );
  }

  if (needsAccount) {
    return (
      <div className="space-y-2">
        {message && <p role="alert" className="text-sm text-app-text">{message}</p>}
        <a href={signInHref} className={BUTTON}>Sign in to join</a>
      </div>
    );
  }

  if (!open) return <button type="button" className={BUTTON} onClick={() => setOpen(true)} data-testid="guest-join">Join for {priceText}</button>;

  return (
    <section aria-label="Paying for a spot" className="flex flex-col gap-3 rounded-[20px] border border-app-border bg-app-surface p-4">
      {started ? (
        <>
          <p className="text-xs leading-4 text-app-text-secondary">
            Your spot is held until {new Date(started.hold_expires_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.
          </p>
          {refundText && <p className="text-sm leading-5 text-app-text-secondary">{refundText}</p>}
          <PayWithStripe
            sheet={{ client_secret: started.payment.client_secret, publishable_key: started.payment.publishable_key ?? null,
              quote: { total_text: String(started.payment.amount_text ?? quote.data?.total_text ?? '') } }}
            returnUrl={`${window.location.origin}${window.location.pathname}`}
            purchaseScope={scope}
            confirm={() => confirm(started.guest_receipt_token)}
            onPaid={() => setStarted(null)}
            onCancel={() => setStarted(null)}
            overCodes={OVER}
            onOver={() => dropPurchase(scope)}
          />
        </>
      ) : (
        <>
          <label className="block text-sm">
            Party size, including you
            <select className={fieldClass} value={party} disabled={busy} onChange={(e) => setParty(Number(e.target.value))}>
              {[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
          {kidsWelcome && (
            <label className="block text-sm">
              Kids
              <input type="number" className={fieldClass} min={0} max={8} value={kids} disabled={busy}
                onChange={(e) => setKids(Math.min(8, Math.max(0, Math.trunc(Number(e.target.value)) || 0)))} />
            </label>
          )}
          {quote.data && <p className="text-sm text-app-text">{quote.data.spots_text} · {quote.data.each_text}</p>}
          {quote.isError && <p role="alert" className="text-sm text-red-600">{apiError(quote.error).message}</p>}
          <GuestDetails value={person} onChange={setPerson} signInHref={signInHref} disabled={busy} nameRequired />
          {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
          <button type="button" className={BUTTON} disabled={busy || !ready} onClick={() => void pay()}>
            {busy ? 'Holding your spot…' : `Pay ${quote.data?.total_text || priceText}`}
          </button>
          {refundText && <p className="text-center text-xs leading-4 text-app-text-secondary">{refundText}</p>}
        </>
      )}
    </section>
  );
}
