import { AUTH_SESSION_CHANGE_KEY, getAuthToken, onTokenChange, type crewDays } from '@pantopus/api';

/**
 * A tap that takes money, or holds it, written down in this tab before it goes out: its answer can get lost, and then nobody may tap again until the server has said
 * what became of this very one. Nothing else ends it: no clock, no silence, no other tap.
 * Only its number, which tap it was and how the visit stood. No card and no sum.
 */
export interface SentTap {
  /** The number the server knows it by, where the visit says that this tap takes one. */ id: string; numbered: boolean;
  way: crewDays.CrewDayTapWay; /** What the page speaks of: a payment, a hold on another card, extra work, or a new date. */ about: 'pay' | 'hold' | 'extra' | 'date';
  /** The server knows how it ended, and says that nothing new may be tapped yet. */ ended: boolean;
  was: string; session: string;
  /** A duplicate cannot establish the original card change. A numbered read may also temporarily bar another tap. */
  statusOnly?: 'duplicate' | 'read';
  /** For the bank's own approval: the code of the card it was about, which says nothing by itself. */ shown?: string;
  /** The bank's page closed with a yes to this sum, in cents. Missing where this page never learned of one. */ approved?: number;
  /** The server closed this number before the bank's word reached it. Only a press that names the sum tells it, under a new number. */ closed?: boolean;
  /** The server answered the latest press to finish it, and the visit still asked for a card. Another one may be used then. */ answered?: boolean;
  /** Without a number, and this page never learned what the bank said: somebody pressed to check, and the visit read then still asked for the same. */ reread?: boolean;
  /** What is stored there, where nobody can read it: which tap it was isn't known any more. It blocks, until somebody has the visit read anew. */ raw?: string;
}

const KEY = 'pantopus.crew-day-tap.';
/** A private link and an account can both open the same visit in one tab: each has a place of its own. */
const place = (visitId: string, session: string) => `${KEY}${session === 'link' ? 'link' : 'account'}.${visitId}`;

/** The tap never went out: this browser couldn't write it down, or something else changed first. */
export class NotStarted extends Error { constructor(message = "This couldn't start, because your browser couldn't save it first. Nothing was sent.") { super(message); } }
/** Somebody signed in or out in this browser since the page was opened, or the note went: this page speaks for nobody any more. */
export const CHANGED_HERE = "This couldn't start, because your sign-in changed in this browser. Nothing was sent. Load this page again.";
/** The tap went out and nobody knows its end: the page says so itself, and there is nothing to add. */
export class NotKnown extends Error {}

/** Somebody else is signed in by now than when the page was opened: nothing was sent for them, or its answer isn't theirs. Nothing of it is shown. */
export class NotMine extends NotKnown { constructor(message = 'Your sign-in changed in this browser. Load this page again to see how your visit stands.') { super(message); } }
/** The browser doesn't say who is signed in: then it is never "the same person", and nothing goes out. */
export const CANT_TELL = "This browser doesn't let us check who is signed in, so nothing was sent. Allow this site to save data, then load this page again.";
/** Each call of a page to the server: only while `mine` says that the same person is signed in, asked right before it goes out and again once its answer is there. */
export const askingAs = (mine: () => boolean, why?: string) => async <T>(ask: () => Promise<T>): Promise<T> => {
  if (!mine()) throw new NotMine(why);
  let answer: T;
  try { answer = await ask(); } catch (error) { throw mine() ? error : new NotMine(why); }
  if (!mine()) throw new NotMine(why);
  return answer;
};

