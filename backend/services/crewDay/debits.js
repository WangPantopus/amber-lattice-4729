'use strict';

/**
 * Paying a visit from a bank account (docs/product/crew-day/credits-and-ways-to-pay.md, ./debitBank.js).
 *
 *  - Only a home that this crew served and was paid by before, on a trip that goes ahead whoever else books, with an account of its own.
 *  - Its card is held before the visit like anybody's, and that hold is the cover. After the work the bank account is debited in place of the card. When the
 *    money is there the hold is let go; when it doesn't come, the card is charged as the home agreed. Never both: while a debit is under way nothing takes the hold.
 *  - Under way it is no money. The visit isn't paid, the crew has earned nothing, and nothing is paid out before it arrived.
 *  - The home agrees to one sum, once, in words of its own beside those for the card. Another sum is never debited. A changed choice waits for the home.
 *  - A debit that failed is never tried again. Where the bank takes money back that had arrived, a person at Pantopus looks at it, and the home can't pay
 *    this way any more.
 *  - With the switch off nobody chooses it any more and nothing new is asked. What is under way is followed to its end.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const bank = require('./debitBank');
const cards = require('./cards');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');

const { CrewDayError } = rules;
const m = rules.formatReceipt;
const nowIso = () => new Date().toISOString();
const UNDER_WAY = ['asked', 'pending'];
const BANK_DAYS = 4;
const RUN_MS = 60 * 1000;
// So long after it was asked, or after the day it was expected by, staff look for a bank that says nothing.
const SILENT_MS = 24 * 60 * 60 * 1000;
const OVERDUE_DAYS = 3;
// Those that failed for a reason of our own go last the next time.
const later = new Set();
// The payment company forgets a repeated request after a day. A lost one is looked for long before that.
const LOST_MS = 5 * 60 * 1000;
// How long after it arrived a bank may still take a debit back as not allowed.
const RETURN_DAYS = 100;

/** The most that is debited for one visit, in cents: a setting. Null while it is empty or unreadable, and then nobody can choose it. */
const most = (env = process.env) => (/^[1-9]\d{2,6}$/.test(String(env.CREW_DAY_DEBIT_MOST || '').trim()) ? Number(env.CREW_DAY_DEBIT_MOST) : null);
const mayChoose = () => switches.on('pay_bank') && bank.ready() && most() !== null;

/** Why a debit isn't paid money any more: the home's bank took it back. */
const TAKEN = 'taken_back';
/** The same before it was ever written down as paid, once staff decided (decide): the card pays, or nobody does. */
const DECIDED = { card: 'taken_back_card', nobody: 'taken_back_nobody' };
const decided = (debit) => Object.values(DECIDED).includes(debit?.reason);
/** Why one doesn't go on by itself, once somebody was told: it can't be asked as the visit is now, or the bank's answer is overdue. Empty again when it goes on. */
const CANT_ASK = 'cant_ask';
const NO_ANSWER = 'no_answer';
/** The same where the visit isn't the payer's any more, as after an account was deleted: no card is asked, and only staff hear of it. */
const OTHER_PAYER = 'other_payer';
/** Pure: chosen, and it can't pay this visit. The home goes back to its card, or nothing is charged. */
const cantAsk = (debit) => debit?.state === 'chosen' && !debit.hidden && debit.reason === CANT_ASK;
/** Pure: taken back before the visit was paid. Nothing goes on by itself: staff decide. */
const waitsForStaff = (debit) => Boolean(debit) && debit.state === 'settled' && !debit.told_at && (debit.reason === TAKEN || decided(debit));
const read = async (query, where) => { const { data, error } = await query; if (error) throw store.unavailable(where, error); return data; };
const table = () => supabaseAdmin.from('CrewDayDebit');
// Display only. Older servers with no debit ledger still have ordinary
// visits. Money guards below never infer permission from a failed read.
const noLedger = error => !bank.RULES.agreed && ['42P01', 'PGRST205'].includes(error?.code);
async function of(bookingId) {
  const { data, error } = await table().select('*').eq('booking_id', bookingId).neq('state', 'dropped').maybeSingle();
  if (noLedger(error)) return null;
  if (error) throw store.unavailable('debit', error);
  return data;
}
/** As it is now, also when its visit is gone with the crew. */
const byId = (id) => read(table().select('*').eq('id', id).maybeSingle(), 'debit_now');
/** Of several visits: Map of visit id to its debit. Nothing is read where nobody could have one. */
async function ofMany(ids, visits = new Map(), who) {
  if (!ids.length) return new Map();
  const { data, error } = await store.inParts(ids, 100, (some) => table().select('id, booking_id, cents, state, bank_name, bank_last4, expected_on, reason, told_at, asked_at, intent_id, household_user_id, agreed_text, updated_at').in('booking_id', some).neq('state', 'dropped'));
  if (noLedger(error)) return new Map();
  if (error) throw store.unavailable('debits', error);
  return new Map(data.map(row => [String(row.booking_id), display(row, visits.get(String(row.booking_id)), who)]));
}
/** The visit as it was paid: where its bank account paid, that stands in the place of its card (./cards.js, paidParts). */
async function payerOf(booking) {
  const debit = await of(booking.id);
  if (booking.bank_debit?.hidden || (debit && !samePayer(booking, debit))) return null;
  return rules.bankPaid(debit) ? { ...booking, payment_method_id: debit.payment_method_id, card_brand: debit.bank_name, card_last4: debit.bank_last4 } : booking;
}
/** For whoever reads these visits: each says what its bank account does (`bank_debit`). Answers them. */
async function mark(rows, who) {
  const known = await ofMany(rows.map((b) => b.id), new Map(rows.map(b => [String(b.id), b])), who);
  for (const b of rows) b.bank_debit = known.get(String(b.id)) || null; // eslint-disable-line no-param-reassign
  return rows;
}
/** Moves it on from one of `from`. Null where somebody else did. */
const move = (debit, from, fields) => {
  let query = table().update(fields).eq('id', debit.id).in('state', from);
  if (from.includes('chosen')) query = query.is('asked_at', null).is('intent_id', null)
    .eq('booking_id', debit.booking_id).eq('household_user_id', debit.household_user_id).eq('updated_at', debit.updated_at);
  return read(query.select('*').maybeSingle(), 'debit_moved');
};

