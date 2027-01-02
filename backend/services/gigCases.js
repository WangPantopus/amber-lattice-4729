'use strict';

/**
 * A support case for a task (deliveries too): one of its two people says that something went wrong, a person at Pantopus has it, answers by a time, and says how
 * it ended. The case is a row of GigIncident with the type 'support_case'; services/crewDay/caseFile.js is the pattern.
 *
 *  - One open case for each task, stop (`leg`: 'pickup', 'dropoff', or none) and side. The number is made from the row's id.
 *  - Each side reads its own cases. Of a case of the other side it reads only what support wrote for it, once the case is closed: never that there is one, what
 *    was said, or its photos. Who at Pantopus has a case is for staff; the two read "Pantopus support".
 *  - Closing a case moves no money. That is decided where it always is (services/gigEnding.js decide, services/paymentRefundService.js), and a case closes with
 *    "the money goes back" or "the task has ended" only once that is so.
 *  - A poster's open case about finished work stops the clock, as their "Report a problem" does (services/gigConfirm.js): nobody is charged by silence meanwhile.
 *
 * Two people on staff who press at once: every change is made only if the case is still as it was read.
 */

const { createHash } = require('node:crypto');
const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { holdEnds, DAY_MS } = require('./gigHold');
const { timeWords, isWaiting, priceOf } = require('./gigConfirm');
const { isHoldGoingBack } = require('../stripe/paymentStateMachine');

const TYPE = 'support_case';
const LEGS = { pickup: 'Pickup', dropoff: 'Drop-off' };
/** A task somebody has, or had until it was called off. */
const WITH_A_HELPER = ['assigned', 'in_progress', 'completed', 'cancelled'];
const HOUR_MS = 60 * 60 * 1000;
const MOST_PHOTOS = 6;
/** How far away staff can set an answer. */
const LATEST_MS = 30 * DAY_MS;
/** How long a closed case stays on the staff's list. */
const CLOSED_SHOWN_MS = 14 * DAY_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GONE_BACK = ['canceled', 'refund_pending', 'refunded_partial', 'refunded_full'];
const CHARGED = ['capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'];

/** How a case can end. `text`: what people read. `notYet`: why it can't end so right now, or null. */
const OUTCOMES = {
  settled: { label: 'It’s settled', text: () => 'It’s settled.', notYet: () => null },
  money_back: {
    label: 'The money goes back',
    text: (gig, payment) => (payment.payment_status === 'refunded_partial' ? 'Part of the money goes back to the poster.' : 'The money goes back to the poster.'),
    notYet: (gig, payment) => (!payment ? 'No money was paid for this task.' : GONE_BACK.includes(payment.payment_status) ? null : 'Give the money back first. Closing a case moves no money.'),
  },
  ended: { label: 'The task has ended', text: () => 'The task has ended.', notYet: (gig) => (gig.status === 'cancelled' ? null : 'End the task first. Closing a case doesn’t end it.') },
  no_change: { label: 'Nothing changes', text: () => 'We looked at it, and nothing changes.', notYet: () => null },
};

const fail = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const unavailable = (what, error) => { logger.error(`gigCases.${what}`, { error: error?.message }); return fail('UNAVAILABLE', 'This couldn’t be read or saved. Please try again.', 503); };
const same = (a, b) => Boolean(a) && String(a) === String(b);
const isOpen = (row) => row.status === 'open';
const isLate = (row) => isOpen(row) && Boolean(row.due_at) && Date.parse(row.due_at) <= Date.now();
const titleOf = (gig) => `“${gig.title || 'your task'}”`;
const quietly = (row, work) => work.catch((err) => logger.warn('Somebody was not told about a case', { caseId: row.id, error: err.message }));
const nameOf = (id, fallback, reader) => (id ? require('../utils/listingCreatorIdentity').loadTaskPersonName(id, fallback, reader) : 'Former member');

/** "TC-1F2E-3D4C" */
const numberOf = (row) => `TC-${String(row.id).slice(0, 8).toUpperCase().replace(/^(.{4})/, '$1-')}`;
/** How it ended: { what, text, words, other_words }. `other_words`: what the other side reads; without it they aren't told of the case. */
function outcomeOf(row) {
  if (isOpen(row)) return null;
  try { return JSON.parse(row.resolution) || null; } catch { return null; }
}

