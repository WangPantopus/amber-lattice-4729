'use strict';

/**
 * "Book one helper for me" (docs/product/deal-agent/21-hiring-hold-contract.md, sections 3, 4 and 12): a poster's second yes, beside "Handle everything". For one task, once, on one card,
 * and frozen with the key of what the task said then. The page, its addresses and its proof are those of a thing (permission.js), the words are its own. The database writes it
 * (allow_task_hold), ends it with every change of the task, and asks it again before anybody is booked.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const gigEligibility = require('../../gigEligibility');
const homes = require('../../dispatch/homes');
const { hadSince } = require('../../featureFlagService');
const { clip } = require('../../ai/assistantKit');
const compare = require('../compare');
const dealStore = require('../store');
const fixedWork = require('../fixedWork');
const places = require('../places');
const reserve = require('../reserve');
const words = require('../words');
const hoursOf = require('./hours');
const times = require('./taskTimes');
const { HOUR, BRANDS, lengthOf, cardName, cardsOf, hasCard } = require('./cards');
const verified = require('../verified');
const { verificationPolicy } = require('../../../utils/verificationAge');
const { shared, stands, MOST } = require('./permission');
const { DealError, DEAL_AUTO_HIRE, autoHireOn, OFF } = require('../switches');

const TEXT_VERSION = 1;
const LEVEL_THEN = Object.freeze({ kind: 'hold_permission', line: 'Next, choose whether I may also book, and hold your card for it.' });
// What the task's own policy costs later (gig_stop_terms). "Flexible" is free until the start.
const LATE_FEE = { standard: ['5%', 'an hour'], strict: ['10%', '30 minutes'] };
const policyOf = (gig) => (['flexible', 'strict'].includes(gig.cancellation_policy) ? gig.cancellation_policy : 'standard');
const NO_SHOW = '25% when the helper was there at the agreed time and reports that I wasn’t';
// Never changed once somebody may have read it, as TEXTS in permission.js: another text is another number.
const TEXTS = {
  1: ({ about, card, until, purchase, month, hours, now, policy, remote }) => {
    const night = hoursOf.isNight(hours);
    const late = LATE_FEE[policy];
    return [
      `Pantopus may book one helper for “${about}” in my name by itself, and hold my ${card} for it once, without me being there. This ends on ${until}.`,
      `It costs ${purchase} at most: the helper’s whole price, and nothing is added to it. A higher price later needs my own yes.`,
      `Pantopus only books somebody who confirmed everything my task asks for, for hours that fit it, and whose home and identity are verified. ${remote ? '' : `Half an hour after the booking${night ? ', or later after one at night,' : ''} they can read my address and what I wrote about getting in. `}Until I have opened the booking, they can see that I haven’t.`,
      hoursOf.taskSentences(hours, now, `never when I would pass ${month} in one month with what else I pay by card in Pantopus. Stamps, appeal packets and memberships don’t count there.`),
      'A hold is not a charge. I am charged when I confirm the work. If I have opened the booking and don’t answer, the work counts as confirmed three days after the helper says it’s done, or sooner if the bank’s hold ends before that. If I first open it after the work is done, I have three whole days from then, or support decides. I am told the day and the time before, by notice and by email, and can report a problem instead. If we don’t agree, if nobody answers, or if I never opened the booking, Pantopus’s support decides whether I am charged.',
      late ? `As for every task, two fees can be charged without that: ${late[0]} when I cancel the task more than ${late[1]} after the booking, and ${NO_SHOW}.` : `As for every task, one fee can be charged without that: ${NO_SHOW}.`,
      `I can cancel for free for at least 30 minutes after the booking. ${night ? 'After a booking between 9 PM and 8 AM it is free until 8:30 AM, or until two hours before the work if that comes first. ' : ''}Until the card is held I can take this back at any time, on the page of this task. Pausing, changing or stopping this ends it too. Somebody who is booked by then stays booked, and I decide about it myself.`,
    ].join('\n\n');
  },
};
const LABELS = Object.freeze({ per_purchase: 'For this booking', month: 'Monthly cap', hours: 'When I may book', change: 'Change instructions', too_little: 'The month can’t be less than one booking.', proof: 'Allow one automatic booking',
  allowed: 'Allowed, once. I tell you as soon as somebody is booked.', taken_back: 'Taken back. I reserve one helper, and you pay to book.', confirm: 'Allow one booking',
  changed: 'Your task or its instructions have changed. Look at it again first.', page: 'Booking permission', words: 'What you allow' });
// Where what refuses it can be changed: in the instructions, on the task itself, or nowhere (null): then there is only the way back.
const FIXES = Object.freeze({ LIMIT_MISSING: 'instructions', NOT_HANDLING: 'instructions', TASK_CHANGED: 'instructions', SCOPE_UNSAID: 'task', NO_TIME: 'task' });
const refusal = (problem) => problem && { code: problem.code, line: problem.line, fix: problem.fix || FIXES[problem.code] || null, ...(problem.needs ? { needs: problem.needs } : {}) };

const notThere = () => new DealError(404, 'DEAL_NOT_FOUND', 'This isn’t here any more.');
const pathOf = (id) => `/api/ai/deals/${id}/hold-permission`;

// ─── The task it is for ────────────────────────────────────────────────────

/** The whole task, with the key of what a helper reads of it. */
async function gigOf(gigId) {
  const { data, error } = await supabaseAdmin.from('Gig').select('*, read_key:gig_read_key').eq('id', gigId).maybeSingle();
  if (error) throw new Error(`Task read failed: ${error.message}`);
  if (!data) throw notThere();
  return data;
}
/** Whether this deal's page is a poster's: only with the switch, or (`given`) for whoever has allowed one before, so that it can be taken back whatever is switched off since. */
async function isTask(user, id, { given = false } = {}) {
  const row = await dealStore.find(user.id, id);
  if (row?.config.role !== 'poster') return false;
  return await autoHireOn(user) || (given && Boolean(await latest(row)));
}
/** The newest permission of this instruction, used or not, or null. */
async function latest(row) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('id, status, expires_at, permission, created_at, used_for').eq('user_id', row.user_id).eq('kind', 'home_service').eq('permission->>rule_id', row.id).order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error(`Permission read failed: ${error.message}`);
  const [watch = null] = data;
  return watch?.status === 'active' && !(await hadSince(DEAL_AUTO_HIRE, row.user_id, watch.created_at)) ? { ...watch, status: 'expired' } : watch;
}