// A guest link or a new owner of the visit is not the payer of an earlier debit.
const owns = (b, who) => Boolean(b && !cards.paysAsGuest(b) && who?.userId === b.household_user_id && !who.token);
const samePayer = (b, debit) => Boolean(b && !cards.paysAsGuest(b) && b.id === debit.booking_id && b.household_user_id === debit.household_user_id);
// Never a 404: the visit is there, and an app would close its page.
const notFound = () => new CrewDayError(409, 'NOT_OPEN', 'Only the account that reserved this visit can pay it from a bank account.');
// A missing reply is not permission to try the card or withdraw the request.
const canChange = debit => debit?.state === 'chosen' && !debit.hidden && !debit.submitted && debit.asked_at == null && debit.intent_id == null;
const waiting = debit => debit?.hidden || debit?.state === 'asked' || (debit?.state === 'chosen' && (!canChange(debit) || !debit.fits || cantAsk(debit) || !mayChoose()));

/** Money is on its way, or has arrived and the visit hasn't heard yet: nothing else may be taken for this visit, and its price stays. */
const busy = (debit) => Boolean(debit) && (UNDER_WAY.includes(debit.state) || (debit.state === 'settled' && !debit.told_at));
const pausesCard = b => b.bank_debit?.hidden || (b.status === 'done' && (waiting(b.bank_debit) || busy(b.bank_debit)));
// A disabled choice screen does not clear a prior bank instruction. Money
// paths must read the ledger, including when a worker cannot reach the bank.
const forPayment = id => read(table().select('*').eq('booking_id', id).neq('state', 'dropped').maybeSingle(), 'debit_payment_guard');
async function blocksCard(debit) {
  if (!debit) return false;
  if (debit.state === 'returned') return debit.reason !== DECIDED.card || !debit.told_at;
  if (debit.state !== 'failed' || !debit.intent_id || !bank.RULES.agreed) return true;
  return (await bank.find(debit))?.status !== 'canceled';
}
async function underWay(bookingId, { cover = false } = {}) {
  const debit = await forPayment(bookingId);
  if (debit && !samePayer(await require('./money').readBooking(bookingId), debit)) return true;
  if (cover && canChange(debit)) return false;
  return blocksCard(debit);
}
/** Before a price changes or a charge is called off. Whoever goes on writes only if no charge began since the visit was read (`charge_attempts`). */
async function mustBeFree(booking) {
  const debit = await forPayment(booking.id);
  // Staff decided that nobody pays: that is what calls the charge off now (finish).
  if (!busy(debit) || debit.reason === DECIDED.nobody) return;
  if (waitsForStaff(debit)) throw new CrewDayError(409, 'BANK_TOOK_BACK', 'This home\'s bank took its payment back. Pantopus decides first whether the card pays or nobody does.');
  throw new CrewDayError(409, 'DEBIT_ON_ITS_WAY', 'This home\'s bank payment is on its way and can\'t be changed any more. Once it has arrived, money can go back from it.');
}

/** Four banking days after it was asked: weekends don't count, and a holiday can make it a day more. */
function expected(at = DateTime.utc()) {
  let day = at; let left = BANK_DAYS;
  while (left > 0) { day = day.plus({ days: 1 }); if (day.weekday <= 5) left -= 1; }
  return day.toISODate();
}

