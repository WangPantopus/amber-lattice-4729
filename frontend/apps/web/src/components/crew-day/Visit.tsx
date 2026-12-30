'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, CircleCheck, Lock, Mail, RotateCcw, Share2 } from 'lucide-react';
import { crewDays, getAuthToken, guestCheckout } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import HowWasIt from '@/components/reviews/HowWasIt';
import { saveBlob } from '@/lib/saveBlob';
import { authPageHref } from '@/lib/auth-utils';
import { AnotherDayAsked, AskForAnotherDay, type AskTyped } from './AnotherDay';
import OtherDays, { MoveQuestion } from './OtherDays';
import { AskEnded, AskedOfHome, openAsk, openDateAsk } from './Asks';
import { VisitByItself } from './ByItself';
import CardForm, { approveWithBank } from './CardForm';
import { CaseHistory, CaseReport, OfferBody } from './Case';
import { ExtraAsked, ExtraEnded, TimeLeft } from './Extra';
import HomeDetails, { detailsOf, emptyDraft, type HomeDraft } from './HomeDetails';
import HomeSave from './HomeSave';
import { BankAsks, NO_ANSWER, PayAgain, PayUnsure, chargeOk, nobodyKnows } from './PayAgain';
import PhotoPicker, { type PickedPhoto } from './PhotoPicker';
import Review from './Review';
import ShareSheet from './ShareSheet';
import WalkUpState, { APPROVE_SOON, HOLD_GOES, NothingToReserve, canReserve } from './WalkUp';
import WhereUpdatesGo from './WhereUpdatesGo';
import { goneLink, type GoneLink } from './LinkAgain';
import SeasonReminder from './SeasonReminder';
import Thread from './Thread';
import { calendarFile, keepClaim } from './visitExtras';
import { useShown } from './newest';
import { Busy, Card, Checks, Choice, CrewLine, Field, Photos, Problem, Progress, Rows, StateCard, Steps, Term, TextArea, When, WhoSees, aboveFoot, besidePlus, besideRound, dollars, footBar, longSheet, primaryButton, quietButton, secondaryButton, toFirstMissing, totalLabel, whenIn } from './parts';

type Visit = crewDays.CrewDayVisit;
type Sheet = 'reserve' | 'card' | 'details' | 'access' | 'dates' | 'report' | 'leave' | 'drop' | 'share' | 'extra_card' | 'appeal' | 'updates' | 'another_day' | null;

/** How often an open page looks again: sooner while something is about to happen. */
const EVERY_MS = 20_000;
const SOON_MS = 4_000;
/** What a home can do while its card is still being asked: there is nothing yet to prepare or report. */
const BEFORE_HOLD = ['fix_card', 'leave'];

/** A day taken off the page: it can come back while the notice stands. */
type Hiding = { code: string; date_text: string; timer: ReturnType<typeof setTimeout> };
const UNDO_MS = 8000;

/**
 * One household's visit: the agreement as it stands, what happens next, whose move it is and by when, and the private
 * conversation. The same page for a guest (`who`: their private link's token) and an account (null). Everything it says
 * and offers is the server's.
 */