/** Whose tap it is. The mark changes whenever somebody signs in or out in this browser. A private link belongs to nobody signed in. Throws where the browser keeps nothing. */
const sessionOf = (who: crewDays.CrewDayHousehold) => (who ? 'link' : `account:${window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) ?? ''}`);
/** The same, or null where nobody can tell: the browser denies it, or nobody is signed in. A private link is always known. */
export const personOf = (who: crewDays.CrewDayHousehold) => { try { return !who && getAuthToken() === null ? null : sessionOf(who); } catch { return null; } };
/** Whether whoever is signed in now is that person. Somebody unknown is never the same as somebody unknown. */
export const isPerson = (who: crewDays.CrewDayHousehold, person: string | null) => person !== null && personOf(who) === person;
/** How the visit stands about its money, in the server's own terms. */
const standing = (visit: crewDays.CrewDayVisit) => [visit.status, visit.state.title, ...visit.actions.map((action) => action.key).filter((key) => ['looks_good', 'fix_card', 'approve_extra'].includes(key))].join('|');

const forget = (at: string) => { try { window.sessionStorage.removeItem(at); } catch { /* Nothing was kept. */ } };
const WAYS: SentTap['way'][] = ['pay', 'looks-good', 'problem-answer', 'extra-answer', 'card', 'card-check', 'ask-answer', 'new-date', 'instead'];
const complete = (tap: Partial<SentTap> | null) => Boolean(tap && typeof tap.id === 'string' && tap.id && typeof tap.numbered === 'boolean' && WAYS.includes(tap.way as SentTap['way']) && ['pay', 'hold', 'extra', 'date'].includes(String(tap.about)) && typeof tap.ended === 'boolean' && typeof tap.was === 'string' && typeof tap.session === 'string');
/** The note as it stands there now, whoever's it is. Something that can't be read, or lacks a part, is never "no note": it comes back with `raw`. */
const stored = (at: string): SentTap | null => {
  let raw: string | null = null;
  try { raw = window.sessionStorage.getItem(at); } catch { return null; }
  if (raw === null) return null;
  let tap: Partial<SentTap> | null = null;
  try { tap = JSON.parse(raw) as Partial<SentTap> | null; } catch { /* Broken. */ }
  if (complete(tap)) return { ...tap as SentTap, raw: undefined };
  return { id: '', numbered: false, way: 'pay', about: 'pay', ended: false, was: '', session: at.startsWith(`${KEY}link.`) ? 'link' : 'account', raw };
};
/** Whether the note that stands there is still this very tap's, and this person's. A late answer to an earlier tap never touches a newer one. */
const stands = (visitId: string, tap: SentTap) => { const now = stored(place(visitId, tap.session)); return now !== null && now.id === tap.id && now.session === tap.session && now.raw === tap.raw; };
/** Written, and read back as it was written, for the same person. */
function write(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap) {
  const text = JSON.stringify(tap);
  const at = place(visitId, tap.session);
  try {
    if (sessionOf(who) !== tap.session) return false;
    window.sessionStorage.setItem(at, text);
    if (window.sessionStorage.getItem(at) === text && sessionOf(who) === tap.session) return true;
    // Somebody else signed in just then: not a trace of it stays.
    if (sessionOf(who) !== tap.session) forget(at);
  } catch { /* Blocked or full. */ }
  return false;
}