/** Why this home can't pay this visit from its bank account, or null while it can. Never NOT_FOUND: the visit is there, and an app would close its page. */
async function whyNot(booking, day) {
  const no = (code, text) => ({ code, text });
  if (!mayChoose()) return no('NOT_OPEN', 'Paying from a bank account isn\'t available. Your card pays as before.');
  if (cards.paysAsGuest(booking)) return no('ACCOUNT_NEEDED', 'Paying from a bank account needs a Pantopus account.');
  if (day.commitment !== 'guaranteed') return no('NOT_GUARANTEED', 'A bank account can pay only for a trip that goes ahead whoever else books.');
  if (![...rules.ON_ROUTE, 'done'].includes(booking.status) || rules.asking(booking) || !booking.payment_method_id) return no('NOT_NOW', 'Reserve with a card first. Then you can choose your bank account.');
  if (booking.problem_status === 'open') return no('PROBLEM_OPEN', require('./again').truly(booking, 'Your report is still open, and nothing is charged until it is sorted.'));
  if (require('./money').claimLive(booking.charge_claimed_at)) return no('CHANGED', 'Your payment is going through right now. Refresh in a moment.');
  // Extra work is held, or was paid, by itself on the card: a bank account would pay for the rest alone.
  if (rules.extraHolds(booking).length) return no('EXTRA_APART', 'You approved extra work on your card, so your card pays for this visit.');
  if (rules.basePart(booking).price_cents > most()) return no('TOO_MUCH', `A bank account can pay up to ${m(most())}. Your card pays for this visit.`);
  const before = await read(supabaseAdmin.from('CrewDayBooking').select('id, status, paid_at, problem_status, refunded_cents, line_items, day:crew_day_id!inner(business_user_id)').eq('household_user_id', booking.household_user_id).eq('address_key', booking.address_key)
    .eq('day.business_user_id', day.business_user_id).eq('status', 'paid').neq('id', booking.id).limit(50), 'debit_before');
  if (!before.some((b) => b.problem_status !== 'open' && b.refunded_cents <= rules.givenBackBefore(b))) return no('NOT_RETURNING', 'A bank account can pay once this crew has done a visit at your home before.');
  // One that didn't come, or was taken back, is enough. And a disputed payment of any kind.
  const past = await read(table().select('id').eq('household_user_id', booking.household_user_id).or(`state.in.(failed,returned),reason.eq.${TAKEN}`).limit(1), 'debit_past');
  const disputed = await read(supabaseAdmin.from('Payment').select('id').eq('payer_id', booking.household_user_id).not('dispute_id', 'is', null).limit(1), 'debit_disputes');
  return past.length || disputed.length ? no('NOT_ANY_MORE', 'A bank account can\'t pay this visit. Your card does.') : null;
}

/** What the home agrees to, whole: the sum, when, how often, how long it takes, and what the card does. */
const words = (booking) => {
  const sum = m(rules.basePart(booking).price_cents);
  return `I allow Pantopus to take ${sum} from this bank account, once, after the work is done: when I say it looks good, or 24 hours after the crew reports it done unless I report a problem. That can take ${BANK_DAYS} banking days. `
    + `My card is still held before the visit. If the money doesn't come from my bank, Pantopus charges ${sum} to ${cards.label(booking)} instead, never both. Until the work is done I can go back to my card here.`;
};
// The display and worker use the same terms. Before the work is done the
// cover may still be scheduled. Once done it must still stand.
function fitsChoice(booking, debit, limit) {
  return Boolean(samePayer(booking, debit) &&
    debit.cents === booking.price_cents && debit.cents > 0 && debit.cents <= limit &&
    debit.agreed_text === words(booking) && (booking.status !== 'done' || require('./again').held(booking)));
}

// Neither the agreement nor provider identifiers belong on a visit.
function display(debit, booking, who) {
  if (!debit) return null;
  if (!samePayer(booking, debit) || (who !== undefined && !owns(booking, who))) {
    return { state: debit.state, hidden: true, told_at: debit.told_at };
  }
  const { id, booking_id, cents, state, bank_name, bank_last4, expected_on, reason, told_at } = debit;
  return { id, booking_id, cents, state, bank_name, bank_last4, expected_on, reason, told_at,
    choice: state === 'chosen' && id && debit.updated_at && debit.agreed_text ? codeOf(JSON.stringify([id, debit.updated_at, cents, debit.agreed_text])) : null,
    submitted: debit.intent_id != null || debit.asked_at != null, fits: state === 'chosen' && fitsChoice(booking, debit, most()) };
}
const codeOf = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);

const asserted = async (booking, day) => { const why = await whyNot(booking, day); if (why) throw new CrewDayError(409, why.code, why.text); };
const unready = (err) => { if (err instanceof CrewDayError) throw err; logger.warn('crewDay.debit_not_opened'); throw new CrewDayError(503, 'UNAVAILABLE', 'We couldn\'t reach your bank\'s page. Your card pays as before. Please try again in a moment.'); };