async function readGig(gigId) {
  if (!UUID.test(String(gigId))) throw fail('NOT_FOUND', 'Gig not found', 404);
  const { data, error } = await db.from('Gig').select('*').eq('id', gigId).maybeSingle();
  if (error) throw unavailable('gig', error);
  if (!data) throw fail('NOT_FOUND', 'Gig not found', 404);
  return data;
}
async function readCase(id) {
  const { data, error } = UUID.test(String(id)) ? await db.from('GigIncident').select('*').eq('id', id).eq('type', TYPE).maybeSingle() : { data: null };
  if (error) throw unavailable('case', error);
  return data;
}
/** What a payment says here is for staff and for how a case may end. A task without one has none. */
async function paymentOf(gig) {
  if (!gig.payment_id) return null;
  const { data, error } = await db.from('Payment').select('id, payment_status, captured_at, authorization_expires_at').eq('id', gig.payment_id).maybeSingle();
  if (error) throw unavailable('payment', error);
  return data;
}

/** In whose name somebody opens and reads cases: a business's team acts and reads as the business, as everywhere on a task. Null for a stranger. */
async function personOf(gig, userId) {
  const { isPoster, isWorker } = await require('./gigSides').sideOf(gig, userId);
  return isPoster ? gig.user_id : isWorker ? userId : null;
}
/** Everybody who hears about it for one of the two. */
const people = async (gig, id) => (!id ? [] : same(id, gig.user_id) ? require('../jobs/remindToConfirm').posters(gig.user_id, gig.accepted_by) : [id]);

// ── For the two people of the task ─────────────────────────────

/** One case as `person` reads it. */
function viewFor(row, person) {
  const mine = same(row.reported_by, person);
  const ended = outcomeOf(row);
  const late = isLate(row);
  const by = row.due_at ? timeWords(row.due_at) : null;
  const words = mine ? ended?.words : ended?.other_words;
  const line = !isOpen(row) ? [ended?.text || 'This case is closed.', words && `Support says: “${words}”`].filter(Boolean).join(' ')
    : late ? 'Our answer is late. Pantopus support is still looking at it.' : `Pantopus support looks at it${by ? ` and answers by ${by}` : ''}. They write to you if they need to know more.`;
  return {
    id: row.id, case_no: numberOf(row), mine, leg: row.leg || null, leg_text: LEGS[row.leg] || null,
    state: isOpen(row) ? 'open' : 'closed', state_text: isOpen(row) ? 'Open' : 'Closed', opened_at: row.created_at, due_at: isOpen(row) ? row.due_at : null, late,
    next: isOpen(row) ? { who: 'pantopus', text: 'An answer from Pantopus support', by_text: late || !by ? null : `by ${by}` } : null,
    owner_text: isOpen(row) ? 'Pantopus support' : null, line,
    outcome: ended ? { what: ended.what, text: ended.text, words: words || null } : null, closed_at: row.resolved_at || null,
    // Only whoever opened it reads what they wrote.
    ...(mine ? { said: row.description, photos: row.evidence_urls || [] } : {}),
  };
}

/** The cases of a task as somebody reads them, the newest first: { items, can_open }. Null for a stranger; whoever had the task before still reads their own. */
async function forReader(gig, userId) {
  const person = await personOf(gig, userId);
  const reader = person || userId;
  const { data, error } = await db.from('GigIncident').select('*').eq('gig_id', gig.id).eq('type', TYPE)
    .or(`reported_by.eq.${reader},reported_against.eq.${reader}`).order('created_at', { ascending: false }).limit(20);
  if (error) throw unavailable('cases', error);
  const items = (data || []).filter((row) => same(row.reported_by, reader) || outcomeOf(row)?.other_words).map((row) => viewFor(row, reader));
  return person || items.length ? { items, can_open: Boolean(person && gig.accepted_by) && WITH_A_HELPER.includes(gig.status) } : null;
}
async function view({ gigId, userId }) {
  const cases = await forReader(await readGig(gigId), userId);
  if (!cases) throw fail('FORBIDDEN', 'Only the poster and the helper of this task can read this.', 403);
  return cases;
}

