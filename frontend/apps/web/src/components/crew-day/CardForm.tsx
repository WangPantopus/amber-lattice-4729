'use client';

import { useEffect, useRef, useState } from 'react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe, type StripeError } from '@stripe/stripe-js';
import { crewDays } from '@pantopus/api';
import StripeProvider from '@/components/payments/StripeProvider';
import { apiError } from '@/components/money/money';
import { BankAsks, BankRefused, nobodyKnows } from './PayAgain';
import { CHANGED_HERE, Elsewhere, NotKnown, NotMine, NotStarted, askingAs, beforeAgain, isPerson, lostTap, personOf } from './lostTap';
import { Busy, Card, Choice, Problem, besidePlus, dollars, footBar, primaryButton, secondaryButton } from './parts';

/** Issued only by the visit after the original numbered refusal and a matching authorized read. */
export class UseTypedCard extends NotKnown {}
type ChangeChecks = { cardReady?: () => boolean; checkTyped?: (active: () => boolean) => Promise<boolean> };
type Result = { booking: crewDays.CrewDayVisit; approve?: crewDays.CrewDayApprove | null };

/** The card itself was refused: only another one helps, and a card form is used once. */
const REFUSED = ['CARD_DECLINED', 'PAYMENT_METHOD_INVALID', 'EXTRA_CARD_FAILED'];
/** On the day itself, once the bank said yes: another home had the last opening, or no hold stands. Nothing here can be tried again. */
const OVER = ['TIME_TAKEN', 'NO_TIME_TODAY', 'HOLD_UNSURE'];
/** The earlier hold is being let go, or it stays because the crew set off: nothing to press here, and the server's sentence says why. */
const WAITS = ['HOLD_CHANGING', 'HOLD_STAYS'];
/** The server's own words for this are for an app that can't send the yes. Here the terms stand right below. */
export const READ_AGAIN = 'Please read this again, then press the button.';
/** For a hold: with a yes on record the server knows a tap it did already, so the same one can be made again. Never for a payment. */
const NOT_HEARD = "We didn't hear back. Press the button again: nothing is asked of your card twice.";
type Terms = crewDays.CrewDayYesTerms;
/** The yes to the terms that were shown. Undefined where there are none. */
const yesTo = (terms: Terms | null): crewDays.CrewDayYes | undefined => (terms ? { shown: terms.shown, total_cents: terms.total_cents } : undefined);

/**
 * What a person reads of an error from Stripe's own library. Its words for a refused card and for a field are written for people; all others are for developers ("Invalid API Key provided").
 * `no`: for a bank's own no, which Stripe doesn't always call a card error.
 */
function stripeWords(error: StripeError, no: string, what = 'card') {
  if (['card_error', 'validation_error'].includes(error.type) && error.message) return error.message;
  if (error.type === 'card_error' || error.code?.endsWith('_authentication_failure')) return no;
  // It got further than this page knew, so that nothing was taken can't be said here.
  if (error.code?.endsWith('_unexpected_state')) return "We couldn't see how this ended. Reload this page before you try again.";
  return `Your ${what} couldn't be checked just now. Nothing was taken. Please try again.`;
}

/** The bank wants the household itself to approve the hold or the payment: its own step, then what Stripe says of it. `then`: how the bank's yes is told to us, once its page has closed. `mine`: that the same person is still signed in, asked once more when Stripe's script is there, which can take a while. `check`: when the bank is asked again, what has to be so right before. */
export async function approveWithBank(bookingId: string, approve: crewDays.CrewDayApprove, who: crewDays.CrewDayHousehold, mine: () => boolean, then: () => ReturnType<typeof crewDays.checkCard> = () => crewDays.checkCard(bookingId, who), check?: () => Promise<void>) {
  const stripe = approve.publishable_key ? await loadStripe(approve.publishable_key) : null;
  if (!stripe) throw new BankRefused("We couldn't open your bank's approval. Please try again.");
  await check?.();
  if (!mine()) throw new NotStarted(CHANGED_HERE);
  const { error } = await stripe.confirmCardPayment(approve.client_secret, { payment_method: approve.payment_method_id });
  // Its own line broke: whether the bank said yes is not known.
  if (error && ['api_connection_error', 'api_error'].includes(error.type)) throw new Error('No answer from the bank');
  if (error) throw new BankRefused(stripeWords(error, "Your bank didn't approve this. Try another card."));
  return then();
}