export default function VisitPage({ first, who, onGone, onToken }: { first: Visit; who: crewDays.CrewDayHousehold; onGone?: (why: GoneLink) => void; /** The visit has another private link from now on. */ onToken?: (token: string) => void }) {
  const [visit, setVisit, begin] = useShown(first);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState<HomeDraft>(emptyDraft);
  const [missing, setMissing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [pressed, setPressed] = useState(false);
  // Which of the crew's questions was answered last: what went wrong is said there.
  const [answeredAsk, setAnsweredAsk] = useState<string | null>(null);
  const [dateRefused, setDateRefused] = useState<string | null>(null);
  // The bank asked its own customer and nobody approved yet; and a payment nobody has an answer about.
  const [bank, setBank] = useState<crewDays.CrewDayApprove | null>(null);
  const [unsure, setUnsure] = useState<{ text: string; until: number; bank: boolean } | null>(null);
  // Another open day of the same crew: the one asked about, as it was read; one that was just hidden; and a bank that wants to be asked after the move.
  const [askedDay, setAskedDay] = useState<crewDays.CrewDayOtherDay | null>(null);
  const [otherDayProblem, setOtherDayProblem] = useState('');
  const [hiding, setHiding] = useState<Hiding | null>(null);
  const [moveBank, setMoveBank] = useState<crewDays.CrewDayApprove | null>(null);
  const [moveBankProblem, setMoveBankProblem] = useState('');
  const otherBox = useRef<HTMLDivElement>(null);
  const standing = useRef<HTMLDivElement>(null);
  const { id } = visit;
  const { day, state } = visit;
  // It is on another day: what was said about moving there is over.
  useEffect(() => { setOtherDayProblem(''); }, [day.code]);
  const crewName = day.crew?.name ?? 'the crew';
  // The days and words of an ask that wasn't sent yet.
  const wished = useRef<AskTyped>({});
  const working = useRef(false);
  working.current = Boolean(busy) || sheet === 'reserve' || sheet === 'card' || sheet === 'extra_card' || sheet === 'updates' || askedDay !== null;
  // An answer to a question that went out with the link before says nothing about this one.
  const key = useRef(who);
  key.current = who;
  const asking = useRef(false);
  const reservable = useRef(false);
  reservable.current = canReserve(visit);
  asking.current = bank !== null;

  const read = useCallback(async () => {
    if (working.current || document.visibilityState !== 'visible') return;
    const turn = begin();
    try {
      const { booking } = await crewDays.readVisit(id, who);
      if (key.current !== who) return;
      // While the bank is asked, "refused" is only that nobody approved yet: the page stays, unless it was paid or reported.
      if (working.current || (asking.current && booking.status === 'payment_failed' && booking.problem?.status !== 'open')) return;
      if (turn.show(booking)) setBank(null);
    } catch (error) {
      const gone = goneLink(error);
      if (gone && key.current === who && !working.current) onGone?.(gone);
    }
  }, [id, who, onGone, begin]);
  // From the email "Your crew may not make it today": the step where a visit ends free stands open. Opening ends nothing.
  const asksToLeave = visit.actions.some((action) => action.key === 'leave');
  useEffect(() => {
    const at = new URL(window.location.href);
    if (at.searchParams.get('step') !== 'leave') return;
    at.searchParams.delete('step');
    window.history.replaceState(window.history.state, '', `${at.pathname}${at.search}${at.hash}`);
    if (asksToLeave) setSheet('leave');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page was opened
  }, []);
  const cardAsked = visit.walk_up?.state === 'asking';
  useEffect(() => {
    const timer = setInterval(() => void read(), cardAsked ? SOON_MS : EVERY_MS);
    const back = () => void read();
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); };
  }, [read, cardAsked]);

  // The sheet to ask for another day goes when that can't be asked any more, with a word why; what was said first stays.
  const cantAsk = sheet === 'another_day' && Boolean(visit) && !visit?.can_ask_date;
  useEffect(() => {
    if (!cantAsk) return;
    setSheet(null);
    setProblem((now) => now || "You can't ask for another day right now. Your visit stays as it is.");
  }, [cantAsk]);
  // "Use another card and try again" is over with the question it was about.
  const refusedIsOver = Boolean(dateRefused) && !visit?.asks?.some((ask) => ask.id === dateRefused && ask.state === 'offered');
  useEffect(() => { if (refusedIsOver) { setDateRefused(null); setProblem(''); } }, [refusedIsOver]);

  /** Runs one step, shows what the server answered, and says what went wrong where the person is looking. */
  const run = async (key: string, step: () => Promise<{ booking: Visit }>, done?: string | ((now: Visit) => string | null), pays = false) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    if (!/^(ask|date)_/.test(key) && key !== 'photos') setAnsweredAsk(null);
    try {
      const { booking } = await step();
      setVisit(booking);
      setSheet(null);
      const said = typeof done === 'function' ? done(booking) : done;
      if (said) toast.success(said);
    } catch (error) {
      const gone = who ? goneLink(error) : null;
      if (gone && gone.why !== 'unknown') { onGone?.(gone); return; }
      if (pays) { await notPaid(error); return; }
      setProblem(key === 'report' ? notPaused(error) : apiError(error).message);
      if (['CHANGED', 'HOLD_UNSURE', 'QUOTE_CHANGED', 'DEADLINE_PASSED', 'QUOTE_EXPIRED', 'EXTRA_EXPIRED', 'EXTRA_NO_TIME', 'EXTRA_CLOSED', 'OFFER_CLOSED', 'NO_OPEN_PROBLEM', 'REPORT_IN_USE', 'ASK_CLOSED', 'ALREADY_ASKED', 'NOT_ASKABLE', 'TIME_TAKEN', 'EXTRA_OPEN'].includes(String(apiError(error).code))) crewDays.readVisit(id, who).then((r) => setVisit(r.booking)).catch(() => {});
    } finally { setBusy(''); }
  };
  // Said beside the box itself: whoever unticks it has to see that it wasn't kept.
  const [unheard, setUnheard] = useState('');
  const hear = async (on: boolean) => {
    if (busy) return;
    setBusy('hear');
    setUnheard('');
    try { setVisit((await crewDays.hearAgain(id, on, who)).booking); } catch (error) { setUnheard(`${on ? "This wasn't kept." : "The emails aren't stopped yet."} ${apiError(error).message}`); }
    setBusy('');
  };
  /** Another card on the day itself is a new try: with it there is a visit, or the price stands as before, or nothing fits any more. */
  const useCard = async (setupId: string) => {
    try { return await crewDays.changeCard(id, { setup_intent_id: setupId }, who); } catch (error) {
      if (!cardAsked) throw error;
      const now = await crewDays.readVisit(id, who).then((r) => r.booking).catch(() => null);
      if (now?.walk_up?.state === 'joined') return { booking: now };
      if (now && now.walk_up?.state !== 'asking') notJoined(now, apiError(error));
      throw error;
    }
  };
  const notJoined = (now: Visit, { message, code }: { message: string; code?: string }) => {
    setVisit(now);
    setSheet(null);
    setProblem(code === 'TIME_TAKEN' ? `${message} ${HOLD_GOES}` : message);
    showStanding();
  };
  /** From the tap up to where it now stands. */
  const showStanding = () => setTimeout(() => { window.scrollTo({ top: 0 }); standing.current?.focus({ preventScroll: true }); }, 0);
  /** Nobody can say whether it was paid: for a while there is nothing to press but a look at how it stands. */
  const notKnown = (error: unknown, fromBank = false) => {
    const { status, message } = apiError(error);
    setBank(null);
    setSheet(null);
    setUnsure({ text: status === 503 ? message : NO_ANSWER, until: Date.now() + (status ? 5 : 1) * 60_000, bank: fromBank });
  };
  /** A tap that asks the card anew didn't end in a payment. The page is read again before anything else is pressed. */
  const notPaid = async (error: unknown) => {
    const now = await crewDays.readVisit(id, who).then((r) => r.booking).catch(() => null);
    if (now) setVisit(now);
    if (now?.status === 'paid') { showStanding(); return; }
    if (nobodyKnows(error)) { notKnown(error); return; }
    // Refused: the page says so itself, with what is still due.
    if (apiError(error).code === 'CARD_DECLINED' && now) { showStanding(); return; }
    setProblem(apiError(error).message);
  };
  const checkPayment = async () => {
    if (busy || !unsure) return;
    setBusy('check');
    try {
      // After the bank's own step the payment company is asked as well.
      const { booking } = await (unsure.bank ? crewDays.checkCard(id, who) : crewDays.readVisit(id, who));
      setVisit(booking);
      if (booking.status !== 'paid' && Date.now() < unsure.until) setUnsure({ ...unsure, text: "We still don't know. Please don't pay again yet. Check again in a few minutes." });
      else { setUnsure(null); showStanding(); }
    } catch (error) { toast.error(apiError(error).message); }
    setBusy('');
  };
  /** The yes to exactly the sum and the card that stand beside the button. */
  const payNow = async () => {
    const shown = visit.pay;
    if (!shown || busy) return;
    setBusy('pay');
    setProblem('');
    let asked = bank;
    try {
      if (!asked) {
        const answer = await crewDays.payVisit(id, chargeOk(shown), who);
        asked = answer.approve ?? null;
        if (!asked) { setVisit(answer.booking); showStanding(); return; }
        setBank(asked);
      }
      const booking = await approveWithBank(id, asked, who);
      // The bank said yes and the payment isn't there yet: not a refusal.
      if (booking.status === 'payment_failed') { notKnown(null, true); return; }
      setVisit(booking);
      setBank(null);
      showStanding();
    } catch (error) {
      if (!asked) await notPaid(error); else if (nobodyKnows(error)) notKnown(error, true); else setProblem(apiError(error).message);
    } finally { setBusy(''); }
  };
  // Straight from the code or the price check: the review opens by itself, with everything they need to decide.
  useEffect(() => {
    if (window.location.hash !== '#reserve') return;
    if (canReserve(first)) setSheet('reserve');
    else window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [first]);
  // The review is a step of its own: the browser's Back leads from it to the visit.
  useEffect(() => {
    const back = () => setSheet((now) => (window.location.hash === '#reserve' && reservable.current ? 'reserve' : now === 'reserve' ? null : now));
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const closeReview = (why = '') => {
    window.history.replaceState(window.history.state, '', window.location.pathname);
    setSheet(null);
    setProblem(why);
    window.scrollTo({ top: 0 });
  };
  const open = (next: Sheet) => {
    setProblem('');
    if (next === 'details') setDraft({ ...emptyDraft, typed: visit.address?.line ?? '', address: visit.address, kept: Boolean(visit.address), optionId: visit.request?.option_id ?? '', addOnIds: visit.request?.add_on_ids ?? [], note: visit.request?.note ?? '', share: Boolean(visit.address_shared) });
    if (next === 'access') setNote(visit.access.note ?? '');
    setPressed(false);
    if (next === 'report') { setNote(''); setPhotos([]); setChoice(visit.problem?.status === 'open' && visit.problem.note ? visit.problem.kind : ''); }
    if (next === 'appeal') setNote('');
    if (next === 'reserve') window.history.pushState(window.history.state, '', `${window.location.pathname}#reserve`);
    if (next === 'dates') setChoice(visit.proposal?.dates[0]?.date ?? '');
    setSheet(next);
  };
  const receipt = async (one = visit.receipt) => {
    if (!one) return;
    if (one.path) { window.location.assign(one.path); return; }
    setBusy(visit.receipts && visit.receipts.length > 1 ? `receipt${one.invoice_id}` : 'receipt');
    try {
      if (one.token) saveBlob(await guestCheckout.receiptPdf('invoice', one.invoice_id, one.token), 'pantopus-receipt.pdf');
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };

  /** A report that didn't get through pauses nothing, and says so; with no answer at all, what is so is read again. */
  const notPaused = (error: unknown) => {
    const { message, status } = apiError(error);
    if (visit.status !== 'done' || visit.problem?.status === 'open') return message;
    if (status) return `${message} The charge isn't paused.`;
    crewDays.readVisit(id, who).then((r) => { setVisit(r.booking); if (r.booking.problem?.status === 'open') setProblem(''); }).catch(() => {});
    return "We couldn't confirm that the charge is paused. Check your connection and try again.";
  };
  /** One press while the charge is near: the money waits first, and what is wrong is asked after. */
  const reportNow = async () => {
    if (visit.status !== 'done' || visit.problem?.status === 'open') { open('report'); return; }
    if (busy) return;
    setBusy('report');
    setProblem('');
    try { setVisit((await crewDays.pauseForProblem(id, who)).booking); setBank(null); } catch (error) {
      // An older server wants the words first: the form asks for them, and pauses when it is sent.
      if (apiError(error).code !== 'VALIDATION') { setProblem(notPaused(error)); setBusy(''); return; }
    }
    setBusy('');
    setPressed(false);
    setNote('');
    setPhotos([]);
    setChoice('');
    setSheet('report');
  };
  const unpause = () => void run('unpause', () => crewDays.withdrawProblem(id, who), 'Unpaused. Nothing was reported.');
  /** Another card for the extra work alone; the first hold is never touched. */
  const extraOpen = visit.extra && visit.actions.some((action) => action.key === 'approve_extra');

  // Another day this home asked for, still open, agreed to by the crew and waiting for one more yes, or waiting for the bank.
  const dateAsk = openDateAsk(visit.asks);
  const pressDate = (action: string) => {
    if (!dateAsk) return;
    setAnsweredAsk(dateAsk.id);
    setDateRefused(null);
    if (action === 'end') { void run('date_end', () => crewDays.endOwnAsk(id, dateAsk.id, who), 'Taken back. Your visit stays as it is.'); return; }
    const card = dateAsk.card;
    void run(`date_${action}`, async () => {
      try { return await crewDays.answerAsk(id, { id: dateAsk.id, answer: action === 'yes' ? 'yes' : 'no', ...(action === 'yes' && card ? { card_ok: { total_cents: card.total_cents, card_last4: card.card_last4 } } : {}) }, who); } catch (error) {
        if (apiError(error).code === 'CARD_DECLINED') setDateRefused(dateAsk.id);
        throw error;
      }
    }, (now) => (action !== 'yes' ? 'Your visit stays as it is.' : openDateAsk(now.asks) ? null : 'Your visit moved.'));
  };
  // Another open day of the same crew (V5).
  const instead = (visit.instead ?? []).filter((one) => one.code !== hiding?.code);
  // Its own day is off, was missed or can't be reached: these days are part of the answer then.
  const needsDay = visit.status === 'new_dates' || ['missed', 'blocked'].includes(state.key);
  const toOtherDays = () => setTimeout(() => { const to = otherBox.current ?? standing.current; to?.scrollIntoView({ block: 'nearest' }); to?.focus({ preventScroll: true }); }, 350);
  const readNow = () => crewDays.readVisit(id, who).then((r) => r.booking).catch(() => null);
  const needsCard = (booking: Visit) => booking.actions.some((action) => action.key === 'fix_card');
  /** The visit has its place by now, whatever the bank says: only the hold hangs on this. */
  const askMoveBank = async (approve: crewDays.CrewDayApprove) => {
    setBusy('move_bank');
    setMoveBankProblem('');
    try {
      const now = await approveWithBank(id, approve, who);
      setVisit(now);
      // Approved, and the hold isn't there yet: not a no, and not done either.
      if (needsCard(now)) setMoveBankProblem("Your bank's answer isn't here yet. Try again in a moment."); else setMoveBank(null);
    } catch (error) {
      // An answer that was lost isn't a no: the visit says how the card stands.
      const now = await readNow();
      if (now) setVisit(now);
      if (now && !needsCard(now)) setMoveBank(null);
      else setMoveBankProblem(nobodyKnows(error) ? "We don't know yet whether your bank approved it. Try again in a moment." : apiError(error).message);
    }
    setBusy('');
  };
  const moveTo = async (to: crewDays.CrewDayOtherDay) => {
    if (busy) return;
    setBusy('instead');
    setOtherDayProblem('');
    const there = (booking: Visit) => { setVisit(booking); setAskedDay(null); toast.success(`Your visit is on ${to.date_text} now.`); showStanding(); };
    try {
      const { booking, approve } = await crewDays.takeOtherDay(id, to, who);
      there(booking);
      if (approve) { setMoveBank(approve); await askMoveBank(approve); return; }
    } catch (error) {
      const { message, code } = apiError(error);
      const gone = who ? goneLink(error) : null;
      if (gone && gone.why !== 'unknown') { onGone?.(gone); return; }
      // Only the server's own no says that nothing moved. With no answer the first request may still be at work: it is looked up more than once.
      const known = code === 'HOLD_UNSURE' || !nobodyKnows(error);
      let now = await readNow();
      if (!known && now?.day.code !== to.code) {
        setAskedDay(null);
        setOtherDayProblem("We didn't get an answer. We're checking whether your visit moved.");
        toOtherDays();
        for (const wait of [4000, 8000]) {
          await new Promise((resolve) => { setTimeout(resolve, wait); });
          now = await readNow() ?? now;
          if (now?.day.code === to.code) break;
        }
      }
      if (now?.day.code === to.code) { setOtherDayProblem(''); there(now); } else {
        if (now) setVisit(now);
        setAskedDay(null);
        setOtherDayProblem(code === 'CARD_YES_NEEDED' ? `${to.date_text}: the words about your card changed, so nothing moved. Look at that day again.` : code === 'HOLD_UNSURE' ? message : known ? `${to.date_text}. ${message}`
          : now ? 'We still have no answer, and your visit shows its old day. Look at this page again in a minute before you try once more.' : "We don't know whether your visit moved. Check your connection and look at this page again before you try once more.");
        toOtherDays();
      }
    }
    setBusy('');
  };
  // Hidden here at once and kept a moment later, so that a slip of the finger can be taken back.
  const sendHidden = (one: Hiding) => crewDays.hideOtherDay(id, one.code, who).then(({ booking }) => { setVisit(booking); setHiding((now) => (now?.code === one.code ? null : now)); })
    .catch((error) => { setHiding((now) => (now?.code === one.code ? null : now)); setOtherDayProblem(`${one.date_text}: ${apiError(error).message}`); });
  const hideDay = (one: crewDays.CrewDayOtherDay) => {
    if (hiding) { clearTimeout(hiding.timer); void sendHidden(hiding); }
    setOtherDayProblem('');
    const next: Hiding = { code: one.code, date_text: one.date_text, timer: setTimeout(() => void sendHidden(next), UNDO_MS) };
    setHiding(next);
    toast.info(`We don't show ${one.date_text} any more.`, UNDO_MS, { label: 'Undo', onClick: () => { clearTimeout(next.timer); setHiding((now) => (now?.code === one.code ? null : now)); } });
    toOtherDays();
  };
  const otherDays = (instead.length > 0 || otherDayProblem) && !visit.walk_up ? <OtherDays box={otherBox} days={instead} crewName={crewName} stands={!needsDay} beside={Boolean(visit.proposal?.dates.length)} busy={busy} problem={otherDayProblem} onPick={(one) => { setOtherDayProblem(''); setAskedDay(one); }} onHide={hideDay} /> : null;
  // Where the words about asking the card anew stand; each goes with one tap.
  const payWaits = visit.pay?.with === 'pay' ? visit.pay : null;
  const besideGood = visit.pay?.with === 'looks_good' ? visit.pay : null;

  // Its day can't take place and the crew hasn't offered another one yet: there is no visit to keep.
  const noDay = visit.status === 'new_dates' && Boolean(visit.proposal) && visit.proposal?.dates.length === 0;

  // What each action does. One this page doesn't know is left out.
  const doing: Record<string, () => void> = {
    check_price: () => open('details'), edit_details: () => open('details'), reserve: () => open('reserve'), fix_card: () => open(extraOpen ? 'extra_card' : 'card'), access: () => open('access'), pick_date: () => open('dates'),
    report: () => void reportNow(), add_to_report: () => open('report'), leave: () => open('leave'), receipt: () => void receipt(),
    cancel_dates: () => open('drop'),
    gate_ready: () => void run('gate_ready', () => crewDays.gateReady(id, who), 'We told the crew.'),
    looks_good: () => void run('looks_good', () => crewDays.looksGood(id, who, besideGood ? chargeOk(besideGood) : undefined), undefined, Boolean(besideGood)),
    approve_extra: () => visit.extra && void run('approve_extra', () => crewDays.answerExtra(id, { id: visit.extra!.id, approve: true, total_cents: visit.extra!.total_cents }, who)),
    decline_extra: () => visit.extra && void run('decline_extra', () => crewDays.answerExtra(id, { id: visit.extra!.id, approve: false, total_cents: visit.extra!.total_cents }, who)),
    ask_another_day: () => document.getElementById('crew-day-thread')?.scrollIntoView({ behavior: 'smooth' }),
  };
  // Joining on the day itself. Once the crew is on its way or at work, or the visit went to another date, it is like any other.
  const walk = visit.walk_up && !(visit.walk_up.state === 'joined' && (state.key !== 'ready' || !visit.walk_up.title)) ? visit.walk_up : null;
  const hold: crewDays.CrewDayAction[] = walk?.state === 'price' && visit.quote && canReserve(visit) ? [{ key: 'reserve', label: `Review and hold ${dollars(visit.quote.total_cents)}`, style: 'primary' }] : [];
  const over = walk?.state === 'closed' || (!walk && visit.status === 'price_offered' && state.key === 'price_ready' && visit.paid_routes?.open !== false && !canReserve(visit));
  const actions = [...hold, ...visit.actions.filter((action) => doing[action.key] && !(walk && action.key === 'reserve') && !(cardAsked && !BEFORE_HOLD.includes(action.key))).map((action) => (over && action.key === 'leave' ? { ...action, label: 'Close my request' } : action))];
  const button = (action: crewDays.CrewDayAction) => (
    <button key={action.key} type="button" disabled={Boolean(busy)} onClick={doing[action.key]} className={action.style === 'primary' ? primaryButton : action.style === 'secondary' ? secondaryButton : `${quietButton} w-full`}><Busy on={busy === action.key}>{action.label}</Busy></button>
  );
  const claimable = who && getAuthToken() !== null;
  const claim = async () => {
    if (!who) return;
    setBusy('claim');
    try {
      window.location.replace(`/app/crew-days/bookings/${(await crewDays.claim(who)).booking_id}`);
    } catch (error) { setProblem(apiError(error).message); setBusy(''); }
  };
  const { quote, agreement, work } = visit;
  // Asked of this home as a step of its own; what it asked itself is answered by the crew.
  const asked = [openAsk(visit.asks, 'photo'), openAsk(visit.asks, 'address')].filter((ask): ask is crewDays.CrewDayAsk => ask !== null && ask.by === 'crew');
  const answerAsk = (ask: crewDays.CrewDayAsk, key: string, paths?: string[]) => { setAnsweredAsk(ask.id); void run(`ask_${key}`, () => crewDays.answerAsk(id, { id: ask.id, answer: key === 'send_photo' ? 'photo' : key === 'share' ? 'share' : 'no', ...(paths ? { photo_paths: paths } : {}) }, who), key === 'send_photo' ? 'The crew has your photo.' : key === 'share' ? 'The crew can see your address now.' : 'They can quote without it.'); };
  const items = quote?.items ?? agreement?.items ?? [];
  const total = quote?.total_cents ?? agreement?.total_cents ?? (cardAsked ? visit.walk_up?.total_cents : null) ?? null;
  const tax = quote?.tax_cents ?? agreement?.tax_cents ?? 0;
  const address = visit.address ? [visit.address.line, visit.address.city].filter(Boolean).join(', ') : null;
  if (sheet === 'reserve' && quote) return <Review visit={{ ...visit, quote }} who={who} onVisit={setVisit} onClose={closeReview} />;

  // Looking at finished work: what was sent, what was agreed, and the two answers always in view.
  const reviewing = Boolean(work) && visit.status === 'done' && visit.problem?.status !== 'open';
  // Paid, with nothing open: the page is the receipt first.
  const settled = ['paid', 'refunded'].includes(visit.status) && visit.problem?.status !== 'open';
  const main = actions.filter((action) => action.style !== 'quiet' && !(settled && action.key === 'receipt') && !((payWaits || bank || unsure) && action.key === 'fix_card' && visit.status === 'payment_failed'));
  const quiet = actions.filter((action) => action.style === 'quiet' && !(extraOpen && action.key === 'fix_card'));
  // Once there is an agreement, leaving it is a quiet line at the end, unless it is all there is to do.
  const quietLast = Boolean(agreement) && (main.length > 0 || settled || reviewing);
  const buttons = (list: crewDays.CrewDayAction[]) => list.map(button);
  // An answer with a clock on it, and the one after the work, stay in view whatever is being read.
  const answering = reviewing || Boolean(extraOpen);
  const can = visit.problem?.can;
  const offered = can?.answer ? visit.problem?.offer ?? null : null;
  const lower = offered?.kind === 'lower_price' ? offered.total_cents : null;
  const paidAlready = visit.status === 'paid';
  const cameBack = visit.problem?.return?.status === 'reported';
  // A yes that charges says how much, on the button that does it.
  const charges = !paidAlready && (cameBack ? agreement?.total_cents ?? null : lower);
  const besideYes = (cameBack ? (visit.pay?.with === 'answer' ? visit.pay : null) : offered?.pay) ?? null;
  const yes = cameBack ? (charges ? `It's right now, pay ${dollars(charges)}` : "Yes, it's right now") : offered?.kind === 'finish' ? 'Let them come back' : lower === null ? ''
    : lower === 0 ? 'Agree, I pay nothing' : besideYes ? besideYes.button : paidAlready ? `Agree to ${dollars(lower)} in all` : `Agree and pay ${dollars(lower)}`;
  const answers: [string, string, 'accept' | 'decline' | 'help', string][] = [...(yes ? [['accept', yes, 'accept', primaryButton] as [string, string, 'accept', string]] : []), ['decline', cameBack ? 'Still not right' : "I don't agree", 'decline', secondaryButton],
    ...(can?.help ? [['help', 'Ask Pantopus to step in', 'help', `${quietButton} w-full`] as [string, string, 'help', string]] : [])];
  const uncertain = unsure !== null && ['done', 'payment_failed'].includes(visit.status);
  // Reported meanwhile: that nothing is charged is what the page says then, and the payment waits for the report.
  const held = uncertain && visit.problem?.status !== 'open';
  const bankAsks = bank !== null && visit.problem?.status !== 'open';
  const column = 'contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5';
  const rows = [...(address ? [{ label: 'Home', value: address }] : []), ...items.map((item) => ({ label: item.label, value: dollars(item.price_cents) }))];
  const scope = quote?.scope || agreement?.scope;

  return (
    <div className={`mx-auto max-w-5xl px-4 ${who ? '' : besideRound} ${settled || !answering ? 'py-5 lg:py-8' : `pt-5 lg:py-8 ${aboveFoot}`}`}>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start lg:gap-10">
        <div className={column}>
          <div className="order-1 space-y-5">
            <div>
              <p className="text-sm font-semibold leading-5 text-app-text-secondary">{day.street_label}, {day.city}</p>
              <h1 className="mt-0.5 text-2xl font-bold leading-tight tracking-tight text-app-text">{reviewing ? 'Finished work' : day.service_label}</h1>
              <div className="mt-1.5">{visit.visit.off ? <p className="text-sm font-medium text-app-text-secondary"><s>{visit.visit.text}</s></p> : <When>{visit.visit.text}</When>}</div>
              {!visit.visit.off && day.standing && <p className="mt-1 text-sm leading-5 text-app-text-secondary">{day.standing.label}</p>}
            </div>
            <div ref={standing} tabIndex={-1} aria-live={visit.walk_up ? 'polite' : undefined} className="outline-none">{settled ? (
              <Card>
                <h2 className="flex items-center gap-2 text-xl font-bold leading-7 text-app-text">{visit.status === 'paid' ? <CircleCheck className="h-6 w-6 flex-none text-app-success" aria-hidden /> : <RotateCcw className="h-5 w-5 flex-none text-app-text-secondary" aria-hidden />}{state.title}</h2>
                <p className="mt-1 text-sm leading-5 text-app-text-strong">{day.service_label} by {crewName}. {state.body}</p>
                <div className="mt-3"><Rows rows={[...rows, ...(total !== null ? [{ label: totalLabel(tax), value: dollars(total), strong: true }] : []), ...(agreement ? [{ label: 'Paid with', value: agreement.card_text }] : []), ...(visit.refunded_cents > 0 ? [{ label: 'Refunded', value: dollars(visit.refunded_cents) }] : [])]} /></div>
                {visit.receipts && visit.receipts.length > 1 ? <div className="mt-4 space-y-2.5">{visit.receipts.map((one) => <button key={one.invoice_id} type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => void receipt(one)}><Busy on={busy === `receipt${one.invoice_id}`}>Receipt: {one.label}, {dollars(one.amount_cents)}</Busy></button>)}</div>
                  : actions.some((action) => action.key === 'receipt') && <div className="mt-4">{button({ ...actions.find((action) => action.key === 'receipt')!, style: 'secondary' })}</div>}
                <p className="mt-3 flex items-start gap-2 text-[0.8125rem] leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />Private to you. Other people in your home can&apos;t see it.</p>
                {/* The same stars and form as on the receipt. Whether this visit can be reviewed, and by whom, is the server's to say; a private link can't. Below the line about privacy: a review is public. */}
                {!who && visit.status === 'paid' && visit.receipt && day.crew && <HowWasIt businessId={day.crew.business_user_id} invoiceId={visit.receipt.invoice_id} className="mt-4 border-t border-app-border pt-4" />}
              </Card>
            ) : held && unsure ? <PayUnsure text={unsure.text} busy={busy === 'check'} onCheck={() => void checkPayment()} /> : walk ? <WalkUpState walk={walk} visit={visit} crewName={crewName} /> : over && state.deadline_at ? <NothingToReserve /> : <StateCard tone={state.tone} title={state.title} body={state.body} deadline={state.deadline_line}>{day.card?.progress && <><p className="mb-1.5 text-sm font-semibold text-app-text">{day.card.title}</p><Progress {...day.card.progress} /></>}</StateCard>}</div>
            {!held && (bankAsks ? <BankAsks pay={visit.pay ? { sum: dollars(visit.pay.total_cents), card: visit.pay.card_text } : null} busy={busy === 'pay'} problem={sheet ? '' : problem} onAsk={() => void payNow()} onOther={() => { setBank(null); open('card'); }} />
              : payWaits && <PayAgain pay={payWaits} busy={busy} onPay={() => void payNow()} onOther={() => open('card')}>{!sheet && problem ? <Problem>{problem}</Problem> : null}</PayAgain>)}
            {moveBank && needsCard(visit) && <BankAsks note="Your new day is kept meanwhile." pay={agreement ? { sum: dollars(agreement.total_cents), card: agreement.card_text } : null} busy={busy === 'move_bank'} problem={moveBankProblem} onAsk={() => void askMoveBank(moveBank)} onOther={() => { setMoveBank(null); open('card'); }} />}
            {visit.paid_routes && !visit.paid_routes.open && visit.paid_routes.text && !agreement && <StateCard tone="neutral" title="Reserving isn't open right now" body={visit.paid_routes.text} />}
            {!sheet && !answering && !bankAsks && !payWaits && problem !== walk?.text && !offered && !asked.some((ask) => ask.id === answeredAsk) && !(dateAsk && dateAsk.id === answeredAsk) && <Problem>{problem}</Problem>}
            {visit.extra && agreement && <ExtraAsked extra={visit.extra} agreed={agreement.total_cents} onOver={() => void read()}>
              <p className="text-sm leading-5 text-app-text-strong">{visit.extra.hold_text}</p>
              {actions.filter((action) => action.key === 'fix_card').map((action) => <button key={action.key} type="button" className={`${quietButton} -ml-3`} disabled={Boolean(busy)} onClick={doing.fix_card}>{action.label}</button>)}
            </ExtraAsked>}
            {visit.extra_last && !visit.extra && !settled && !work && <ExtraEnded last={visit.extra_last} />}
            {offered && <Card title={cameBack ? 'Is it fixed?' : 'Does this settle it?'}><div className="space-y-4">
              <OfferBody problem={visit.problem!} side="household" paid={paidAlready} />
              {besideYes && !uncertain ? <p className={`${who ? '' : besidePlus} text-sm font-medium leading-5 text-app-text`}>{besideYes.text} Your yes also closes this report.</p> : charges && !uncertain ? <p className="text-sm font-medium leading-5 text-app-text">Your yes closes this report and charges {dollars(charges)} to {agreement?.card_text ?? 'your card'} now.</p> : null}
              {!sheet && !uncertain && <Problem>{problem}</Problem>}
              {uncertain && unsure ? <PayUnsure text={unsure.text} busy={busy === 'check'} onCheck={() => void checkPayment()} /> : <><div className="space-y-2.5">
                {answers.map(([key, label, answer, look]) => <button key={key} type="button" className={look} disabled={Boolean(busy)} onClick={() => void run(key, () => crewDays.answerProblem(id, { answer, ...(answer === 'help' ? {} : { offer_id: offered.id, ...(offered.kind === 'lower_price' && answer === 'accept' && offered.total_cents !== null ? { total_cents: offered.total_cents } : {}), ...(besideYes && answer === 'accept' ? { charge_ok: chargeOk(besideYes) } : {}) }) }, who), undefined, Boolean(besideYes) && answer === 'accept')}><Busy on={busy === key}>{label}</Busy></button>)}
              </div>
              <p className="text-[0.8125rem] leading-5 text-app-text-secondary">Saying nothing never counts as a yes.</p></>}
            </div></Card>}
            {dateAsk && <AnotherDayAsked ask={dateAsk} busy={busy} problem={!sheet && answeredAsk === dateAsk.id ? problem : ''} onPress={pressDate} onCard={() => open('card')} />}
            {asked.map((ask) => <AskedOfHome key={ask.id} ask={ask} had={visit.request?.photos ?? []} busy={busy} problem={!sheet && answeredAsk === ask.id ? problem : ''} onTakeOut={(paths) => { setAnsweredAsk(ask.id); void run('photos', () => crewDays.setPhotos(id, paths, who), 'Removed, for the crew too.'); }} upload={(file) => crewDays.uploadVisitPhoto(id, file, 'request', who)} onAnswer={(key, paths) => answerAsk(ask, key, paths)} />)}
            {!answering && main.length > 0 && <div className="space-y-2.5">{buttons(main)}</div>}
            <VisitByItself visit={visit} />
            {!answering && !quietLast && quiet.length > 0 && <div className="space-y-1">{buttons(quiet)}</div>}
            {day.card && day.can_share && <div className="space-y-1.5"><button type="button" className={main.length ? secondaryButton : primaryButton} onClick={() => setSheet('share')}><Share2 className="h-4 w-4" aria-hidden />Share with a neighbor</button><p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">Sharing shows the public offer, never your visit.</p></div>}
          </div>
          {needsDay && otherDays && <div className="order-2">{otherDays}</div>}
          {visit.stop && <Card title="When they stopped" className="order-2"><p className="text-sm leading-5 text-app-text-strong">{visit.stop.at_text}{visit.problem?.offer || !visit.stop.reason_text || visit.state.body.includes(visit.stop.reason_text) ? '' : `. ${visit.stop.reason_text}`}</p>{visit.stop.hold_text && <p className="mt-1 text-sm leading-5 text-app-text-secondary">{visit.stop.hold_text}</p>}</Card>}
          {visit.existing_damage && <Card title="Damage the crew found first" className="order-3"><div className="space-y-3"><p className="text-[0.8125rem] leading-5 text-app-text-secondary">Noted before they started. Something not right about it? Write to them below.</p><p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{visit.existing_damage.note}</p><Photos photos={visit.existing_damage.photos} label="Photo of the damage" /></div></Card>}
          {visit.problem && (
            <CaseReport title={visit.problem.note ? 'Your report' : visit.stop ? 'What happens now' : 'Being looked at'} quiet={Boolean(visit.stop) && !visit.problem.note} problem={visit.problem} photos={visit.problem.photos} className="order-2">
              {visit.problem.money_text && <p className="mt-3 text-sm font-medium leading-5 text-app-text">{visit.problem.money_text}</p>}
              {can?.help && !offered && <button type="button" className={`${secondaryButton} mt-3`} disabled={Boolean(busy)} onClick={() => void run('help', () => crewDays.answerProblem(id, { answer: 'help' }, who), 'Pantopus support has it.')}><Busy on={busy === 'help'}>Ask Pantopus to step in</Busy></button>}
              {can?.withdraw && <button type="button" className={`${quietButton} mt-2 w-full`} disabled={Boolean(busy)} onClick={unpause}><Busy on={busy === 'unpause'}>It was a mistake. Unpause.</Busy></button>}
              {can?.appeal && <button type="button" className={`${secondaryButton} mt-3`} onClick={() => open('appeal')}>I don&apos;t agree with this decision</button>}
            </CaseReport>
          )}
          {visit.steps && visit.steps.length > 0 && !settled && !held && !cardAsked && <Card title="Step by step" className={reviewing ? 'order-7' : 'order-3'}><Steps steps={visit.steps} /></Card>}
          {visit.problem?.history && visit.problem.history.length > 0 && <Card title="What happened" className="order-3"><CaseHistory history={visit.problem.history} /></Card>}
          {work && <Card title={`What ${crewName} sent`} className="order-3"><div className="space-y-3"><Photos photos={work.photos} label="Photo of the finished work" lead /><p className="text-sm leading-5 text-app-text-strong">{work.summary}</p><p className="text-[0.8125rem] leading-5 text-app-text-secondary">{work.received_text ?? `Reported ${whenIn(work.done_at, day.timezone)}`}</p><p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />Only you, {crewName} and Pantopus support see these photos.</p></div></Card>}
          {!settled && !(work && total !== null) && (
            <Card title="What's included" className="order-5"><Checks items={day.included} />
              <div className="mt-3 space-y-2">{day.excluded.length > 0 && <Term name="Extra">{day.excluded.join('. ')}.</Term>}{day.prep_note && !work && <Term name="Before the visit">{day.prep_note}</Term>}{day.rain_date && !work && <Term name="Rain date">{day.rain_date.text}</Term>}</div></Card>
          )}
          {visit.asks?.some((ask) => !['open', 'offered', 'moving'].includes(ask.state)) && <div className="order-2 empty:hidden"><AskEnded asks={visit.asks} /></div>}
          {visit.can_share_address && !asked.some((ask) => ask.kind === 'address') && (
            <div className="order-2"><Choice type="checkbox" checked={Boolean(visit.address_shared)} disabled={Boolean(busy)} onChange={() => void run('share_address', () => crewDays.shareAddress(id, !visit.address_shared, who), visit.address_shared ? 'Your address is closed to the crew.' : 'The crew can see your address for this price.')}
              title="Let the crew see my address for this price" detail="It helps them look at your home before they answer. You can turn it off any time." /></div>
          )}
          {visit.request && ['price_pending', 'waitlisted'].includes(visit.status) && !asked.some((ask) => ask.kind === 'photo') && (
            <Card title="Photos for your price" className="order-2">
              <p className="mb-3 text-sm leading-5 text-app-text-secondary">Optional. They help the crew price your home. Only the crew and Pantopus see them.</p>
              <PhotoPicker label="Add photos" max={3} photos={visit.request.photos} send={(file) => crewDays.uploadVisitPhoto(id, file, 'request', who)} onPhotos={(next) => void run('photos', () => crewDays.setPhotos(id, next.map((p) => p.path), who))} />
            </Card>
          )}
        </div>
        <div className={column}>
          {total !== null && !settled && (
            <Card title={work ? 'What you agreed' : agreement && !cardAsked ? 'Your visit' : 'Your price'} className="order-4">
              {work && <div className="mb-3"><Checks items={day.included} /></div>}
              <Rows rows={[...rows, { label: totalLabel(tax), value: dollars(total), strong: true }, ...(agreement && !held ? agreement.holds && agreement.holds.length > 1 ? agreement.holds.map((hold) => ({ label: `${hold.label}, ${agreement.card_text}`, value: `${dollars(hold.amount_cents)}, ${hold.state_text.charAt(0).toLowerCase()}${hold.state_text.slice(1)}` })) : [{ label: agreement.card_text, value: agreement.card_status }] : [])]} />
              {scope && <p className="mt-3 text-sm leading-5 text-app-text-strong">{scope}</p>}
            </Card>
          )}
          {visit.reminder && <div className="order-4"><SeasonReminder reminder={visit.reminder} onChange={async (on, months) => setVisit((await crewDays.setReminder(id, { on, months }, who)).booking)} /></div>}
          {/* From a server that doesn't say when yet. */}
          {settled && visit.status === 'paid' && !visit.is_guest && visit.reminder === undefined && (
            <div className="order-4"><Choice type="checkbox" checked={visit.remind_next_season} onChange={() => void run('remind', () => crewDays.remindNextSeason(id, !visit.remind_next_season, who))} title="Remind me next season" detail="We ask first. Nothing is ever booked for you." /></div>
          )}
          {visit.hear_again && <div className="order-4"><Choice type="checkbox" checked={visit.hear_again.on} onChange={() => void hear(!visit.hear_again?.on)} title={visit.hear_again.title} detail={visit.hear_again.text} />{unheard && <div className="mt-2"><Problem>{unheard}</Problem></div>}</div>}
          {settled && visit.status === 'paid' && !who && <div className="order-4"><HomeSave bookingId={id} /></div>}
          {settled && quiet.length > 0 && <Card title="Something wrong?" className="order-4"><p className="mb-3 text-sm leading-5 text-app-text-secondary">Tell Pantopus support about this visit. {crewName === 'the crew' ? 'The crew' : crewName} sees it too, so they can put it right.</p><div className="space-y-2">{quiet.map((action) => button({ ...action, style: 'secondary' }))}</div></Card>}
          {!needsDay && otherDays && <div className="order-8">{otherDays}</div>}
          {visit.who_sees && visit.who_sees.length > 0 && !settled && !cardAsked && <WhoSees lines={visit.who_sees} className="order-5" />}
          <div id="crew-day-thread" className="order-6 scroll-mt-4"><Card title={`Messages with ${crewName}`}>
            <Thread items={visit.thread} plainQuotes={cardAsked || over} side="household" other={crewName} canWrite={visit.can_message} onSend={async (text) => setVisit((await crewDays.sendMessage(id, text, who)).booking)} />
            {visit.can_message && actions.some((action) => action.key === 'access') && <p className="mt-2 text-xs leading-4 text-app-text-secondary">Keep gate codes out of messages. Add them under access instructions.</p>}
          </Card></div>
          {day.crew && <Card className="order-7"><CrewLine crew={day.crew} href={day.crew.username ? `/b/${day.crew.username}` : null} /></Card>}
          {((visit.calendar && !visit.walk_up) || (day.can_share && !day.card)) && (
            <div className="order-8 space-y-1.5">
              <div className="flex flex-wrap gap-2.5">
                {visit.calendar && !visit.walk_up && <button type="button" className={`${secondaryButton} !w-auto min-w-[min(9rem,100%)] flex-1`} onClick={() => saveBlob(calendarFile(visit), 'crew-day.ics')}><CalendarPlus className="h-4 w-4" aria-hidden />Add to calendar</button>}
                {day.can_share && !day.card && <button type="button" className={`${secondaryButton} !w-auto min-w-[min(9rem,100%)] flex-1`} onClick={() => setSheet('share')}><Share2 className="h-4 w-4" aria-hidden />Share invitation</button>}
              </div>
              {day.can_share && !day.card && <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">Sharing shows the public offer, never your visit.</p>}
            </div>
          )}
          {who && visit.contact?.email && <p className="order-9 flex items-start gap-2 text-sm leading-5 text-app-text-secondary"><Mail className="mt-0.5 h-4 w-4 flex-none" aria-hidden /><span className="min-w-0 break-words">Updates go to {visit.contact.email}. Your private link is in them.{visit.contact.link_text && ` ${visit.contact.link_text}`}{visit.contact.can_change_email && <button type="button" className={`${quietButton} -ml-3 !flex`} onClick={() => open('updates')}>{visit.contact.email_change ? 'Enter the code for your new email' : 'Send it again, or change the email'}</button>}</span></p>}
          {who && agreement && (
            <Card title="Keep this in one place" className="order-10">
              <p className="mb-3 text-sm leading-5 text-app-text-secondary">This page is private to whoever has its link. With a free Pantopus account, your visits and receipts are together. Use the same email address.</p>
              {claimable ? <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => void claim()}><Busy on={busy === 'claim'}>Save this visit to my account</Busy></button>
                : <div className="flex gap-2"><Link className={secondaryButton} href={authPageHref('/register', '/app/crew-days')} onClick={() => keepClaim(who)}>Create an account</Link><Link className={secondaryButton} href={authPageHref('/login', '/app/crew-days')} onClick={() => keepClaim(who)}>Sign in</Link></div>}
            </Card>
          )}
          {agreement && !settled && <div className="order-11 flex flex-wrap justify-between gap-x-4"><Link href="/help" className={quietButton}>Get help</Link>{visit.can_ask_date && !cardAsked && <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('another_day')}>Ask for another day</button>}{quietLast && quiet.map((action) => <button key={action.key} type="button" disabled={Boolean(busy)} onClick={doing[action.key]} className={quietButton}><Busy on={busy === action.key}>{action.label}</Busy></button>)}</div>}
          {answering && <div className={`order-12 ${footBar} ${who ? '' : besidePlus} space-y-2 lg:order-5`}>{!sheet && !(dateAsk && dateAsk.id === answeredAsk) && <Problem>{problem}</Problem>}{besideGood && !held && <p className="text-sm font-medium leading-5 text-app-text">{besideGood.text}</p>}{buttons(held ? main.filter((action) => action.key !== 'looks_good') : main)}</div>}
        </div>
      </div>

      {who && visit.contact && <WhereUpdatesGo visit={visit} who={who} open={sheet === 'updates'} onClose={() => setSheet(null)} onVisit={setVisit} onToken={(token) => onToken?.(token)} onGone={(why) => onGone?.(why)} />}
      {quote || day.can_share ? <ShareSheet day={day} open={sheet === 'share'} onClose={() => setSheet(null)} /> : null}
      <BottomSheet open={sheet === 'card'} onClose={() => setSheet(null)} title={cardAsked ? 'Try another card' : visit.status === 'payment_failed' ? 'Pay with another card' : 'Update your card'} subhead={cardAsked && total !== null ? `We hold ${dollars(total)} on it now and charge it after the work.` : agreement?.card_change_text} tall fill className={longSheet}>
        <div className="pb-4"><CardForm bookingId={id} who={who} button={visit.status !== 'payment_failed' ? 'Use this card' : visit.pay ? `Pay ${dollars(visit.pay.total_cents)}` : total !== null && agreement?.card_change_text.includes(dollars(total)) ? `Pay ${dollars(total)}` : 'Pay with this card'} send={useCard} bankNote={cardAsked ? APPROVE_SOON : undefined} onOver={(message) => void crewDays.readVisit(id, who).then((r) => notJoined(r.booking, { message, code: 'TIME_TAKEN' })).catch(() => {})} onDone={(booking) => { setVisit(booking); setSheet(null); showStanding(); }} onUnsure={visit.status === 'payment_failed' ? (error) => notKnown(error, true) : undefined} /></div>
      </BottomSheet>
      <BottomSheet open={sheet === 'extra_card' && Boolean(visit.extra)} onClose={() => setSheet(null)} title="Another card for the extra work" subhead={visit.extra ? `Only ${dollars(visit.extra.additional_cents ?? visit.extra.amount_cents)} more is held on it. Your first card stays as it is.` : undefined} tall fill className={longSheet}>
        {visit.extra && <div className="space-y-4 pb-4"><TimeLeft expiresAt={visit.extra.expires_at} serverNow={visit.extra.server_now} expiresText={visit.extra.expires_text} onOver={() => { setSheet(null); void crewDays.readVisit(id, who).then((r) => setVisit(r.booking)).catch(() => {}); }} />
          <CardForm bookingId={id} who={who} button={`Approve ${dollars(visit.extra.additional_cents ?? visit.extra.amount_cents)} more`} send={(setupId) => crewDays.answerExtra(id, { id: visit.extra!.id, approve: true, total_cents: visit.extra!.total_cents, setup_intent_id: setupId }, who)} onDone={(booking) => { setVisit(booking); setSheet(null); }} /></div>}
      </BottomSheet>
      <BottomSheet open={sheet === 'appeal'} onClose={() => setSheet(null)} title="Ask for a second look" subhead="Somebody at Pantopus reads both sides again. You can ask once.">
        <form className="space-y-4 pb-4" noValidate onSubmit={(e) => { e.preventDefault(); if (!note.trim()) { setPressed(true); toFirstMissing(e.currentTarget); return; } void run('appeal', () => crewDays.appealProblem(id, note.trim(), who), 'We have it. A person looks again.'); }}>
          <Field label="What did we miss?" error={pressed && !note.trim() ? 'Say what should be looked at again.' : null}>{(p) => <TextArea {...p} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'appeal'}>Send</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'details'} onClose={() => setSheet(null)} title={visit.request ? 'Change my details' : 'Check my price'} tall fill className={longSheet}>
        <form className="space-y-5 pb-4" onSubmit={(e) => { e.preventDefault(); if (missing) { setProblem(missing); return; } void run('details', () => crewDays.setDetails(id, detailsOf(draft), who)); }}>
          <HomeDetails code={day.code} options={day.price_options} addOns={day.add_ons} draft={draft} onDraft={setDraft} onReady={(next) => setMissing(next)} disabled={Boolean(busy)} />
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'details'}>Continue</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'access'} onClose={() => setSheet(null)} title="Access instructions">
        <form className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); void run('access', () => crewDays.setAccess(id, note.trim(), who), note.trim() ? 'Saved for the crew.' : 'Removed.'); }}>
          <Field label="Gate, pets, parking" hint="Only the people on the route see this, from the evening before. It's deleted when the work is done.">{(p) => <TextArea {...p} autoFocus maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="The side gate will be unlocked." />}</Field>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy) || (!note.trim() && !visit.access.note)}><Busy on={busy === 'access'}>{note.trim() || !visit.access.note ? 'Save instructions' : 'Remove instructions'}</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'another_day' && Boolean(visit.can_ask_date)} onClose={() => { setProblem(''); setSheet(null); }} title="Ask for another day" tall>
        {visit.can_ask_date && <AskForAnotherDay can={visit.can_ask_date} crewName={crewName} typed={wished.current} busy={busy === 'date_ask'} problem={problem} onEdit={() => setProblem('')} onAsk={(dates, words) => { const shown = visit.can_ask_date!; void run('date_ask', () => crewDays.askDate(id, { dates, ...(words ? { note: words } : {}), card_ok: { total_cents: shown.total_cents, card_last4: shown.card_last4 } }, who).then((r) => { wished.current = {}; return r; }), 'Asked. Your visit stays until they agree.'); }} />}
      </BottomSheet>
      <MoveQuestion day={askedDay} stands={!needsDay} busy={busy === 'instead'} onMove={(one) => void moveTo(one)} onClose={() => setAskedDay(null)} />
      <BottomSheet open={sheet === 'dates' && Boolean(visit.proposal)} onClose={() => setSheet(null)} title="Pick a date" subhead={visit.proposal ? `Same ${dollars(agreement?.total_cents ?? 0)}. Answer by ${visit.proposal.deadline_text}.` : undefined}>
        {visit.proposal && (
          <div className="space-y-3 pb-4">
            {visit.proposal.dates.map((d) => <Choice key={d.date} name="crew-day-date" checked={choice === d.date} onChange={() => setChoice(d.date)} title={d.date_text} detail={d.window_text} />)}
            {visit.proposal.card_text && <p className="text-sm font-medium leading-5 text-app-text">{visit.proposal.card_text}</p>}
            <Problem>{problem}</Problem>
            <button type="button" className={primaryButton} disabled={Boolean(busy) || !choice} onClick={() => void run('dates', () => crewDays.pickDate(id, visit.proposal!.id, choice, who), 'New date saved at the same price.')}><Busy on={busy === 'dates'}>Book this date</Busy></button>
            {instead.length > 0 && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => { setSheet(null); toOtherDays(); }}>See {crewName}&apos;s other days</button>}
            <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={doing.cancel_dates}>None of these, cancel free</button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={sheet === 'report'} onClose={() => setSheet(null)} title={visit.problem?.status === 'open' && visit.problem.note ? 'Add to your report' : "What's wrong?"} subhead={visit.status === 'paid' ? 'Pantopus support takes it from here.' : visit.problem?.status === 'open' ? 'The charge is paused. Take your time with the details.' : visit.status === 'done' ? 'Sending this pauses the charge for your home.' : 'The crew and Pantopus support hear about it.'} tall>
        <form className="space-y-4 pb-4" noValidate onSubmit={(e) => { e.preventDefault(); if (!choice || !note.trim()) { setPressed(true); toFirstMissing(e.currentTarget); return; } void run('report', () => crewDays.reportProblem(id, { kind: choice, note: note.trim(), photo_paths: photos.map((p) => p.path) }, who)); }}>
          {!(visit.problem?.status === 'open' && visit.problem.note) && <div className="space-y-2" role="radiogroup" aria-label="What went wrong" data-missing={pressed && !choice ? 'true' : undefined}>{pressed && !choice && <p className="text-[0.8125rem] leading-5 text-app-error">Pick what went wrong.</p>}{visit.problem_kinds.map((kind) => <Choice key={kind.key} name="crew-day-problem" checked={choice === kind.key} onChange={() => setChoice(kind.key)} title={kind.label} />)}</div>}
          <Field label="What happened?" error={pressed && !note.trim() ? 'Say what happened, so it can be put right.' : null} hint={`${crewName} sees this too, so they can put it right.`}>{(p) => <TextArea {...p} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <PhotoPicker label="Add photos" max={4} photos={photos} onPhotos={setPhotos} send={(file) => crewDays.uploadVisitPhoto(id, file, 'problem', who)} />
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'report'}>{visit.problem?.status === 'open' ? visit.problem.note ? 'Add to my report' : 'Send my report' : visit.status === 'paid' ? 'Send my report' : 'Report and pause the charge'}</Busy></button>
          {can?.withdraw && <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={unpause}><Busy on={busy === 'unpause'}>It was a mistake. Unpause.</Busy></button>}
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'leave' || (sheet === 'drop' && Boolean(visit.proposal))} onClose={() => setSheet(null)} title={noDay ? 'End it free?' : agreement ? 'Cancel your visit?' : 'Close your request?'}>
        <div className="space-y-3 pb-4">
          <p className="text-sm leading-5 text-app-text-strong">You pay nothing. {noDay ? `${crewName} can't offer you another day after that.` : agreement ? 'Your spot is released, and nobody else\'s price changes.' : 'You can ask again while booking is open.'}</p>
          <Problem>{problem}</Problem>
          <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('leave', () => (sheet === 'drop' ? crewDays.pickDate(id, visit.proposal!.id, 'cancel', who) : crewDays.leave(id, who)))}><Busy on={busy === 'leave'}>{noDay ? 'Yes, end it free' : agreement ? 'Yes, cancel free' : 'Yes, close it'}</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>{noDay ? 'Wait for another day' : agreement ? 'Keep my visit' : 'Keep it open'}</button>
        </div>
      </BottomSheet>
    </div>
  );
}