/** By when support answers: within a day, and half a day before the bank ends a hold, but never sooner than in two hours (as services/marketplace/handoverProblems.js). */
function dueFrom(payment, now = Date.now()) {
  const ends = holdEnds(payment);
  return new Date(Math.max(Math.min(now + DAY_MS, ends ? ends - 12 * HOUR_MS : Infinity), now + 2 * HOUR_MS)).toISOString();
}
/** The same press again, also after a lost answer, is the same row. */
function idFor(gigId, person, leg, requestId) {
  const hash = createHash('sha256').update(`gig-case:${gigId}:${person}:${leg || ''}:${requestId}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/** Stops the time after which finished work counts as confirmed by itself. Work that isn't finished yet has none: holdClocks looks again. */
async function stopClock(gig, actorId) {
  if (!isWaiting(gig) || gig.completion_problem_at) return;
  await require('./gigConfirm').stopForProblem({ gigId: gig.id, actor: { id: actorId } }).catch((err) => {
    // Confirmed in the same moment: there is no clock any more, and the case is still worth having.
    if (!err.statusCode || err.statusCode >= 500) throw err;
  });
}

/**
 * Somebody says that something went wrong.
 * @param {object} press  { gigId, actor: req.user, message, leg?: 'pickup' | 'dropoff', photos?: string[], requestId?: a UUID made once for each press }
 * @returns {Promise<{ row, gig, first: boolean }>}  `first`: false when this case was open already; what was written now isn't added to it
 */
async function open({ gigId, actor, message, leg = null, photos = [], requestId = null }) {
  const said = String(message || '').trim();
  if (said.length < 5 || said.length > 4000) throw fail('MESSAGE', 'Tell us in a few words what went wrong.', 400);
  if (leg && !LEGS[leg]) throw fail('LEG', 'Choose the pickup or the drop-off.', 400);
  const { publicFileKey } = require('./s3Service');
  if (photos.length > MOST_PHOTOS || photos.some((url) => !publicFileKey(url))) throw fail('PHOTOS', `Add up to ${MOST_PHOTOS} photos that were sent through Pantopus.`, 400);
  const gig = await readGig(gigId);
  const person = await personOf(gig, actor.id);
  if (!person) throw fail('FORBIDDEN', 'Only the poster and the helper of this task can do this.', 403);
  if (!gig.accepted_by || !WITH_A_HELPER.includes(gig.status)) throw fail('NO_HELPER', 'Nobody has this task yet.');
  const id = requestId ? idFor(gig.id, person, leg, requestId) : null;
  const existing = async () => {
    const pressed = id && await readCase(id);
    if (pressed) return pressed;
    let query = db.from('GigIncident').select('*').eq('gig_id', gig.id).eq('type', TYPE).eq('status', 'open').eq('reported_by', person);
    query = leg ? query.eq('leg', leg) : query.is('leg', null);
    const { data, error } = await query.maybeSingle();
    if (error) throw unavailable('existing', error);
    return data;
  };
  const before = await existing();
  if (before) return { row: before, gig, first: false };
  // Before the case is there: whoever reads "we have it" isn't charged by silence.
  if (same(person, gig.user_id)) await stopClock(gig, actor.id);
  const { data: row, error } = await db.from('GigIncident').insert({
    ...(id ? { id } : {}), gig_id: gig.id, type: TYPE, status: 'open', leg, reported_by: person, reported_against: same(person, gig.user_id) ? gig.accepted_by : gig.user_id,
    description: said, evidence_urls: photos, due_at: dueFrom(await paymentOf(gig)),
  }).select('*').single();
  if (error) {
    // The same press twice in one moment: the other one wrote it.
    const now = error.code === '23505' ? await existing() : null;
    if (!now) throw unavailable('open', error);
    return { row: now, gig, first: false };
  }
  logger.info('A case was opened for a task', { caseId: row.id, gigId: gig.id, by: actor.id });
  await quietly(row, tellStaff(row, (await staff()).map((one) => one.id), 'new', { title: `New case ${numberOf(row)}`, body: `Something went wrong with a task. Answer by ${timeWords(row.due_at)}.` }));
  await quietly(row, require('./adminAlerts').notifyTaskCase({ caseId: row.id, caseNo: numberOf(row), dueText: timeWords(row.due_at) }));
  return { row, gig, first: true };
}

/**
 * "Report a problem" with finished work (POST /api/gigs/:gigId/problem, in every app): the message is the poster's case.
 * @returns {Promise<{ case: object | null, holds: boolean }>}  `holds`: this message is in the case. It isn't when the case couldn't be written, or was open already with other words
 */
async function openForProblem({ gig, actor, message, photos }) {
  try {
    const { row } = await open({ gigId: gig.id, actor, message, photos });
    return { case: viewFor(row, gig.user_id), holds: row.description === String(message).trim() };
  } catch (err) {
    if (err.code === 'PHOTOS') throw err;
    logger.error('A reported problem has no case', { gigId: gig.id, code: err.code, error: err.message });
    return { case: null, holds: false };
  }
}

// ── For staff ──────────────────────────────────────────────────

/** Everybody who may open these pages: [{ id, name }]. */
const staff = () => require('./crewDay/caseFile').staff();
/** Only the number and the time: who and what are on the page. */
async function tellStaff(row, ids, key, { title, body }) {
  for (const userId of ids) {
    await require('./notificationService').createNotification({ userId, type: 'gig_ending', icon: '⚠️', link: `/app/admin/handovers?case=${row.id}`, title, body,
      metadata: { gig_id: row.gig_id }, idempotencyKey: `gig-case:${row.id}:${key}:${userId}` });
  }
}
/** Both read how it ended; the other side only if support wrote something for it. */
async function tellEnd(row, gig) {
  const { text, words, other_words: otherWords } = outcomeOf(row);
  for (const [id, said, title] of [[row.reported_by, words, `Support answered about ${titleOf(gig)}`], [row.reported_against, otherWords, `Support wrote to you about ${titleOf(gig)}`]]) {
    if (!said) continue;
    for (const userId of await people(gig, id)) {
      await require('./notificationService').createNotification({ userId, type: 'gig_ending', icon: 'ℹ️', link: `/gigs/${gig.id}`, title,
        body: `Case ${numberOf(row)} is closed. ${text} Support says: “${said}”`, metadata: { gig_id: gig.id }, idempotencyKey: `gig-case:${row.id}:closed:${userId}` });
    }
  }
}

/** Where the money is, in words, and where it is decided. */
function moneyOf(gig, payment) {
  const status = payment?.payment_status;
  const ends = holdEnds(payment);
  const price = priceOf(gig);
  const state = !payment ? 'No money was paid' : ends > Date.now() ? `${price || 'The money'} is held until ${timeWords(ends)}` : isHoldGoingBack(payment) ? 'The hold is being let go. Nothing was charged' : status === 'refund_pending' ? 'A refund is on its way' : status === 'refunded_full' ? 'All of it went back'
    : status === 'refunded_partial' ? 'Part of it went back' : status === 'canceled' ? 'Nothing is held any more' : status === 'disputed' ? 'The bank is looking at it' : CHARGED.includes(status) ? `${price || 'The card'} was charged` : 'Nothing is held or charged';
  const steps = [];
  if (require('./gigEnding').waitsForSupport(gig)) steps.push({ text: 'This task waits for your decision about the work and the money.', label: 'Decide about the task', href: `/app/admin/handovers?task=${gig.id}` });
  else if (gig.status === 'in_progress') steps.push({ text: 'Work is under way. Either of the two can suggest ending it on the task’s page; if they don’t agree, you decide it under Tasks.', label: null, href: null });
  else if (gig.status === 'assigned') steps.push({ text: 'Work hasn’t started. Either of the two can call it off on the task’s page.', label: null, href: null });
  if (CHARGED.includes(status)) steps.push({ text: `The card was charged. A refund is a step of its own, for payment ${payment.id}.`, label: null, href: null });
  return { text: state, steps };
}

/** One case for the staff's page: everything both said and did, who has it, and what can be done. */
async function forStaff(row, gig, payment, { adminId, team, emails }) {
  // Whoever closed their account leaves no id behind: then the other one says which side wrote it.
  const fromPoster = row.reported_by ? same(row.reported_by, gig.user_id) : !same(row.reported_against, gig.user_id);
  const ended = outcomeOf(row);
  const person = async (id, side, other) => ({ id: id || null, side, name: await nameOf(id, side === 'owner' ? 'The poster' : 'The helper', other || id), email: emails.get(String(id)) || null });
  const isMine = same(row.owner_user_id, adminId);
  const open_ = isOpen(row);
  return {
    id: row.id, case_no: numberOf(row), gig_id: gig.id, title: gig.title || 'A task', leg_text: LEGS[row.leg] || null, state: open_ ? 'open' : 'closed',
    opened_at: row.created_at, due_at: row.due_at, late: isLate(row), said: row.description, photos: row.evidence_urls || [],
    reporter: await person(row.reported_by, fromPoster ? 'owner' : 'worker', row.reported_against), other: await person(row.reported_against, fromPoster ? 'worker' : 'owner', row.reported_by),
    money: moneyOf(gig, payment),
    owner: row.owner_user_id ? { id: row.owner_user_id, name: team.find((one) => same(one.id, row.owner_user_id))?.name || 'Former staff', you: isMine } : null,
    outcome: ended, closed_at: row.resolved_at || null, closed_by: row.resolved_by ? team.find((one) => same(one.id, row.resolved_by))?.name || 'Former staff' : null,
    can: !open_ ? [] : [...(row.owner_user_id ? [] : ['take']), ...(row.owner_user_id && team.some((one) => !same(one.id, row.owner_user_id)) ? ['hand_over'] : []), ...(!row.owner_user_id || isMine ? ['deadline', 'resolve'] : [])],
    outcomes: open_ ? Object.entries(OUTCOMES).map(([key, one]) => ({ key, label: one.label, not_yet: one.notYet(gig, payment) })) : [],
  };
}
async function emailsOf(ids) {
  const { data, error } = ids.length ? await db.from('User').select('id, email').in('id', ids) : { data: [] };
  if (error) throw unavailable('emails', error);
  const { isInternalBusinessEmail } = require('./businessClaim/internalEmail');
  return new Map((data || []).filter((one) => one.email && !isInternalBusinessEmail(one.email)).map((one) => [String(one.id), one.email]));
}
async function rowsForStaff(rows, adminId) {
  const team = await staff();
  const read = async (table, columns, ids) => {
    const { data, error } = ids.length ? await db.from(table).select(columns).in('id', [...new Set(ids)]) : { data: [] };
    if (error) throw unavailable('list', error);
    return new Map((data || []).map((one) => [String(one.id), one]));
  };
  const gigs = await read('Gig', '*', rows.map((row) => row.gig_id));
  const payments = await read('Payment', 'id, payment_status, captured_at, authorization_expires_at', [...gigs.values()].map((gig) => gig.payment_id).filter(Boolean));
  const emails = await emailsOf([...new Set(rows.flatMap((row) => [row.reported_by, row.reported_against]).filter(Boolean))]);
  const cases = await Promise.all(rows.filter((row) => gigs.has(String(row.gig_id))).map((row) => {
    const gig = gigs.get(String(row.gig_id));
    return forStaff(row, gig, payments.get(String(gig.payment_id)) || null, { adminId, team, emails });
  }));
  return { cases, staff: team };
}

/** The open ones first, the nearest deadline before the others, then those closed in the last two weeks; or one, by its id or its number ("TC-1F2E-3D4C"). For admins alone. */
async function list({ adminId, find = null }) {
  const all = () => db.from('GigIncident').select('*').eq('type', TYPE);
  if (find) {
    const key = String(find).toLowerCase().replace(/^tc-?/, '').replace(/[^0-9a-f]/g, '');
    const query = UUID.test(find) ? all().eq('id', find) : /^[0-9a-f]{8}$/.test(key) ? all().gte('id', `${key}-0000-0000-0000-000000000000`).lte('id', `${key}-ffff-ffff-ffff-ffffffffffff`) : null;
    const { data, error } = query ? await query.limit(20) : { data: [] };
    if (error) throw unavailable('find', error);
    return rowsForStaff(data || [], adminId);
  }
  const [open_, closed] = await Promise.all([all().eq('status', 'open').order('due_at', { ascending: true, nullsFirst: false }).limit(200),
    all().neq('status', 'open').gte('resolved_at', new Date(Date.now() - CLOSED_SHOWN_MS).toISOString()).order('resolved_at', { ascending: false }).limit(50)]);
  if (open_.error || closed.error) throw unavailable('list', open_.error || closed.error);
  return rowsForStaff([...(open_.data || []), ...(closed.data || [])], adminId);
}

const taken = (row, team) => fail('CHANGED', `${team.find((one) => same(one.id, row.owner_user_id))?.name || 'Somebody else'} has this case. Ask them, or hand it to yourself first.`);
const closed = () => fail('CLOSED', 'This case is closed.');
async function openCase(id) {
  const row = await readCase(id);
  if (!row) throw fail('NOT_FOUND', 'This case could not be found.', 404);
  return row;
}
/** Writes only if the case is as it was read: still open, with the same person, the same time. Null when somebody was faster. */
async function change(row, values) {
  let query = db.from('GigIncident').update(values).eq('id', row.id).eq('status', 'open');
  query = row.owner_user_id ? query.eq('owner_user_id', row.owner_user_id) : query.is('owner_user_id', null);
  query = row.due_at ? query.eq('due_at', row.due_at) : query.is('due_at', null);
  const { data, error } = await query.select('*').maybeSingle();
  if (error) throw unavailable('change', error);
  return data;
}
/** What to say to whoever was slower. */
async function slower(row, adminId) {
  const now = await openCase(row.id);
  if (!isOpen(now)) return closed();
  return now.owner_user_id && !same(now.owner_user_id, adminId) && !same(now.owner_user_id, row.owner_user_id) ? taken(now, await staff()) : fail('CHANGED', 'This case has changed. Look at it again.');
}

/** A case nobody has. */
async function take({ caseId, adminId }) {
  const row = await openCase(caseId);
  if (!isOpen(row)) throw closed();
  if (same(row.owner_user_id, adminId)) return row;
  if (row.owner_user_id) throw taken(row, await staff());
  const given = await change(row, { owner_user_id: adminId });
  if (given) return given;
  const now = await openCase(caseId);
  if (isOpen(now) && same(now.owner_user_id, adminId)) return now; // the same press twice
  throw await slower(row, adminId);
}
/** To anybody on staff, yourself included. They are told. */
async function handOver({ caseId, adminId, to }) {
  const team = await staff();
  const next = team.find((one) => same(one.id, to));
  if (!next) throw fail('TO', 'Pick somebody on staff.', 400);
  const row = await openCase(caseId);
  if (!isOpen(row)) throw closed();
  if (same(row.owner_user_id, next.id)) return row;
  const given = await change(row, { owner_user_id: next.id });
  if (!given) {
    const now = await openCase(caseId);
    if (isOpen(now) && same(now.owner_user_id, next.id)) return now; // the same press twice
    throw await slower(row, adminId);
  }
  // A case that comes back to somebody is news again.
  if (!same(next.id, adminId)) await quietly(given, tellStaff(given, [next.id], `yours:${Date.now()}`, { title: `Case ${numberOf(given)} is yours now`, body: `${team.find((one) => same(one.id, adminId))?.name || 'Somebody'} handed it over to you.${given.due_at ? ` Answer by ${timeWords(given.due_at)}.` : ''}` }));
  return given;
}
/** Only whoever has a case goes on with it. One that nobody has becomes theirs. */
async function mine(caseId, adminId) {
  const row = await openCase(caseId);
  if (!isOpen(row)) throw closed();
  if (row.owner_user_id && !same(row.owner_user_id, adminId)) throw taken(row, await staff());
  return row;
}
/** A new time for the answer. Whoever opened the case reads it among their notices and on the task. */
async function setDeadline({ caseId, adminId, dueAt }) {
  const at = typeof dueAt === 'string' ? Date.parse(dueAt) : NaN;
  if (!(at > Date.now()) || at > Date.now() + LATEST_MS) throw fail('DUE', 'Pick a time within the next 30 days.', 400);
  const row = await mine(caseId, adminId);
  const due = new Date(at).toISOString();
  if (Date.parse(row.due_at) === at) return row;
  const moved = await change(row, { owner_user_id: adminId, due_at: due });
  if (!moved) throw await slower(row, adminId);
  const gig = await readGig(moved.gig_id);
  await quietly(moved, (async () => {
    for (const userId of await people(gig, moved.reported_by)) {
      await require('./notificationService').createNotification({ userId, type: 'gig_ending', icon: 'ℹ️', link: `/gigs/${gig.id}`, title: `A new time for our answer about ${titleOf(gig)}`,
        body: `Pantopus support answers case ${numberOf(moved)} by ${timeWords(due)}.`, metadata: { gig_id: gig.id }, sendPush: false, idempotencyKey: `gig-case:${moved.id}:due:${at}:${userId}` });
    }
  })());
  return moved;
}
/**
 * How it ended, with what whoever opened it reads (`words`), and what the other side reads (`otherWords`, or nothing: then they aren't told of the case).
 * Nothing is charged, given back or ended here.
 */
async function resolve({ caseId, adminId, outcome, words, otherWords = null }) {
  const kind = Object.hasOwn(OUTCOMES, String(outcome)) ? OUTCOMES[outcome] : null;
  const say = String(words || '').trim();
  const sayOther = String(otherWords || '').trim() || null;
  if (!kind) throw fail('OUTCOME', 'Choose how it ended.', 400);
  if (say.length < 5 || say.length > 500 || (sayOther && (sayOther.length < 5 || sayOther.length > 500))) throw fail('WORDS', 'Write a sentence that they will read (at most 500 characters).', 400);
  const before = await openCase(caseId);
  const gig = await readGig(before.gig_id);
  // The same answer again, after a lost reply: whoever wasn't told yet is told now.
  const again = (row) => { const was = outcomeOf(row); return same(row.resolved_by, adminId) && was?.what === outcome && was.words === say && was.other_words === sayOther; };
  const finish = async (row) => { await quietly(row, tellEnd(row, gig)); return row; };
  if (!isOpen(before)) { if (again(before)) return finish(before); throw closed(); }
  const row = await mine(caseId, adminId);
  const payment = await paymentOf(gig);
  const notYet = kind.notYet(gig, payment);
  if (notYet) throw fail('NOT_YET', notYet);
  const done = await change(row, { owner_user_id: adminId, status: outcome === 'no_change' ? 'dismissed' : 'resolved', resolved_at: new Date().toISOString(), resolved_by: adminId,
    resolution: JSON.stringify({ what: outcome, text: kind.text(gig, payment), words: say, other_words: sayOther }) });
  if (done) return finish(done);
  const now = await openCase(caseId);
  if (!isOpen(now) && again(now)) return now;
  throw await slower(row, adminId);
}
/** One case as the staff's page shows it, after a change. */
const staffView = async (row, adminId) => (await rowsForStaff([row], adminId)).cases[0];

// ── By the clock ───────────────────────────────────────────────

/** Work that was marked done while its poster's case was open: nothing counts as confirmed by itself. And whoever has a case hears once that its time is over. */
async function sweep(now = Date.now()) {
  const { data: waiting, error } = await db.from('GigIncident').select('reported_by, gig:Gig!inner(*)').eq('type', TYPE).eq('status', 'open')
    .eq('gig.status', 'completed').is('gig.owner_confirmed_at', null).is('gig.completion_problem_at', null).limit(200);
  if (error) throw new Error(`Cases about finished work could not be read: ${error.message}`);
  let stopped = 0;
  for (const { reported_by: by, gig } of waiting || []) {
    // Support has decided that this work stands: its time runs (report_gig_problem has the same rule).
    if (!same(by, gig.user_id) || (gig.ending?.state === 'goes_on' && gig.ending.done)) continue;
    await stopClock(gig, gig.user_id).then(() => { stopped += 1; }, (err) => logger.error('The time of finished work with a case still runs', { gigId: gig.id, error: err.message }));
  }
  const { data: late, error: lateError } = await db.from('GigIncident').select('*').eq('type', TYPE).eq('status', 'open').lte('due_at', new Date(now).toISOString()).limit(200);
  if (lateError) throw new Error(`Late cases could not be read: ${lateError.message}`);
  for (const row of late || []) {
    await quietly(row, (async () => tellStaff(row, row.owner_user_id ? [row.owner_user_id] : (await staff()).map((one) => one.id), `late:${Date.parse(row.due_at)}`,
      { title: `Case ${numberOf(row)} is late`, body: `The answer was due by ${timeWords(row.due_at)}. ${row.owner_user_id ? 'Close it, or set a new time.' : 'Nobody has it yet.'}` }))());
  }
  return { stopped, late: late?.length || 0 };
}

module.exports = { LEGS, numberOf, viewFor, forReader, view, open, openForProblem, list, take, handOver, setDeadline, resolve, staffView, sweep };
