'use client';

import { useEffect, useRef, useState } from 'react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { crewDays } from '@pantopus/api';
import StripeProvider from '@/components/payments/StripeProvider';
import { apiError } from '@/components/money/money';
import { BankAsks, BankRefused, nobodyKnows } from './PayAgain';
import { Busy, Card, Choice, Problem, besidePlus, footBar, primaryButton, secondaryButton } from './parts';

type Result = { booking: crewDays.CrewDayVisit; approve?: crewDays.CrewDayApprove | null };

/** The card itself was refused: only another one helps, and a card form is used once. */
const REFUSED = ['CARD_DECLINED', 'PAYMENT_METHOD_INVALID', 'EXTRA_CARD_FAILED'];
/** On the day itself, once the bank said yes: another home had the last opening, or no hold stands. Nothing here can be tried again. */
const OVER = ['TIME_TAKEN', 'NO_TIME_TODAY', 'HOLD_UNSURE'];
/** The earlier hold is being let go, or it stays because the crew set off: nothing to press here, and the server's sentence says why. */
const WAITS = ['HOLD_CHANGING', 'HOLD_STAYS'];
/** The server's own words for this are for an app that can't send the yes. Here the terms stand right below. */
const READ_AGAIN = 'Please read this again, then press the button.';
/** For a hold: with a yes on record the server knows a tap it did already, so the same one can be made again. Never for a payment. */
const NOT_HEARD = "We didn't hear back. Press the button again: nothing is asked of your card twice.";
type Terms = crewDays.CrewDayYesTerms;
/** The yes to the terms that were shown. Undefined where there are none. */
const yesTo = (terms: Terms | null): crewDays.CrewDayYes | undefined => (terms ? { shown: terms.shown, total_cents: terms.total_cents } : undefined);

/** The bank wants the household itself to approve the hold or the payment: its own step, then what Stripe says of it. */
export async function approveWithBank(bookingId: string, approve: crewDays.CrewDayApprove, who: crewDays.CrewDayHousehold): Promise<crewDays.CrewDayVisit> {
  const stripe = approve.publishable_key ? await loadStripe(approve.publishable_key) : null;
  if (!stripe) throw new BankRefused("We couldn't open your bank's approval. Please try again.");
  const { error } = await stripe.confirmCardPayment(approve.client_secret, { payment_method: approve.payment_method_id });
  // Its own line broke: whether the bank said yes is not known.
  if (error && ['api_connection_error', 'api_error'].includes(error.type)) throw new Error('No answer from the bank');
  if (error) throw new BankRefused(error.message || "Your bank didn't approve this. Try another card.");
  return (await crewDays.checkCard(bookingId, who)).booking;
}

