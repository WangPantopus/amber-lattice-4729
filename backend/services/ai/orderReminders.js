'use strict';

/**
 * "Remind me to order this again" (V2.2 M30, docs/product/order-again-reminder/api.md): a person's own choice, for one order they picked
 * up: every week, two weeks or four weeks, a day of the week, and an end at most 90 days away. On that day one notice comes, outside their
 * quiet hours, that names no shop, item or price and leads to the order's own page. It orders nothing, holds nothing and touches no card.
 *
 * Carried by the check-backs: one AgentRequest row for an order (its id is made from the person and the order, so there can't be two), run
 * by the same job (followUps.runFollowUps) and stopped by the same "Pause all" (pauses.js). The row's origin is `nudge` and its kind
 * `order_reminder`, as for the other things that wait there with a kind of their own (homeAsks.js, tables): a server from before this, still
 * running beside a new one, takes every waiting `follow_up` and would send this one as "Checking back: …". It never sees these.
 *
 * `subject`  { type: 'order', id, every, weekday, ends_on, zone, on, since, paused }   `on`: the date that comes next, a plain day in `zone`
 *            (the shop's). `since`: the one before, or when it was chosen. An order of theirs there after that makes the next notice needless,
 *            from halfway to it on (`countsFrom`): one soon after a notice is what that notice was for.
 * `due_at`   when the job looks at it: 9 AM of `on`, or later that day when their quiet hours end; while it is paused, when its end is over.
 *
 * Every change is written only over the row as it was read (`updated_at`), so of two taps, two devices or two servers one wins. The notice
 * has a key of the reminder and its date: after a stop in the middle it is found again, and never sent twice.
 *
 * It uses no model, so it goes on while the assistant is switched off.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const heldPushes = require('../heldPushes');
const pauses = require('./pauses');
const { idFrom } = require('../week/store');
const { locationZone } = require('../scheduling/businessHours');

const KIND = 'order_reminder';
const LIMIT = 5;
const MAX_DAYS = 90;
const HOUR = 9;
const BATCH = 200;
const EVERY = { 7: 'Every week', 14: 'Every two weeks', 28: 'Every four weeks' };
const FIELDS = 'id, user_id, status, subject, due_at, outcome, created_at, updated_at, closed_at';
const ZONE = 'America/Los_Angeles';
const DAY = 'yyyy-MM-dd';
const NOTICE = Object.freeze({ title: 'Your regular order is ready to look at', body: 'Open Pantopus to see it. Nothing was ordered.' });

const refused = (status, code, words, extra = {}) => Object.assign(new Error(words), { statusCode: status, code, ...extra });
const unavailable = () => refused(503, 'UNAVAILABLE', "We couldn't do that right now. Please try again.");
const badTerms = () => refused(400, 'REMINDER_TERMS', 'Choose how often, a day, and an end within 90 days.');
const atLimit = () => refused(409, 'REMINDER_LIMIT', 'You have five of these reminders already. End one first.');

const table = () => supabaseAdmin.from('AgentRequest');
function checkLimit(error) {
  if (error?.code === 'PT409' && error.message === 'REMINDER_LIMIT') throw atLimit();
}
async function read(query) {
  const { data, error } = await query;
  checkLimit(error);
  if (error) {
    logger.warn('order_reminder.unread', { error: error.message });
    throw unavailable();
  }
  return data;
}

// ─── Days ──────────────────────────────────────────────────────────────────

const dayIn = (day, zone) => DateTime.fromFormat(day, DAY, { zone });
const todayIn = (zone, now) => DateTime.fromMillis(now, { zone }).startOf('day');
const morningOf = (day, zone) => dayIn(day, zone).set({ hour: HOUR });
const said = (day) => dayIn(day, 'utc').toFormat('cccc, MMMM d, yyyy');

/** The last such day of the week within one interval from today: tomorrow at the earliest. */
function firstDay(every, weekday, zone, now) {
  const last = todayIn(zone, now).plus({ days: every });
  return last.minus({ days: (last.weekday - weekday + 7) % 7 }).toFormat(DAY);
}

/** The next date in the same rhythm after `on` whose morning isn't over yet, or null when it is past the end. */
function dayAfter({ on, every, ends_on: end, zone }, now) {
  let day = dayIn(on, zone);
  do day = day.plus({ days: every }); while (day.set({ hour: HOUR }).toMillis() <= now);
  const next = day.toFormat(DAY);
  return next <= end ? next : null;
}