/** Written down before anything is sent. Null where this browser can't keep it, or nobody is signed in any more: then nothing may go out. */
export function noteTap(visit: crewDays.CrewDayVisit, who: crewDays.CrewDayHousehold, way: SentTap['way'], about: SentTap['about'], shown?: string): SentTap | null {
  try {
    if (!who && getAuthToken() === null) return null;
    const tap: SentTap = { id: crypto.randomUUID(), numbered: Boolean(visit.tries?.includes(way)), way, about, ended: false, was: standing(visit), session: sessionOf(who), ...(shown ? { shown } : {}) };
    if (write(visit.id, who, tap)) return tap;
    dropTap(visit.id, tap);
  } catch { /* This browser keeps nothing. */ }
  return null;
}
/** A yes that took this note's place never went out, or was turned away unread: the note stands again. Not over a newer one. */
export function putBackTap(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap) { if (!stored(place(visitId, tap.session))) write(visitId, who, tap); }
/** The bank said yes: written onto the note before the word goes out. */
export function approvedTap(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap, cents: number) {
  tap.approved = cents;
  if (stands(visitId, tap)) write(visitId, who, tap);
}
/** Somebody pressed to check, and the visit still asks for the very same card and sum. */
export function rereadTap(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap) {
  tap.reread = true;
  if (stands(visitId, tap)) write(visitId, who, tap);
}
/** The server closed the number, and nothing was sent under it. */
export function closedTap(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap) {
  tap.closed = true;
  if (stands(visitId, tap)) write(visitId, who, tap);
}
/** Whether the press to finish got an answer. Taken back before the next one goes out. */
export function answeredTap(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap, answered: boolean) {
  tap.answered = answered;
  if (!answered) tap.reread = false;
  if (stands(visitId, tap)) write(visitId, who, tap);
}
/** The tap that isn't over, also after a reload. Somebody else's, or one from before a sign-out, is thrown away. */
export function lostTap(visitId: string, who: crewDays.CrewDayHousehold): SentTap | null {
  if (typeof window === 'undefined') return null;
  const at = place(visitId, who ? 'link' : 'account');
  const tap = stored(at);
  if (!tap) return null;
  if (tap.raw !== undefined) return tap;
  try { if (tap.session === sessionOf(who)) return tap; } catch { return null; }
  forget(at);
  return null;
}
/** Over. Another tap's note stays, and another person's. */
export function dropTap(visitId: string, tap: SentTap) { if (stands(visitId, tap)) forget(place(visitId, tap.session)); }

/** Only the server's own word about this number settles a card change: no reload does, and no visit that looks paid. A tap without a number has no such word, and the page decides. */
export function pendingCard(tap: SentTap, became: crewDays.CrewDayTry | null) {
  if (tap.way !== 'card' || !tap.numbered) return false;
  // A partial or unrecognized decision must not fall through to the visit's independent paid status.
  return became?.id !== tap.id || became.known !== true || typeof became.again !== 'boolean'
    || !['paid', 'held', 'done', 'declined', 'refused', 'needs_bank', 'void'].includes(became.outcome);
}

/** A settlement has no error code. A refused duplicate is about this number alone, even if the visit is now paid. */
export function cardStatusOnly(tap: SentTap, became: crewDays.CrewDayTry | null) {
  if (tap.way !== 'card' || !tap.numbered) return false;
  const said = became?.id === tap.id && became.known === true ? became : null;
  // The server settled this very number and lets the home go on, also after a duplicate.
  if (said?.again === true) return false;
  if (tap.statusOnly === 'duplicate' || (said?.outcome === 'refused' && said.again === false)) return true;
  return tap.statusOnly === 'read';
}

/**
 * What the server says of a tap: `over`, a new one may be offered; `ended`, its end is known and nothing may be tapped yet; `open`, nobody knows.
 * `became`: about its number. Without one (`byPage`: a tap without a number, or a server that doesn't know numbers) the visit's own page can decide other kinds of taps once it stands otherwise.
 */