function Form({ onBusy, onAnswer, onClose, setupId, consent, consentIds, permission, consentTo, button, terms, note, bankNote, page, bookingId, who, send, onDone, onUnsure, onOver }: {
  setupId: string; consent: string | null; consentIds?: string; permission: string | null; consentTo?: number; button: string | ((terms: Terms | null) => string); terms: Terms | null; note?: string; bankNote?: string; page?: boolean; bookingId: string; who: crewDays.CrewDayHousehold;
  send: (setupIntentId: string, yes?: crewDays.CrewDayYes) => Promise<Result>; onDone: (booking: crewDays.CrewDayVisit) => void; onUnsure?: (error: unknown, bank: boolean) => void; onOver?: (message: string) => void; onBusy?: (busy: boolean) => void; onAnswer?: () => void; onClose?: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [agreed, setAgreed] = useState(false);
  const [mayArrange, setMayArrange] = useState(false);
  const [untouched, setUntouched] = useState(false);
  const tick = useRef<HTMLDivElement>(null);
  // A tick is for the words and the quote it was given to: a new price asks again.
  useEffect(() => { setAgreed(false); setUntouched(false); }, [consent, consentTo]);
  useEffect(() => { setMayArrange(false); }, [permission]);
  const unticked = (permission && !mayArrange) || (consent && !agreed);
  const [busy, setBusy] = useState(false);
  useEffect(() => { onBusy?.(busy); return () => onBusy?.(false); }, [busy, onBusy]);
  const [problem, setProblem] = useState('');
  // The earlier hold is being let go: nothing to press until that is known.
  const [waits, setWaits] = useState(false);
  // The card was saved by an earlier press: another press only sends it again.
  const [saved, setSaved] = useState(false);
  // The bank asked and nobody approved yet: what it needs, and the visit as it stands meanwhile.
  const [bank, setBank] = useState<{ approve: crewDays.CrewDayApprove; booking: crewDays.CrewDayVisit } | null>(null);
  /** The bank said yes. A payment that still isn't there is not a refusal: nobody knows yet. */
  const approved = (booking: crewDays.CrewDayVisit) => { if (onUnsure && booking.status === 'payment_failed') onUnsure(null, true); else onDone(booking); };
  const submit = async () => {
    if (!stripe || !elements || busy) return;
    if (unticked) {
      setUntouched(true);
      tick.current?.querySelector<HTMLInputElement>('input:not(:checked)')?.focus();
      return;
    }
    setBusy(true);
    setProblem('');
    let sent = false;
    let asked = false;
    try {
      if (!saved) {
        const { error } = await stripe.confirmSetup({ elements, redirect: 'if_required', confirmParams: { return_url: window.location.href } });
        if (error) { setProblem(error.message || "Your card couldn't be saved. Try another card."); return; }
        setSaved(true);
      }
      sent = true;
      const { booking, approve } = await send(setupId, yesTo(terms));
      if (!approve) { onDone(booking); return; }
      setBank({ approve, booking });
      asked = true;
      approved(await approveWithBank(bookingId, approve, who));
    } catch (error) {
      const unheard = sent && nobodyKnows(error);
      // Whether it was paid only a look at the visit tells. For a hold the same card and the same terms stay, to be sent once more.
      if (unheard && onUnsure) { onUnsure(error, asked); return; }
      if (unheard && !asked && terms) { setProblem(NOT_HEARD); return; }
      onAnswer?.();
      const { message, code } = apiError(error);
      if (asked && onOver && OVER.includes(String(code))) { onOver(message); return; }
      setProblem(code === 'REVIEW_PAYMENT' ? READ_AGAIN : message);
      // Another card is needed: the form is for a new one again.
      if (code && REFUSED.includes(code)) setSaved(false);
      if (code && WAITS.includes(code)) setWaits(true);
    } finally {
      setBusy(false);
    }
  };
  const askBank = async () => {
    if (!bank || busy) return;
    setBusy(true);
    setProblem('');
    try { approved(await approveWithBank(bookingId, bank.approve, who)); } catch (error) { if (onUnsure && nobodyKnows(error)) { onUnsure(error, true); return; } onAnswer?.(); const { message, code } = apiError(error); if (onOver && OVER.includes(String(code))) { onOver(message); return; } setProblem(message); }
    setBusy(false);
  };
  if (bank) return <BankAsks note={bankNote} busy={busy} problem={problem} onAsk={() => void askBank()} onOther={() => onDone(bank.booking)} />;
  const missing = !untouched || !unticked ? '' : permission && !mayArrange ? 'Tick the box that says you may arrange this work.' : 'Tick the box so we may use your card this way.';
  /* The consent below is ours and says exactly what this card is saved for; Stripe's own line speaks of future payments. */
  const card = <PaymentElement options={{ wallets: { applePay: 'auto', googlePay: 'auto', link: 'never' }, terms: { card: 'never', applePay: 'never', googlePay: 'never' } }} onLoadError={() => setProblem("The card form didn't load. Check your connection and try again.")} />;
  return (
    <form className={page ? 'contents lg:block lg:space-y-4' : 'space-y-4'} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {page ? <Card title="Your card">{card}</Card> : card}
      {(consent || permission) && <div ref={tick} className="space-y-2.5">
        {permission && <Choice type="checkbox" checked={mayArrange} onChange={() => setMayArrange((v) => !v)} title={<span className="text-sm font-normal leading-5">{permission}</span>} />}
        {consent && <Choice type="checkbox" describedBy={consentIds} checked={agreed} onChange={() => setAgreed((v) => !v)} title={<span className="text-sm font-normal leading-5">{consent}</span>} />}
      </div>}
      <div className={page ? `${footBar} ${who ? '' : besidePlus} space-y-2.5` : 'space-y-4'}>
        <Problem>{problem || missing}</Problem>
        {note && !problem && !missing && <p className="text-center text-sm font-medium leading-5 text-app-text">{note}</p>}
        {terms && !waits && <p className="text-center text-sm font-medium leading-5 text-app-text">{terms.text}</p>}
        {!waits && <button type="submit" className={primaryButton} disabled={busy || !stripe || !elements}><Busy on={busy}>{busy ? 'One moment' : typeof button === 'function' ? button(terms) : button}</Busy></button>}
        {waits && onClose && <button type="button" className={secondaryButton} onClick={onClose}>Close</button>}
      </div>
    </form>
  );
}

/**
 * Saves a card for one visit, then sends it with `send` (reserving, or putting a failed card right). Each opening asks for
 * a card form of its own; a declined card gets a fresh one, since a card form is used once.
 */
export default function CardForm({ bookingId, who, setupFor, consent = null, consentIds, permission = null, consentTo, button, terms = null, note, bankNote, page = false, send, onDone, onUnsure, onOver, onBusy, onAnswer, onClose }: {
  bookingId: string; who: crewDays.CrewDayHousehold; /** Where there is no visit yet: how a card form is asked for instead. Keep it the same between renders. */ setupFor?: () => Promise<crewDays.CrewDayCardSetup>; consent?: string | null; /** Where the words stand that the tick is for, when they are elsewhere on the page. */ consentIds?: string; /** That this person may arrange work at the home: a tick of its own. */ permission?: string | null; /** The quote's number: another one clears the tick. */ consentTo?: number; /** With a sum in it: made from the terms that stand beside it, so that both name the same. */ button: string | ((terms: Terms | null) => string);
  /** What pressing the button agrees to at the bank: always said beside it, and sent with it. Whoever opens the form changes them only after a refusal. */ terms?: Terms | null;
  /** A line above the button: what happens to the card on pressing it. */ note?: string; /** Said while the bank asks the household itself. */ bankNote?: string; /** Laid out as part of a page, its button at the foot of a phone's window. */ page?: boolean;
  send: (setupIntentId: string, yes?: crewDays.CrewDayYes) => Promise<Result>; onDone: (booking: crewDays.CrewDayVisit) => void; /** A payment nobody has an answer about: whoever opened the form says so, and offers no other try. `bank`: the household had approved it with its bank. */ onUnsure?: (error: unknown, bank: boolean) => void;
  /** The bank said yes and there is no visit after all. */ onOver?: (message: string) => void;
  /** While a tap is on its way: whoever holds the sheet keeps it open, or its answer would be said nowhere. */ onBusy?: (busy: boolean) => void;
  /** What became of a tap is known, and it was a no. */ onAnswer?: () => void; /** The way out where nothing can be pressed. */ onClose?: () => void;
}) {
  const [setup, setSetup] = useState<crewDays.CrewDayCardSetup | null>(null);
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    setSetup(null);
    setProblem('');
    (setupFor ? setupFor() : crewDays.cardSetup(bookingId, who)).then((made) => { if (live) setSetup(made); }).catch((error) => { if (live) setProblem(apiError(error).message); });
    return () => { live = false; };
  }, [bookingId, who, setupFor, round]);
  if (problem) {
    return <div className="space-y-3"><Problem>{problem}</Problem><button type="button" className={primaryButton} onClick={() => setRound((n) => n + 1)}>Try again</button></div>;
  }
  if (!setup) return <p className="py-6 text-center text-sm text-app-text-secondary" role="status">Opening the card form…</p>;
  return (
    <StripeProvider key={setup.client_secret} clientSecret={setup.client_secret} publishableKey={setup.publishable_key}>
      <Form setupId={setup.setup_intent_id} consent={consent} consentIds={consentIds} permission={permission} consentTo={consentTo} button={button} terms={terms} note={note} bankNote={bankNote} page={page} bookingId={bookingId} who={who} onDone={onDone} onUnsure={onUnsure} onOver={onOver} onBusy={onBusy} onAnswer={onAnswer} onClose={onClose}
        send={async (setupId, yes) => {
          try {
            return await send(setupId, yes);
          } catch (error) {
            if (REFUSED.includes(String(apiError(error).code))) {
              setProblem(apiError(error).message);
            }
            throw error;
          }
        }} />
    </StripeProvider>
  );
}
