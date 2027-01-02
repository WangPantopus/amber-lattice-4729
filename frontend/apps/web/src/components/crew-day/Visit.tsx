'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import Link from 'next/link';
import { CalendarPlus, CircleCheck, Lock, Mail, RotateCcw, Share2 } from 'lucide-react';
import { crewDays, getAuthToken, guestCheckout } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import HowWasIt from '@/components/reviews/HowWasIt';
import { saveBlob } from '@/lib/saveBlob';
import { authPageHref } from '@/lib/auth-utils';
import { AnotherDayAsked, AskForAnotherDay, ReadAgain, type AskTyped } from './AnotherDay';
import AskLine from './AskLine';
import { AskEnded, AskedOfHome, openAsk, openDateAsk } from './Asks';
import { VisitByItself } from './ByItself';
import CardForm, { BankChoice, READ_AGAIN, UseTypedCard, approveWithBank, bankReview, withdrawalFor } from './CardForm';
import { CaseHistory, CaseReport, OfferBody } from './Case';
import { ExtraAsked, ExtraEnded, TimeLeft } from './Extra';
import { PackageSummary, ProofLabels, answersOf } from './PackageAnswers';
import HomeDetails, { detailsOf, emptyDraft, type HomeDraft } from './HomeDetails';
import GuestRating from './GuestRating';
import HomeSave from './HomeSave';
import { BankAsks, BankRefused, ON_ITS_WAY, PayAgain, PayUnsure, chargeOk, noAnswer, turnedAway } from './PayAgain';
import PhotoPicker, { type PickedPhoto } from './PhotoPicker';
import Review from './Review';
import ShareSheet from './ShareSheet';
import WalkUpState, { APPROVE_SOON, HOLD_GOES, NothingToReserve, canReserve, packageRepriced } from './WalkUp';
import WhereUpdatesGo from './WhereUpdatesGo';
import { goneLink, type GoneLink } from './LinkAgain';
import SeasonReminder from './SeasonReminder';
import Thread from './Thread';
import { calendarFile, keepClaim } from './visitExtras';
import { useShown } from './newest';
import OtherDays, { MoveQuestion, otherDaysOf } from './OtherDays';
import { CANT_TELL, CHANGED_HERE, Elsewhere, NotKnown, NotMine, NotStarted, answeredTap, approvedTap, arrived, asShownForCard, askedSum, asksBank, askingAs, beforeAgain, canFinish, cardOn, cardStatusOnly, closedTap, dropTap, endOf, endedTap, isPerson, keepReadFirst, lostTap, mustReadFirst, noteTap, pendingCard, putBackTap, personOf, rereadTap, sameTerms, sending, travelling, tryOf, visitOf, type SentTap } from './lostTap';
import { Busy, Card, Checks, Choice, CrewLine, Field, Photos, Problem, Progress, Rows, StateCard, Steps, Term, TextArea, When, WhoSees, aboveFoot, besidePlus, besideRound, dollars, estimateNote, footBar, footBarAtRest, isPriced, longSheet, priceRows, primaryButton, quietButton, secondaryButton, toFirstMissing, TOTAL_UNKNOWN, useTyping, whenIn, CreditLine } from './parts';

type Visit = crewDays.CrewDayVisit;
const CARD_STATUS = "We can't confirm this card change. Check the visit before doing anything else.";
const BANK_UNSURE = "Your bank's approval is done, but we don't know yet how it ended. Look at your visit before you press again.";
const LOOK_FIRST = 'Your visit changed since you pressed, so nothing was sent again. Look at it before you use a card.';
/** No answer that says what became of it. */
const NO_VISIT: GoneLink = { why: 'unknown', title: 'Visit unavailable', text: 'Please check your visit link.' };
/** Errors of the reading itself. The same status from another question (a tap's number) says nothing about who may see the visit. */
const readingErrors = new WeakSet<object>();
const readPage = (id: string, who: crewDays.CrewDayHousehold) => crewDays.readVisit(id, who).catch((error: unknown) => { if (error && typeof error === 'object') readingErrors.add(error); throw error; });
/** What the page said of a cancel that had no answer. It is over as soon as the visit says more. */
const LEAVE_UNHEARD = ["We didn't hear back. Your visit still stands, as this page shows. You can try again.", "We didn't hear back, so we don't know yet whether this is canceled. This page looks again by itself."];
const isShut = (error: unknown) => Boolean(error && typeof error === 'object' && readingErrors.has(error)) && [401, 403, 404, 410].includes(apiError(error).status ?? 0);
const pendingCardText = (tap: SentTap, became: crewDays.CrewDayTry | null) =>
  tap.numbered && became?.id === tap.id && became.known === false && became.again === false ? became.text : null;
const waitsForBank = ({ state, bank, status, pay }: Visit) => state.key === 'bank_pays' || Boolean(bank && bank.state !== 'can_choose'
  && !(status === 'payment_failed' && ['failed', 'returned'].includes(bank.state) && pay?.with === 'pay'));

/** The chosen account can pay as agreed once the home says that the work looks good: the server leaves that answer out while the bank payment waits. */
const bankPaysOnYes = ({ status, state, bank, actions }: Visit) => status === 'done' && state.key !== 'bank_pays' && bank?.state === 'chosen' && actions.some((action) => action.key === 'looks_good');

/** What a card form is opened for, as far as its words and its button go. */
const cardAsk = (page: Visit) => JSON.stringify([page.status, page.agreement?.total_cents, page.agreement?.card_change_text, page.pay?.with, page.pay?.total_cents, page.yes?.card?.shown, page.yes?.card?.text, page.walk_up?.state,
  page.visit?.date, page.problem?.status, page.actions.some((action) => action.key === 'fix_card')]);

/** A new typed form is for the very same offer, including the server's current permission to change the card. */
function cardOffer(page: Visit) {
  const terms = page.yes?.card;
  const walk = page.walk_up;
  if (!terms?.shown?.trim() || !terms.text?.trim() || !Number.isSafeInteger(terms.total_cents) || terms.total_cents <= 0 || terms.currency !== 'usd'
    || !Array.isArray(page.tries) || !page.tries.includes('card') || !page.day?.id || !page.visit?.date
    || !Array.isArray(page.actions) || !page.actions.some((action) => action.key === 'fix_card')
    || page.actions.some((action) => action.key === 'approve_extra') || page.problem?.status === 'open' || waitsForBank(page)
    || !['booked', 'on_the_way', 'payment_failed'].includes(page.status)) return null;
  // Closing new reservations leaves existing payments due. At the truck, only a visit that
  // already joined can owe one. Its original price and the amount still due may differ.
  if (!page.agreement || (walk != null && (walk.state !== 'joined' || page.status !== 'payment_failed'))) return null;
  if (page.pay && (page.pay.with !== 'pay' || page.pay.total_cents !== terms.total_cents)) return null;
  return JSON.stringify([page.id, page.is_guest, page.day.id, page.status, page.visit.date, page.visit.window_start, page.visit.window_end,
    terms.shown, terms.total_cents, terms.currency, terms.text, walk?.state, walk?.total_cents, walk?.card_text, page.agreement, page.pay, page.bank]);
}

/** A tap that takes money or holds it, and isn't over. `text`: the server's sentence about it. */
type Doubt = { tap: SentTap; text: string | null; /** The server said of this very number that its bank took nothing for the visit itself (paid extra work can have gone through): another price may be agreed to meanwhile. */ bankAnswered?: boolean };
/** An answer with the visit, and with what became of a tap that has a number. `byPage`: only the visit itself can tell. `onItsWay`: nobody asked, its request is still open. */
type Heard = { booking: Visit; try?: crewDays.CrewDayTry; byPage?: boolean; onItsWay?: boolean; /** The server's own no to this press. */ refused?: string };
type Sheet = 'reserve' | 'debit' | 'card' | 'details' | 'access' | 'dates' | 'report' | 'leave' | 'drop' | 'share' | 'extra_card' | 'appeal' | 'updates' | 'another_day' | null;

/** What the page newly says after a tap: how the extra work ended, or where the visit stands now. Empty when neither changed. */
const newsOf = (was: Visit, now: Visit) => {
  if (was.extra && !now.extra && now.extra_last) return now.extra_last.text;
  return was.state.title === now.state.title && was.state.body === now.state.body ? '' : `${now.state.title.replace(/\.$/, '')}. ${now.state.body}`;
};
/** Whether the server offers terms for a date at this moment. */
const offersDate = (visit: Visit) => Boolean(visit.yes?.date || visit.yes?.new_date);
/** Exactly the terms that stood beside the button. */
const yesTo = (terms: crewDays.CrewDayYesTerms): crewDays.CrewDayYes => ({ shown: terms.shown, total_cents: terms.total_cents });

/** The bank would have been asked again for something that is another one by now. */
const TERMS_CHANGED = "The amount, the card or something else about this visit changed, so your bank wasn't asked. Please read it again.";
/** How often an open page looks again: sooner while something is about to happen. */
const EVERY_MS = 20_000;
const SOON_MS = 4_000;
/** What a home can do while its card is still being asked: there is nothing yet to prepare or report. */
const BEFORE_HOLD = ['fix_card', 'leave'];

/**
 * One household's visit: the agreement as it stands, what happens next, whose move it is and by when, and the private
 * conversation. The same page for a guest (`who`: their private link's token) and an account (null). Everything it says
 * and offers is the server's.
 */