export function endOf(tap: SentTap, visit: crewDays.CrewDayVisit, became: crewDays.CrewDayTry | null, byPage: boolean): 'over' | 'ended' | 'open' {
  // What nobody can read is set aside only by hand.
  if (tap.raw !== undefined || pendingCard(tap, became)) return 'open';
  if (cardStatusOnly(tap, became)) return 'ended';
  if (['paid', 'refunded'].includes(visit.status) && !/^(paid|refunded)\|/.test(tap.was)) return 'over';
  // Its number is closed, and the bank's yes may still be there: that waits for a press of its own.
  if (tap.closed && became?.id === tap.id && became.outcome === 'void' && canFinish(tap, visit)) return 'open';
  if (became?.id === tap.id) return !became.known ? 'open' : became.again ? 'over' : 'ended';
  // The bank's yes can still be told: that stays open, also where the page calls the visit something else by now.
  if (tap.approved !== undefined && canFinish(tap, visit)) return 'open';
  // "Pay" without a number, and no answer: it comes back only once no payment can be open, or the bank waits for its approval of that very one or has given it. That the visit asks for the payment says neither.
  // A visit that isn't waiting for a payment any more, canceled or its charge taken off, has none of these marks.
  if (tap.way === 'pay' && !tap.numbered && !tap.ended) return byPage && (visit.status !== 'payment_failed' || visit.no_payment_open === true || visit.payment_needs_approval === true || visit.payment_approved === true) ? 'over' : 'open';
  // The same after another card. The button names the card and the sum as they were just read: the new card's where it arrived, else the one before. The server closes an open payment before it makes another.
  if (byPage && tap.about === 'pay' && tap.way === 'card' && !tap.numbered && (visit.no_payment_open === true || visit.payment_needs_approval === true)) return 'over';
  // The page was left while the bank was asked, and nobody heard a yes: the bank still waits, or nothing is open there. Then there is nothing to finish, and the payment is asked for as before.
  if (byPage && tap.about === 'pay' && tap.way === 'card-check' && !tap.numbered && tap.approved === undefined && (visit.payment_needs_approval === true || visit.no_payment_open === true)) return 'over';
  // A tap without a number that was refused waits only for the page to be read.
  return byPage && ((tap.ended && !tap.numbered) || standing(visit) !== tap.was) ? 'over' : 'open';
}
/** What the server says of the visit since a payment without a number went out and nobody knows its end. Null while it says the same as before, and where it asks for a payment or a card: that would invite a second one. */
export const saidSince = (tap: SentTap, visit: crewDays.CrewDayVisit) => { const { status, state } = visit; return !asksBank(visit) && tap.about === 'pay' && !tap.numbered && ['pay', 'card'].includes(tap.way) && tap.raw === undefined && status === 'payment_failed'
  && !tap.was.startsWith(`${status}|${state.title}`) ? { title: state.title, body: state.body } : null; };
/** The end is known and the note stays, so that a reload brings no button back. A note that went meanwhile isn't written anew. */
export function endedTap(visitId: string, who: crewDays.CrewDayHousehold, tap: SentTap): SentTap {
  const ended = { ...tap, ended: true };
  if (stands(visitId, tap)) write(visitId, who, ended);
  return ended;
}
/** Which card, sum and hold stand on the visit. Null where the server names no code for them: then nothing counts as the same. */
export const cardOn = (visit: crewDays.CrewDayVisit) => (visit.yes?.card?.shown ? { shown: visit.yes.card.shown, card: visit.agreement?.card_text ?? null, total: visit.agreement?.total_cents ?? null } : null);
/** Whether the visit still asks for what a bank's page was opened for. */
export const asksBank = (visit: crewDays.CrewDayVisit) => visit.pay?.with === 'pay' || visit.actions.some((action) => ['fix_card', 'approve_extra'].includes(action.key));
/** What a bank's page is asked for, in the server's own sum: with extra work held apart it is less than the whole agreement, and extra work asks only for what is added. */
export const askedSum = (about: SentTap['about'], visit: crewDays.CrewDayVisit) => (about === 'pay' ? visit.pay?.total_cents ?? visit.yes?.card?.total_cents : about === 'extra' ? visit.extra?.additional_cents ?? visit.extra?.amount_cents : visit.yes?.card?.total_cents) ?? null;
/** The sum that a press to finish names. */
export const finishSum = (tap: SentTap, visit: crewDays.CrewDayVisit) => tap.approved ?? askedSum(tap.about, visit);
/** The bank said yes, or may have, and its word has no answer: it may go once more, at a press that names the sum, while the visit asks for the very same card and sum. A number has to be closed first; without one, what the bank said has to be known, or the visit read anew at a press. */
export const canFinish = (tap: SentTap, visit: crewDays.CrewDayVisit) => tap.raw === undefined && !tap.ended && (tap.numbered ? tap.closed === true : tap.approved !== undefined || tap.reread === true || tap.answered === true) && tap.way === 'card-check' && finishSum(tap, visit) !== null
  && Boolean(tap.shown) && cardOn(visit)?.shown === tap.shown && !['paid', 'refunded'].includes(visit.status) && asksBank(visit);