/** POST /visits/:id/bank-setup */
async function setup(booking, day, who) {
  if (!owns(booking, who)) throw notFound();
  await asserted(booking, day);
  const text = words(booking);
  return { ...await bank.setup(booking, { cents: rules.basePart(booking).price_cents, text }).catch(unready), total_cents: rules.basePart(booking).price_cents, text, shown: codeOf(text) };
}
/** POST /visits/:id/bank { setup_intent_id, shown, total_cents }: from here on this account pays, and the card is the way back. */
async function choose(booking, day, who, body = {}) {
  const there = await of(booking.id);
  if (!owns(booking, who) || (there && !samePayer(booking, there))) throw notFound();
  // The same tap once more, after an answer that got lost.
  if (mayChoose() && there && there.state === 'chosen' && /^seti_\w+$/.test(String(body.setup_intent_id))) {
    const again = await bank.saved(booking, body.setup_intent_id).catch(unready);
    if (again?.payment_method_id === there.payment_method_id) return booking;
  }
  await asserted(booking, day);
  if (there) throw new CrewDayError(409, 'BANK_CHOSEN', 'A bank account is chosen for this visit already.');
  const text = words(booking);
  const { price_cents: cents } = rules.basePart(booking);
  if (body.shown !== codeOf(text) || body.total_cents !== cents) throw new CrewDayError(409, 'QUOTE_CHANGED', 'The amount or this visit changed. Check both and try again.');
  if (!/^seti_\w+$/.test(String(body.setup_intent_id))) throw new CrewDayError(422, 'BANK_NOT_SAVED', 'Your bank account couldn\'t be saved. Your card pays as before.');
  const account = await bank.saved(booking, body.setup_intent_id).catch(unready);
  if (account?.waits) throw new CrewDayError(409, 'BANK_NOT_VERIFIED', 'Your bank wants to check this account first, and that takes days. Your card pays for this visit.');
  if (!account || account.cents !== cents || account.words !== codeOf(text)) throw new CrewDayError(422, 'BANK_NOT_SAVED', 'Your bank account couldn\'t be saved. Your card pays as before.');
  const { error } = await table().insert({ booking_id: booking.id, household_user_id: booking.household_user_id, cents, customer_id: account.customer_id, payment_method_id: account.payment_method_id, mandate_id: account.mandate_id,
    bank_name: account.bank_name, bank_last4: account.bank_last4, agreed_text: text });
  if (error?.code === '23505') { if ((await of(booking.id))?.payment_method_id === account.payment_method_id) return booking; throw new CrewDayError(409, 'BANK_CHOSEN', 'A bank account is chosen for this visit already.'); }
  if (error) throw store.unavailable('debit_new', error);
  await store.addEvent({ day, booking, actorUserId: who.userId, actorRole: 'household', kind: 'bank_chosen', visibleTo: 'household' });
  return booking;
}
// Bind withdrawal to the exact instruction, the fallback the household saw
// and the current card decisions. Even a change away and back invalidates it.
async function fallback(booking, day, debit) {
  if (!canChange(debit) || !debit.choice || day?.id !== booking.crew_day_id || ![...rules.ON_ROUTE, 'done'].includes(booking.status) ||
      !booking.updated_at || !booking.payment_method_id || !booking.card_brand || !/^\d{4}$/.test(booking.card_last4) ||
      !booking.consent_at || !booking.consent_text || !booking.quote_accepted_at || !booking.quote_no ||
      !Number.isSafeInteger(booking.price_cents) || booking.price_cents <= 0 || booking.hold_claimed_at || booking.charge_claimed_at ||
      booking.proposal?.letting_go || rules.extraHolds(booking).length || rules.extraOpen(booking)) return null;
  const yes = require('./paymentYes');
  const { now, full, yeses } = await yes.together(booking.id);
  if (full || now.updated_at !== booking.updated_at || now.household_user_id !== booking.household_user_id ||
      now.hold_attempts !== booking.hold_attempts || now.payment_method_id !== booking.payment_method_id ||
      now.price_cents !== booking.price_cents || now.crew_day_id !== day.id || cards.paysAsGuest(now)) return null;
  const total = now.price_cents;
  const text = `You can switch back to ${cards.label(now)} for ${m(total)}. If the review period has passed, the card may be charged right away.`;
  const shown = codeOf(JSON.stringify(['bank-off', debit.choice, now.id, now.updated_at, now.household_user_id, day.id, day.business_user_id,
    now.status, now.quote_no, now.quote_accepted_at, total, now.tax_cents, now.line_items, now.service_date, now.window_start, now.window_end,
    now.consent_at, now.consent_text, now.payment_method_id, now.invoice_id, now.hold_state, now.hold_expires_at,
    require('./again').held(now), now.hold_attempts, now.charge_attempts, now.charge_due_at, now.problem_status,
    yes.TERMS, yeses.length, text]));
  return { shown, total_cents: total, text };
}