/** The permission that this instruction can use right now, or null: not over, for this version of it, with its card, and for somebody with the switch. */
async function standing(row) {
  const watch = await latest(row);
  if (!stands(watch, row)) return null;
  const { data: user, error } = await supabaseAdmin.from('User').select('*').eq('id', row.user_id).maybeSingle();
  if (error || !user) throw new Error('Owner read failed');
  return await autoHireOn(user) && await hasCard(watch.permission, row.user_id) ? watch : null;
}

/** Why nothing can be allowed for it, or null: { code, line }. */
async function whyNot(row, gig, now = Date.now()) {
  const { config } = row;
  const no = (code, line) => ({ code, line });
  if (dealStore.isOver(row)) return no('SEARCH_OVER', 'This is over.');
  if (gig.status !== 'open') return no('NOT_OPEN', 'Somebody is chosen for this task already, or it’s closed.');
  if (!row.enabled) return no('SEARCH_PAUSED', 'This is paused. Start it again first.');
  if (config.auto?.rule_id !== row.id) return no('NOT_HANDLING', 'Choose “Handle everything” first. Then I can book one, too.');
  if (!config.limit_cents) return no('LIMIT_MISSING', 'Say the most you’d pay first.');
  if (config.repeat_id) return no('REPEATS', 'This was started by one that repeats. Set it up for this task yourself, and I can book one, too.');
  if (compare.changedSince(config, gig)) return no('TASK_CHANGED', 'Your task has changed. Review your instructions first.');
  // What can never be booked for this task comes first: nobody is sent to verify themself for nothing. Then who they are and where they live, and only then whether this is that home.
  const never = fixedWork.whyNever(gig, { posterId: row.user_id, homes: await homes.verifiedHomeIds(row.user_id) });
  if (never && never.code !== 'PLACE') return never;
  const lacking = await verified.refusal(row.user_id, 'poster');
  if (lacking) return lacking;
  if (never) return never;
  if (times.lastFor(gig) <= now) return no('TOO_SOON', 'It’s less than two hours until the work. Book somebody yourself.');
  const young = await gigEligibility.adultRefusal(row.user_id, 'book somebody');
  if (young) return no(young.body.code, young.body.error);
  if (await reserve.liveOf(gig.id, now) || await isPaying(gig.id)) return no('NOT_OPEN', 'Somebody is chosen for this task already.');
  return null;
}
async function isPaying(gigId) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('id').eq('gig_id', gigId).eq('status', 'pending_payment').limit(1);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  return data.length > 0;
}
async function mine(user, id) {
  if (!(await autoHireOn(user))) throw OFF.deals();
  const row = await dealStore.find(user.id, id);
  if (row?.config.role !== 'poster') throw notThere();
  return { row, gig: await gigOf(row.config.gig_id) };
}