/** From when an order of theirs makes the notice of `on` needless. Somebody who orders after every notice still gets each one. */
const countsFrom = ({ on, every, since, zone }) => Math.max(Date.parse(since) || 0, morningOf(on, zone).minus({ hours: every * 12 }).toMillis());

const dueOf = (subject) => (subject.paused ? dayIn(subject.ends_on, subject.zone).endOf('day') : morningOf(subject.on, subject.zone)).toUTC().toISO();

// ─── The row ───────────────────────────────────────────────────────────────

const isOn = (row) => row?.status === 'waiting';
const ownRow = (userId, orderId) => read(table().select(FIELDS).eq('id', idFrom(KIND, userId, orderId)).eq('user_id', userId).eq('kind', KIND).maybeSingle());
const waitingOf = (userId) => read(table().select(FIELDS).eq('user_id', userId).eq('origin', 'nudge').eq('kind', KIND).eq('status', 'waiting')
  .order('due_at', { ascending: true }).limit(LIMIT * 2));

/** Later than the row's last change, whatever this server's clock says: two changes never look like one. */
const stamp = (row) => new Date(Math.max(Date.now(), (Date.parse(row?.updated_at) || 0) + 1)).toISOString();

/** Writes over the row as it was read. Null: somebody changed it meanwhile. */
async function write(row, changes) {
  const rows = await read(table().update({ updated_at: stamp(row), ...changes }).eq('id', row.id).eq('kind', KIND).eq('updated_at', row.updated_at).select(FIELDS));
  return rows?.[0] || null;
}

const over = (row, status, outcome) => ({ status, outcome: { ...row.outcome, ...outcome }, closed_at: stamp(row) });

/** The row moved to `on`, or over when no date is left. An order of theirs from before now doesn't count against that date. */
function moved(row, on, now, outcome = {}) {
  if (!on) return over(row, 'done', { ...outcome, ended: 'end' });
  const subject = { ...row.subject, on, since: new Date(now).toISOString() };
  return { subject, due_at: dueOf(subject), outcome: { ...row.outcome, ...outcome } };
}

// ─── What a screen shows ───────────────────────────────────────────────────

function shown(row, allPaused) {
  const { id, every, weekday, ends_on: end, on, paused } = row.subject;
  return {
    id: row.id, order_id: id, every_days: every, weekday, ends_on: end, state: paused ? 'paused' : 'on', next_on: paused ? null : on,
    line: `${EVERY[every]} on ${dayIn(on, 'utc').toFormat('cccc')}, until ${dayIn(end, 'utc').toFormat('MMMM d, yyyy')}`,
    next_line: paused ? 'Paused' : allPaused ? 'Paused with everything else' : `Next: ${said(on)}`,
  };
}

async function zoneOf(order) {
  const place = order.location_id && await read(supabaseAdmin.from('BusinessLocation').select('id, timezone, location').eq('id', order.location_id).maybeSingle());
  return (place && locationZone(place)) || ZONE;
}

/** May a reminder be set for this order? One that is sold out just now may be there again by then, as a shop closed today may be open. */
async function mayBeSet(order, now) {
  const { answer, why } = await require('../businessCommerce/reorderReady').reorderReady(order.customer_user_id, order.id, { setup: true, now });
  if (answer === 'unknown') throw unavailable();
  return answer === 'go' || (answer === 'skip' && why === 'SOLD_OUT');
}

/** The whole answer about one order (`GET /api/orders/:orderId/reorder-reminder`), also after every change. */
async function state(order, { row, now = Date.now(), ended = false } = {}) {
  const [found, everythingPaused] = await Promise.all([row === undefined ? ownRow(order.customer_user_id, order.id) : row, pauses.isPaused(order.customer_user_id).catch(() => { throw unavailable(); })]);
  const can = isOn(found) || await mayBeSet(order, now);
  const zone = can ? await zoneOf(order) : null;
  return {
    can,
    version: found?.updated_at || null,
    limit: LIMIT,
    everything_paused: everythingPaused,
    offer: can ? {
      latest_end: todayIn(zone, now).plus({ days: MAX_DAYS }).toFormat(DAY),
      first_on: Object.fromEntries(Object.keys(EVERY).map((every) => [every, Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((day) => [day, firstDay(Number(every), day, zone, now)]))])),
    } : null,
    reminder: isOn(found) ? shown(found, everythingPaused) : null,
    ...(ended ? { ended: true } : {}),
  };
}