/** The bank's word was for a card, a sum or a hold that is another one by now, or that is held or paid already: it isn't sent, and the visit as it stands is all there is to show. */
export class Elsewhere extends Error { constructor(readonly visit: crewDays.CrewDayVisit) { super(); } }
/** A payment failed, its card can't be asked again, and nothing is open at the bank: only another card helps. */
const wantsCard = (visit: crewDays.CrewDayVisit) => visit.no_payment_open === true && visit.actions.some((action) => action.key === 'fix_card');
const standsAs = (before: crewDays.CrewDayVisit, now: crewDays.CrewDayVisit) => standing(before) === standing(now) && (before.agreement?.card_status ?? null) === (now.agreement?.card_status ?? null);
/** Everything a yes at the bank is about, as it stands on the visit. Null where a part of it is missing: that never counts as the same. */
const termsOf = (visit: crewDays.CrewDayVisit, /** For another card, not for an approval from before. */ another = false) => {
  const { card, date, new_date: dates } = visit.yes ?? {};
  const { pay, agreement, extra } = visit;
  if (!card?.shown || !agreement || (visit.status === 'payment_failed' && !pay && !(another && wantsCard(visit)))) return null;
  return JSON.stringify([visit.bank?.state, visit.bank?.account, visit.bank?.text, visit.bank?.shown, visit.bank?.total_cents, card.shown, card.total_cents, card.text, agreement.card_text, agreement.total_cents, pay ? [pay.with, pay.total_cents, pay.card_last4, pay.card_text, pay.text] : null, extra ? [extra.id, extra.total_cents, extra.additional_cents] : null,
    // Another date that is offered or asked for, with its own terms.
    date ? [date.shown, date.total_cents] : null, dates ? Object.entries(dates).map(([day, one]) => [day, one.shown, one.total_cents]) : null]);
};
/** Whether an approval that came with the visit `before` is still for exactly what stands on it `now`. */
export const sameTerms = (before: crewDays.CrewDayVisit, now: crewDays.CrewDayVisit) => { const terms = termsOf(before); return terms !== null && terms === termsOf(now); };
/** Whether another card may be asked for, seen from the visit as the form showed it: the same terms, and neither paid, held nor changed since. A declined card can't be asked again, so no payment stands there to compare: then the server has to say that none is open. */
export const asShownForCard = (before: crewDays.CrewDayVisit, now: crewDays.CrewDayVisit) => { const terms = termsOf(before, true); return terms !== null && terms === termsOf(now, true) && standsAs(before, now); };
/**
 * Before the bank is asked once more with an approval from before: the visit is read anew, and card, sum, terms and the note that stands here (`own`: the one of this very press, null for none)
 * have to be the same. Else the bank isn't asked: `Elsewhere` brings the visit as it stands now, for a yes of its own.
 */
export const beforeAgain = async (visitId: string, who: crewDays.CrewDayHousehold, before: crewDays.CrewDayVisit, own: string | null, read: () => Promise<{ booking: crewDays.CrewDayVisit }>) => {
  const { booking } = await read().catch((error) => { throw error instanceof NotKnown ? error : new NotStarted("We couldn't read your visit, so your bank wasn't asked. Please try again."); });
  if (!sameTerms(before, booking) || (lostTap(visitId, who)?.id ?? null) !== own) throw new Elsewhere(booking);
};
/** The visit as it is now, where a refusal brings it along. */
export const visitOf = (error: unknown) => (error as { data?: { booking?: crewDays.CrewDayVisit } } | null)?.data?.booking ?? null;
/** What the server says of a tap's number, also in a refusal. */
export const tryOf = (answer: unknown) => (answer as { try?: crewDays.CrewDayTry; data?: { try?: crewDays.CrewDayTry } } | null)?.try ?? (answer as { data?: { try?: crewDays.CrewDayTry } } | null)?.data?.try ?? null;