// ─── The page ──────────────────────────────────────────────────────────────

const mostOf = (config) => Math.min(config.limit_cents || MOST.purchase, MOST.purchase);
const zoneOf = (row, gig) => row.config.zone || places.gigZone(gig);
const restLine = (until, zone) => `After two late cancellations in 30 days I book nobody by myself until ${words.at(until, zone).toFormat('LLLL d')}. You can still book somebody yourself.`;
const feeLine = (gig) => `You’re charged when you confirm the work. ${LATE_FEE[policyOf(gig)] ? 'A late or no-show fee' : 'A no-show fee'} applies as for every task.`;

function cardView(card, { work, at }) {
  const usable = card.card_funding === 'credit' && Boolean(card.stripe_payment_method_id);
  const zone = at.zoneName;
  const from = words.at(times.cardFrom(card.card_brand, work.end), zone);
  const long = lengthOf(card.card_brand) > 5 * 24 * HOUR;
  return {
    id: card.id, label: words.capital(cardName(card)), can: usable,
    why: usable ? null : 'Automatic bookings need a credit card for now. A hold on a debit card locks money in your account. You can still pay with this one yourself.',
    line: !usable ? null : from > at ? `Your task is ${dayText(words.at(work.from, zone), at)}. With this card I can book from ${words.near(from, at)}. Until then I compare, and nobody is booked.`
      : `The bank keeps a hold on this card for ${long ? 'about a week' : 'under five days'}. I can book somebody at most ${long ? '5 days' : '2 days and 18 hours'} before the work is over.`,
  };
}
const dayText = (time, now) => { const day = words.nearDay(time, now); return ['Today', 'Tomorrow'].includes(day) ? day.toLowerCase() : `on ${words.longDay(time, now)}`; };

/** Offers whose helpers read the task before its last change, or whose app doesn't say what they read: read before anything is allowed, since nobody is booked on those. */
async function oldOffers(gig) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('id, read_key').eq('gig_id', gig.id).eq('status', 'pending').or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).limit(200);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  const before = data.filter((bid) => bid.read_key && bid.read_key !== gig.read_key).length;
  const unsaid = data.filter((bid) => !bid.read_key).length;
  const count = (n) => `${words.numberWord(n)} ${words.plural(n, 'offer')}`;
  return [
    before ? `${count(before)} ${before === 1 ? 'is' : 'are'} from before your last change. I can only book somebody who answers or confirms after it.` : null,
    unsaid ? `${count(unsaid)} ${unsaid === 1 ? 'comes' : 'come'} from an app that doesn’t say what the helper had read. I can reserve ${unsaid === 1 ? 'that one' : 'one of those'} for you, not book it.` : null,
  ].filter(Boolean).map((line) => ({ key: 'offers', title: null, line }));
}

/** The attempt of this instruction that is open now, or null: { id, state, bid_id, name }. */
async function openAttempt(row) {
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('id, provider_ref, provider_state, terms_snapshot, watch:watch_id!inner(permission, kind)').eq('user_id', row.user_id).eq('spend_category', 'home_service').eq('reservation_state', 'reserved').eq('watch.permission->>rule_id', row.id).limit(1);
  if (error) throw new Error(`Booking read failed: ${error.message}`);
  const [one] = data;
  return one ? { id: one.id, held: one.provider_state === 'confirmed', bid_id: one.provider_ref, name: one.terms_snapshot.helper_name } : null;
}