const changed = async (order, now) => refused(409, 'REMINDER_CHANGED', 'This reminder was changed somewhere else. This is how it stands now.', { details: await state(order, { now }) });

const NAME_MOST = 40;
/** A name as it stands in a row: a long one ends after a whole word, where there is one. */
function shortName(name) {
  const letters = Array.from(String(name || '').replace(/\s+/g, ' ').trim());
  if (letters.length <= NAME_MOST) return letters.join('');
  const cut = letters.slice(0, NAME_MOST).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space >= NAME_MOST / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.(&/–-]+$/, '')}…`;
}

/** What the order was, by the names it has kept: "Country loaf and 2 more". The same thing in two sizes is one. Null: it has no lines. For the person's own pages, never for the notice. */
function whatOf(lines) {
  const names = [...(lines || [])].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map((line) => String(line.name_snapshot || '').trim()).filter(Boolean);
  const more = new Set(names.map((name) => name.toLowerCase())).size - 1;
  return names.length ? `${shortName(names[0])}${more > 0 ? ` and ${more} more` : ''}` : null;
}

/** The person's own list, soonest first and paused ones last, with the shops' names and what each order was. */
async function list(userId) {
  const [rows, everythingPaused] = await Promise.all([waitingOf(userId), pauses.isPaused(userId)]);
  if (!rows.length) return [];
  const orders = await read(supabaseAdmin.from('BusinessOrder').select('id, shop:business_user_id(name), lines:BusinessOrderItem(id, name_snapshot, created_at)').in('id', rows.map((row) => row.subject.id)).eq('customer_user_id', userId));
  const orderOf = new Map(orders.map((order) => [order.id, order]));
  return rows.map((row) => ({ ...shown(row, everythingPaused), shop_name: orderOf.get(row.subject.id)?.shop?.name || 'a shop', what: whatOf(orderOf.get(row.subject.id)?.lines) }))
    .sort((a, b) => (a.next_on || '9').localeCompare(b.next_on || '9'));
}

// ─── The person's own taps ─────────────────────────────────────────────────

/**
 * A moment as something to compare, to the last digit of the database's microseconds, which a JavaScript date would lose: one moment is the same as `Z`, as
 * `+00:00` and without its trailing zeros. Null: it is no moment.
 */
function momentOf(text) {
  const [, seconds, fraction = '', zone] = /^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d(?::?\d\d)?)$/i.exec(text) || [];
  const at = seconds ? DateTime.fromISO(`${seconds.replace(' ', 'T')}${zone.toUpperCase()}`, { zone: 'utc' }) : null;
  return at?.isValid ? `${at.toSeconds()}.${fraction.padEnd(9, '0')}` : null;
}

/** The version a choice was made over: null for "there was none", which an app may also leave out. */
function versionFrom({ version = null }) {
  if (version === null) return null;
  const moment = typeof version === 'string' ? momentOf(version) : null;
  if (!moment) throw badTerms();
  return moment;
}

function termsFrom(body) {
  const { every_days: every, weekday, ends_on: end } = body || {};
  if (!Object.hasOwn(EVERY, String(every)) || typeof every !== 'number' || !Number.isInteger(weekday) || weekday < 1 || weekday > 7
    || typeof end !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(end) || !dayIn(end, 'utc').isValid) throw badTerms();
  return { every, weekday, ends_on: end };
}
const sameTerms = (row, terms) => ['every', 'weekday', 'ends_on'].every((key) => row.subject[key] === terms[key]);

/** `POST …/reorder-reminder`: sets it, or changes the one there is. */
async function set(order, body, now = Date.now()) {
  const terms = termsFrom(body);
  const version = versionFrom(body);
  const userId = order.customer_user_id;
  const row = await ownRow(userId, order.id);
  if (isOn(row) && sameTerms(row, terms)) return state(order, { row, now });
  if ((row ? momentOf(row.updated_at) : null) !== version) throw await changed(order, now);

  const zone = isOn(row) ? row.subject.zone : await zoneOf(order);
  const keeps = isOn(row) && row.subject.every === terms.every && row.subject.weekday === terms.weekday;
  const on = keeps ? row.subject.on : firstDay(terms.every, terms.weekday, zone, now);
  // A paused one may stand at a date that is over: it would go on with a later one.
  const first = keeps && row.subject.paused && morningOf(on, zone).toMillis() <= now ? dayAfter({ on, every: terms.every, ends_on: '9999-12-31', zone }, now) : on;
  if (terms.ends_on < first || terms.ends_on > todayIn(zone, now).plus({ days: MAX_DAYS }).toFormat(DAY)) throw badTerms();
  const subject = {
    type: 'order', id: order.id, ...terms, zone, on, since: keeps ? row.subject.since : new Date(now).toISOString(), ...(isOn(row) && row.subject.paused ? { paused: true } : {}),
  };
  const next = { status: 'waiting', summary: 'Order again', subject, due_at: dueOf(subject), closed_at: null };

  if (isOn(row)) {
    const saved = await write(row, next);
    if (!saved) throw await changed(order, now);
    return state(order, { row: saved, now });
  }
  if (!await mayBeSet(order, now)) throw refused(409, 'REMINDER_NOT_READY', "You can't set a reminder for this order right now.");
  // Admission, including reopening an ended reminder, is checked in the write
  // transaction by guard_order_reminder_limit. Never undo a committed sixth row.
  const saved = row ? await write(row, { ...next, outcome: {} }) : await create(userId, order.id, next);
  if (saved) return state(order, { row: saved, now });
  const there = await ownRow(userId, order.id);
  if (isOn(there) && sameTerms(there, terms)) return state(order, { row: there, now });
  throw await changed(order, now);
}

/** Null: it is there already. */
async function create(userId, orderId, next) {
  const { data, error } = await table().insert({ id: idFrom(KIND, userId, orderId), user_id: userId, origin: 'nudge', kind: KIND, ...next }).select(FIELDS).single();
  if (error?.code === '23505') return null;
  checkLimit(error);
  if (error) {
    logger.warn('order_reminder.not_kept', { error: error.message });
    throw unavailable();
  }
  return data;
}

/** One change of a reminder that is on. `how` gets the row and gives what to write, or null when it stands that way already. */
async function change(order, how, now) {
  for (let round = 0; round < 4; round += 1) {
    const row = await ownRow(order.customer_user_id, order.id);
    if (!isOn(row)) throw await changed(order, now);
    const changes = how(row);
    if (!changes) return state(order, { row, now });
    const saved = await write(row, changes);
    if (saved) return state(order, { row: saved, now, ended: saved.status !== 'waiting' });
  }
  throw unavailable();
}

/** `POST …/skip` { next_on }: leaves out the date the person sees. When it isn't the next one any more, it was skipped or sent already. */
const skip = (order, body, now = Date.now()) => change(order, (row) => {
  if (row.subject.paused || row.subject.on !== body?.next_on) return null;
  return moved(row, dayAfter(row.subject, now), now, { skipped_on: row.subject.on });
}, now);

const pause = (order, now = Date.now()) => change(order, (row) => {
  if (row.subject.paused) return null;
  const subject = { ...row.subject, paused: true };
  return { subject, due_at: dueOf(subject) };
}, now);

const resume = (order, now = Date.now()) => change(order, (row) => {
  if (!row.subject.paused) return null;
  const { paused: _paused, ...subject } = row.subject;
  // The date it stood at still counts, unless its morning is over.
  const on = morningOf(subject.on, subject.zone).toMillis() > now ? subject.on : dayAfter(subject, now);
  return moved({ ...row, subject }, on, now);
}, now);

/** Ends it, whatever changed meanwhile. */
const cancel = (query) => {
  const at = new Date().toISOString();
  return read(query(table().update({ status: 'cancelled', closed_at: at, updated_at: at })).eq('kind', KIND).eq('status', 'waiting').select(FIELDS));
};
async function end(order, now = Date.now()) {
  await cancel((rows) => rows.eq('id', idFrom(KIND, order.customer_user_id, order.id)).eq('user_id', order.customer_user_id));
  return state(order, { now });
}

/** From Taken care of, where installed apps end every row like a check-back, by its id. Null: it is none of theirs. */
async function endById(userId, id) {
  await cancel((rows) => rows.eq('id', id).eq('user_id', userId));
  return read(table().select(`${FIELDS}, summary`).eq('id', id).eq('user_id', userId).eq('kind', KIND).maybeSingle());
}

// ─── The job ───────────────────────────────────────────────────────────────

/** One reminder that is due. True: a notice went out. */
async function visit(row, now) {
  const { subject } = row;
  // A paused one is looked at only when its end is over.
  if (subject.paused) {
    await write(row, over(row, 'done', { ended: 'end' }));
    return false;
  }
  const leave = (why) => write(row, moved(row, dayAfter(subject, now), now, { last: { on: subject.on, why } }));
  const dayEnds = dayIn(subject.on, subject.zone).endOf('day').toMillis();
  // The server stood still that day: nothing goes out late.
  if (now > dayEnds) {
    await leave('late');
    return false;
  }
  const { until } = await heldPushes.pushWindow(row.user_id, { fallbackTz: subject.zone, now: new Date(now) });
  if (until) {
    if (until.getTime() > dayEnds) await leave('quiet');
    else await write(row, { due_at: until.toISOString() });
    return false;
  }
  const { answer, why } = await require('../businessCommerce/reorderReady').reorderReady(row.user_id, subject.id, { since: countsFrom(subject), now });
  if (answer === 'end') await write(row, over(row, 'couldnt', { error: 'over', why }));
  else if (answer === 'skip') await leave(why);
  // Not read: the next run asks again, until the day is over.
  if (answer !== 'go' || await pauses.isPaused(row.user_id)) return false;

  // Do not deliver an excess reminder left by a pre-guard writer. Keep the
  // earliest five stable as other reminders advance to their next dates.
  const admitted = await read(table().select('id').eq('user_id', row.user_id).eq('kind', KIND)
    .eq('status', 'waiting').order('created_at').order('id').limit(LIMIT));
  if (!admitted.some(({ id }) => id === row.id)) return false;

  // From here on it is this server's. Whoever paused, changed or ended it before this has won.
  const mine = await write(row, { outcome: { ...row.outcome, sending: subject.on } });
  if (!mine) return false;
  const notice = await require('../notificationService').createNotification({
    userId: row.user_id, type: KIND, context: 'personal', ...NOTICE, link: `/order/${subject.id}`,
    metadata: { order_id: subject.id, deep_link: `pantopus://order/${subject.id}` },
    idempotencyKey: `order-reminder:${row.id}:${subject.on}`, orThrow: true,
  });
  // No notice: it was sent before a stop in the middle. Either way this date is done.
  await write(mine, moved(mine, dayAfter(subject, now), now,
    { sending: undefined, last: { on: subject.on, why: 'sent', ...(notice ? { notification_id: notice.id } : {}) } }));
  return Boolean(notice);
}