// A card that went out without a number, or in the place of a payment that came to nothing: the next one reads the visit first, also after a reload. Only that is kept, and no card.
const readPlace = (visitId: string, session: string) => `${place(visitId, session)}.read`;
export function keepReadFirst(visitId: string, who: crewDays.CrewDayHousehold, on: boolean) {
  try {
    const session = sessionOf(who);
    if (on) window.sessionStorage.setItem(readPlace(visitId, session), session); else window.sessionStorage.removeItem(readPlace(visitId, session));
  } catch { /* This page still knows it. */ }
}
export const mustReadFirst = (visitId: string, who: crewDays.CrewDayHousehold) => { try { const session = sessionOf(who); return window.sessionStorage.getItem(readPlace(visitId, session)) === session; } catch { return false; } };

// Taps whose request is open now. A copied tab has a copy of the note, and a page that was left and opened again finds its own: neither may ask what became of a tap that is still travelling,
// because asking closes a number that hasn't arrived. The browser's lock is seen by every tab, and it goes by itself with a tab that is closed or loaded anew.
const underWay = new Map<string, Promise<unknown>>();
const lockOf = (tap: SentTap) => `${KEY}${tap.id}`;
const locks = () => (typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null);
/**
 * Sends a tap that was written down, and marks it as under way until its answer is there or its line broke. `waits`: something comes before the request, such as the bank's own page;
 * `send` says with `out` that the request goes now. Whoever leaves the page before that (`left`) takes the mark along, for the bank's page may never end then: the note stays, and the
 * next reading asks about it. `mine`: that the note is still there and the same person signed in. It is looked at again right before anything goes out, however long that took.
 */
export async function sending<T>(tap: SentTap, mine: () => boolean, send: (out: () => void) => Promise<T>, waits = false, left?: AbortSignal): Promise<T> {
  let isOut = !waits;
  let work: Promise<T> | null = null;
  let begun = () => {};
  const started = new Promise<void>((done) => { begun = done; });
  const out = () => { if (!mine()) throw new NotStarted(CHANGED_HERE); isOut = true; };
  const start = () => { work ??= mine() ? send(out) : Promise.reject(new NotStarted(CHANGED_HERE)); begun(); return work; };
  const gone = new Promise<void>((done) => {
    const leave = () => { if (!isOut) done(); };
    if (left?.aborted) leave(); else left?.addEventListener('abort', leave, { once: true });
  });
  const mark = () => Promise.race([start().then(() => {}, () => {}), gone]);
  const marked = (async () => {
    // Where the browser gives no lock the tap goes out all the same: this tab still knows of it.
    try { await locks()?.request(lockOf(tap), mark); } catch { /* No lock. */ }
    await mark();
    underWay.delete(tap.id);
  })();
  underWay.set(tap.id, marked);
  await started;
  try { return await start(); } finally { await marked; }
}
/** Whether this browser has the tap under way at this moment, in whatever tab. */
export async function travelling(tap: SentTap): Promise<boolean> {
  if (!tap.id) return false;
  if (underWay.has(tap.id)) return true;
  try { const now = await locks()?.query(); return [...now?.held ?? [], ...now?.pending ?? []].some((lock) => lock.name === lockOf(tap) && lock.mode === 'exclusive'); } catch { return false; }
}
/** Once it isn't any more. */
export async function arrived(tap: SentTap): Promise<void> {
  await underWay.get(tap.id);
  try { await locks()?.request(lockOf(tap), { mode: 'shared' }, () => undefined); } catch { /* The next reading finds out. */ }
}

// Signing out, or somebody else signing in, takes the notes along, in this tab and in every other one.
if (typeof window !== 'undefined') {
  const forgetAll = () => { try { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(`${KEY}account.`)) window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ } };
  onTokenChange(forgetAll);
  window.addEventListener('storage', (event) => { if (event.key === AUTH_SESSION_CHANGE_KEY || event.key === null) forgetAll(); });
}