/** What the page of the instruction says of it, or null when there is nothing to say. */
async function forPage(user, row, gig = null) {
  if (!(await autoHireOn(user))) return null;
  const watch = await latest(row);
  const live = stands(watch, row);
  if (live && !(await hasCard(watch.permission, user.id))) {
    const { error } = await supabaseAdmin.from('AgentWatch').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', watch.id).eq('status', 'active');
    if (error) throw new Error(`Permission not ended: ${error.message}`);
    return forPage(user, row, gig);
  }
  const open = { method: 'GET', path: pathOf(row.id) };
  if (!live) {
    const task = gig || await gigOf(row.config.gig_id).catch(() => null);
    if (!task || task.status !== 'open' || !row.enabled || dealStore.isOver(row) || row.config.auto?.rule_id !== row.id || row.config.repeat_id) return null;
    return { state: 'none', title: 'Book for me too', line: 'Off. I reserve one helper, and you pay to book.', open, hours: null, take_back: null };
  }
  const { permission } = watch;
  const at = words.at(Date.now(), permission.zone);
  const asked = await openAttempt(row);
  const month = asked ? null : shared.monthLine({ used: await shared.monthOf(user.id, permission.zone), month: permission.month_cents, purchase: permission.per_purchase_cents, at });
  return {
    state: 'hold', title: 'One automatic booking allowed', open, hours: hoursRow(row, permission, Boolean(asked)),
    line: `Up to ${words.dollars(permission.per_purchase_cents)} on your ${BRANDS[String(permission.card.brand).toLowerCase()] || 'card'} ending in ${permission.card.last4}, until ${words.near(words.at(watch.expires_at, permission.zone), at)}. Pausing this or changing the task ends it.${month ? ` ${month}` : ''}`,
    take_back: {
      label: 'Take this back', method: 'DELETE', path: pathOf(row.id),
      confirm: { title: 'Take this back?', body: asked ? `I’m asking your bank right now to hold your card for ${asked.name}. As soon as it has answered, I let go of that, and nobody is booked.` : 'I go on comparing and reserve one helper. You pay to book.', yes: 'Take it back', no: 'Keep it' },
    },
  };
}

async function sheet(user, id, { now = Date.now() } = {}) {
  const { row, gig } = await mine(user, id);
  const { config } = row;
  const zone = zoneOf(row, gig);
  const at = words.at(now, zone);
  const problem = await whyNot(row, gig, now);
  const [cards, used, given, rests, others, old] = await Promise.all([cardsOf(user.id), shared.monthOf(user.id, zone), forPage(user, row, gig), shared.restsUntil(user.id), shared.othersNote(user.id, row.id), oldOffers(gig)]);
  const most = mostOf(config);
  const work = times.workOf(gig);
  const last = times.lastFor(gig);
  const amount = (cents) => ({ cents, most_cents: cents, text: words.dollars(cents) });
  return {
    deal_id: row.id, revision: row.revision, for: 'task', labels: LABELS, blocked: refusal(problem), given: given?.take_back ? { ...given, text: (await latest(row)).permission.text } : null,
    // How it opens, each time: nothing is chosen for them.
    chosen: 'ask',
    // The first yes was the level.
    reserve: null,
    hold: {
      title: 'Book without asking you?', cards: Number.isFinite(work.end) ? cards.map((card) => cardView(card, { work, at })) : [],
      blocked: rests ? { code: 'RESTING', line: restLine(rests, zone) } : null, no_card: rests ? restLine(rests, zone) : cards.some((card) => card.card_funding === 'credit') ? null : 'Add a credit card first.',
      per_purchase: amount(most), month: amount(MOST.month), used: { cents: used, text: words.dollars(used), line: shared.monthLine({ used, month: MOST.month, purchase: most, at }) },
      hours: hoursOf.view({ week: hoursOf.DEFAULT, weekend: hoursOf.DEFAULT }, at, { sheet: true, what: 'task' }),
      option: { title: 'Book one helper for me', line: `Only for “${aboutOf(gig)}”.${Number.isFinite(last) ? ` Ends ${words.near(words.at(last, zone), at)}.` : ''}` },
      notes: [
        { title: 'Held at once · 30 minutes to cancel free', line: 'A hold can reduce available funds. The time runs even if an alert never arrives.' },
        { key: 'hours', title: 'Your hours', line: `I book only from ${hoursOf.rangeText(hoursOf.DEFAULT, at)}, unless you change that.` }, { title: null, line: feeLine(gig) }, ...(others ? [others] : []), ...old,
      ],
      text_version: TEXT_VERSION, allow: 'Verify and allow one booking', ask: 'Ask me before I pay',
    },
    send: { method: 'POST', path: pathOf(row.id), proof: 'allow_item_hold' },
  };
}
const aboutOf = (gig) => clip(gig.title, 80);