export default function VisitPage({ first, who, onGone, onToken, onReload }: { onReload?: (message: string) => void; first: Visit; who: crewDays.CrewDayHousehold; onGone?: (why: GoneLink) => void; /** The visit has another private link from now on. */ onToken?: (token: string) => void }) {
  const [visit, keepVisit, begin] = useShown(first);
  // Whose page this is. After somebody else signed in, in whatever tab, nothing goes out from here, and no answer to it is shown.
  const [person] = useState(() => personOf(who));
  const mine = useCallback(() => isPerson(who, person), [who, person]);
  const unknown = person === null ? CANT_TELL : undefined;
  const ours = useMemo(() => askingAs(mine, unknown), [mine, unknown]);
  const setVisit = useCallback((next: SetStateAction<Visit>) => { if (mine()) keepVisit(next); }, [mine, keepVisit]);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState('');
  const [unsent, setUnsent] = useState(false);
  const typing = useTyping(unsent);
  const [problem, setProblem] = useState('');
  /** Said to a screen reader after a tap that has no words of its own. */
  const [news, setNews] = useState('');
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
  // `before`: the visit as it came with the bank's question.
  const [bank, setBank] = useState<{ approve: crewDays.CrewDayApprove; before: Visit } | null>(null);
  // An approval is only for what it was given for: once another card, sum or term stands on the page it is over, and that asks for a yes of its own.
  const debit = visit.bank;
  // A saved bank instruction can outlive the ability to start a debit. Even a done visit may
  // still advertise an ordinary card charge. Only an explicit withdrawal changes that choice.
  const bankWaits = waitsForBank(visit);
  const bankReady = bankPaysOnYes(visit);
  const reconciling = bankWaits && !bankReady && ['done', 'payment_failed'].includes(visit.status)
    && visit.state.key !== 'bank_pays' && visit.problem?.status !== 'open';
  const bankStands = !bankWaits && bank !== null && (busy === 'pay' || sameTerms(bank.before, visit));
  useEffect(() => { if (bank && !bankStands) setBank(null); }, [bank, bankStands]);
  // A tap whose end isn't known, also from before a reload. Only what the server says of that very tap ends it, never the clock.
  const [unsure, setUnsure] = useState<Doubt | null>(() => { const tap = lostTap(first.id, who); return tap && { tap, text: null }; });
  // Show the unresolved change separately even if the visit was paid or refunded by another request.
  const statusOnly = Boolean(unsure?.tap.numbered && (unsure.tap.statusOnly || (unsure.tap.way === 'card' && !unsure.tap.ended)));
  const doubt = useRef(unsure);
  const setDoubt = useCallback((next: Doubt | null) => { doubt.current = next; setUnsure(next); }, []);
  const standing = useRef<HTMLDivElement>(null);
  const { id } = visit;
  const { day, state } = visit;
  const crewName = day.crew?.name ?? 'the crew';
  // The backup date is for a visit that stands on the day's own date. One that moved, to it or elsewhere, isn't in that rain.
  const rainDate = visit.visit.date === day.service_date ? day.rain_date : null;
  // A date was refused because its terms are others by now: `read`, the visit couldn't be read after it; `terms`, it was, and the server offers none at this moment.
  const [unread, setUnread] = useState<'read' | 'terms' | null>(null);
  const wasRead = useCallback((booking: Visit) => setUnread((now) => (now === 'terms' && !offersDate(booking) ? now : null)), []);
  // The words of a tap that was refused because another one was still under way: they go with their reason.
  const waitingWords = useRef('');
  // The days and words of an ask that wasn't sent yet.
  const wished = useRef<AskTyped>({});
  const [askedDay, setAskedDay] = useState<crewDays.CrewDayOtherDay | null>(null);
  const [moveBank, setMoveBank] = useState<{ approve: crewDays.CrewDayApprove; before: Visit } | null>(null);
  const [moveProblem, setMoveProblem] = useState('');
  const [hiddenDay, setHiddenDay] = useState<string | null>(null);
  const otherBox = useRef<HTMLDivElement>(null);
  const working = useRef(false);
  working.current = Boolean(busy || askedDay) || sheet === 'debit' || sheet === 'reserve' || sheet === 'card' || sheet === 'extra_card' || sheet === 'updates';
  // An answer to a question that went out with the link before says nothing about this one.
  const key = useRef(who);
  key.current = who;
  const asking = useRef(false);
  const reservable = useRef(false);
  const repriced = packageRepriced(visit);
  reservable.current = !statusOnly && canReserve(visit) && !repriced;
  asking.current = bankStands;

  // Discard this setup. Keep just the tap and its status across reloads, never card details or server text.
  const keepCardStatus = useCallback((tap: SentTap, text?: string | null) => {
    const previous = doubt.current?.tap.id === tap.id ? doubt.current : null;
    if (!previous?.tap.statusOnly) {
      setBank(null);
      setMoveBank(null);
      setSheet((open) => open === 'card' || open === 'reserve' ? null : open);
      setProblem('');
    }
    const kept = endedTap(id, who, { ...tap, statusOnly: previous?.tap.statusOnly ?? tap.statusOnly ?? 'read' });
    setDoubt({ tap: kept, text: text || (previous?.tap.statusOnly ? previous.text : null) });
  }, [id, who, setDoubt]);
  /** What the server says of a tap. True once a new one may be offered. */
  const endTap = useCallback((tap: SentTap, heard: Heard) => {
    // While its own answer is on its way its note stays, also when another tap paid the visit.
    const became = tryOf(heard);
    if (pendingCard(tap, became)) {
      setDoubt({ tap, text: pendingCardText(tap, became), bankAnswered: became?.id === tap.id && became.bank_answered === true });
      return false;
    }
    if (cardStatusOnly(tap, became)) {
      const settledText = tap.statusOnly !== 'duplicate' && became?.id === tap.id && became.outcome === 'refused'
        && became.known === true && became.again === false ? became.text : null;
      keepCardStatus(tap, settledText);
      return false;
    }
    const end = heard.onItsWay ? 'open' : endOf(tap, heard.booking, became, Boolean(heard.byPage));
    if (end === 'over') {
      dropTap(id, tap);
      const neutral = tap.statusOnly === 'duplicate' ? (doubt.current?.tap.id === tap.id && doubt.current.text) || CARD_STATUS : '';
      if (doubt.current?.tap.id === tap.id) setDoubt(null);
      // Nothing is open at the bank: said as it is, and "again" only while the visit still asks for it.
      const { booking } = heard;
      const lost = heard.byPage && tap.about === 'pay' && !tap.numbered && !tap.ended && booking.no_payment_open === true && booking.status !== 'paid' ? `We see no open payment for this visit.${booking.status === 'payment_failed' && asksBank(booking) ? ' You can try again.' : ''}` : '';
      // What was said while it waited is over with it. A decline's own sentence stays, and so do the words about a card change nobody can confirm.
      setProblem((now) => neutral || lost || (heard.booking.status === 'paid' || (now && now === waitingWords.current) ? '' : now));
      return true;
    }
    setDoubt({ tap: end === 'ended' ? endedTap(id, who, tap) : tap, text: heard.onItsWay ? ON_ITS_WAY : tap.closed ? null : tryOf(heard)?.text ?? null, bankAnswered: !heard.onItsWay && became?.id === tap.id && became.bank_answered === true });
    return false;
  }, [id, who, setDoubt, keepCardStatus]);
  // This page was left: what it has not sent yet isn't under way any more.
  const left = useRef(new AbortController());
  useEffect(() => { const page = new AbortController(); left.current = page; return () => page.abort(); }, []);
  const awaited = useRef(new Set<string>());
  const readAgain = useRef(() => {});
  /**
   * The visit, and what became of the tap in doubt: its number is settled at the server, and one that never arrived is closed there in the same step. Without a number, or at a server
   * that knows none, the visit itself has to tell. Answers with the tap it speaks of. `pressed`: somebody asks, so the payment company may be asked too.
   */
  const lookUp = useCallback(async (tap: SentTap, /** Somebody pressed the button that names what their bank approved. Nothing else sends the bank's word once more. */ finish: boolean): Promise<{ tap: SentTap; heard: Heard }> => {
    // Another person by now: their sign-in asks nothing about this tap.
    if (tap.raw === undefined && personOf(who) !== tap.session) throw new NotMine();
    // Under way in this very moment, here or in another tab: asking would close it. Once its line is over the visit is read again.
    if (await travelling(tap)) {
      if (!awaited.current.has(tap.id)) { awaited.current.add(tap.id); void arrived(tap).then(() => readAgain.current()); }
      return { tap, heard: { ...await ours(() => readPage(id, who)), onItsWay: true } };
    }
    let heard: Heard | null = null;
    if (tap.numbered) try { heard = await ours(() => crewDays.settleTap(id, tap.id, who)); } catch (error) { if (apiError(error).status !== 404) throw error; }
    if (!heard) {
      const read = await ours(() => readPage(id, who));
      if (tap.way !== 'card-check') return { tap, heard: { ...read, byPage: true } };
      // The bank's word is told only for the very same card, sum and hold. Else it is over, and the page shows how the visit stands.
      if (!tap.shown || cardOn(read.booking)?.shown !== tap.shown || (tap.approved !== undefined && !asksBank(read.booking))) return { tap: { ...tap, ended: true, numbered: false }, heard: { ...read, byPage: true } };
      if (!finish || !canFinish(tap, read.booking)) return { tap, heard: { ...read, byPage: true } };
      answeredTap(id, who, tap, false);
      try {
        const answer = await sending(tap, () => lostTap(id, who)?.id === tap.id, () => ours(() => crewDays.checkCard(id, who, undefined, tap.shown)));
        answeredTap(id, who, tap, true);
        return { tap, heard: { ...answer, byPage: true } };
      } catch (error) {
        const { code, message } = apiError(error);
        if (noAnswer(error) || !code || (who && goneLink(error))) throw error;
        // A refusal is an answer too: the visit says what it still asks for.
        answeredTap(id, who, tap, true);
        return { tap, heard: { ...await ours(() => readPage(id, who)), byPage: true, refused: message } };
      }
    }
    // After the bank's own page the word to us never arrived: the server closed that very number (`void`) and lets another go. That is written down. It goes once more, under a number of its own,
    // only at a press that names the sum and only while the visit still asks for the very same: with a payment that failed before it can take the approved one.
    const { booking } = heard;
    if (tap.way !== 'card-check' || heard.try?.outcome !== 'void' || !heard.try.again) return { tap, heard };
    closedTap(id, who, tap);
    if (!finish || !canFinish(tap, booking)) return { tap, heard };
    if (doubt.current?.tap.id !== tap.id || lostTap(id, who)?.id !== tap.id) return { tap, heard };
    const next = noteTap(booking, who, 'card-check', tap.about, tap.shown);
    if (!next) throw new NotStarted();
    if (tap.approved !== undefined) approvedTap(id, who, next, tap.approved);
    setDoubt({ tap: next, text: null });
    try {
      const answer = await sending(next, () => lostTap(id, who)?.id === next.id, () => ours(() => crewDays.checkCard(id, who, next.numbered ? next.id : undefined, next.shown)));
      if (!next.numbered) answeredTap(id, who, next, true);
      return { tap: next, heard: { ...answer, byPage: !next.numbered } };
    } catch (error) {
      if (error instanceof NotMine) throw error;
      const became = tryOf(error);
      return { tap: next, heard: became ? { ...await ours(() => readPage(id, who)), try: became } : { booking } };
    }
  }, [id, who, ours, setDoubt]);
  /** The visit isn't theirs to read any more: address, messages and sums leave the page at once. An account's page asks anew, and says why it stays closed. */
  const shut = useCallback((error: unknown) => {
    if (!isShut(error)) return false;
    if (who) onGone?.(goneLink(error) ?? NO_VISIT); else onReload?.('');
    return true;
  }, [who, onGone, onReload]);
  const read = useCallback(async () => {
    if (working.current || document.visibilityState !== 'visible') return;
    const turn = begin();
    try {
      // While a tap is in doubt, or its note still stands, each reading asks about it too.
      const { tap, heard } = doubt.current ? await lookUp(doubt.current.tap, false) : { tap: null, heard: await ours(() => readPage(id, who)) as Heard };
      const { booking } = heard;
      if (key.current !== who) return;
      // While the bank is asked, "refused" is only that nobody approved yet: the page stays, unless it was paid or reported.
      if (working.current || (asking.current && booking.status === 'payment_failed' && booking.problem?.status !== 'open')) return;
      if (!mine() || booking.id !== id || left.current.signal.aborted || !turn.show(booking)) return;
      setBank(null);
      wasRead(booking);
      if (tap && doubt.current?.tap.id === tap.id) endTap(tap, heard);
    } catch (error) {
      if (key.current !== who || working.current) return;
      if (shut(error)) return;
      const gone = goneLink(error);
      if (gone) onGone?.(gone);
    }
  }, [id, who, ours, mine, onGone, shut, begin, endTap, lookUp, wasRead]);
  useEffect(() => { readAgain.current = () => void read(); return () => { readAgain.current = () => {}; }; }, [read]);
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
  // The crew's dates are gone: they were settled elsewhere, or their time ran out.
  const isOff = visit.status === 'cancelled';
  const noDates = (sheet === 'dates' || sheet === 'drop') && !visit.proposal;
  useEffect(() => {
    if (!noDates) return;
    setSheet(null);
    setProblem((now) => (isOff ? '' : now && !LEAVE_UNHEARD.includes(now) ? now : "These dates aren't open any more. This page shows where your visit stands."));
  }, [noDates, isOff]);
  // A later reading shows that the visit stands: then that is said, and no longer that nobody knows.
  useEffect(() => { if (!isOff) setProblem((now) => (now === LEAVE_UNHEARD[1] ? LEAVE_UNHEARD[0] : now)); }, [visit, isOff]);
  // Canceled, by this press or elsewhere, or it can't be canceled free any more: the question is over.
  const noLeave = sheet === 'leave' && !asksToLeave && !busy;
  useEffect(() => {
    if (!noLeave) return;
    setSheet(null);
    // Why a cancel was refused stays: it says more than that something changed.
    setProblem((now) => (isOff ? '' : now && !LEAVE_UNHEARD.includes(now) ? now : 'Your visit changed while this was open. This page shows where it stands.'));
  }, [noLeave, isOff]);
  // Paid, by whatever tap: what was said about one that didn't go through is over.
  const isPaid = visit.status === 'paid';
  useEffect(() => { if (isPaid) setProblem(''); }, [isPaid]);
  // "Use another card and try again" is over with the question it was about.
  const refusedIsOver = Boolean(dateRefused) && !visit?.asks?.some((ask) => ask.id === dateRefused && ask.state === 'offered');
  useEffect(() => { if (refusedIsOver) { setDateRefused(null); setProblem(''); } }, [refusedIsOver]);

  /** Why a no to an offer, or asking Pantopus, didn't go through: said beside them also while an earlier tap has no answer. */
  const [answerProblem, setAnswerProblem] = useState('');
  /** Runs one step, shows what the server answered, and says what went wrong where the person is looking. */
  /** Whether it worked. */
  const run = async (key: string, step: (tryId?: string) => Promise<{ booking: Visit }>, done?: string | ((now: Visit) => string | null), /** It takes money, or holds more of it. */ pays?: Pick<SentTap, 'way' | 'about'>, /** Without an answer: whether the visit as it stands now shows that this very press arrived. Anything else leaves its sheet open. */ arrived?: (now: Visit) => boolean): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    setProblem('');
    setNews('');
    if (!/^(ask|date)_/.test(key) && key !== 'photos') setAnsweredAsk(null);
    try {
      const { booking } = await (pays ? tapped(pays.way, pays.about, step) : step());
      setVisit(booking);
      wasRead(booking);
      setSheet(null);
      const said = typeof done === 'function' ? done(booking) : done;
      if (said) toast.success(said); else setNews(newsOf(visit, booking));
      return true;
    } catch (error) {
      const gone = who ? goneLink(error) : null;
      if (gone && gone.why !== 'unknown') { onGone?.(gone); return false; }
      if (key === 'dates') setChoice('');
      // No answer to "cancel": the visit itself says at once what became of it.
      if (key === 'leave' && noAnswer(error) && !(error instanceof NotMine)) {
        const now = await ours(() => readPage(id, who)).then((r) => r.booking).catch(() => null);
        if (now) { setVisit(now); wasRead(now); }
        // Only its own status says that it is canceled. A step that isn't offered any more can have gone for another reason: the crew started, or the dates did.
        if (now?.status === 'cancelled') { setSheet(null); setNews(newsOf(visit, now)); return true; }
        if (now && !now.actions.some((action) => ['leave', 'cancel_dates'].includes(action.key))) { setSheet(null); setProblem("We didn't hear back. Your visit isn't canceled, and it can't be canceled here any more. This page shows where it stands."); return false; }
        setProblem(LEAVE_UNHEARD[now ? 0 : 1]);
        return false;
      }
      if (pays) {
        await notPaid(error, pays.about === 'date');
        // Its end is known and nothing new may be tapped yet, or the visit couldn't be read: the page says so where the sheet was.
        if (pays.about === 'date' && doubt.current) setSheet(null);
        else if (pays.about === 'date' && apiError(error).code === 'REVIEW_PAYMENT') await reread(true, error);
        return false;
      }
      if (arrived && noAnswer(error) && !(error instanceof NotMine)) {
        const now = await ours(() => readPage(id, who)).then((r) => r.booking).catch(() => null);
        if (now) { setVisit(now); wasRead(now); }
        if (now && arrived(now)) {
          setSheet(null);
          const said = typeof done === 'function' ? done(now) : done;
          if (said) toast.success(said); else setNews(newsOf(visit, now));
          return true;
        }
      }
      // The bank hasn't answered an earlier tap, so this no can't be given yet: the server's sentence once, and then the visit as it stands.
      if (apiError(error).code === 'BANK_SILENT') {
        toast.info(apiError(error).message, 20_000);
        setSheet(null);
        await ours(() => crewDays.readVisit(id, who)).then((r) => setVisit(r.booking)).catch(() => {});
        return false;
      }
      setProblem(key === 'report' ? notPaused(error) : apiError(error).message);
      if (['decline', 'help'].includes(key)) setAnswerProblem(apiError(error).message);
      // A return may have lost the last place, even if its hours and price stayed the same.
      if (['date_ask', 'date_yes', 'dates'].includes(key)) {
        const review = apiError(error).code === 'REVIEW_PAYMENT';
        await reread(review, review ? error : null);
        return false;
      }
      if (['CHANGED', 'HOLD_UNSURE', 'QUOTE_CHANGED', 'DEADLINE_PASSED', 'QUOTE_EXPIRED', 'EXTRA_EXPIRED', 'EXTRA_NO_TIME', 'EXTRA_CLOSED', 'OFFER_CLOSED', 'NO_OPEN_PROBLEM', 'REPORT_IN_USE', 'ASK_CLOSED', 'ALREADY_ASKED', 'NOT_ASKABLE', 'TIME_TAKEN', 'EXTRA_OPEN'].includes(String(apiError(error).code))) ours(() => crewDays.readVisit(id, who)).then((r) => setVisit(r.booking)).catch(() => {});
      return false;
    } finally { setBusy(''); }
  };
  /** Reads the visit after a date was refused. Until that succeeds the old terms don't come back. `asksTerms`: the server wants terms with it, and may offer none just now. */
  const reread = async (asksTerms: boolean, refusal: unknown = null) => {
    try {
      const booking = visitOf(refusal) ?? (await ours(() => crewDays.readVisit(id, who))).booking;
      setVisit(booking);
      const none = asksTerms && !offersDate(booking);
      setUnread(none ? 'terms' : null);
      // The server's own words for this are for an app that can't send terms.
      if (asksTerms) setProblem(none ? '' : READ_AGAIN);
      return none ? 'none' : 'read';
    } catch {
      // A reading that was asked before this says nothing about what the terms are now.
      setVisit((now) => now);
      setUnread('read');
      if (asksTerms) setProblem('');
      return 'failed';
    }
  };
  const lookForTerms = async () => {
    if (busy) return;
    setBusy('reread');
    const found = await reread(unread === 'terms');
    if (found === 'failed') toast.error("We couldn't read your visit. Please try again."); else if (found === 'none') toast.error('Not yet. Please try again in a moment.'); else setProblem('');
    setBusy('');
  };
  const mustRead = unread ? <ReadAgain busy={busy === 'reread'} noTerms={unread === 'terms'} onRead={() => void lookForTerms()} /> : undefined;
  // Said beside the box itself: whoever unticks it has to see that it wasn't kept.
  const [unheard, setUnheard] = useState('');
  const hear = async (on: boolean) => {
    if (busy) return;
    setBusy('hear');
    setUnheard('');
    try { setVisit((await ours(() => crewDays.hearAgain(id, on, who))).booking); } catch (error) { setUnheard(`${on ? "This wasn't kept." : "The emails aren't stopped yet."} ${apiError(error).message}`); }
    setBusy('');
  };
  // A card on its way to the bank: its sheet stays until the answer is there.
  const cardOnItsWay = useRef(false);
  const onCardBusy = useCallback((now: boolean) => { cardOnItsWay.current = now; }, []);
  const closeCard = () => { if (!cardOnItsWay.current) setSheet(null); };
  // The card sheet is called what was pressed to open it: the server's button, or "Use another card".
  const [cardTitle, setCardTitle] = useState('');
  // The card sheet stands on the visit as it was when it opened, whatever the page learns meanwhile. Only a refusal brings it the new one.
  const [cardFor, setCardFor] = useState(first);
  const openedBy = useRef(who);
  const opening = useRef(false);
  const cardPage = useRef({ visit, cardFor, sheet });
  cardPage.current = { visit, cardFor, sheet };
  const cardReady = useCallback((own: string | null = null) => {
    const page = cardPage.current;
    return !left.current.signal.aborted && key.current === who && openedBy.current === who && mine() && page.sheet === 'card'
      && page.visit.id === id && page.visit === page.cardFor && !doubt.current && (lostTap(id, who)?.id ?? null) === own;
  }, [id, who, mine]);
  // A sheet can be dismissed or fail to open. Keep the restriction and used setup IDs on this
  // household's visit, in memory only. Even a dismissed setup cannot be offered a second time.
  const retired = useRef(new Set<string>());
  const claimSetup = useCallback((setupId: string) => {
    if (!cardReady() || typeof setupId !== 'string' || !setupId || setupId.trim() !== setupId || retired.current.has(setupId)) return false;
    retired.current.add(setupId);
    opening.current = false;
    return true;
  }, [cardReady]);
  // A reading can land in the moment of the press. The form goes on with it while it asks for the very same card and sum. Otherwise it closes, with a word.
  useLayoutEffect(() => {
    if (!opening.current || sheet !== 'card' || visit === cardFor) return;
    if (visit.id === cardFor.id && cardAsk(visit) === cardAsk(cardFor)) { setCardFor(visit); return; }
    opening.current = false;
    setSheet(null);
    setProblem('This visit changed just now. Please look at it again before you use a card.');
  }, [visit, cardFor, sheet]);
  const [restriction, setRestriction] = useState<{ id: string; who: crewDays.CrewDayHousehold; text: string } | null>(null);
  const typedOnly = restriction?.id === id && restriction.who === who ? restriction.text : '';
  // Read after the direct refusal, before each replacement setup and again before consent.
  // Never reuse the page attached to an error or authorize a new setup from a settlement.
  const reviewEntry = async (own?: SentTap, active?: () => boolean) => {
    const current = () => (!active || active()) && cardReady(own?.id) && cardPage.current.visit === visit && cardPage.current.cardFor === cardFor;
    const turn = begin();
    let failure: unknown;
    try {
      const { booking } = await askingAs(current)(() => crewDays.readVisit(id, who));
      if (current() && booking?.id === id && booking.is_guest === cardFor.is_guest && booking.day?.id
        && booking.visit?.date && booking.state?.key && Array.isArray(booking.actions) && turn.wanted()) {
        const terms = cardOffer(booking);
        if (terms && terms === cardOffer(cardFor) && terms === cardOffer(visit)) {
          if (!own) return true;
          dropTap(id, own);
          if (cardReady()) {
            setVisit(booking);
            setCardFor(booking);
            return true;
          }
        }
        setVisit(booking);
      }
    } catch (error) { failure = error; }
    if (current()) {
      if (own) keepCardStatus({ ...own, statusOnly: 'duplicate' }, CARD_STATUS);
      else { setSheet(null); setProblem('Check the latest visit before using another card.'); }
      const gone = goneLink(failure);
      if ([401, 403, 404, 410].includes(apiError(failure).status ?? 0)) {
        if (who) onGone?.(gone ?? NO_VISIT);
        else onReload?.(CARD_STATUS);
      }
      showStanding();
    }
    return false;
  };
  // Cards and approvals that went out without a number and got no answer: they never take one later.
  const plain = useRef(new Set<string>());
  // The card came after an earlier payment had gone through: the refusal says which one paid, and the visit itself may not.
  const [firstPaid, setFirstPaid] = useState('');
  // Once such a card change got no answer, every further press of a card reads the visit first, in a new form too.
  const readFirst = useRef(false);
  /** Another card on the day itself is a new try: with it there is a visit, or the price stands as before, or nothing fits any more. */
  const useCard = async (setupId: string, yes?: crewDays.CrewDayYes) => {
    const about = cardFor.status === 'payment_failed' ? 'pay' : 'hold';
    const send = (tryId?: string) => ours(() => crewDays.changeCard(id, { setup_intent_id: setupId, ...(yes ? { yes } : {}) }, who, tryId)).catch((error) => {
      const first = (error as { data?: { first_payment?: crewDays.CrewDayFirstPayment } } | null)?.data?.first_payment?.text;
      if (typeof first === 'string' && mine()) setFirstPaid(first);
      throw error;
    });
    const before = plain.current.has(setupId);
    const numbered = !before && Boolean(visit.tries?.includes('card'));
    const first = readFirst.current || mustReadFirst(id, who);
    // A hold without a number has no note: that it went out is kept until its answer is there, so that a reload in between forgets nothing.
    const alone = about === 'hold' && !numbered;
    const answered = () => { if (alone && !first) keepReadFirst(id, who, false); };
    try {
      if (first) {
        const { booking } = await readForBank().catch((error) => { throw error instanceof NotKnown ? error : new NotStarted("We couldn't read your visit, so nothing was sent. Please try again."); });
        if (!asShownForCard(cardFor, booking) || lostTap(id, who)) {
          setVisit(booking);
          setSheet(null);
          setProblem(booking.status === 'paid' ? '' : LOOK_FIRST);
          showStanding();
          throw new NotKnown();
        }
      }
      // A hold at a server that knows no numbers can be asked for once more as it is: the sheet says so.
      if (!alone) return await tapped('card', about, send, undefined, before);
      keepReadFirst(id, who, true);
      const answer = await send();
      answered();
      return answer;
    } catch (error) {
      if (!numbered && noAnswer(error) && !(error instanceof NotMine)) { plain.current.add(setupId); readFirst.current = true; keepReadFirst(id, who, true); } else answered();
      if (error instanceof NotKnown || error instanceof NotStarted) throw error;
      // Neutral, as for a numbered one: nobody says what became of this card change.
      if (apiError(error).code === 'CARD_STATUS_ONLY') {
        const { message } = apiError(error);
        const now = await ours(() => crewDays.readVisit(id, who)).then((r) => r.booking).catch((failed) => { if (failed instanceof NotMine) throw failed; return null; });
        if (now) setVisit(now);
        setSheet(null);
        setProblem(message || CARD_STATUS);
        showStanding();
        throw new NotKnown();
      }
      // The yes was for terms that are gone, also after a refused card, or the earlier hold is being let go: the visit as it stands now.
      const stale = ['CARD_DECLINED', 'QUOTE_CHANGED', 'REVIEW_PAYMENT', 'HOLD_CHANGING', 'HOLD_STAYS', 'NOT_EDITABLE', 'CHANGED', 'TOO_MANY_CARDS'].includes(String(apiError(error).code));
      if (!cardAsked && !stale) throw error;
      const now = await asItStands(error);
      if (!cardAsked) {
        // A tap before this one paid it, and its answer never came.
        if (now?.status === 'paid') return { booking: now };
        setCardFor(now ?? visit);
        if (now) setVisit(now);
        // Another card isn't offered any more: why stands on the page, where the button was.
        if (now && yes && !now.yes?.card && !['HOLD_CHANGING', 'HOLD_STAYS'].includes(String(apiError(error).code))) { setSheet(null); setProblem(apiError(error).message); showStanding(); }
        throw error;
      }
      if (now?.walk_up?.state === 'joined') return { booking: now };
      if (stale && now?.walk_up?.state === 'asking') { setVisit(now); setCardFor(now); }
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
  /**
   * One tap that takes money or holds it: written down first, then sent with its number. It answers, or fails, only once the server has said how that very tap ended. Where nobody knows
   * it, the page says so in the place of every button that pays, looks it up at once, and this ends with `NotKnown`.
   */
  const tapped = async <T extends { booking: Visit; try?: crewDays.CrewDayTry; approve?: crewDays.CrewDayApprove | null }>(way: SentTap['way'], about: SentTap['about'], send: (tryId?: string, out?: () => void, tap?: SentTap) => Promise<T>, shown?: string, /** It went out before without a number, and stays without. */ bare = false): Promise<T> => {
    if (!mine()) throw new NotStarted(unknown ?? CHANGED_HERE);
    const before = lostTap(id, who);
    // The bank took nothing for the earlier tap: a yes to an offer may go out meanwhile, and its note takes the place of that one.
    const replaces = way === 'problem-answer' && before !== null && doubt.current?.bankAnswered === true && doubt.current.tap.id === before.id ? before : null;
    if (before && !replaces) { setSheet(null); setDoubt({ tap: before, text: null }); throw new NotKnown(); }
    const tap = noteTap(bare ? { ...visit, tries: undefined } : visit, who, way, about, shown);
    const putBack = () => { if (replaces) { putBackTap(id, who, replaces); setDoubt({ tap: replaces, text: null, bankAnswered: true }); } };
    if (!tap) { putBack(); throw new NotStarted(); }
    if (replaces) setDoubt(null);
    const open = async (text: string | null = null) => {
      if (way === 'card' && tap.numbered) {
        if (left.current.signal.aborted || key.current !== who || !mine()) return new NotMine();
        setMoveBank(null);
        setProblem('');
        showStanding();
      }
      setBank(null);
      setSheet(null);
      setDoubt({ tap, text });
      await look(tap);
      return new NotKnown();
    };
    // The answer came to somebody else's sign-in: it says nothing to them, and nothing is asked or written for it.
    const notMine = () => { setBank(null); setSheet(null); const changed = new NotMine(); setProblem(changed.message); return changed; };
    // Status only never completes a card form. Use the visit authorized for this request or read it again.
    const currentCardStatus = async (booking: Visit | null, text?: string | null, duplicate = false, became: crewDays.CrewDayTry | null = null) => {
      if (left.current.signal.aborted || key.current !== who || !mine()) return new NotMine();
      const noted: SentTap = duplicate ? { ...tap, statusOnly: 'duplicate' } : tap;
      keepCardStatus(noted, text);
      showStanding();
      // It may go on, but only from the visit as it is read now. If that fails the note stays, and the next reading asks again.
      const over = became?.again === true && !pendingCard(noted, became) && !cardStatusOnly(noted, became);
      const turn = begin();
      try {
        const now = booking?.id === id && !over ? booking : (await ours(() => crewDays.readVisit(id, who))).booking;
        if (!left.current.signal.aborted && key.current === who && mine() && now.id === id && doubt.current?.tap.id === tap.id && turn.show(now) && over) endTap(noted, { booking: now, try: became ?? undefined });
      } catch (error) {
        const gone = goneLink(error);
        if (gone && key.current === who && mine()) onGone?.(gone);
      }
      return new NotKnown();
    };
    let answer: T;
    try { answer = await sending(tap, () => lostTap(id, who)?.id === tap.id, (out) => send(tap.numbered ? tap.id : undefined, out, tap), way === 'card-check', left.current.signal); } catch (error) {
      if (error instanceof NotStarted) { dropTap(id, tap); putBack(); throw error; }
      // Our own limit turned it away unread: nothing is under way, and its button comes back. A card, or the bank's word about one, is looked up all the same.
      if (turnedAway(error) && !['card', 'card-check'].includes(way) && mine()) { dropTap(id, tap); putBack(); throw error; }
      if (personOf(who) !== tap.session) throw notMine();
      if (error instanceof Elsewhere) { setVisit(error.visit); dropTap(id, tap); return { booking: error.visit } as T; }
      if (who && ['off', 'ended', 'account'].includes(String(goneLink(error)?.why))) throw error;
      const became = tryOf(error);
      if (way === 'card' && tap.numbered && apiError(error).code === 'CARD_STATUS_ONLY') {
        const data = (error as { data?: { message?: string; error?: string } }).data;
        throw await currentCardStatus(visitOf(error), data?.message || data?.error || CARD_STATUS, true, became);
      }
      if (way === 'card' && tap.numbered && apiError(error).code === 'WALLET_NOT_HERE') {
        const { status, message } = apiError(error);
        if (typedOnly || status !== 422 || became?.id !== tap.id || became.outcome !== 'refused'
          || became.known !== true || became.again !== true) throw await currentCardStatus(null, CARD_STATUS, true);
        if (await reviewEntry(tap)) {
          setRestriction({ id, who, text: typeof message === 'string' && message.trim() ? message : 'Type your card details to continue.' });
          throw new UseTypedCard();
        }
        throw new NotKnown();
      }
      if (tap.numbered && pendingCard(tap, became)) throw await open(pendingCardText(tap, became));
      if (cardStatusOnly(tap, became)) throw await currentCardStatus(visitOf(error), became?.text);
      // The bank's own page ended without a yes, and no word of it went to us: its number is closed before anything else is offered.
      if (tap.numbered && error instanceof BankRefused) {
        const heard = await ours(() => crewDays.settleTap(id, tap.id, who)).catch(() => null);
        if (!mine()) throw notMine();
        if (heard) setVisit(heard.booking);
        // Paid by another tap meanwhile: then that the bank said no to this one is nothing to say.
        if (heard && paidMeanwhile(tap, heard.booking)) { endTap(tap, heard); return { booking: heard.booking } as T; }
        if (heard && endTap(tap, heard)) throw error;
        throw await open();
      }
      if (apiError(error).code === 'TRY_ASKED') waitingWords.current = apiError(error).message;
      if (tap.numbered ? became?.id !== tap.id || !became.known : noAnswer(error)) throw await open(became?.text ?? (apiError(error).status === 503 ? apiError(error).message : null));
      // The note goes together with the page as it stands now, or the old one would offer its button and its old terms again. Most refusals carry no visit.
      const now = await asItStands(error);
      if (now) { setVisit(now); if (now.yes?.card || !cardFor.yes) setCardFor(now); }
      if (now) endTap({ ...tap, ended: !tap.numbered }, { booking: now, ...(became ? { try: became } : {}), byPage: !tap.numbered }); else setDoubt({ tap: endedTap(id, who, tap), text: became?.text ?? null });
      if (now && paidMeanwhile(tap, now)) return { booking: now } as T;
      throw error;
    }
    if (personOf(who) !== tap.session) throw notMine();
    if (tap.numbered && pendingCard(tap, tryOf(answer))) {
      if (answer.booking.id === id && key.current === who) setVisit(answer.booking);
      throw await open(pendingCardText(tap, tryOf(answer)));
    }
    if (cardStatusOnly(tap, tryOf(answer))) throw await currentCardStatus(answer.booking, answer.try?.text);
    // The bank said yes and the payment isn't there yet: not a refusal.
    const unheard = tap.numbered ? answer.try?.id !== tap.id || !answer.try.known : way === 'card-check' && about === 'pay' && answer.booking.status === 'payment_failed';
    if (unheard) { setVisit(answer.booking); if (!tap.numbered) answeredTap(id, who, tap, true); throw await open(answer.try?.text); }
    if (tap.numbered) endTap(tap, answer); else dropTap(id, tap);
    return answer;
  };
  /** The visit as it is now: from the refusal itself, or read anew. Null where that fails. */
  const asItStands = (error: unknown): Promise<Visit | null> => { const told = visitOf(error); return told ? Promise.resolve(told) : ours(() => readPage(id, who)).then((r) => r.booking).catch((failed) => { if (failed instanceof NotMine) throw failed; shut(failed); return null; }); };
  /** The visit is paid, and wasn't as this tap went out. */
  const paidMeanwhile = (tap: SentTap, now: Visit) => now.status === 'paid' && !tap.was.startsWith('paid|');
  // The reading right before the bank is asked again. A private link that ended meanwhile, or a visit that isn't theirs to read any more, is shown at once, instead of a word that it couldn't be read.
  const readForBank = () => ours(() => readPage(id, who)).catch((error) => { const gone = who ? goneLink(error) : null; if (shut(error)) throw error; if (gone && gone.why !== 'unknown') onGone?.(gone); throw error; });
  /**
   * The bank's own page, a step with a number of its own. Its yes belongs to the card, the sum and the hold it was given for (`before`): the visit is read first, and when any of them is another one,
   * or nobody can tell, the yes isn't sent. The code of what was compared goes along, so that the server can look once more.
   * Telling it isn't a mere question: where a payment had failed, it can take the one that the bank approved.
   */
  const atBank = async (approve: crewDays.CrewDayApprove, about: SentTap['about'], before: Visit, /** The bank was asked with this approval before. */ again = false): Promise<{ booking: Visit }> => {
    const was = cardOn(before);
    let saidYes = false;
    const approvedSum = askedSum(about, before);
    // A hold at a server without numbers is written down only once the bank said yes, before the word goes out.
    let told: SentTap | null = null;
    let changed = false;
    // The number this page of the bank was opened under.
    let number: string | undefined;
    // `opened`: the note this page of the bank was opened for. A hold at a server without numbers has none.
    const tell = async (tryId?: string, out?: () => void, opened?: SentTap) => {
      saidYes = true;
      if (opened && approvedSum !== null) approvedTap(id, who, opened, approvedSum);
      const { booking } = await ours(() => crewDays.readVisit(id, who));
      const now = cardOn(booking);
      if (!was || !now || was.shown !== now.shown || was.card !== now.card || was.total !== now.total) throw new Elsewhere(booking);
      // Another tap was begun meanwhile, and its note stands here: this yes doesn't use, settle or end it, and isn't told beside it.
      const stands = lostTap(id, who);
      if (stands && stands.id !== opened?.id) throw new Elsewhere(booking);
      out?.();
      if (!opened && approvedSum !== null) {
        told = noteTap({ ...before, tries: undefined }, who, 'card-check', about, was.shown);
        if (told) approvedTap(id, who, told, approvedSum);
      }
      return ours(() => crewDays.checkCard(id, who, tryId, was.shown));
    };
    const ask = (tryId?: string, out?: () => void, opened?: SentTap) => { number = tryId; return approveWithBank(id, approve, who, mine, () => tell(tryId, out, opened), again ? () => beforeAgain(id, who, before, opened?.id ?? null, readForBank).catch((error) => { changed = error instanceof Elsewhere; throw error; }) : undefined); };
    const shownAnew = (answer: { booking: Visit }) => { if (changed && answer.booking.status !== 'paid') setProblem(TERMS_CHANGED); return answer; };
    // The bank said yes, and then something here kept the word from going out: that nothing was sent would be only half of it.
    const afterYes = async (error: unknown, text?: string | null) => {
      if (!saidYes || !(error instanceof NotStarted)) return error;
      const away = () => { setBank(null); setSheet(null); const gone = new NotMine(); setProblem(gone.message); return gone; };
      if (!mine()) return away();
      const now = await ours(() => crewDays.readVisit(id, who)).then((r) => r.booking).catch(() => null);
      if (left.current.signal.aborted || key.current !== who) return new NotKnown();
      if (!mine()) return away();
      if (now) setVisit(now);
      setBank(null);
      setSheet(null);
      setProblem(now?.status === 'paid' ? '' : text || BANK_UNSURE);
      showStanding();
      return new NotKnown();
    };
    if (about === 'hold' && (plain.current.has(approve.client_secret) || !visit.tries?.includes('card-check'))) {
      if (!mine()) throw new NotStarted(unknown ?? CHANGED_HERE);
      return ask().then((answer) => { if (told) dropTap(id, told); return answer; }, async (error) => {
        // The bank said yes and nobody answered: that is written down, and told once more only at a press that names the sum.
        if (saidYes && was && approvedSum !== null && noAnswer(error) && !(error instanceof NotKnown || error instanceof Elsewhere) && (lostTap(id, who)?.id ?? null) === (told?.id ?? null)) {
          const note = told ?? noteTap({ ...before, tries: undefined }, who, 'card-check', about, was.shown);
          if (note) {
            approvedTap(id, who, note, approvedSum);
            setMoveBank(null);
            setSheet(null);
            setDoubt({ tap: note, text: null });
            showStanding();
            await look(note);
            throw new NotKnown();
          }
        }
        if (told) dropTap(id, told);
        if (noAnswer(error)) plain.current.add(approve.client_secret); if (error instanceof Elsewhere && mine()) return shownAnew({ booking: error.visit }); throw error;
      });
    }
    try { return shownAnew(await tapped('card-check', about, ask, was?.shown)); } catch (error) {
      // Somebody asked about this number while the bank's page was open, and that closed it: at the server, or here with its note. The bank's yes belonged to that number. Once the server
      // itself says that it is closed (`void`) and another may go, the page names the sum and waits for a press of its own. Never after silence or an error.
      const closed = apiError(error).code === 'TRY_CLOSED' || (error instanceof NotStarted && mine());
      if (!saidYes || !closed) throw await afterYes(error);
      if (number) {
        const first = number;
        const became = tryOf(error) ?? tryOf(await ours(() => crewDays.settleTap(id, first, who)).catch((failed) => { if (failed instanceof NotMine) throw failed; return null; }));
        if (became?.id !== first || became.outcome !== 'void' || became.again !== true) throw await afterYes(error, became?.id === first && became.known ? became.text : null);
      }
      const note = mine() && was && !lostTap(id, who) ? noteTap(before, who, 'card-check', about, was.shown) : null;
      if (!note) throw await afterYes(error);
      if (approvedSum !== null) approvedTap(id, who, note, approvedSum);
      closedTap(id, who, note);
      setBank(null);
      setMoveBank(null);
      setSheet(null);
      setDoubt({ tap: note, text: null });
      showStanding();
      throw new NotKnown();
    }
  };
  /** A tap didn't end in a payment. The page is read again before anything else is pressed. */
  const notPaid = async (error: unknown, /** The page itself doesn't say why. */ always = false) => {
    if (error instanceof NotKnown) return;
    if (error instanceof NotStarted) { setProblem(error.message); return; }
    const now = await asItStands(error);
    if (now) setVisit(now);
    else if (always) { setVisit((current) => current); setUnread('read'); }
    if (now?.status === 'paid') { showStanding(); return; }
    // Refused: the page says so itself, with what is still due.
    if (!always && apiError(error).code === 'CARD_DECLINED' && now) { showStanding(); return; }
    // The other tap was over by the time the visit was read: what is left to say is what became of this one.
    setProblem((apiError(error).code === 'TRY_ASKED' && !doubt.current && tryOf(error)?.text) || apiError(error).message);
  };
  /** Looks up what became of it. `asked`: somebody pressed for it, so they hear also that it couldn't be read. */
  const look = async (asks: SentTap, asked = false, finish = false) => {
    setBusy('check');
    try {
      const { tap, heard } = await lookUp(asks, finish);
      if (doubt.current?.tap.id !== tap.id || heard.booking.id !== id || key.current !== who || !mine() || left.current.signal.aborted) { setBusy(''); return; }
      setVisit(heard.booking);
      // Only somebody's own press, and a visit that was really read, set aside what can't be read. An earlier tap that is still under way the server guards itself.
      if (tap.raw !== undefined) {
        if (asked) { dropTap(id, tap); setDoubt(null); showStanding(); }
        setBusy('');
        return;
      }
      if (endTap(tap, heard)) {
        if (heard.refused && !['paid', 'refunded'].includes(heard.booking.status)) toast.error(heard.refused);
        // It ended without the page itself showing how: the server's sentence for that.
        if (heard.try?.text && heard.booking.status !== 'paid' && tap.way !== 'card-check') setProblem(heard.try.text);
        showStanding();
      } else if (heard.refused && tap.about === 'hold') setDoubt({ tap: doubt.current.tap, text: heard.refused });
      else {
        if (heard.refused) toast.error(heard.refused);
        const now = doubt.current.tap;
        if (asked && !finish && !heard.onItsWay && !now.numbered && !now.ended && now.way === 'card-check' && now.approved === undefined && now.shown && cardOn(heard.booking)?.shown === now.shown && asksBank(heard.booking)) {
          rereadTap(id, who, now);
          setDoubt({ tap: now, text: null });
        }
        if (asked && tap.way !== 'card' && !heard.try?.text && !heard.onItsWay && !doubt.current.tap.ended && !canFinish(doubt.current.tap, heard.booking)) setDoubt({ tap: doubt.current.tap, text: `We still don't know. Please don't ${tap.about === 'extra' ? 'answer' : tap.about === 'hold' ? 'try another card' : tap.about === 'date' ? 'choose' : 'pay'} again yet. Check again in a few minutes.` });
      }
    } catch (error) {
      // What the server said to an earlier press doesn't stand for this one.
      if (finish && doubt.current) setDoubt({ tap: doubt.current.tap, text: null });
      if (!left.current.signal.aborted && key.current === who && shut(error)) { setBusy(''); return; }
      const gone = who ? goneLink(error) : null;
      if (gone && gone.why !== 'unknown') onGone?.(gone); else if (asked) toast.error(apiError(error).message);
    }
    setBusy('');
  };
  const checkPayment = async (finish: boolean) => { if (!busy && doubt.current) await look(doubt.current.tap, true, finish); };
  // Opened again with a tap that isn't over: looked up at once.
  const lookAgain = useRef(unsure);
  useEffect(() => { if (lookAgain.current) void look(lookAgain.current.tap); lookAgain.current = null; }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as the page was opened
  /** The yes to exactly the sum and the card that stand beside the button. */
  const payNow = async () => {
    const shown = visit.pay;
    if (busy || (!shown && !bankStands)) return;
    setBusy('pay');
    setProblem('');
    const again = bankStands;
    let asked = again ? bank : null;
    try {
      if (!asked) {
        const answer = await tapped('pay', 'pay', (tryId) => ours(() => crewDays.payVisit(id, chargeOk(shown!), who, tryId)));
        asked = answer.approve ? { approve: answer.approve, before: answer.booking } : null;
        if (!asked) { setVisit(answer.booking); showStanding(); return; }
        setBank(asked);
        setVisit(asked.before);
      }
      const { booking } = await atBank(asked.approve, 'pay', asked.before, again);
      setVisit(booking);
      setBank(null);
      showStanding();
    } catch (error) {
      // Only while the bank itself said no, or its page didn't open, can it be asked again.
      if (asked && !(error instanceof BankRefused)) setBank(null);
      if (asked && error instanceof BankRefused) setProblem(error.message); else await notPaid(error);
    } finally { setBusy(''); }
  };
  // Straight from the code or the price check: the review opens by itself, with everything they need to decide.
  useEffect(() => {
    if (window.location.hash !== '#reserve') return;
    if (reservable.current && canReserve(first) && !packageRepriced(first)) setSheet('reserve');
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
    if (next === 'details') {
      setMissing('Checking your price…');
      setDraft({ ...emptyDraft, answers: visit.package ? answersOf(visit.package) : undefined, typed: visit.address?.line ?? '', address: visit.address, kept: Boolean(visit.address), optionId: visit.request?.option_id ?? '', addOnIds: visit.request?.add_on_ids ?? [], note: visit.request?.note ?? '', share: Boolean(visit.address_shared) });
    }
    opening.current = next === 'card';
    if (next === 'card') { openedBy.current = who; setCardFor(visit); }
    if (next === 'access') setNote(visit.access.note ?? '');
    setPressed(false);
    if (next === 'report') { setNote(''); setPhotos([]); setChoice(visit.problem?.status === 'open' && visit.problem.note ? visit.problem.kind : ''); }
    if (next === 'appeal') setNote('');
    if (next === 'reserve') window.history.pushState(window.history.state, '', `${window.location.pathname}#reserve`);
    if (next === 'dates') setChoice('');
    setSheet(next);
  };
  const receipt = async (one = visit.receipt) => {
    if (!one || !mine()) return;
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
    ours(() => crewDays.readVisit(id, who)).then((r) => { setVisit(r.booking); if (r.booking.problem?.status === 'open') setProblem(''); }).catch(() => {});
    return "We couldn't confirm that the charge is paused. Check your connection and try again.";
  };
  /** One press while the charge is near: the money waits first, and what is wrong is asked after. */
  const reportNow = async () => {
    if (visit.status !== 'done' || visit.problem?.status === 'open') { open('report'); return; }
    if (busy) return;
    setBusy('report');
    setProblem('');
    try { setVisit((await ours(() => crewDays.pauseForProblem(id, who))).booking); setBank(null); } catch (error) {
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
  const unpause = () => void run('unpause', () => ours(() => crewDays.withdrawProblem(id, who)), 'Unpaused. Nothing was reported.');
  /** Another card for the extra work alone; the first hold is never touched. */
  const extraOpen = visit.extra && visit.actions.some((action) => action.key === 'approve_extra');

  // Another day this home asked for, still open, agreed to by the crew and waiting for one more yes, or waiting for the bank.
  const dateAsk = openDateAsk(visit.asks);
  // What a new date does to the card, in the terms that go back with the yes. An older server has only its sentence.
  const dateTerms = visit.yes?.date ?? null;
  const picked = visit.proposal?.dates.some((d) => d.date === choice) ? choice : '';
  const pickTerms = visit.yes?.new_date?.[picked] ?? null;
  const pressDate = (action: string) => {
    if (!dateAsk) return;
    setAnsweredAsk(dateAsk.id);
    setDateRefused(null);
    if (action === 'end') { void run('date_end', () => ours(() => crewDays.endOwnAsk(id, dateAsk.id, who)), 'Taken back. Your visit stays as it is.'); return; }
    const card = dateAsk.card;
    // Without a card nothing is held for it: a crew that runs late asks about hours of the same day.
    const agreed = action !== 'yes' || !card ? {} : dateTerms ? { yes: yesTo(dateTerms) } : { card_ok: { total_cents: card.total_cents, card_last4: card.card_last4 } };
    void run(`date_${action}`, async (tryId) => {
      try { return await ours(() => crewDays.answerAsk(id, { id: dateAsk.id, answer: action === 'yes' ? 'yes' : 'no', ...agreed }, who, tryId)); } catch (error) {
        if (apiError(error).code === 'CARD_DECLINED') setDateRefused(dateAsk.id);
        throw error;
      }
    }, (now) => (action !== 'yes' ? 'Your visit stays as it is.' : openDateAsk(now.asks) ? null : 'Your visit moved.'), action === 'yes' && card && visit.tries?.includes('ask-answer') ? { way: 'ask-answer', about: 'date' } : undefined);
  };
  // Where the words about asking the card anew stand; each goes with one tap.
  const payWaits = !bankWaits && visit.pay?.with === 'pay' ? visit.pay : null;
  const besideGood = (!bankWaits || bankReady) && visit.pay?.with === 'looks_good' ? visit.pay : null;

  // Its day can't take place and the crew hasn't offered another one yet: there is no visit to keep.
  const noDay = visit.status === 'new_dates' && Boolean(visit.proposal) && visit.proposal?.dates.length === 0;

  // What each action does. One this page doesn't know is left out.
  // Without the address's version nobody can say yes to exactly this one.
  const corrected = visit.price_state?.key === 'address_corrected' ? visit.price_state.version : null;
  const doing: Record<string, () => void> = {
    check_price: () => open('details'), edit_details: () => open('details'), reserve: () => open('reserve'), fix_card: () => { setCardTitle(visit.actions.find((action) => action.key === 'fix_card')?.label ?? ''); open(extraOpen ? 'extra_card' : 'card'); }, access: () => open('access'), pick_date: () => open('dates'),
    report: () => void reportNow(), add_to_report: () => open('report'), leave: () => open('leave'), receipt: () => void receipt(),
    cancel_dates: () => open('drop'),
    ...(corrected ? { use_address: () => void run('use_address', () => ours(() => crewDays.useAddress(id, corrected, who))) } : {}),
    price_again: () => void run('price_again', () => ours(() => crewDays.priceAgain(id, who))),
    gate_ready: () => void run('gate_ready', () => ours(() => crewDays.gateReady(id, who)), 'We told the crew.'),
    looks_good: () => void run('looks_good', (tryId) => ours(() => crewDays.looksGood(id, who, besideGood ? chargeOk(besideGood) : undefined, tryId)), undefined, { way: 'looks-good', about: 'pay' }),
    approve_extra: () => visit.extra && void run('approve_extra', (tryId) => ours(() => crewDays.answerExtra(id, { id: visit.extra!.id, approve: true, total_cents: visit.extra!.total_cents }, who, tryId)), undefined, { way: 'extra-answer', about: 'extra' }),
    decline_extra: () => visit.extra && void run('decline_extra', () => ours(() => crewDays.answerExtra(id, { id: visit.extra!.id, approve: false, total_cents: visit.extra!.total_cents }, who))),
    ask_another_day: () => document.getElementById('crew-day-thread')?.scrollIntoView({ behavior: 'smooth' }),
  };
  // Joining on the day itself. Once the crew is on its way or at work, or the visit went to another date, it is like any other.
  const walk = visit.walk_up && !(visit.walk_up.state === 'joined' && (state.key !== 'ready' || !visit.walk_up.title)) ? visit.walk_up : null;
  const hold: crewDays.CrewDayAction[] = walk?.state === 'price' && visit.quote && isPriced(visit.quote) && canReserve(visit) && !repriced ? [{ key: 'reserve', label: `Review and hold ${dollars(visit.quote.total_cents)}`, style: 'primary' }] : [];
  // Its total isn't known: that is no price that ended, and nothing can be reserved.
  const unpriced = Boolean(visit.quote && !isPriced(visit.quote));
  const over = walk?.state === 'closed' || (!walk && visit.status === 'price_offered' && state.key === 'price_ready' && visit.paid_routes?.open !== false && !unpriced && !canReserve(visit));
  const actions = [...(bankWaits ? [] : hold), ...visit.actions.filter((action) => !(bankWaits && !(bankReady && action.key === 'looks_good') && ['looks_good', 'fix_card', 'approve_extra', 'reserve'].includes(action.key)) && doing[action.key] && !(walk && action.key === 'reserve') && !(cardAsked && !BEFORE_HOLD.includes(action.key))).filter((action) => !((repriced || unpriced) && action.key === 'reserve')).map((action) => (over && action.key === 'leave' ? { ...action, label: 'Close my request' } : repriced && action.key === 'edit_details' ? { ...action, label: "See today's price", style: 'primary' as const } : action))];
  const button = (action: crewDays.CrewDayAction) => (
    <button key={action.key} type="button" disabled={Boolean(busy)} onClick={doing[action.key]} className={action.style === 'primary' ? primaryButton : action.style === 'secondary' ? secondaryButton : `${quietButton} w-full`}><Busy on={busy === action.key}>{action.label}</Busy></button>
  );
  const claimable = who && getAuthToken() !== null;
  const claim = async () => {
    if (!who) return;
    setBusy('claim');
    try {
      window.location.replace(`/app/crew-days/bookings/${(await ours(() => crewDays.claim(who))).booking_id}`);
    } catch (error) { setProblem(apiError(error).message); setBusy(''); }
  };
  const { quote, agreement, work } = visit;
  // Asked of this home as a step of its own; what it asked itself is answered by the crew.
  const asked = [openAsk(visit.asks, 'photo'), openAsk(visit.asks, 'address')].filter((ask): ask is crewDays.CrewDayAsk => ask !== null && ask.by === 'crew');
  const answerAsk = (ask: crewDays.CrewDayAsk, key: string, paths?: string[]) => { setAnsweredAsk(ask.id); void run(`ask_${key}`, () => ours(() => crewDays.answerAsk(id, { id: ask.id, answer: key === 'send_photo' ? 'photo' : key === 'share' ? 'share' : 'no', ...(paths ? { photo_paths: paths } : {}) }, who)), key === 'send_photo' ? 'The crew has your photo.' : key === 'share' ? 'The crew can see your address now.' : 'They can quote without it.'); };
  const items = quote?.items ?? agreement?.items ?? [];
  const total = unpriced ? null : quote?.total_cents ?? agreement?.total_cents ?? (cardAsked ? visit.walk_up?.total_cents : null) ?? null;
  // Null where the server doesn't know it: never 0.
  const tax = (quote ?? agreement)?.tax_cents ?? null;
  const address = visit.address ? [visit.address.line, visit.address.city].filter(Boolean).join(', ') : null;
  if (sheet === 'reserve' && !statusOnly && quote && isPriced(quote)) return <Review visit={{ ...visit, quote }} who={who} read={readForBank} onVisit={setVisit} onClose={closeReview} />;

  // Looking at finished work: what was sent, what was agreed, and the two answers always in view.
  const reviewing = Boolean(work) && visit.status === 'done' && visit.problem?.status !== 'open';
  // Paid, with nothing open: the page is the receipt first.
  const settled = ['paid', 'refunded'].includes(visit.status) && visit.problem?.status !== 'open';
  // A server that knows the yes names each way it offers. Extra work has a card of its own.
  const needsDay = visit.status === 'new_dates' || ['missed', 'blocked'].includes(state.key);
  const moveApproval = !bankWaits && moveBank && moveBank.before.day.code === day.code && sameTerms(moveBank.before, visit) ? moveBank : null;
  const instead = unsure || bankWaits || bankStands || moveApproval || unread ? [] : otherDaysOf(visit).filter((one) => one.code !== hiddenDay);
  const focusDays = () => setTimeout(() => (otherBox.current ?? standing.current)?.focus(), 300);
  const finishMove = async (approval: NonNullable<typeof moveBank>, again: boolean) => {
    if (again && (busy || !moveApproval)) return;
    setBusy('move_bank');
    setMoveProblem('');
    try {
      const result = await atBank(approval.approve, 'hold', approval.before, again);
      setVisit(result.booking);
      setMoveBank(null);
      showStanding();
    } catch (error) {
      if (error instanceof BankRefused) { setMoveBank(approval); setMoveProblem(error.message); }
      else { setMoveBank(null); await notPaid(error, true); }
    } finally { setBusy(''); }
  };
  const moveTo = async (to: crewDays.CrewDayOtherDay) => {
    if (busy || bankWaits || doubt.current || to !== askedDay) return;
    setBusy('instead');
    setMoveProblem('');
    try {
      const { booking: fresh } = await ours(() => crewDays.readVisit(id, who));
      const target = otherDaysOf(fresh).find((one) => one.code === to.code);
      if (fresh.state.key === 'bank_pays' || JSON.stringify(fresh.bank) !== JSON.stringify(visit.bank)
        || fresh.day.code !== day.code || JSON.stringify(visit.visit) !== JSON.stringify(fresh.visit)
        || JSON.stringify(to) !== JSON.stringify(target) || fresh.agreement?.card_text !== agreement?.card_text
        || fresh.tries?.includes('instead') !== visit.tries?.includes('instead')) {
        setVisit(fresh);
        setMoveProblem('The visit or the available dates changed. Check them again before moving.');
        focusDays();
        return;
      }
      const result = await tapped('instead', 'date', (tryId) => ours(() => crewDays.takeOtherDay(id, to, who, tryId)));
      setVisit(result.booking);
      if (result.booking.day.code !== to.code) { setMoveProblem('Check your visit again before picking another day.'); focusDays(); return; }
      toast.success(`Your visit is on ${to.date_text} now.`);
      showStanding();
      if (result.approve) await finishMove({ approve: result.approve, before: result.booking }, false);
    } catch (error) {
      const gone = who ? goneLink(error) : null;
      if (gone && gone.why !== 'unknown') { onGone?.(gone); return; }
      if (error instanceof NotKnown || doubt.current) { showStanding(); return; }
      const { code, message } = apiError(error);
      setMoveProblem(code === 'CARD_YES_NEEDED' ? 'The card terms changed. Review the day again.' : message);
      await reread(false);
      focusDays();
    } finally { setBusy(''); setAskedDay(null); }
  };
  const hideDay = (to: crewDays.CrewDayOtherDay) => {
    if (busy || hiddenDay) return;
    setHiddenDay(to.code);
    setMoveProblem('');
    const signal = left.current.signal;
    const timer = setTimeout(async () => {
      if (signal.aborted) return;
      try { await ours(() => crewDays.hideOtherDay(id, to.code, who)); }
      catch (error) { setMoveProblem(apiError(error).message); }
      finally { setHiddenDay(null); void read(); }
    }, 8000);
    toast.info(`Hidden ${to.date_text}.`, 8000, { label: 'Undo', onClick: () => { clearTimeout(timer); setHiddenDay(null); } });
    focusDays();
  };
  const choices = (instead.length > 0 || (moveProblem && !moveApproval)) && !unsure && !visit.walk_up
    ? <OtherDays box={otherBox} days={instead} crewName={crewName} stands={!needsDay} beside={Boolean(visit.proposal?.dates.length)}
      busy={busy || (hiddenDay ? 'hiding' : '')} problem={moveProblem} onPick={setAskedDay} onHide={hideDay} /> : null;

  const cardOffered = !bankWaits && (!visit.yes || Boolean(visit.yes.card));
  const canBank = !moveApproval && !askedDay && !who && !visit.is_guest && !unsure && !bankStands && !cardAsked && agreement && debit
    && ['booked', 'on_the_way', 'done'].includes(visit.status)
    && onReload && person !== null && ((debit.state === 'can_choose' && !extraOpen && !bankWaits) || withdrawalFor(visit));
  const otherCard = cardOffered && !unsure ? () => { setCardTitle('Use another card'); open('card'); } : undefined;
  // After a hold that came to nothing. The old note goes first, or it would block the new card, and that one reads the visit before it goes out.
  const cardInstead = cardOffered ? () => {
    if (busy || !doubt.current) return;
    dropTap(id, doubt.current.tap);
    setDoubt(null);
    readFirst.current = true;
    keepReadFirst(id, who, true);
    setCardTitle('Use another card');
    open('card');
  } : undefined;
  const noCard = (action: { key: string }) => action.key === 'fix_card' && !extraOpen && !cardOffered;
  // While a tap isn't over nothing that pays or holds may be pressed. The answer to extra work waits as a whole.
  const waits = (action: { key: string }) => unsure !== null && ((statusOnly && action.key === 'reserve') || ['looks_good', 'fix_card', 'approve_extra', 'pick_date'].includes(action.key) || (unsure.tap.about === 'extra' && action.key === 'decline_extra' && visit.extra?.can_decline !== true));
  /** The server says that this no can't be given now. Left out by an older server. */
  const noDecline = (action: { key: string }) => action.key === 'decline_extra' && visit.extra?.can_decline === false;
  const main = actions.filter((action) => !noCard(action) && !waits(action) && !noDecline(action) && action.style !== 'quiet' && !(settled && action.key === 'receipt') && !((payWaits || bankStands) && action.key === 'fix_card' && visit.status === 'payment_failed'));
  const quiet = actions.filter((action) => !noCard(action) && !waits(action) && !noDecline(action) && action.style === 'quiet' && !(extraOpen && action.key === 'fix_card'));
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
  const besideYes = bankWaits ? null : (cameBack ? (visit.pay?.with === 'answer' ? visit.pay : null) : offered?.pay) ?? null;
  const yes = cameBack ? (charges ? `It's right now, pay ${dollars(charges)}` : "Yes, it's right now") : offered?.kind === 'finish' ? 'Let them come back' : lower === null ? ''
    : lower === 0 ? 'Agree to $0 in all' : besideYes ? besideYes.button : paidAlready ? `Agree to ${dollars(lower)} in all` : `Agree and pay ${dollars(lower)}`;
  const uncertain = unsure !== null && unsure.tap.about !== 'extra';
  // While a tap has no answer, only the yes waits. The no and Pantopus stay, except when that very tap was the yes to this offer. A server that says what may be answered is followed, and only
  // while the offer is open: after a return visit it speaks of an offer that was accepted long ago.
  const openOffer = offered?.status === 'open' && !cameBack ? offered : null;
  // Or the bank has said that it took nothing for that tap, and the server takes another yes.
  const bankSaid = unsure?.bankAnswered === true;
  const mayAgree = uncertain ? bankSaid && openOffer?.can_accept === true : openOffer?.can_accept !== false;
  const mayDecline = openOffer?.can_decline !== false && !(uncertain && !bankSaid && unsure?.tap.way === 'problem-answer');
  // Pantopus is asked also beside an unanswered yes to this very offer, on purpose: where the bank never answers, this is the home's only way on. Don't take it away with the no.
  const answers: [string, string, 'accept' | 'decline' | 'help', string][] = [...(yes && mayAgree && !(bankWaits && !paidAlready && (cameBack || lower !== null)) ? [['accept', yes, 'accept', primaryButton] as [string, string, 'accept', string]] : []), ...(mayDecline ? [['decline', cameBack ? 'Still not right' : "I don't agree", 'decline', secondaryButton] as [string, string, 'decline', string]] : []),
    ...(can?.help ? [['help', 'Ask Pantopus to step in', 'help', `${quietButton} w-full`] as [string, string, 'help', string]] : [])];
  const extraUnsure = unsure?.tap.about === 'extra' && extraOpen ? unsure : null;
  // Reported meanwhile: that nothing is charged is what the page says then, and the payment waits for the report.
  const doubtful = uncertain && !statusOnly && !settled && visit.problem?.status !== 'open';
  // It takes the place of the server's own words, which may still ask for the payment. Once its end is known, those stand again, with a word why there is no button.
  const blocked = payWaits !== null || actions.some(waits) || Boolean(dateAsk?.card);
  const held = doubtful && !unsure?.tap.ended && (unsure?.tap.raw === undefined || blocked);
  const heldBack = doubtful && unsure?.tap.ended && blocked ? unsure : null;
  const bankAsks = bankStands && !unsure && visit.problem?.status !== 'open';
  const column = 'contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5';
  const rows = [...(address ? [{ label: 'Home', value: address }] : []), ...priceRows({ ...(quote ?? agreement), total_cents: total, tax_cents: tax, items })];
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
            <div ref={standing} tabIndex={-1} aria-live={visit.walk_up ? 'polite' : undefined} className="space-y-5 outline-none">
              {statusOnly && <StateCard tone="info" title="Card change" body={unsure?.text || CARD_STATUS} />}
              {settled ? (
              <Card>
                <h2 className="flex items-center gap-2 text-xl font-bold leading-7 text-app-text">{visit.status === 'paid' ? <CircleCheck className="h-6 w-6 flex-none text-app-success" aria-hidden /> : <RotateCcw className="h-5 w-5 flex-none text-app-text-secondary" aria-hidden />}{state.title}</h2>
                <p className="mt-1 text-sm leading-5 text-app-text-strong">{day.service_label} by {crewName}. {state.body}</p>
                {visit.status === 'paid' && (visit.first_payment?.text || firstPaid) && <p className="mt-2 text-sm font-medium leading-5 text-app-text">{visit.first_payment?.text || firstPaid}</p>}
                <div className="mt-3"><Rows rows={[...rows, ...(agreement ? [{ label: 'Paid with', value: agreement.card_text }] : []), ...(visit.refunded_cents > 0 ? [{ label: 'Refunded', value: dollars(visit.refunded_cents) }] : [])]} /></div>
                {visit.receipts && visit.receipts.length > 1 ? <div className="mt-4 space-y-2.5">{visit.receipts.map((one) => <button key={one.invoice_id} type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => void receipt(one)}><Busy on={busy === `receipt${one.invoice_id}`}>Receipt: {one.label}, {dollars(one.amount_cents)}</Busy></button>)}</div>
                  : actions.some((action) => action.key === 'receipt') && <div className="mt-4">{button({ ...actions.find((action) => action.key === 'receipt')!, style: 'secondary' })}</div>}
                <p className="mt-3 flex items-start gap-2 text-[0.8125rem] leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />Private to you. Other people in your home can&apos;t see it.</p>
                {/* The same stars and form as on the receipt. Whether this visit can be reviewed, and by whom, is the server's to say; a private link can't. Below the line about privacy: a review is public. */}
                {!who && !visit.rating && visit.status === 'paid' && visit.receipt && day.crew && <HowWasIt businessId={day.crew.business_user_id} invoiceId={visit.receipt.invoice_id} className="mt-4 border-t border-app-border pt-4" />}
                <GuestRating visit={visit} crewName={crewName} who={who} onVisit={setVisit} onGone={onGone} onReport={() => open('report')} className="mt-4 border-t border-app-border pt-4" />
              </Card>
            ) : held && unsure ? <PayUnsure tap={unsure.tap} text={unsure.text} visit={visit} busy={Boolean(busy)} onCheck={(finish) => void checkPayment(finish)} onOther={cardInstead} /> : reconciling ? (
              <StateCard tone="info" title="Waiting for payment confirmation" body="Your bank payment needs to be checked. No new payment is needed here. You can still report a problem with the work." />
            ) : walk ? <WalkUpState walk={walk} visit={visit} crewName={crewName} /> : over && state.deadline_at ? <NothingToReserve /> : repriced ? <StateCard tone="warn" title="The crew changed its price" body="The price you had can't be reserved anymore. Nothing was reserved or charged. See today's price before you decide." /> : <StateCard tone={state.tone} title={visit.payment_approved && payWaits ? 'Your bank gave its approval' : state.title} body={state.body} deadline={state.deadline_line}>{day.card?.progress && <><p className="mb-1.5 text-sm font-semibold text-app-text">{day.card.title}</p><Progress {...day.card.progress} /></>}</StateCard>}</div>
            {/* A part of its price is missing and the server doesn't say why: no total, and nothing that reserves. */}
            {unpriced && !visit.price_state && !agreement && <StateCard tone="warn" title={TOTAL_UNKNOWN.title} body={TOTAL_UNKNOWN.body} />}
            {!who && !visit.is_guest && debit && <Card title="Bank payment">
              <p className="text-sm leading-5 text-app-text-strong">{debit.state === 'settled' && !['paid', 'refunded'].includes(visit.status)
                ? 'Waiting for the visit to confirm payment.' : debit.text}</p>
              {canBank && <button type="button" disabled={Boolean(busy)} className={`${secondaryButton} mt-3`} onClick={() => open('debit')}>
                {debit.state === 'can_choose' ? 'Use a bank account' : 'Use my card instead'}
              </button>}
            </Card>}
            {moveApproval && !unsure && <BankAsks note="Your visit has moved. The card still needs approval." pay={agreement ? { sum: dollars(agreement.total_cents), card: agreement.card_text } : null}
              busy={Boolean(busy)} problem={moveProblem} onAsk={() => void finishMove(moveApproval, true)} onOther={() => { setMoveBank(null); open('card'); }} />}
            {heldBack && <PayUnsure tap={heldBack.tap} text={heldBack.text} visit={visit} busy={Boolean(busy)} onCheck={(finish) => void checkPayment(finish)} onOther={cardInstead} />}
            {!unsure && (bankAsks ? <BankAsks pay={bank?.before.pay ? { sum: dollars(bank.before.pay.total_cents), card: bank.before.pay.card_text } : null} busy={busy === 'pay'} problem={sheet ? '' : problem} onAsk={() => void payNow()} onOther={otherCard && (() => { setBank(null); otherCard(); })} />
              : payWaits && <PayAgain pay={visit.payment_approved ? { ...payWaits, text: payWaits.text.replace(/ ?Your bank will ask you to approve it\.$/, '') } : payWaits} busy={busy} onPay={() => void payNow()} onOther={otherCard}>{!sheet && problem ? <Problem>{problem}</Problem> : null}{visit.payment_approved ? <p className="text-sm font-medium leading-5 text-app-text">This may take your payment of {dollars(payWaits.total_cents)} now.</p> : null}</PayAgain>)}
            {visit.paid_routes && !visit.paid_routes.open && visit.paid_routes.text && !agreement && <StateCard tone="neutral" title="Reserving isn't open right now" body={visit.paid_routes.text} />}
            {!sheet && !answering && !bankAsks && !(payWaits && !unsure) && problem !== walk?.text && !offered && !asked.some((ask) => ask.id === answeredAsk) && !(dateAsk && dateAsk.id === answeredAsk) && <Problem>{problem}</Problem>}
            {visit.extra && agreement && <ExtraAsked extra={visit.extra} agreed={agreement.total_cents} onOver={() => void read()}>
              {extraUnsure ? <PayUnsure tap={extraUnsure.tap} text={extraUnsure.text} visit={visit} busy={Boolean(busy)} onCheck={(finish) => void checkPayment(finish)} onOther={cardInstead} /> : <><p className="text-sm leading-5 text-app-text-strong">{visit.extra.hold_text}</p>
              {actions.filter((action) => action.key === 'fix_card' && !noCard(action) && !waits(action)).map((action) => <button key={action.key} type="button" className={`${quietButton} -ml-3`} disabled={Boolean(busy)} onClick={doing.fix_card}>{action.label}</button>)}</>}
            </ExtraAsked>}
            {visit.extra_last && !visit.extra && !settled && !work && <ExtraEnded last={visit.extra_last} />}
            {offered && <Card title={cameBack ? 'Is it fixed?' : 'Does this settle it?'}><div className="space-y-4">
              <OfferBody problem={visit.problem!} side="household" paid={paidAlready} />
              {besideYes && mayAgree ? <p className={`${who ? '' : besidePlus} text-sm font-medium leading-5 text-app-text`}>{besideYes.text} Your yes also closes this report.</p> : charges && !bankWaits && mayAgree ? <p className="text-sm font-medium leading-5 text-app-text">Your yes closes this report and charges {dollars(charges)} to {agreement?.card_text ?? 'your card'} now.</p> : null}
              {!sheet && (!uncertain || problem === answerProblem) && <Problem>{problem}</Problem>}
              {!statusOnly && uncertain && unsure && (bankSaid ? <StateCard tone="info" title="Your bank has answered" body="Nothing was taken for the visit itself. Your bank may still show a hold." /> : <PayUnsure tap={unsure.tap} text={unsure.text} visit={visit} busy={Boolean(busy)} onCheck={(finish) => void checkPayment(finish)} onOther={cardInstead} />)}
              {answers.length > 0 && <><div className="space-y-2.5">
                {answers.map(([key, label, answer, look]) => <button key={key} type="button" className={look} disabled={Boolean(busy)} onClick={() => void run(key, (tryId) => ours(() => crewDays.answerProblem(id, { answer, ...(answer === 'help' ? {} : { offer_id: offered.id, ...(offered.kind === 'lower_price' && answer === 'accept' && offered.total_cents !== null ? { total_cents: offered.total_cents } : {}), ...(besideYes && answer === 'accept' ? { charge_ok: chargeOk(besideYes) } : {}) }) }, who, tryId)), undefined, answer === 'accept' && charges ? { way: 'problem-answer', about: 'pay' } : undefined)}><Busy on={busy === key}>{label}</Busy></button>)}
              </div>
              <p className="text-[0.8125rem] leading-5 text-app-text-secondary">Saying nothing never counts as a yes.</p></>}
            </div></Card>}
            {dateAsk && <AnotherDayAsked ask={dateAsk} cardText={dateAsk.card ? dateTerms?.text ?? dateAsk.card.text : null} waits={!unsure || !dateAsk.card ? null : unsure.tap.about === 'date' ? 'all' : 'yes'} readAgain={mustRead} busy={busy} problem={!sheet && answeredAsk === dateAsk.id ? problem : ''} onPress={pressDate} onCard={otherCard} />}
            {asked.map((ask) => <AskedOfHome key={ask.id} ask={ask} had={visit.request?.photos ?? []} busy={busy} problem={!sheet && answeredAsk === ask.id ? problem : ''} onTakeOut={(paths, covered) => { setAnsweredAsk(ask.id); return run('photos', () => ours(() => crewDays.setPhotos(id, paths, who, covered)), covered ? 'Covered, for the crew too.' : 'Removed, for the crew too.'); }} upload={(file) => ours(() => crewDays.uploadVisitPhoto(id, file, 'request', who))} forget={(path) => ours(() => crewDays.leaveOutVisitPhoto(id, path, who))} onAnswer={(key, paths) => answerAsk(ask, key, paths)} />)}
            {!answering && main.length > 0 && <div className="space-y-2.5">{buttons(main)}</div>}
            <VisitByItself visit={visit} />
            {!answering && !quietLast && quiet.length > 0 && <div className="space-y-1">{buttons(quiet)}</div>}
            {day.card && day.can_share && <div className="space-y-1.5"><button type="button" className={main.length ? secondaryButton : primaryButton} onClick={() => setSheet('share')}><Share2 className="h-4 w-4" aria-hidden />Share with a neighbor</button><p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">Sharing shows the public offer, never your visit.</p></div>}
          </div>
          {/* With an open case too: it stays the guest's, to take back at any time. */}
          {!settled && visit.rating?.mine && <Card className="order-5"><GuestRating visit={visit} crewName={crewName} who={who} onVisit={setVisit} onGone={onGone} onReport={() => open('report')} /></Card>}
          {choices && <div className={needsDay ? 'order-2' : 'order-8'}>{choices}</div>}
          {visit.stop && <Card title="When they stopped" className="order-2"><p className="text-sm leading-5 text-app-text-strong">{visit.stop.at_text}{visit.problem?.offer || !visit.stop.reason_text || visit.state.body.includes(visit.stop.reason_text) ? '' : `. ${visit.stop.reason_text}`}</p>{visit.stop.hold_text && <p className="mt-1 text-sm leading-5 text-app-text-secondary">{visit.stop.hold_text}</p>}</Card>}
          {visit.existing_damage && <Card title="Damage the crew found first" className="order-3"><div className="space-y-3"><p className="text-[0.8125rem] leading-5 text-app-text-secondary">Noted before they started. Something not right about it? Write to them below.</p><p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{visit.existing_damage.note}</p><Photos photos={visit.existing_damage.photos} label="Photo of the damage" /></div></Card>}
          {visit.problem && (
            <CaseReport title={visit.problem.note ? 'Your report' : visit.problem.status === 'resolved' ? 'The report' : visit.stop ? 'What happens now' : 'Being looked at'} quiet={Boolean(visit.stop) && !visit.problem.note} problem={visit.problem} photos={visit.problem.photos} className="order-2">
              {visit.problem.money_text && <p className="mt-3 text-sm font-medium leading-5 text-app-text">{visit.problem.money_text}</p>}
              {can?.help && !offered && <button type="button" className={`${secondaryButton} mt-3`} disabled={Boolean(busy)} onClick={() => void run('help', () => ours(() => crewDays.answerProblem(id, { answer: 'help' }, who)), 'Pantopus support has it.')}><Busy on={busy === 'help'}>Ask Pantopus to step in</Busy></button>}
              {can?.withdraw && <button type="button" className={`${quietButton} mt-2 w-full`} disabled={Boolean(busy)} onClick={unpause}><Busy on={busy === 'unpause'}>It was a mistake. Unpause.</Busy></button>}
              {can?.appeal && <button type="button" className={`${secondaryButton} mt-3`} onClick={() => open('appeal')}>I don&apos;t agree with this decision</button>}
            </CaseReport>
          )}
          {visit.steps && visit.steps.length > 0 && !settled && !held && !cardAsked && !reconciling && <Card title="Step by step" className={reviewing ? 'order-7' : 'order-3'}><Steps steps={visit.steps} /></Card>}
          {visit.problem?.history && visit.problem.history.length > 0 && <Card title="What happened" className="order-3"><CaseHistory history={visit.problem.history} /></Card>}
          {visit.package && <Card title="Your answers" className="order-3"><PackageSummary scope={visit.package} /></Card>}
          {work && <Card title={`What ${crewName} sent`} className="order-3"><div className="space-y-3"><Photos photos={work.photos} label="Photo of the finished work" lead /><ProofLabels report={work} /><p className="text-sm leading-5 text-app-text-strong">{work.summary}</p><p className="text-[0.8125rem] leading-5 text-app-text-secondary">{work.received_text ?? `Reported ${whenIn(work.done_at, day.timezone)}`}</p><p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />Only you, {crewName} and Pantopus support see these photos.</p></div></Card>}
          {!settled && !(work && total !== null) && (day.included.length > 0 || day.excluded.length > 0 || (!work && (day.prep_note || rainDate))) && (
            <Card title="What's included" className="order-5"><Checks items={day.included} />
              <div className="mt-3 space-y-2">{day.excluded.length > 0 && <Term name="Extra">{day.excluded.join('. ')}.</Term>}{day.prep_note && !work && <Term name="Before the visit">{day.prep_note}</Term>}{rainDate && !work && <Term name="Rain date">{rainDate.text}</Term>}</div></Card>
          )}
          {visit.asks?.some((ask) => !['open', 'offered', 'moving'].includes(ask.state)) && <div className="order-2 empty:hidden"><AskEnded asks={visit.asks} /></div>}
          {visit.can_share_address && !asked.some((ask) => ask.kind === 'address') && (
            <div className="order-2"><Choice type="checkbox" checked={Boolean(visit.address_shared)} disabled={Boolean(busy)} onChange={() => void run('share_address', () => ours(() => crewDays.shareAddress(id, !visit.address_shared, who)), visit.address_shared ? 'Your address is closed to the crew.' : 'The crew can see your address for this price.')}
              title="Let the crew see my address for this price" detail="It helps them look at your home before they answer. You can turn it off any time." /></div>
          )}
          {/* Where only the sales tax is missing, the crew has nothing to price. */}
          {visit.request && !visit.price_state && ['price_pending', 'waitlisted'].includes(visit.status) && !asked.some((ask) => ask.kind === 'photo') && (
            <Card title="Photos for your price" className="order-2">
              <p className="mb-3 text-sm leading-5 text-app-text-secondary">Optional. They help the crew price your home. Only the crew and Pantopus see them.</p>
              <PhotoPicker label="Add photos" max={3} photos={visit.request.photos} send={(file) => ours(() => crewDays.uploadVisitPhoto(id, file, 'request', who))} forget={(path) => ours(() => crewDays.leaveOutVisitPhoto(id, path, who))} onPhotos={(next, covered) => run('photos', () => ours(() => crewDays.setPhotos(id, next.map((p) => p.path), who, Boolean(covered))))} />
            </Card>
          )}
        </div>
        <div className={column}>
          {total !== null && !settled && (
            <Card title={work ? 'What you agreed' : agreement && !cardAsked ? 'Your visit' : 'Your price'} className="order-4">
              {work && <div className="mb-3"><Checks items={day.included} /></div>}
              {estimateNote(visit) && <p className="mb-2 text-sm leading-5 text-app-text-strong">{estimateNote(visit)}</p>}
              <Rows rows={[...rows, ...(agreement && !held ? agreement.holds && agreement.holds.length > 1 ? agreement.holds.map((hold) => ({ label: hold.card_text ? `${hold.label}, ${hold.card_text}` : hold.label, value: `${dollars(hold.amount_cents)}, ${hold.state_text.charAt(0).toLowerCase()}${hold.state_text.slice(1)}` })) : [{ label: agreement.card_text, value: agreement.card_status }] : [])]} />
              {scope && <p className="mt-3 text-sm leading-5 text-app-text-strong">{scope}</p>}
              {visit.credit && <div className="mt-3"><CreditLine credit={visit.credit} /></div>}
            </Card>
          )}
          {visit.credit && (total === null || settled) && <div className="order-4"><CreditLine credit={visit.credit} /></div>}
          {visit.reminder && <div className="order-4"><SeasonReminder reminder={visit.reminder} onChange={async (on, months) => setVisit((await ours(() => crewDays.setReminder(id, { on, months }, who))).booking)} /></div>}
          {/* From a server that doesn't say when yet. */}
          {settled && visit.status === 'paid' && !visit.is_guest && visit.reminder === undefined && (
            <div className="order-4"><Choice type="checkbox" checked={visit.remind_next_season} onChange={() => void run('remind', () => ours(() => crewDays.remindNextSeason(id, !visit.remind_next_season, who)))} title="Remind me next season" detail="We ask first. Nothing is ever booked for you." /></div>
          )}
          {visit.hear_again && <div className="order-4"><Choice type="checkbox" checked={visit.hear_again.on} onChange={() => void hear(!visit.hear_again?.on)} title={visit.hear_again.title} detail={visit.hear_again.text} />{unheard && <div className="mt-2"><Problem>{unheard}</Problem></div>}</div>}
          {settled && visit.status === 'paid' && !who && <div className="order-4"><HomeSave bookingId={id} /></div>}
          {settled && quiet.length > 0 && <Card title="Something wrong?" className="order-4"><p className="mb-3 text-sm leading-5 text-app-text-secondary">Tell Pantopus support about this visit. {crewName === 'the crew' ? 'The crew' : crewName} sees it too, so they can put it right.</p><div className="space-y-2">{quiet.map((action) => button({ ...action, style: 'secondary' }))}</div></Card>}
          {visit.who_sees && visit.who_sees.length > 0 && !settled && !cardAsked && <WhoSees lines={visit.who_sees} className="order-5" />}
          <div id="crew-day-thread" className="order-6 scroll-mt-4"><Card title={`Messages with ${crewName}`}>
            <Thread items={visit.thread} plainQuotes={cardAsked || over} side="household" beside={who ? '' : besidePlus} other={crewName} canWrite={visit.can_message} onUnsent={setUnsent} onSend={async (text) => setVisit((await ours(() => crewDays.sendMessage(id, text, who))).booking)} />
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
          {!who && <div className="order-11"><AskLine surface="crew_day" id={day.id} label="Ask about this Crew Day" question="What happens next with my visit?" page={`/app/crew-days/bookings/${id}`} className="-ml-3" /></div>}
          {agreement && !settled && <div className="order-11 flex flex-wrap justify-between gap-x-4"><Link href="/help" className={quietButton}>Get help</Link>{visit.can_ask_date && !cardAsked && unsure?.tap.about !== 'date' && <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('another_day')}>Ask for another day</button>}{quietLast && quiet.map((action) => <button key={action.key} type="button" disabled={Boolean(busy)} onClick={doing[action.key]} className={quietButton}><Busy on={busy === action.key}>{action.label}</Busy></button>)}</div>}
          {answering && (main.length > 0 || Boolean(problem)) && <div className={`order-12 ${typing ? footBarAtRest : footBar} ${who ? '' : besidePlus} space-y-2 lg:order-5`}>{!sheet && !(dateAsk && dateAsk.id === answeredAsk) && <Problem>{problem}</Problem>}{besideGood && !unsure && <p className="text-sm font-medium leading-5 text-app-text">{besideGood.text}</p>}{buttons(main)}</div>}
        </div>
      </div>

      {who && visit.contact && <WhereUpdatesGo visit={visit} who={who} open={sheet === 'updates'} onClose={() => setSheet(null)} onVisit={setVisit} onToken={(token) => onToken?.(token)} onGone={(why) => onGone?.(why)} />}
      {quote || day.can_share ? <ShareSheet day={day} open={sheet === 'share'} onClose={() => setSheet(null)} /> : null}
      {sheet === 'debit' && debit && canBank && onReload && <BottomSheet open onClose={closeCard} title={debit.state === 'chosen' ? 'Use my card instead' : 'Pay from a bank account'} tall>
        <BankChoice key={bankReview(visit)} onReload={onReload} visit={visit} mine={mine} onBusy={onCardBusy} onDone={(now) => { setVisit(now); setSheet(null); setBank(null); showStanding(); }} />
      </BottomSheet>}
      {sheet === 'card' && !unsure && <BottomSheet open onClose={closeCard} title={cardTitle || (cardAsked ? 'Try another card' : cardFor.status === 'payment_failed' ? 'Pay with another card' : 'Update your card')} subhead={cardFor.yes ? undefined : cardAsked && total !== null ? `We hold ${dollars(total)} on it now and charge it after the work.` : agreement?.card_change_text} tall fill className={longSheet}>
        <div className="pb-4"><CardForm key={typedOnly ? 'typed' : 'original'} bookingId={id} who={who} typedOnly={typedOnly} claimSetup={claimSetup} button={(terms) => (cardFor.status !== 'payment_failed' ? 'Use this card' : terms ? `Pay ${dollars(terms.total_cents)}` : cardFor.pay ? `Pay ${dollars(cardFor.pay.total_cents)}` : total !== null && agreement?.card_change_text.includes(dollars(total)) ? `Pay ${dollars(total)}` : 'Pay with this card')} terms={cardFor.yes?.card ?? null} onBusy={onCardBusy} onClose={() => setSheet((open) => open === 'card' ? null : open)} cardReady={cardReady} checkTyped={(active) => reviewEntry(undefined, active)} send={useCard} atBank={(approve, before, again) => atBank(approve, cardFor.status === 'payment_failed' ? 'pay' : 'hold', before, again)} bankNote={cardAsked ? APPROVE_SOON : undefined} onOver={(message) => void ours(() => crewDays.readVisit(id, who)).then((r) => notJoined(r.booking, { message, code: 'TIME_TAKEN' })).catch(() => {})} onDone={(booking) => { setVisit(booking); setSheet(null); showStanding(); }} /></div>
      </BottomSheet>}
      <BottomSheet open={sheet === 'extra_card' && Boolean(visit.extra)} onClose={closeCard} title="Another card for the extra work" subhead={visit.extra ? `Only ${dollars(visit.extra.additional_cents ?? visit.extra.amount_cents)} more is held on it. Your first card stays as it is.` : undefined} tall fill className={longSheet}>
        {visit.extra && <div className="space-y-4 pb-4"><TimeLeft expiresAt={visit.extra.expires_at} serverNow={visit.extra.server_now} expiresText={visit.extra.expires_text} onOver={() => { setSheet(null); void ours(() => crewDays.readVisit(id, who)).then((r) => setVisit(r.booking)).catch(() => {}); }} />
          <CardForm bookingId={id} who={who} button={`Approve ${dollars(visit.extra.additional_cents ?? visit.extra.amount_cents)} more`} send={(setupId) => tapped<{ booking: Visit; try?: crewDays.CrewDayTry; approve?: crewDays.CrewDayApprove | null }>('extra-answer', 'extra', (tryId) => ours(() => crewDays.answerExtra(id, { id: visit.extra!.id, approve: true, total_cents: visit.extra!.total_cents, setup_intent_id: setupId }, who, tryId)))}
            atBank={(approve, before, again) => atBank(approve, 'extra', before, again)} onBusy={onCardBusy} onDone={(booking) => { setVisit(booking); setSheet(null); }} /></div>}
      </BottomSheet>
      <BottomSheet open={sheet === 'appeal'} onClose={() => setSheet(null)} title="Ask for a second look" subhead="Somebody at Pantopus reads both sides again. You can ask once.">
        <form className="space-y-4 pb-4" noValidate onSubmit={(e) => { e.preventDefault(); if (!note.trim()) { setPressed(true); toFirstMissing(e.currentTarget); return; } void run('appeal', () => ours(() => crewDays.appealProblem(id, note.trim(), who)), 'We have it. A person looks again.', undefined, (now) => now.problem?.my_appeal === true || Boolean(now.problem?.history?.some((line) => line.who === 'you' && line.text.endsWith(note.trim())))); }}>
          <Field label="What did we miss?" error={pressed && !note.trim() ? 'Say what should be looked at again.' : null}>{(p) => <TextArea {...p} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'appeal'}>Send</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'details'} onClose={() => setSheet(null)} title={visit.request ? 'Change my details' : 'Check my price'} tall fill className={longSheet}>
        <form className="space-y-5 pb-4" onSubmit={(e) => { e.preventDefault(); if (missing) { setProblem(missing); return; } void run('details', () => ours(() => crewDays.setDetails(id, detailsOf(draft), who)), undefined, undefined, (now) => visit.status !== 'price_pending' && now.status === 'price_pending'); }}>
          <HomeDetails code={day.code} options={day.price_options} addOns={day.add_ons} draft={draft} onDraft={(next) => { setDraft(next); setProblem(''); }} onReady={(next) => setMissing(next)} disabled={Boolean(busy)} />
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'details'}>Continue</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'access'} onClose={() => setSheet(null)} title="Access instructions">
        <form className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); void run('access', () => ours(() => crewDays.setAccess(id, note.trim(), who)), note.trim() ? 'Saved for the crew.' : 'Removed.'); }}>
          <Field label="Gate, pets, parking" hint="Only the people on the route see this, from the evening before. It's deleted when the work is done.">{(p) => <TextArea {...p} autoFocus maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="The side gate will be unlocked." />}</Field>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy) || (!note.trim() && !visit.access.note)}><Busy on={busy === 'access'}>{note.trim() || !visit.access.note ? 'Save instructions' : 'Remove instructions'}</Busy></button>
        </form>
      </BottomSheet>
      <MoveQuestion day={askedDay} stands={!needsDay} busy={Boolean(busy)} onMove={(one) => void moveTo(one)} onClose={() => setAskedDay(null)} />
      <BottomSheet open={sheet === 'another_day' && Boolean(visit.can_ask_date)} onClose={() => { setProblem(''); setSheet(null); }} title="Ask for another day" tall>
        {visit.can_ask_date && <AskForAnotherDay can={visit.can_ask_date} cardText={dateTerms?.text ?? visit.can_ask_date.card_text} readAgain={mustRead} crewName={crewName} typed={wished.current} busy={busy === 'date_ask'} problem={problem} onEdit={() => setProblem('')} onAsk={(dates, words) => { const shown = visit.can_ask_date!; void run('date_ask', () => ours(() => crewDays.askDate(id, { dates, ...(words ? { note: words } : {}), ...(dateTerms ? { yes: yesTo(dateTerms) } : { card_ok: { total_cents: shown.total_cents, card_last4: shown.card_last4 } }) }, who)).then((r) => { wished.current = {}; return r; }), 'Asked. Your visit stays until they agree.'); }} />}
      </BottomSheet>
      <BottomSheet open={sheet === 'dates' && Boolean(visit.proposal)} onClose={() => setSheet(null)} title="Pick a date" subhead={visit.proposal ? `Same ${dollars(agreement?.total_cents ?? 0)}. Answer by ${visit.proposal.deadline_text}.` : undefined}>
        {visit.proposal && (
          <div className="space-y-3 pb-4">
            {visit.proposal.dates.map((d) => <Choice key={d.date} name="crew-day-date" disabled={Boolean(busy) || Boolean(mustRead)} checked={choice === d.date} onChange={() => { setChoice(d.date); setProblem(''); }} title={d.date_text} detail={d.window_text} />)}
            <Problem>{problem}</Problem>
            {!mustRead && (pickTerms || visit.proposal.card_text) && <p aria-live="polite" className="text-sm font-medium leading-5 text-app-text">{pickTerms?.text ?? visit.proposal.card_text}</p>}
            {mustRead ?? <button type="button" className={primaryButton} disabled={Boolean(busy) || !picked} onClick={() => void run('dates', (tryId) => ours(() => crewDays.pickDate(id, visit.proposal!.id, picked, who, pickTerms ? yesTo(pickTerms) : undefined, tryId)), 'New date saved at the same price.', visit.tries?.includes('new-date') ? { way: 'new-date', about: 'date' } : undefined)}><Busy on={busy === 'dates'}>Book this date</Busy></button>}
            {instead.length > 0 && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => { setSheet(null); focusDays(); }}>See {crewName}’s other days</button>}
            <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={doing.cancel_dates}>None of these, cancel free</button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={sheet === 'report'} onClose={() => setSheet(null)} title={visit.problem?.status === 'open' && visit.problem.note ? 'Add to your report' : "What's wrong?"} subhead={visit.status === 'paid' ? 'Pantopus support takes it from here.' : visit.problem?.status === 'open' ? `${visit.problem.money_text ? `${visit.problem.money_text} ` : ''}Take your time with the details.` : 'The crew and Pantopus support hear about it.'} tall>
        <form className="space-y-4 pb-4" noValidate onSubmit={(e) => { e.preventDefault(); if (!choice || !note.trim()) { setPressed(true); toFirstMissing(e.currentTarget); return; } void run('report', () => ours(() => crewDays.reportProblem(id, { kind: choice, note: note.trim(), photo_paths: photos.map((p) => p.path) }, who)), visit.problem?.status === 'open' && visit.problem.note ? 'Added to your report.' : undefined); }}>
          {!(visit.problem?.status === 'open' && visit.problem.note) && <div className="space-y-2" role="radiogroup" aria-label="What went wrong" data-missing={pressed && !choice ? 'true' : undefined} aria-describedby={pressed && !choice ? 'crew-day-wrong-missing' : undefined}>{pressed && !choice && <p id="crew-day-wrong-missing" className="text-[0.8125rem] leading-5 text-app-error">Pick what went wrong.</p>}{visit.problem_kinds.map((kind) => <Choice key={kind.key} name="crew-day-problem" checked={choice === kind.key} onChange={() => setChoice(kind.key)} title={kind.label} />)}</div>}
          <Field label="What happened?" error={pressed && !note.trim() ? 'Say what happened, so it can be put right.' : null} hint={`${crewName} sees this too, so they can put it right.`}>{(p) => <TextArea {...p} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <PhotoPicker label="Add photos" max={4} photos={photos} onPhotos={setPhotos} send={(file) => ours(() => crewDays.uploadVisitPhoto(id, file, 'problem', who))} forget={(path) => ours(() => crewDays.leaveOutVisitPhoto(id, path, who))} />
          <Problem>{problem}</Problem>
          {visit.problem?.status !== 'open' && visit.status !== 'paid' && <p className="text-sm font-medium leading-5 text-app-text">Once you send this, we won&apos;t ask your card for anything more until your report is settled.</p>}
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'report'}>{visit.problem?.status === 'open' ? visit.problem.note ? 'Add to my report' : 'Send my report' : visit.status === 'paid' ? 'Send my report' : 'Report and pause the charge'}</Busy></button>
          {can?.withdraw && <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={unpause}><Busy on={busy === 'unpause'}>It was a mistake. Unpause.</Busy></button>}
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'leave' || (sheet === 'drop' && Boolean(visit.proposal))} onClose={() => setSheet(null)} title={noDay ? 'End it free?' : agreement ? 'Cancel your visit?' : 'Close your request?'}>
        <div className="space-y-3 pb-4">
          <p className="text-sm leading-5 text-app-text-strong">{noDay ? `Ending it is free. Any hold still on your card is let go, and ${crewName} can't offer you another day after that.` : agreement ? "Canceling is free. Your spot is released, any hold still on your card is let go, and nobody else's price changes." : 'Closing it is free. You can ask again while booking is open.'}</p>
          <Problem>{problem}</Problem>
          <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('leave', () => (sheet === 'drop' ? ours(() => crewDays.pickDate(id, visit.proposal!.id, 'cancel', who)) : ours(() => crewDays.leave(id, who))))}><Busy on={busy === 'leave'}>{noDay ? 'Yes, end it free' : agreement ? 'Yes, cancel free' : 'Yes, close it'}</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>{noDay ? 'Wait for another day' : agreement ? 'Keep my visit' : 'Keep it open'}</button>
        </div>
      </BottomSheet>
      <p role="status" className="sr-only">{news}</p>
    </div>
  );
}