/** POST /visits/:id/bank-off { shown, total_cents }: only before submission. */
async function off(booking, day, who, body = {}) {
  if (!owns(booking, who)) throw notFound();
  const there = await of(booking.id);
  if (!there) return booking;
  if (!samePayer(booking, there)) throw notFound();
  const submitted = () => new CrewDayError(409, 'DEBIT_ON_ITS_WAY', "Your bank has been asked already, so this can't be changed any more.");
  if (!canChange(there)) throw submitted();
  const change = await fallback(booking, day, display(there, booking));
  const changed = () => new CrewDayError(409, 'QUOTE_CHANGED', 'Check the visit, amount and card again before switching.');
  if (!change || body.shown !== change.shown || body.total_cents !== change.total_cents) throw changed();
  // Exclude a new card, hold or charge while dropping this specific choice.
  const money = require('./money');
  const claimed = await money.patch(booking.id, { charge_claimed_at: nowIso() }, q => money.asRead(booking)(q
    .eq('household_user_id', who.userId).eq('crew_day_id', day.id).eq('status', booking.status).eq('price_cents', change.total_cents)
    .eq('payment_method_id', booking.payment_method_id).is('card_customer_id', null).is('hold_claimed_at', null).is('charge_claimed_at', null)));
  if (!claimed) throw changed();
  let current;
  try {
    if (!await move(there, ['chosen'], { state: 'dropped', reason: 'home', ended_at: nowIso() })) throw changed();
  } finally {
    current = await money.patch(booking.id, { charge_claimed_at: null }, q => q.eq('charge_claimed_at', claimed.charge_claimed_at));
  }
  if (!owns(current, who)) throw notFound();
  await store.addEvent({ day, booking, actorUserId: who.userId, actorRole: 'household', kind: 'bank_off', visibleTo: 'household', data: { shown: change.shown, total_cents: change.total_cents } });
  return current;
}

/** What the bank's word does to it. `intent`: as the bank has it now, or null where it has none. Answers the debit as it is after. */
async function heard(debit, intent) {
  const means = bank.meaning(intent);
  if (!means) return debit;
  const at = nowIso();
  const reason = intent.last_payment_error?.code || intent.status;
  const fields = { ...(intent ? { intent_id: intent.id } : {}), ...(means === 'settled' ? { settled_at: at, ...(debit.reason === NO_ANSWER ? { reason: null } : {}) } : means === 'failed' ? { ended_at: at, reason: String(reason).slice(0, 200) } : {}) };
  if (means === debit.state) return debit.intent_id ? debit : await move(debit, [debit.state], fields) || byId(debit.id);
  return await move(debit, UNDER_WAY, { state: means, ...fields }) || byId(debit.id);
}

/** Writes down once why it doesn't go on, and tells staff, and the home where it can do something. It never fails what it is called from. */
async function tell(debit, reason) {
  let marked = null;
  const was = debit.reason ?? null;
  // What its bank said gives way only to "somebody else's visit now". What staff decided, or have to, never does.
  if (was === reason || was === TAKEN || decided(debit) || (was !== null && reason !== OTHER_PAYER)) return;
  try {
    const same = (q) => (was === null ? q.is('reason', null) : q.eq('reason', was));
    const mine = await read(same(table().update({ reason }).eq('id', debit.id).eq('state', debit.state)).select('*').maybeSingle(), 'debit_told');
    if (!mine) return;
    marked = mine;
    logger.error('crewDay.debit_waits', { debitId: debit.id, bookingId: debit.booking_id, reason, was });
    const booking = debit.booking_id ? await require('./money').readBooking(debit.booking_id) : null;
    if (!booking) { await require('./notices').bankWithoutVisit(debit); return; }
    const day = await store.getDay(booking.crew_day_id);
    await store.addEvent({ day, booking, actorRole: 'system', kind: 'bank_waits', data: { reason }, visibleTo: 'operator' });
    await require('./notices').bankWaits(day, booking, mine, { canSwitch: reason === CANT_ASK && canChange(mine) && samePayer(booking, mine) });
  } catch (err) {
    logger.warn('crewDay.debit_not_told', { debitId: debit.id, error: err.message });
    // Nobody heard, so it doesn't count as told: the next run tries again.
    if (marked) await read(table().update({ reason: was }).eq('id', debit.id).eq('state', marked.state).eq('reason', reason).select('id'), 'debit_untold').catch(() => {});
  }
}
/** The bank was asked and doesn't say, wants something from the home first, or its money is here and the visit can't be marked paid: a person looks. Nothing else is charged meanwhile. */
const overdue = (debit, now = Date.now()) => (debit.state === 'asked' ? now - Date.parse(debit.asked_at) > SILENT_MS
  : debit.state === 'settled' ? !debit.told_at && debit.reason !== TAKEN && !decided(debit) && now - Date.parse(debit.settled_at) > SILENT_MS
  : debit.state === 'pending' && Boolean(debit.expected_on) && DateTime.fromISO(debit.expected_on, { zone: 'utc' }).plus({ days: OVERDUE_DAYS + 1 }).toMillis() < now);