// ─── Their yes ─────────────────────────────────────────────────────────────

const CHANGED = () => new DealError(409, 'SEARCH_CHANGED', 'Your task or its instructions have changed. Read them again first.');
const TEXT_CHANGED = () => new DealError(409, 'TEXT_CHANGED', 'The words have changed. Read them again first.');
function textFor(row, gig, { card, hours, per_purchase_cents: purchase, month_cents: month, until }, now) {
  const zone = zoneOf(row, gig);
  const end = words.at(until, zone);
  return TEXTS[TEXT_VERSION]({
    about: aboutOf(gig), card, until: `${end.toFormat('cccc, LLLL d, yyyy')} at ${words.hour(end)}`, purchase: words.dollars(purchase), month: words.dollars(month), hours, now: words.at(now, zone), policy: policyOf(gig), remote: gig.task_format === 'remote',
  });
}
function checkHours({ text_version: version, hours }) {
  if (version !== TEXT_VERSION) throw TEXT_CHANGED();
  const wrong = hoursOf.problem(hours);
  if (wrong) throw new DealError(400, 'HOURS_INVALID', wrong.line, { field: 'hours', day: wrong.day });
}
/** Checks what they chose. Throws in words; answers the row, the task, the card, the end and the text. */
async function chosen(user, id, body, now) {
  const { row, gig } = await mine(user, id);
  const problem = await whyNot(row, gig, now);
  if (problem) throw new DealError(409, problem.code, problem.line, { fix: refusal(problem).fix, ...(problem.needs ? { needs: problem.needs } : {}) });
  if (row.revision !== body.revision) throw CHANGED();
  const { hold } = body;
  // "Ask me before I pay" is how it is without this page: there is nothing to allow.
  if (!hold) throw new DealError(400, 'HOLD_MISSING', 'Choose a card first.', { field: 'hold' });
  checkHours(hold);
  if (hold.per_purchase_cents > row.config.limit_cents) throw new DealError(400, 'OVER_SEARCH', `Your limit is ${words.dollars(row.config.limit_cents)}.`, { field: 'per_purchase_cents' });
  if (hold.month_cents < hold.per_purchase_cents) throw new DealError(400, 'MONTH_INVALID', LABELS.too_little, { field: 'month_cents' });
  const card = (await cardsOf(user.id)).find((one) => one.id === hold.card_id);
  if (!card) throw new DealError(404, 'CARD_NOT_FOUND', 'This card isn’t there any more. Choose another one.');
  const zone = zoneOf(row, gig);
  const seen = cardView(card, { work: times.workOf(gig), at: words.at(now, zone) });
  if (!seen.can) throw new DealError(409, 'CARD_NOT_CREDIT', seen.why);
  const rests = await shared.restsUntil(user.id);
  if (rests) throw new DealError(409, 'RESTING', restLine(rests, zone));
  const until = times.lastFor(gig);
  return { row, gig, card, until, zone, text: textFor(row, gig, { ...hold, card: cardName(card), until }, now) };
}
async function preview(user, id, body) {
  const now = Date.now();
  const { text, zone } = await chosen(user, id, body, now);
  const { hold } = body;
  return {
    text, line: shared.monthLine({ used: await shared.monthOf(user.id, zone), month: hold.month_cents, purchase: hold.per_purchase_cents, at: words.at(now, zone) }), hours_line: hoursOf.warning(hold.hours, 'task'),
    text_key: shared.keyOf(text), text_version: TEXT_VERSION, button: 'Verify and allow one booking',
  };
}

