'use client';

import { useEffect, useState } from 'react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { crewDays } from '@pantopus/api';
import StripeProvider from '@/components/payments/StripeProvider';
import { apiError } from '@/components/money/money';
import { Busy, Choice, Problem, primaryButton } from './parts';

type Result = { booking: crewDays.CrewDayVisit; approve?: crewDays.CrewDayApprove | null };

/** The bank wants the household itself to approve the hold or the payment: its own step, then what Stripe says of it. */
export async function approveWithBank(bookingId: string, approve: crewDays.CrewDayApprove, who: crewDays.CrewDayHousehold): Promise<crewDays.CrewDayVisit> {
  const stripe = approve.publishable_key ? await loadStripe(approve.publishable_key) : null;
  if (!stripe) throw new Error("We couldn't open your bank's approval. Please try again.");
  const { error } = await stripe.confirmCardPayment(approve.client_secret, { payment_method: approve.payment_method_id });
  if (error) throw new Error(error.message || "Your bank didn't approve this. Try another card.");
  return (await crewDays.checkCard(bookingId, who)).booking;
}

function Form({ setupId, consent, consentTo, button, bookingId, who, send, onDone }: {
  setupId: string; consent: string | null; consentTo?: number; button: string; bookingId: string; who: crewDays.CrewDayHousehold;
  send: (setupIntentId: string) => Promise<Result>; onDone: (booking: crewDays.CrewDayVisit) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [agreed, setAgreed] = useState(false);
  // A tick is for the words and the quote it was given to: a new price asks again.
  useEffect(() => setAgreed(false), [consent, consentTo]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // The card was saved by an earlier press: another press only sends it again.
  const [saved, setSaved] = useState(false);
  const submit = async () => {
    if (!stripe || !elements || busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (!saved) {
        const { error } = await stripe.confirmSetup({ elements, redirect: 'if_required', confirmParams: { return_url: window.location.href } });
        if (error) { setProblem(error.message || "Your card couldn't be saved. Try another card."); return; }
        setSaved(true);
      }
      const { booking, approve } = await send(setupId);
      onDone(approve ? await approveWithBank(bookingId, approve, who) : booking);
    } catch (error) {
      const { message, code } = apiError(error);
      setProblem(message);
      // Another card is needed: the form is for a new one again.
      if (code === 'CARD_DECLINED' || code === 'PAYMENT_METHOD_INVALID') setSaved(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {/* The consent below is ours and says exactly what this card is saved for; Stripe's own line speaks of future payments. */}
      <PaymentElement options={{ wallets: { applePay: 'auto', googlePay: 'auto', link: 'never' }, terms: { card: 'never', applePay: 'never', googlePay: 'never' } }} onLoadError={() => setProblem("The card form didn't load. Check your connection and try again.")} />
      {consent && <Choice type="checkbox" checked={agreed} onChange={() => setAgreed((v) => !v)} title={<span className="text-sm font-normal leading-5">{consent}</span>} />}
      <Problem>{problem}</Problem>
      <button type="submit" className={primaryButton} disabled={busy || !stripe || !elements || (Boolean(consent) && !agreed)}><Busy on={busy}>{busy ? 'One moment' : button}</Busy></button>
    </form>
  );
}

/**
 * Saves a card for one visit, then sends it with `send` (reserving, or putting a failed card right). Each opening asks for
 * a card form of its own; a declined card gets a fresh one, since a card form is used once.
 */
export default function CardForm({ bookingId, who, consent = null, consentTo, button, send, onDone }: {
  bookingId: string; who: crewDays.CrewDayHousehold; consent?: string | null; /** The quote's number: another one clears the tick. */ consentTo?: number; button: string;
  send: (setupIntentId: string) => Promise<Result>; onDone: (booking: crewDays.CrewDayVisit) => void;
}) {
  const [setup, setSetup] = useState<crewDays.CrewDayCardSetup | null>(null);
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    setSetup(null);
    setProblem('');
    crewDays.cardSetup(bookingId, who).then((made) => { if (live) setSetup(made); }).catch((error) => { if (live) setProblem(apiError(error).message); });
    return () => { live = false; };
  }, [bookingId, who, round]);
  if (problem) {
    return <div className="space-y-3"><Problem>{problem}</Problem><button type="button" className={primaryButton} onClick={() => setRound((n) => n + 1)}>Try again</button></div>;
  }
  if (!setup) return <p className="py-6 text-center text-sm text-app-text-secondary" role="status">Opening the card form…</p>;
  return (
    <StripeProvider key={setup.client_secret} clientSecret={setup.client_secret} publishableKey={setup.publishable_key}>
      <Form setupId={setup.setup_intent_id} consent={consent} consentTo={consentTo} button={button} bookingId={bookingId} who={who} onDone={onDone}
        send={async (setupId) => {
          try {
            return await send(setupId);
          } catch (error) {
            if (['CARD_DECLINED', 'PAYMENT_METHOD_INVALID'].includes(String(apiError(error).code))) {
              setProblem(apiError(error).message);
            }
            throw error;
          }
        }} />
    </StripeProvider>
  );
}