/**
 * For the charge of a finished visit, under its claim (./money.js, charge). Whether the bank account takes care of it: true, and nothing else may be asked;
 * false, and the card pays. The first time it asks the bank; that it does so is on record before.
 */
async function takes(booking) {
  const debit = await forPayment(booking.id);
  if (debit && !samePayer(booking, debit)) { if (!busy(debit)) await tell(debit, OTHER_PAYER); return true; }
  if (debit?.state !== 'chosen') return blocksCard(debit);
  // A blocked or stale choice stays held for reconciliation. Only an explicit
  // withdrawal before submission can return it to the normal card path.
  if (!mayChoose() || !canChange(debit) || booking.status !== 'done' || !fitsChoice(booking, debit, most())) { await tell(debit, CANT_ASK); return true; }
  const day = await store.getDay(booking.crew_day_id);
  // The bank is asked for no other day (./debitBank.js, ask). Said before it counts as asked: until then the home can go back to its card.
  if (day?.commitment !== 'guaranteed') { await tell(debit, CANT_ASK); return true; }
  await require('./money').invoiceTerms(day, booking);
  const asked = await move(debit, ['chosen'], { state: 'asked', asked_at: nowIso(), expected_on: expected(), reason: null });
  if (!asked) throw new Error('the debit changed just now');
  try {
    const result = await heard(asked, await bank.ask(asked));
    return !result || await blocksCard(result);
  } catch {
    logger.warn('crewDay.debit_unanswered');
    return true;
  }
}