// A capability check never opens the wallet or authorizes a later charge.
async function walletsHere(): Promise<crewDays.CrewDayWalletDevice> {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!key || !window.isSecureContext || !window.PaymentRequest) return {};
  try {
    const stripe = await loadStripe(key);
    const ready = await stripe?.paymentRequest({
      country: 'US', currency: 'usd', total: { label: 'Crew Day', amount: 0 },
    }).canMakePayment();
    return {
      ...(ready?.applePay === true ? { apple_pay: 'now' as const } : {}),
      ...(ready?.googlePay === true ? { google_pay: 'now' as const } : {}),
    };
  } catch { return {}; }
}

function Form({ onBusy, onClose, cardReady, checkTyped, setupId, payWith, onlyTyped, consent, consentIds, permission, consentTo, button, terms, note, bankNote, page, bookingId, who, read, send, atBank, onDone, onOver }: ChangeChecks & {
  setupId: string; payWith?: crewDays.CrewDayCardSetup['pay_with']; onlyTyped: boolean; consent: string | null; consentIds?: string; permission: string | null; consentTo?: number; button: string | ((terms: Terms | null) => string); terms: Terms | null; note?: string; bankNote?: string; page?: boolean; bookingId: string; who: crewDays.CrewDayHousehold; read?: () => Promise<Result>;
  send: (setupIntentId: string, yes?: crewDays.CrewDayYes) => Promise<Result>; atBank?: (approve: crewDays.CrewDayApprove, before: crewDays.CrewDayVisit, again: boolean) => Promise<Result>; onDone: (booking: crewDays.CrewDayVisit) => void; onOver?: (message: string) => void; onBusy?: (busy: boolean) => void; onClose?: () => void;
}) {
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const stripe = useStripe();
  const elements = useElements();
  /* Stripe's own script can be blocked or never arrive, and then nothing at all stands in the card box: say so. */
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (stripe) return undefined;
    const wait = setTimeout(() => setLate(true), 12000);
    return () => clearTimeout(wait);
  }, [stripe]);
  const unloaded = late && !stripe ? "The card form didn't load. Check your connection, then reload this page." : '';
  const [person] = useState(() => personOf(who));
  const [agreed, setAgreed] = useState(false);
  const [mayArrange, setMayArrange] = useState(false);
  const [untouched, setUntouched] = useState(false);
  const tick = useRef<HTMLDivElement>(null);
  // A tick is for the words and the quote it was given to: a new price asks again.
  const typedTerms = checkTyped ? terms?.shown : undefined;
  useEffect(() => { setAgreed(false); setUntouched(false); }, [consent, consentTo, typedTerms]);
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
  const mine = () => isPerson(who, person);
  /** `again`: not the first time with this approval. Then it has to be for what stands on the visit by now. */
  const approved = async (approve: crewDays.CrewDayApprove, before: crewDays.CrewDayVisit, again = false) => onDone((await (atBank ? atBank(approve, before, again)
    : approveWithBank(bookingId, approve, who, mine, undefined, again ? () => beforeAgain(bookingId, who, before, null, () => askingAs(mine)(read ?? (() => crewDays.readVisit(bookingId, who)))) : undefined))).booking);
  const submit = async () => {
    if (!stripe || !elements || busy) return;
    const current = () => live.current && mine() && cardReady?.() === true;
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
      if (cardReady && (!current() || (checkTyped && (!await checkTyped(current) || !current())))) {
        if (live.current) onClose?.();
        return;
      }
      if (!saved) {
        const { error } = await stripe.confirmSetup({ elements, redirect: 'if_required', confirmParams: { return_url: window.location.href } });
        if (cardReady && !current()) { if (live.current) onClose?.(); return; }
        if (error) { setProblem(stripeWords(error, "Your card couldn't be saved. Try another card.")); return; }
        setSaved(true);
      }
      sent = true;
      const { booking, approve } = await send(setupId, yesTo(terms));
      if (!approve) { onDone(booking); return; }
      setBank({ approve, booking });
      asked = true;
      await approved(approve, booking);
    } catch (error) {
      // The page behind this sheet says it, and closes the sheet.
      if (error instanceof NotKnown) {
        if (cardReady && live.current && !(error instanceof UseTypedCard)) onClose?.();
        else if (error instanceof NotMine) setProblem(error.message);
        return;
      }
      // A hold at a server that knows no numbers: the same card and the same terms stay, to be sent once more.
      if (sent && !asked && terms && nobodyKnows(error)) { setProblem(NOT_HEARD); return; }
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
    try { await approved(bank.approve, bank.booking, true); } catch (error) { if (error instanceof Elsewhere) { onDone(error.visit); return; } if (error instanceof NotKnown) { if (error instanceof NotMine) setProblem(error.message); setBusy(false); return; } const { message, code } = apiError(error); if (onOver && OVER.includes(String(code))) { onOver(message); return; } setProblem(message); }
    setBusy(false);
  };
  if (bank) return <BankAsks note={bankNote} busy={busy} problem={problem} onAsk={() => void askBank()} onOther={() => onDone(bank.booking)} />;
  const missing = !untouched || !unticked ? '' : permission && !mayArrange ? 'Tick the box that says you may arrange this work.' : 'Tick the box so we may use your card this way.';
  /* The consent below is ours and says exactly what this card is saved for; Stripe's own line speaks of future payments. */
  // Without `pay_with` the server has wallets as they always were: the form shows them by itself. With it, only those it lists, and after a refused wallet none.
  const shows = (name: crewDays.CrewDayWallet) => !onlyTyped && (!payWith || (payWith.use === 'now' && Array.isArray(payWith.wallets) && payWith.wallets.includes(name))) ? 'auto' as const : 'never' as const;
  const card = <PaymentElement options={{ wallets: { applePay: shows('apple_pay'), googlePay: shows('google_pay'), link: 'never' }, terms: { card: 'never', applePay: 'never', googlePay: 'never' } }} onLoadError={() => setProblem("The card form didn't load. Check your connection and try again.")} />;
  return (
    <form className={page ? 'contents lg:block lg:space-y-4' : 'space-y-4'} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {page ? <Card title="Your card">{card}</Card> : card}
      {payWith?.text && <p className="text-sm leading-5 text-app-text-secondary">{payWith.text}</p>}
      {(consent || permission) && <div ref={tick} className="space-y-2.5">
        {permission && <Choice type="checkbox" checked={mayArrange} onChange={() => setMayArrange((v) => !v)} title={<span className="text-sm font-normal leading-5">{permission}</span>} />}
        {consent && <Choice type="checkbox" describedBy={consentIds} checked={agreed} onChange={() => setAgreed((v) => !v)} title={<span className="text-sm font-normal leading-5">{consent}</span>} />}
      </div>}
      <div className={page ? `${footBar} ${who ? '' : besidePlus} space-y-2.5` : 'space-y-4'}>
        <Problem>{problem || unloaded || missing}</Problem>
        {note && !problem && !unloaded && !missing && <p className="text-center text-sm font-medium leading-5 text-app-text">{note}</p>}
        {terms && !checkTyped && !waits && <p className="text-center text-sm font-medium leading-5 text-app-text">{terms.text}</p>}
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
export default function CardForm({ bookingId, who, setupFor, read, cardReady, checkTyped, typedOnly, claimSetup, consent = null, consentIds, permission = null, consentTo, button, terms = null, note, bankNote, page = false, send, atBank, onDone, onOver, onBusy, onClose }: ChangeChecks & {
  typedOnly?: string; claimSetup?: (setupId: string) => boolean;
  bookingId: string; who: crewDays.CrewDayHousehold; /** Where there is no visit yet: how a card form is asked for instead. Keep it the same between renders. */ setupFor?: () => Promise<crewDays.CrewDayCardSetup>; /** How whoever opened the form reads the visit before the bank is asked again. */ read?: () => Promise<Result>; consent?: string | null; /** Where the words stand that the tick is for, when they are elsewhere on the page. */ consentIds?: string; /** That this person may arrange work at the home: a tick of its own. */ permission?: string | null; /** The quote's number: another one clears the tick. */ consentTo?: number; /** With a sum in it: made from the terms that stand beside it, so that both name the same. */ button: string | ((terms: Terms | null) => string);
  /** What pressing the button agrees to at the bank: always said beside it, and sent with it. Whoever opens the form changes them only after a refusal. */ terms?: Terms | null;
  /** A line above the button: what happens to the card on pressing it. */ note?: string; /** Said while the bank asks the household itself. */ bankNote?: string; /** Laid out as part of a page, its button at the foot of a phone's window. */ page?: boolean;
  send: (setupIntentId: string, yes?: crewDays.CrewDayYes) => Promise<Result>; /** The bank's own step, where whoever opened the form writes it down first. Both answer with `NotKnown` when nobody knows the end: then that page says so, and closes the sheet. `before`: the visit as it came with the bank's question. `again`: it was asked before. */ atBank?: (approve: crewDays.CrewDayApprove, before: crewDays.CrewDayVisit, again: boolean) => Promise<Result>; onDone: (booking: crewDays.CrewDayVisit) => void;
  /** The bank said yes and there is no visit after all. */ onOver?: (message: string) => void;
  /** While a tap is on its way: whoever holds the sheet keeps it open, or its answer would be said nowhere. */ onBusy?: (busy: boolean) => void;
  /** The way out where nothing can be pressed. */ onClose?: () => void;
}) {
  const [setup, setSetup] = useState<crewDays.CrewDayCardSetup | null>(null);
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  const [fallback, setFallback] = useState('');
  const cardOnly = typedOnly || fallback;
  const close = useRef(onClose);
  const check = useRef(checkTyped);
  useEffect(() => { close.current = onClose; check.current = checkTyped; }, [onClose, checkTyped]);
  useEffect(() => {
    let live = true;
    setSetup(null);
    setProblem('');
    const person = personOf(who);
    const open = async () => {
      const current = () => live && isPerson(who, person) && (!cardReady || cardReady());
      if (cardReady && !current()) throw new NotMine();
      if (typedOnly && (!check.current || !await check.current(current) || !current())) throw new NotKnown();
      const device: crewDays.CrewDayWalletDevice = cardOnly || setupFor ? {} : await Promise.race([
        walletsHere(), new Promise<crewDays.CrewDayWalletDevice>((resolve) => setTimeout(() => resolve({}), 1200)),
      ]);
      const made = await askingAs(current)(() =>
        setupFor ? setupFor() : crewDays.cardSetup(bookingId, who, Object.keys(device).length ? device : undefined));
      if (cardReady && (!made.client_secret?.trim() || !claimSetup?.(made.setup_intent_id))) throw new NotKnown();
      const pay = made.pay_with;
      const allowed = pay?.use === 'now' && Array.isArray(pay.wallets) && made.publishable_key === process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
        ? pay.wallets.filter((name) => device[name] === 'now') : [];
      if (live) setSetup({ ...made, pay_with: pay && { ...pay, wallets: allowed } });
    };
    void open().catch((error) => {
      if (!live) return;
      if (cardReady && (typedOnly || error instanceof NotKnown)) { close.current?.(); return; }
      setProblem(apiError(error).message);
    });
    return () => { live = false; };
  }, [bookingId, who, setupFor, round, cardOnly, cardReady, typedOnly, claimSetup]);
  if (problem) {
    return <div className="space-y-3"><Problem>{problem}</Problem><button type="button" className={primaryButton} onClick={() => setRound((n) => n + 1)}>Try again</button></div>;
  }
  if (!setup) return <p className="py-6 text-center text-sm text-app-text-secondary" role="status">Opening the card form…</p>;
  return (
    <StripeProvider key={setup.client_secret} clientSecret={setup.client_secret} publishableKey={setup.publishable_key}>
      {cardOnly && <Problem>{cardOnly}</Problem>}
      <Form cardReady={cardReady} checkTyped={cardOnly ? checkTyped : undefined} setupId={setup.setup_intent_id} payWith={setup.pay_with} onlyTyped={Boolean(cardOnly)} consent={typedOnly ? terms?.text ?? null : consent} consentIds={consentIds} permission={permission} consentTo={consentTo} button={button} terms={terms} note={note} bankNote={bankNote} page={page} bookingId={bookingId} who={who} read={read} atBank={atBank} onDone={onDone} onOver={onOver} onBusy={onBusy} onClose={onClose}
        send={async (setupId, yes) => {
          try {
            return await send(setupId, yes);
          } catch (error) {
            if (!cardReady && apiError(error).code === 'WALLET_NOT_HERE') {
              setFallback(apiError(error).message);
              setRound((value) => value + 1);
            // A wallet's form that stood open too long: the next press opens a fresh one, with its wallets. Never by itself.
            } else if ([...REFUSED, 'WALLET_FORM_OLD'].includes(String(apiError(error).code))) {
              setProblem(apiError(error).message);
            }
            throw error;
          }
        }} />
    </StripeProvider>
  );
}


/** Withdrawing a bank instruction can make the card due immediately. Older reads are display only. */
export function withdrawalFor(visit: crewDays.CrewDayVisit): crewDays.CrewDayYes | null {
  const { agreement, bank } = visit;
  if (visit.is_guest || !agreement?.card_text?.trim() || bank?.state !== 'chosen' || bank.can_change !== true
    || !bank.text?.trim() || typeof bank.shown !== 'string' || !bank.shown.trim()
    || typeof bank.total_cents !== 'number' || !Number.isSafeInteger(bank.total_cents) || bank.total_cents <= 0
    || bank.total_cents !== agreement.total_cents || !['booked', 'on_the_way', 'done'].includes(visit.status)) return null;
  return { shown: bank.shown, total_cents: bank.total_cents };
}

export function bankReview(visit: crewDays.CrewDayVisit) {
  return JSON.stringify([visit.id, visit.day.id, visit.is_guest, visit.status, visit.state.key, visit.visit, visit.address, visit.agreement?.total_cents,
    visit.agreement?.card_text, visit.agreement?.accepted_at, visit.problem?.status, visit.bank]);
}

function BankAccountForm({ busy, save }: { busy: boolean; save: (confirm: () => Promise<void>) => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [problem, setProblem] = useState('');
  const confirm = async () => {
    if (!stripe || !elements) throw new Error('The bank form is unavailable. Reload this visit.');
    const { setupIntent, error } = await stripe.confirmSetup({ elements, redirect: 'if_required',
      confirmParams: { return_url: window.location.origin + window.location.pathname } });
    if (error || !setupIntent) throw new Error(error ? stripeWords(error, 'Check your bank account and try again.', 'bank account') : 'Check your bank account and try again.');
  };
  return <>
    <PaymentElement options={{ wallets: { applePay: 'never', googlePay: 'never', link: 'never' } }}
      onLoadError={() => setProblem('The bank form did not load. Please reload this visit.')} />
    <Problem>{problem}</Problem>
    <button type="button" className={primaryButton} disabled={Boolean(busy || problem || !stripe || !elements)}
      onClick={() => save(confirm)}><Busy on={busy}>Use this bank account</Busy></button>
  </>;
}

export function BankChoice({ visit, mine, onBusy, onDone, onReload }: {
  onReload: (message: string) => void;
  visit: crewDays.CrewDayVisit; mine: () => boolean; onBusy: (busy: boolean) => void; onDone: (now: crewDays.CrewDayVisit) => void;
}) {
  const [setup, setSetup] = useState<crewDays.CrewDayBankSetup | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const active = useRef(false);
  const sending = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; onBusy(false); };
  }, [onBusy]);
  const { bank, agreement, id } = visit;
  if (visit.is_guest || !bank || !agreement) return null;
  const off = withdrawalFor(visit);
  if (!off && bank.state !== 'can_choose') return null;
  const send = async (confirm?: () => Promise<void>) => {
    if (sending.current || problem) return;
    const check = askingAs(() => active.current && mine() && !lostTap(id, null));
    const fresh = async () => {
      const { booking } = await check(() => crewDays.readVisit(id));
      if (bankReview(booking) !== bankReview(visit)) throw new Error('The payment changed. Review the visit again.');
      return booking;
    };
    sending.current = true;
    setBusy(true);
    onBusy(true);
    try {
      const current = await fresh();
      if (off) {
        const now = withdrawalFor(current);
        if (!now || now.shown !== off.shown || now.total_cents !== off.total_cents) throw new Error('Check the amount and card again.');
        const { booking } = await check(() => crewDays.bankOff(id, now));
        if (booking?.id !== id) throw new Error('Check the payment on this visit.');
        onDone(booking);
      } else if (!setup) {
        const form = await check(() => crewDays.bankSetup(id));
        if (!form.text?.trim() || !form.shown || !form.client_secret || !form.setup_intent_id || !form.publishable_key
          || form.total_cents !== agreement.total_cents || form.total_cents <= 0) {
          throw new Error('The payment details could not be confirmed. Reload this visit.');
        }
        setSetup(form);
      } else if (!agreed) {
        setAgreed(true);
      } else if (confirm) {
        await check(confirm);
        await fresh();
        const { setup_intent_id, total_cents, shown } = setup;
        onDone((await check(() => crewDays.chooseBank(id, { setup_intent_id, total_cents, shown }))).booking);
      }
    } catch (error) {
      // A new private read closes this confirmation. Never reuse it after an uncertain answer.
      if (!active.current) return;
      if (off || !mine()) {
        onReload(mine() ? apiError(error).message : 'Your sign-in changed. Check this visit again.');
        return;
      }
      setSetup(null);
      setAgreed(false);
      setProblem(apiError(error).message);
    } finally {
      sending.current = false;
      setBusy(false);
      onBusy(false);
    }
  };
  return <div className="space-y-4 pb-4">
    <p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{setup?.text ?? bank.text}</p>
    {problem ? <>
      <Problem>{problem}</Problem>
      <button type="button" className={secondaryButton} onClick={() => window.location.reload()}>Reload and check my payment</button>
    </> : agreed && setup ? <StripeProvider key={setup.setup_intent_id} clientSecret={setup.client_secret} publishableKey={setup.publishable_key}>
      <BankAccountForm busy={busy} save={(confirm) => void send(confirm)} />
    </StripeProvider> : <button type="button" className={primaryButton} disabled={busy} onClick={() => void send()}>
      <Busy on={busy}>{off ? `Confirm ${dollars(off.total_cents)} on ${agreement.card_text}` : setup ? 'I agree' : 'Review bank payment'}</Busy>
    </button>}
  </div>;
}