/** Every 5 minutes, with the check-backs. */
async function run({ now = Date.now() } = {}) {
  const { data, error } = await pauses.dueRows('user_id', (select) => table().select(select(FIELDS))
    .eq('origin', 'nudge').eq('kind', KIND).eq('status', 'waiting').lte('due_at', new Date(now).toISOString())
    .order('due_at', { ascending: true }).limit(BATCH));
  if (error) throw new Error(`Due order reminders read failed: ${error.message}`);
  let sent = 0;
  for (const row of data || []) {
    try {
      if (await visit(row, now)) sent += 1;
    } catch (err) {
      // It stays as it is: the next run finds it.
      logger.warn('order_reminder.not_run', { id: row.id, error: err.message });
    }
  }
  if (sent) logger.info('order_reminder.run', { sent });
  return { sent };
}

/** Resuming after "Pause all": what came due meanwhile goes on with its next date, and nothing is sent for it. */
async function goOnAfterPause(userId, now = new Date()) {
  const at = now.getTime();
  for (const row of await waitingOf(userId)) {
    if (row.subject.paused || Date.parse(row.due_at) > at) continue;
    await write(row, moved(row, dayAfter(row.subject, at), at, { last: { on: row.subject.on, why: 'paused' } }));
  }
}

module.exports = { KIND, LIMIT, state, list, set, skip, pause, resume, end, endById, run, goOnAfterPause };