/** One that is under way, or whose end the visit hasn't heard of. */
async function follow(debit) {
  const money = require('./money');
  let now = debit;
  if (UNDER_WAY.includes(now.state)) {
    if (!bank.RULES.agreed) return 'waits';
    // Reconciliation asks for no money. An empty page or a nonterminal response
    // is never permission to submit again or take a card. Only a debit the bank
    // has turned down is canceled there, so that the card can pay as agreed.
    const intent = await bank.closed(await bank.find(now), now);
    now = await heard(now, intent);
  }
  if (!now || (now.state === 'failed' && await blocksCard(now))) return 'waits';
  if (now.told_at || !['settled', 'failed'].includes(now.state)) return now.state;
  const booking = now.booking_id ? await money.readBooking(now.booking_id) : null;
  // The crew was deleted meanwhile, and its visit with it: there is nothing to mark paid and no card to charge. Money that came belongs to somebody, so a person looks.
  if (!booking) {
    if (now.state === 'settled') {
      logger.error('crewDay.debit_without_visit', { debitId: now.id });
      await require('./notices').bankWithoutVisit(now);
    }
    await move(now, [now.state], { told_at: nowIso() });
    return now.state;
  }
  if (decided(now)) { await finish(now, booking); return 'decided'; }
  const day = await store.getDay(booking.crew_day_id);
  if (now.state === 'settled') {
    try {
      if (!await money.paidByBank(day, booking, (visit) => bank.record(day, visit, now))) return 'waits';
    } catch (err) {
      if (err.code !== 'TAKEN_BACK') throw err;
      // Never paid, never earned, and no card is asked by itself: a person at Pantopus decides. They are told once.
      if (now.reason !== TAKEN && await move(now, ['settled'], { reason: TAKEN })) {
        await store.addEvent({ day, booking, actorRole: 'system', kind: 'bank_returned', visibleTo: 'operator' });
        logger.error('crewDay.debit_returned', { bookingId: booking.id, debitId: now.id });
        await require('./notices').bankTookBack(day, now);
      }
      return 'waits';
    }
  } else {
    await store.addEvent({ day, booking, actorRole: 'system', kind: 'bank_failed', visibleTo: 'household' });
  }
  // Its bank gave it back after all: it paid like any other.
  await move(now, [now.state], { told_at: nowIso(), ...([TAKEN, NO_ANSWER].includes(now.reason) ? { reason: null } : {}) });
  // It is told first: until then the charge itself leaves the visit alone.
  if (now.state === 'failed') await money.charge(await money.readBooking(booking.id), { reason: 'bank_failed' });
  return now.state;
}
/** Carries out what staff decided about one that was taken back. The decision is on record before, so a server that stops here leaves it to the clock. */
async function finish(debit, booking, userId = null) {
  const money = require('./money');
  const over = () => move(debit, ['settled'], { state: 'returned', ended_at: nowIso(), told_at: nowIso() });
  if (debit.reason === DECIDED.nobody) {
    // The charge is called off first. Until then nothing else may be asked for this visit.
    const left = (booking.price_cents || 0) - (booking.refunded_cents || 0);
    if (['done', 'payment_failed'].includes(booking.status) && left > 0) await require('./problems').operatorAction(booking.id, userId, { action: 'refund', amount_cents: left, seen: { price_cents: booking.price_cents, refunded_cents: booking.refunded_cents || 0 }, note: 'Your bank took its payment back, and you owe nothing for this visit.' });
    return over();
  }
  // With a report open the card waits for its answer, like any charge.
  if (await over() && booking.problem_status !== 'open') await money.charge(await money.readBooking(booking.id), { reason: 'bank_failed' });
  return null;
}
/** POST /visits/:id/bank-returned { how: card | nobody, note }, for staff: what becomes of a visit whose bank took the money back before it was paid. Once. */
async function decide(bookingId, userId, { how, note: said } = {}) {
  const reason = Object.hasOwn(DECIDED, how || '') ? DECIDED[how] : null;
  if (!reason) throw new CrewDayError(422, 'VALIDATION', 'Say whether the card pays or nobody does.', { field: 'how' });
  const note = String(said || '').trim().slice(0, 500);
  if (note.length < 3) throw new CrewDayError(422, 'VALIDATION', 'Write down why, for whoever looks at it next.', { field: 'note' });
  const money = require('./money');
  const booking = /^[0-9a-f-]{36}$/i.test(String(bookingId)) ? await money.readBooking(bookingId) : null;
  const debit = booking && await of(booking.id);
  if (!debit) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find a bank payment for this visit.');
  if (debit.reason !== reason) {
    if (!waitsForStaff(debit) || decided(debit)) throw new CrewDayError(409, 'NOTHING_TO_DECIDE', 'There is nothing to decide for this bank payment any more. Refresh to see how it stands.');
    // The bank's word of this moment: it can have given the money back since.
    if (!(await bank.find(debit))?.latest_charge?.disputed) { await follow(debit); throw new CrewDayError(409, 'MONEY_IS_BACK', 'The bank has given the money back, so nothing needs deciding. Refresh to see how it stands.'); }
    const mine = await read(table().update({ reason }).eq('id', debit.id).eq('state', 'settled').eq('reason', TAKEN).is('told_at', null).select('*').maybeSingle(), 'debit_decided');
    if (mine) await store.addEvent({ day: { id: booking.crew_day_id }, booking, actorUserId: userId, actorRole: 'operator', kind: 'bank_decided', data: { how, note }, visibleTo: 'operator' });
  }
  const now = await of(booking.id);
  if (now.reason !== reason) throw new CrewDayError(409, 'NOTHING_TO_DECIDE', 'Somebody decided this just now in another way. Refresh to see how it stands.');
  if (now.state === 'settled') await finish(now, await money.readBooking(booking.id), userId);
  return money.readBooking(booking.id);
}
/** For the staff page: { state, text, account, can_decide }, or null without a bank account. */
async function forStaff(booking, debit = undefined) {
  const now = debit === undefined ? display(await of(booking.id), booking) : debit;
  if (!now || now.hidden) return null;
  const line = { asked: 'Payment is waiting for a response from the bank. Nothing else is charged meanwhile.', pending: `On its way until ${until(now)}. Nothing else is charged meanwhile.`, settled: 'Arrived.', failed: 'It didn\'t come, so the card pays.', returned: 'Its bank took it back.', chosen: waiting(now) ? 'Payment is waiting. The card will not be charged while the bank choice stands.' : 'Pays after the work.' }[now.state];
  const text = { [TAKEN]: now.told_at ? line : 'Its bank took the money back before the visit was paid. Nothing is charged until you decide.', [DECIDED.card]: 'Its bank took the money back. The card pays, as staff decided.', [DECIDED.nobody]: 'Its bank took the money back. Nobody pays, as staff decided.',
    [CANT_ASK]: 'It can\'t pay this visit as it is now. Nothing is charged until the home goes back to its card.', [NO_ANSWER]: now.told_at ? line : now.state === 'settled' ? 'It arrived, but the visit couldn\'t be marked paid. Look at it. Nothing else is charged meanwhile.' : 'Its answer is overdue. Look for it at the bank. Nothing else is charged meanwhile.' }[now.reason] || line;
  return { state: now.state, text: `${m(now.cents)} from ${bank.label(now)}. ${text}`, account: bank.label(now), can_decide: waitsForStaff(now) && !decided(now) };
}
/** The bank took back what had arrived: its payment says so. The home can't pay this way again, and a person at Pantopus reads it. */
async function lookBack() {
  const since = new Date(Date.now() - RETURN_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const rows = await clock.everyRow(() => table().select('id, booking_id, intent_id, state').eq('state', 'settled').not('told_at', 'is', null).gte('settled_at', since), 'debits_settled');
  if (!rows.length) return 0;
  const { data, error } = await store.inParts(rows.map((one) => one.intent_id), 100, (some) => supabaseAdmin.from('Payment').select('stripe_payment_intent_id, dispute_status').in('stripe_payment_intent_id', some).eq('dispute_status', 'lost'));
  if (error) throw store.unavailable('debits_returned', error);
  const lost = new Set(data.map((one) => one.stripe_payment_intent_id));
  let returned = 0;
  for (const debit of rows.filter((one) => lost.has(one.intent_id))) {
    /* eslint-disable no-await-in-loop -- none, as a rule */
    if (!await move(debit, ['settled'], { state: 'returned', ended_at: nowIso(), reason: TAKEN })) continue; // eslint-disable-line no-continue
    const booking = debit.booking_id ? await require('./money').readBooking(debit.booking_id) : null;
    if (booking) await store.addEvent({ day: { id: booking.crew_day_id }, booking, actorRole: 'system', kind: 'bank_returned', visibleTo: 'operator' });
    logger.error('crewDay.debit_returned', { bookingId: debit.booking_id, debitId: debit.id });
    returned += 1;
    /* eslint-enable no-await-in-loop */
  }
  return returned;
}
/** Every ten minutes, with the charges. Also while the switch is off. */
async function run() {
  if (!bank.RULES.agreed) return {};
  const result = { debits_settled: 0, debits_failed: 0, debits_returned: 0, debits_left: 0 };
  const open = await clock.everyRow(() => table().select('*').in('state', [...UNDER_WAY, 'settled', 'failed']).is('told_at', null), 'debits_open');
  const due = open.filter((one) => one.state !== 'asked' || Date.now() - Date.parse(one.asked_at) > LOST_MS).sort((a, b) => Date.parse(a.asked_at) - Date.parse(b.asked_at));
  if (due.length) {
    result.debits_left = await clock.through('debits', due, async (debit) => {
      const became = await follow(debit).catch(async (err) => { if (overdue(debit)) await tell(debit, NO_ANSWER); throw err; });
      if ((became === 'waits' || UNDER_WAY.includes(became)) && overdue(debit)) await tell(debit, NO_ANSWER);
      if (became === 'settled') result.debits_settled += 1;
      if (became === 'failed') result.debits_failed += 1;
    }, { ms: RUN_MS, later });
  }
  result.debits_returned = await lookBack();
  return result;
}

const until = (debit) => rules.formatDay(debit.expected_on);
/** For the home's page: { state, text, account, ... }, or null where there is nothing to say or choose. */
async function view(booking, day, debit, who) {
  if (!owns(booking, who)) return null;
  const now = debit === undefined ? display(await of(booking.id), booking)
    : debit && Object.hasOwn(debit, 'household_user_id') ? display(debit, booking) : debit;
  if (now?.hidden) return null;
  if (!now) return !mayChoose() || (await whyNot(booking, day)) ? null : { state: 'can_choose', text: `Pay ${m(rules.basePart(booking).price_cents)} from your bank account instead. Your card stays held as cover.`, account: null, can_change: false };
  const state = waitsForStaff(now) ? 'returned' : now.state;
  const [sum, account] = [m(now.cents), bank.label(now)];
  if (state === 'chosen' || state === 'asked') {
    const change = await fallback(booking, day, now).catch(() => null);
    const text = !canChange(now) ? 'Payment is waiting while we check with your bank. Your card will not be charged meanwhile.'
      : waiting(now) ? 'Payment is waiting. We cannot use this bank payment as agreed.'
        : `${account} pays ${sum} after the work. Your card stays held as cover.`;
    return { state, account, ...change, can_change: Boolean(change), text: change ? `${text} ${change.text}` : text };
  }
  const text = { pending: `${sum} is on its way from ${account}. That can take until ${until(now)}. Nothing else is charged meanwhile.`,
    settled: `${account} paid ${sum}. Your card wasn't charged.`, failed: `${sum} didn't come from ${account}, so your card pays, as you agreed.`, returned: { [DECIDED.card]: `Your bank took ${sum} back, so your card pays, as you agreed.`, [DECIDED.nobody]: `Your bank took ${sum} back. You owe nothing for this visit.` }[now.reason] || `Your bank took ${sum} back. Pantopus writes to you about it.` }[state];
  return { state, text, account, can_change: false };
}

module.exports = { fitsChoice, waiting, pausesCard, waitsForStaff, cantAsk, overdue, decide, forStaff, UNDER_WAY, most, mayChoose, expected, words, of, ofMany, payerOf, mark, busy, underWay, mustBeFree, whyNot, setup, choose, off, takes, follow, run, view, until };