const BUSY = ['HOLD_OPEN', 'Somebody is booked for this task already.'];
const NOT_GIVEN = {
  SWITCH_OFF: () => OFF.deals(), PAUSED: () => new DealError(409, 'PAUSED', 'Everything is paused. Start it again first.'), SEARCH_CHANGED: CHANGED,
  NOT_OPEN: () => new DealError(409, 'NOT_OPEN', 'Somebody is chosen for this task already.'), REPEATS: () => new DealError(409, 'REPEATS', 'This was started by one that repeats. Set it up for this task yourself, and I can book one, too.'),
  MANDATE_OFF: ({ most }) => new DealError(409, 'MANDATE_OFF', most ? `You allow Pantopus ${words.dollars(most)} at most for hiring.` : 'You turned hiring off for Pantopus. Turn it on again first.'),
  NOT_VERIFIED: () => new DealError(409, 'NOT_VERIFIED', verified.SAID.poster, { fix: 'verify' }),
  RESTING: ({ until, zone }) => new DealError(409, 'RESTING', restLine(until, zone)), BUSY: () => new DealError(409, ...BUSY),
};
/** Their yes, once they have proved that it is them. */
async function give(user, id, body, proof) {
  const now = Date.now();
  const proved = await shared.provedBy(user, body, proof, now);
  const { row, gig, card, until, zone, text } = await chosen(user, id, body, now);
  if (body.text_key !== shared.keyOf(text)) throw TEXT_CHANGED();
  const { hold } = body;
  const permission = {
    kind: 'home_service', text_version: TEXT_VERSION, text, given_at: new Date(now).toISOString(), rule_id: row.id, rule_revision: row.revision, gig_id: gig.id, about: aboutOf(gig), read_key: gig.read_key, scope_version: gig.scope_version ?? 1,
    until: new Date(until).toISOString(), zone, policy: policyOf(gig), remote: gig.task_format === 'remote', wants: { limit_cents: row.config.limit_cents, priority: row.config.priority, compare_until: row.config.until },
    per_purchase_cents: hold.per_purchase_cents, month_cents: hold.month_cents, hours: hold.hours, card: { id: card.id, stripe_id: card.stripe_payment_method_id, brand: card.card_brand, last4: card.card_last4, funding: card.card_funding }, proof: proved,
  };
  const { data: done, error } = await supabaseAdmin.rpc('allow_task_hold', {
    p_home_policy: verificationPolicy(), p_user_id: user.id, p_rule_id: row.id, p_rule_revision: row.revision,
    p_title: `Book one helper: ${aboutOf(gig)}`, p_permission: permission, p_expires_at: permission.until,
  });
  if (error) throw new Error(`Permission not written: ${error.message}`);
  if (!done.ok) throw NOT_GIVEN[done.code]({ ...done, zone });
  logger.info('deals.booking_allowed', { ruleId: row.id });
  changed(row);
  lookAgain(row.id);
  return { permission: await forPage(user, row, gig) };
}
/** Every open page of the poster reads it again, and nobody else hears that anything is allowed. */
const changed = (row) => require('../../notificationService').emitGigChangedTo(row.user_id, row.config.gig_id, 'status-change');
/** What was waiting for this is looked at right away. */
function lookAgain(ruleId) {
  require('../autoReserve').lookAt(ruleId).catch((err) => logger.warn('deals.auto_book_failed', { ruleId, error: err.message }));
}

// ─── Other hours for one that stands ───────────────────────────────────────

const hoursRow = (row, permission, asked) => ({ text: hoursOf.text(permission.hours, words.at(Date.now(), permission.zone)), change: asked ? null : { label: 'Change hours', method: 'GET', path: shared.hoursPath(row.id), deal_id: row.id } });
const OVER = 'This permission is over. You can allow a new one.';
const HOURS_REFUSED = { ...NOT_GIVEN, PERMISSION_OVER: () => new DealError(409, 'PERMISSION_OVER', OVER), SAME: () => new DealError(409, 'HOURS_SAME', 'These are your hours already.') };
/** As `newest` in permission.js: one that a booking has used up is still answered, for somebody whose yes got no answer. */
async function newest(user, id) {
  const { row, gig } = await mine(user, id);
  const watch = await latest(row);
  const used = watch?.status === 'completed';
  if (!watch || (!used && (!stands(watch, row) || !(await hasCard(watch.permission, user.id))))) throw new DealError(404, 'PERMISSION_NOT_FOUND', OVER);
  const open = await openAttempt(row);
  return { row, gig, watch, blocked: open ? BUSY : used ? ['PERMISSION_OVER', OVER] : null };
}
async function hoursSheet(user, id) {
  const { row, watch, blocked } = await newest(user, id);
  const { permission } = watch;
  return {
    deal_id: row.id, revision: row.revision, for: 'task', labels: LABELS, blocked: refusal(blocked && { code: blocked[0], line: blocked[1] }), hours: hoursOf.view(permission.hours, words.at(Date.now(), permission.zone), { what: 'task' }), text_version: TEXT_VERSION, save: 'Read and confirm',
    preview: { method: 'POST', path: `${shared.hoursPath(row.id)}/preview` }, send: { method: 'POST', path: shared.hoursPath(row.id), proof: 'allow_item_hold' },
  };
}
async function newHours(user, id, body) {
  const { row, gig, watch, blocked } = await newest(user, id);
  if (blocked) throw new DealError(409, ...blocked);
  if (row.revision !== body.revision) throw CHANGED();
  checkHours(body);
  const { permission } = watch;
  if (hoursOf.isSame(permission.hours.week, body.hours.week) && hoursOf.isSame(permission.hours.weekend, body.hours.weekend)) throw HOURS_REFUSED.SAME();
  return { row, watch, gig, text: textFor(row, gig, { ...permission, hours: body.hours, card: cardName({ card_brand: permission.card.brand, card_last4: permission.card.last4 }), until: Date.parse(permission.until) }, Date.now()) };
}
async function previewHours(user, id, body) {
  const { text } = await newHours(user, id, body);
  return { text, line: hoursOf.warning(body.hours, 'task'), text_key: shared.keyOf(text), text_version: TEXT_VERSION, button: 'Verify and change hours' };
}
async function changeHours(user, id, body, proof) {
  const proved = await shared.provedBy(user, body, proof, Date.now());
  const { row, watch, gig, text } = await newHours(user, id, body);
  if (body.text_key !== shared.keyOf(text)) throw TEXT_CHANGED();
  const { data: done, error } = await supabaseAdmin.rpc('change_task_hold_hours', {
    p_home_policy: verificationPolicy(), p_user_id: user.id, p_rule_id: row.id, p_rule_revision: row.revision, p_watch_id: watch.id,
    p_hours: body.hours, p_text: text, p_text_version: TEXT_VERSION, p_proof: proved,
  });
  if (error) throw new Error(`Hours not changed: ${error.message}`);
  if (!done.ok) throw HOURS_REFUSED[done.code]({ ...done, zone: zoneOf(row, gig) });
  logger.info('deals.booking_hours_changed', { ruleId: row.id });
  changed(row);
  lookAgain(row.id);
  return { permission: await forPage(user, row, gig) };
}

/** Taken back: at once, also while the bank is being asked (settle_task_hold lets that one go) and while the switch is off. */
async function takeBack(user, id) {
  const row = await dealStore.find(user.id, id);
  if (row?.config.role !== 'poster') throw notThere();
  const { error } = await supabaseAdmin.rpc('end_item_permission', { p_user_id: user.id, p_rule_id: row.id, p_own: true });
  if (error) { logger.warn('deals.permission_not_taken_back', { ruleId: row.id, error: error.message }); throw new DealError(409, 'TRY_AGAIN', 'Nothing was taken back. Try again in a moment.'); }
  changed(row);
  return { permission: await forPage(user, row) };
}

module.exports = { TEXTS, TEXT_VERSION, LEVEL_THEN, LABELS, isTask, latest, standing, openAttempt, gigOf, policyOf, forPage, sheet, preview, give, hoursSheet, previewHours, changeHours, takeBack };
