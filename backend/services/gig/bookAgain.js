'use strict';

/**
 * A poster asks a helper they already had for one new visit, privately: only these two can read it. The helper says yes, no, or
 * suggests one change (the time, the length or the price), and the poster says yes or no to that. Nobody is booked before both
 * agree, and a no or silence never makes it a public task.
 *
 * It stands as a "Gig" in the state `draft` until the yes, which makes it an ordinary task of the two
 * (20261231130560_book_same_helper_again.sql; the database takes every step, one at a time). Off behind `book_again`, which goes
 * by the poster; what was sent can be answered all the same. A visit with a price can't be asked for yet: nothing holds its money.
 *
 * What is read here says nothing of the street, how to get in, or what stood in the notes of the earlier visit.
 */

const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../../utils/pagingValues');
const { DealError, scopeOn } = require('../deals/switches');
const jobScope = require('../deals/scope');
const places = require('../deals/places');
const eligibility = require('../gigEligibility');
const flags = require('../featureFlagService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { isBlocked } = require('../blockService');
const { checkHomePermission } = require('../../utils/homePermissions');
const { hydrateListingCreatorIdentities, serializeTaskPerson, loadTaskPersonName } = require('../../utils/listingCreatorIdentity');

const FLAG = 'book_again';
const RULES = { answer_hours: 24, furthest_days: 180, shortest_minutes: 15, longest_minutes: 1440, changes: 1 };
// The list of past helpers looks back as far (GET /gigs/rebookable).
const RECENT_MS = 180 * 24 * 60 * 60 * 1000;
const LISTED_MS = 30 * 24 * 60 * 60 * 1000;
const LIVE = ['pending', 'countered'];

const SAID = {
  NOT_FOUND: [404, 'This request could not be found.'],
  // Never why: that is the other person's own.
  UNAVAILABLE: [409, 'This can’t be asked right now. Your past job and receipt haven’t changed. You can post a new task, or try again later.'],
  ALREADY_ASKED: [409, 'You already asked. Nobody else can see it.'],
  TOO_MANY: [429, 'You asked several times this week. Try again in a few days, or post a new task.'],
  PAST: [400, 'Choose a time that is still ahead.'],
  TOO_FAR: [400, 'Choose a day within the next six months.'],
  LENGTH: [400, 'Choose a length between 15 minutes and 24 hours.'],
  PRICE: [400, 'Enter a price.'],
  PAYMENT_REQUIRED: [409, 'A visit with a price can’t be asked for here yet. Nothing was sent, held or charged.'],
  SAME: [400, 'Change the time, the length or the price first.'],
  ONCE: [409, 'A change can be suggested only once. You can still say yes or no.'],
  CHANGED: [409, 'This request changed meanwhile. Look at it again.'],
  OVER: [409, 'This request has ended.'],
  NOT_YOURS: [409, 'The other person answers next.'],
  BUSY: [409, 'That time is taken in the helper’s calendar. Nothing was booked.'],
};
const fail = (code, more) => new DealError(SAID[code][0], code, SAID[code][1], more);
const unread = (what, error) => {
  logger.warn('book_again.unread', { what, error: error.message });
  return new DealError(503, 'BOOK_AGAIN_UNAVAILABLE', 'We couldn’t check this right now. Please try again.');
};
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw unread(name, error);
  return data;
}

const isOn = (user) => (isLaunchFeatureEnabled('open_gigs') ? flags.isFeatureEnabled(FLAG, user) : Promise.resolve(false));
const same = (a, b) => Boolean(a) && Boolean(b) && String(a) === String(b);
const minutesOf = (gig) => Math.round(Number(gig.estimated_duration) * 60) || null;

// ─── What the two read ─────────────────────────────────────────────────────

/** The one they ask or were asked by, as tasks name people. `near`: also how far the visit is from the helper's own home. */
async function personOf(userId, readerId, gig = null) {
  if (!userId) return null;
  const holder = { user_id: userId };
  await hydrateListingCreatorIdentities(holder);
  const shown = serializeTaskPerson(holder.creator);
  if (!shown) return null;
  const person = { id: userId, name: await loadTaskPersonName(userId, shown.displayName, readerId), handle: shown.handle || null, photo_url: shown.avatarUrl || null };
  if (!gig) {
    const { data, error } = await db.from('User').select('average_rating, review_count').eq('id', userId).maybeSingle();
    if (error) throw unread('rating', error);
    return { ...person, rating: Number(data?.review_count) > 0 ? data.average_rating : null, reviews: Number(data?.review_count) || 0 };
  }
  const [verified, home] = await Promise.all([require('../dispatch/homes').verifiedHomeIds(userId).catch(() => []), places.homeOf(readerId).catch(() => null)]);
  return { ...person, verified_home: verified.length > 0, miles: home ? places.wholeMiles(places.milesBetween(home, places.shownPoint(gig))) : null };
}

const sourceCard = (gig) => gig && { id: gig.id, title: gig.title, price: Number(gig.price), done_at: gig.owner_confirmed_at || gig.worker_completed_at };
async function sourceOf(id) {
  if (!id) return null;
  const { data, error } = await db.from('Gig').select('id, title, price, owner_confirmed_at, worker_completed_at').eq('id', id).maybeSingle();
  if (error) throw unread('source', error);
  return sourceCard(data);
}

/** What the job includes and what one brings, as the task's page lists it; null for a task from before that list. */
const includes = (gig) => jobScope.requirementRows(gig) || null;
/** What was told about the earlier visit alone and isn't taken along: how to get in, and details of people and dates. */
function leftOut(gig) {
  const has = (value) => (typeof value === 'string' ? Boolean(value.trim()) : Boolean(value) && Object.keys(value).length > 0);
  return [
    [gig.access_notes || gig.logistics_details?.accessInstructions || gig.pickup_notes || gig.dropoff_notes, 'access', 'How to get in'],
    [gig.special_instructions, 'instructions', 'Special instructions'],
    [gig.care_details, 'care', 'What you wrote about who is cared for'],
    [gig.event_details, 'event', 'The event’s hours and details'],
    [gig.remote_details, 'remote', 'What to hand in'],
    [gig.urgent_details, 'urgent', 'Details of the urgent request'],
    [gig.attachments, 'photos', 'Photos'],
  ].filter(([value]) => has(value)).map(([, key, label]) => ({ key, label }));
}
/** What a price may be today. The page says it before anything is filled in. */
const paid = () => ({ allowed: false, until: null, line: 'A visit with a price can’t be asked for here yet.' });

function stateOf(gig, blocked, now = Date.now()) {
  const details = gig.direct_invite_details || {};
  const status = gig.direct_invite_status;
  const counter = gig.direct_invite_counter && !gig.direct_invite_counter.taken_back ? gig.direct_invite_counter : null;
  if (status === 'accepted') return { state: 'booked' };
  if (status === 'ended' || (blocked && LIVE.includes(status))) return { state: 'ended' };
  if (status === 'expired' || (LIVE.includes(status) && !(Date.parse(gig.direct_invite_expires_at) > now))) return { state: 'no_answer', by: counter ? 'poster' : 'helper' };
  if (status === 'withdrawn') return { state: 'taken_back', by: details.ended_by };
  if (status === 'declined') return { state: details.ended_by === 'poster' ? 'passed' : 'declined', by: details.ended_by };
  return status === 'countered' ? { state: 'suggested' } : { state: 'asked' };
}
function canDo(gig, state, helper) {
  if (state === 'asked') return helper ? ['yes', 'no', ...(gig.direct_invite_counter ? [] : ['suggest'])] : ['take_back'];
  if (state === 'suggested') return helper ? ['take_back'] : ['yes', 'no'];
  return [];
}

/** One request as one of the two reads it. */
async function view(gig, readerId) {
  const helper = same(gig.preferred_helper_id, readerId);
  const otherId = helper ? gig.user_id : gig.preferred_helper_id;
  const blocked = otherId ? await isBlocked(readerId, otherId) : false;
  const { state, by = null } = stateOf(gig, blocked);
  const details = gig.direct_invite_details || {};
  const change = gig.direct_invite_counter && !gig.direct_invite_counter.taken_back ? gig.direct_invite_counter : null;
  const live = ['asked', 'suggested'].includes(state);
  const [other, source, hours] = await Promise.all([
    personOf(otherId, readerId, helper ? gig : null), sourceOf(gig.direct_invite_source_id),
    helper && state === 'asked' ? rpc('gig_request_hours', { p_helper_id: readerId, p_gig_id: gig.id, p_start: gig.scheduled_start, p_minutes: minutesOf(gig) }) : null,
  ]);
  const asked = details.asked || { start: gig.scheduled_start, minutes: minutesOf(gig), price: Number(gig.price) };
  // Across a block the other's own words stay away, as on a task.
  const words = (text, mine) => (text && (mine || !blocked) ? text : null);
  return {
    id: gig.id, version: gig.direct_invite_version, role: helper ? 'helper' : 'poster', state, ended_by: by, can: canDo(gig, state, helper),
    title: gig.title, description: gig.description, category: gig.category, includes: includes(gig), items: Array.isArray(gig.items) ? gig.items : [],
    asked: { start: asked.start, minutes: asked.minutes, price: Number(asked.price) }, time_zone: places.gigZone(gig),
    answer_by: live ? gig.direct_invite_expires_at : null, ended_at: live || state === 'booked' ? null : gig.direct_invite_expires_at,
    change: change ? { start: change.start, minutes: change.minutes, price: Number(change.price), note: words(change.note, helper) } : null,
    change_used: Boolean(gig.direct_invite_counter),
    note: words(details.note, !helper),
    answer: state === 'declined' ? { reason: details.reason || null, note: words(details.answer_note, helper) } : null,
    // Booked: the ordinary task, for as long as they are part of it.
    agreed: state === 'booked' ? { start: gig.scheduled_start, minutes: minutesOf(gig), price: Number(gig.price) } : null,
    task_id: state === 'booked' && (!helper || same(gig.accepted_by, readerId)) ? gig.id : null,
    other, source, same_place: true, your_time: hours,
    cancellation_policy: gig.cancellation_policy || 'standard', can_ask_again: !helper && ['declined', 'passed', 'no_answer', 'taken_back'].includes(state), created_at: gig.created_at,
  };
}

/** The request of one of the two, as it stands in the database; 404 for everybody else. */
async function load(id, readerId) {
  if (!isUuid(id)) throw fail('NOT_FOUND');
  const { data, error } = await db.from('Gig').select('*').eq('id', id).gt('direct_invite_version', 0).maybeSingle();
  if (error) throw unread('request', error);
  if (!data || !(same(data.user_id, readerId) || same(data.preferred_helper_id, readerId))) throw fail('NOT_FOUND');
  return data;
}
const read = async (user, id) => view(await load(id, user.id), user.id);

/** What waits for an answer, and what ended in the last month. A booked visit is among the person's ordinary tasks. */
async function list(user) {
  const since = new Date(Date.now() - LISTED_MS).toISOString();
  const of = (column) => db.from('Gig').select('*').eq(column, user.id).gt('direct_invite_version', 0).neq('direct_invite_status', 'accepted')
    .gte('updated_at', since).order('created_at', { ascending: false }).limit(30);
  const [sent, received] = await Promise.all([of('user_id'), of('preferred_helper_id')]);
  if (sent.error || received.error) throw unread('requests', sent.error || received.error);
  const [asPoster, asHelper] = await Promise.all([sent.data, received.data].map((rows) => Promise.all(rows.map((gig) => view(gig, user.id)))));
  return { sent: asPoster, received: asHelper };
}

// ─── Asking ────────────────────────────────────────────────────────────────

async function ownFinished(user, sourceId) {
  if (!isUuid(sourceId) || !(await isOn(user))) throw fail('NOT_FOUND');
  // The person themselves. A business's finished task has no one person to answer for it, so it isn't asked from here.
  const { data, error } = await db.from('Gig').select('*').eq('id', sourceId).eq('user_id', user.id).eq('status', 'completed').not('accepted_by', 'is', null).maybeSingle();
  if (error) throw unread('source', error);
  if (!data) throw fail('NOT_FOUND');
  return data;
}
/** Whether the helper can do this work, and the poster still has the place. Nothing here says which of it failed. */
async function stands(source, work) {
  const [licence, home] = await Promise.all([
    eligibility.licenceRefusal(source.accepted_by, work),
    source.origin_home_id ? checkHomePermission(source.origin_home_id, source.user_id, 'home.view') : { hasAccess: true },
  ]);
  if (licence?.status === 503) throw new DealError(503, licence.body.code, licence.body.error);
  return !licence && home.hasAccess === true;
}
const allowed = (source) => rpc('gig_request_allowed', { p_source_id: source.id, p_poster_id: source.user_id, p_helper_id: source.accepted_by });
const recent = (source) => Date.parse(source.owner_confirmed_at) > Date.now() - RECENT_MS;

/** The page before asking: who, what it starts from, and what can't be asked. */
async function page(user, sourceId) {
  const source = await ownFinished(user, sourceId);
  const { data: open, error } = await db.from('Gig').select('id').eq('direct_invite_source_id', source.id).in('direct_invite_status', LIVE)
    .gt('direct_invite_expires_at', new Date().toISOString()).limit(1).maybeSingle();
  if (error) throw unread('open request', error);
  const ok = recent(source) && (await allowed(source)) === true && await stands(source, source);
  const helper = await personOf(source.accepted_by, user.id);
  return {
    can_ask: ok && !open, request_id: open?.id || null, refusal: ok ? null : { code: 'UNAVAILABLE', line: SAID.UNAVAILABLE[1] },
    helper, source: sourceCard(source),
    start_from: { title: source.title, description: source.description, category: source.category, includes: includes(source), minutes: minutesOf(source), price: Number(source.price) },
    left_out: leftOut(source), same_place: true, time_zone: places.gigZone(source), cancellation_policy: source.cancellation_policy || 'standard',
    paid: paid(), rules: RULES,
  };
}

async function ask(user, sourceId, body, again = false) {
  const source = await ownFinished(user, sourceId);
  // Sent before, and the answer got lost: what the two can do meanwhile changes nothing of it.
  const { data: sent, error } = await db.from('Gig').select('id').eq('id', body.request_id).eq('user_id', user.id).eq('direct_invite_source_id', source.id).maybeSingle();
  if (error) throw unread('request', error);
  const work = { ...source, title: body.title || source.title, description: body.description || source.description };
  if (!sent) {
    const grown = await eligibility.adultRefusal(user.id, 'ask for help');
    if (grown) throw new DealError(grown.status, grown.body.code, grown.body.error);
    if (!(await stands(source, work))) throw fail('UNAVAILABLE');
  }
  const requirements = body.requirements !== undefined && await scopeOn(user) ? jobScope.cleanRequirements(body.requirements, source.category) : source.requirements;
  const done = await rpc('send_gig_request', { p_id: body.request_id, p_source_id: source.id, p_poster_id: user.id, p_terms: {
    title: work.title, description: work.description, requirements: requirements ?? null, start: body.start, minutes: body.minutes, price: body.price, note: body.note || null } });
  if (done.error === 'JUST_ENDED' && !again) { await sweep(); return ask(user, sourceId, body, true); }
  if (done.error) throw fail(SAID[done.error] ? done.error : 'CHANGED', done.request ? { request_id: done.request.id } : undefined);
  if (done.first) await tell(done.request, 'helper', 'asked');
  return { first: done.first, request: await view(done.request, user.id) };
}

/** @param {'yes'|'no'|'suggest'|'take_back'} body.answer */
async function answer(user, id, body) {
  const before = await load(id, user.id);
  const helper = same(before.preferred_helper_id, user.id);
  if (body.answer === 'yes' && helper && LIVE.includes(before.direct_invite_status)) {
    // The words or their licence may have changed since. What is already theirs to answer is asked in the database.
    const grown = await eligibility.adultRefusal(user.id, 'say yes to a visit');
    if (grown) throw new DealError(grown.status, grown.body.code, grown.body.error);
    const licence = await eligibility.licenceRefusal(user.id, before);
    if (licence) throw new DealError(licence.status, licence.body.code, licence.body.error);
  }
  const done = await rpc('answer_gig_request', { p_id: id, p_actor_id: user.id, p_version: body.version, p_answer: body.answer, p_details: {
    start: body.start ?? null, minutes: body.minutes ?? null, price: body.price ?? null, note: body.note || null,
    // "I'd rather not say" is no reason at all, for the poster and in the row.
    reason: ['busy', 'break'].includes(body.reason) ? body.reason : null } });
  if (done.error) {
    if (done.ended) await tell(done.request, helper ? 'poster' : 'helper', 'ended');
    throw fail(SAID[done.error] ? done.error : 'CHANGED', done.request ? { request: await view(done.request, user.id) } : undefined);
  }
  if (done.first) {
    await tell(done.request, helper ? 'poster' : 'helper', { yes: 'booked', no: helper ? 'declined' : 'passed', suggest: 'suggested', take_back: 'taken_back' }[body.answer]);
    if (body.answer === 'yes') require('../liveCards').followTask(id, 'status-change');
  }
  return { first: done.first, request: await view(done.request, user.id) };
}

// ─── One notice for each step ──────────────────────────────────────────────

/** "Sat, Jan 16, 9 AM", by the clock where the visit is. */
function at(value, timeZone) {
  return new Date(value).toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\u202f/g, ' ');
}
/** What the other one reads. Neither what somebody wrote, nor a place, nor why it ended stands in a notice. */
function noticeFor(gig, event, name) {
  const zone = places.gigZone(gig);
  const title = `“${gig.title}”`;
  const when = at(gig.scheduled_start, zone);
  const until = gig.direct_invite_expires_at && at(gig.direct_invite_expires_at, zone);
  const change = gig.direct_invite_counter && at(gig.direct_invite_counter.start, zone);
  return {
    asked: [`${name} asks you again`, `${title} on ${when}. Only you were asked. Answer by ${until}.`],
    suggested: [`${name} suggests a change: ${title}`, `They can do ${change}. Nothing is booked until you say yes. Answer by ${until}.`],
    booked: [`${name} said yes: ${title}`, `You two agreed on ${when}.`],
    declined: [`${name} can’t make it: ${title}`, `Nobody is booked for ${when}. You can ask for another date, or look for somebody else.`],
    passed: [`${name} said no to your change: ${title}`, 'This request has ended, and nothing was booked.'],
    taken_back: gig.direct_invite_status === 'pending'
      ? [`${name} took back the change: ${title}`, `They can still say yes to ${when}, until ${until}.`]
      : [`${name} took this request back: ${title}`, 'Nothing was booked.'],
    no_answer_helper: [`${name} didn’t answer in time: ${title}`, `Nobody is booked for ${when}. You can ask for another date, or look for somebody else.`],
    no_answer_poster: [`${name} didn’t answer in time: ${title}`, 'This request has ended, and nothing was booked.'],
    ended: [`A request has ended: ${title}`, 'Nothing was booked.'],
  }[event];
}
async function tell(gig, side, event) {
  try {
    const [userId, otherId] = side === 'helper' ? [gig.preferred_helper_id, gig.user_id] : [gig.user_id, gig.preferred_helper_id];
    if (!userId || (otherId && await isBlocked(userId, otherId))) return;
    const name = otherId ? await loadTaskPersonName(otherId, side === 'helper' ? 'The poster' : 'Your helper', userId) : 'Your helper';
    const [title, body] = noticeFor(gig, event, name);
    await require('../notificationService').createNotification({ userId, type: 'gig_request', icon: '🗓️', title, body,
      link: event === 'booked' ? `/gigs/${gig.id}` : `/gigs/requests/${gig.id}`, metadata: { gig_request_id: gig.id, event },
      idempotencyKey: `gig-request:${gig.id}:${gig.direct_invite_version}:${userId}` });
  } catch (err) {
    logger.warn('Somebody was not told about a private request', { requestId: gig.id, event, error: err.message });
  }
}

/** What the clock does: a request that nobody answered in time is over, and whoever waited for the answer reads it. */
async function sweep() {
  const rows = await rpc('end_gig_requests', { p_limit: 100 });
  for (const { request, waited_for: waited } of rows || []) {
    // eslint-disable-next-line no-await-in-loop -- one after the other: there are few
    await tell(request, waited === 'helper' ? 'poster' : 'helper', request.direct_invite_status === 'ended' ? 'ended' : waited === 'helper' ? 'no_answer_helper' : 'no_answer_poster');
  }
  return { ended: rows?.length || 0 };
}

// ─── Every other door ──────────────────────────────────────────────────────

let everUsed = false;
let firstLook = null;
/** Whether there can be a private visit at all: until the switch was on once, nothing more is read for a task. */
async function inUse() {
  if (everUsed) return true;
  const flag = await flags.getFlag(FLAG);
  if (flag && (flag.enabled_globally || flag.enabled_for_internal_team || flag.beta_user_ids?.length)) { everUsed = true; return true; }
  firstLook = firstLook || db.from('Gig').select('id').not('direct_invite_status', 'is', null).limit(1).then(({ data, error }) => {
    if (error) { firstLook = null; return true; }
    everUsed = data.length > 0;
    return everUsed;
  });
  return firstLook;
}

/**
 * Before every route of a task by its id (/api/gigs/<id>…). A request that waits, or came to nothing, is found at none of them,
 * by nobody: it has its own. An agreed private visit is found there by its two people alone, also by a helper who left it: what
 * they may still do is for the route to say. One read by the primary key.
 */
async function guard(req, res, next) {
  const { gigId } = req.params;
  const missing = () => res.status(404).json({ error: 'Gig not found' });
  try {
    if (!isUuid(gigId) || !(await inUse())) return next();
    const { data: gig, error } = await db.from('Gig').select('user_id, accepted_by, preferred_helper_id, status, direct_invite_status, series_occurrence_index').eq('id', gigId).maybeSingle();
    if (error) return res.status(503).json({ error: 'This task could not be loaded. Please try again.' });
    if (!gig || (gig.direct_invite_status == null && gig.series_occurrence_index == null)) return next();
    if (['draft', 'open'].includes(gig.status)) return missing();
    return require('../../middleware/optionalAuth')(req, res, async (err) => {
      if (err) return next(err);
      // Who asks isn't known for a moment: the route's own check answers that as it always does.
      if (!req.user) return req.authRejected || req.authUnavailable ? next() : missing();
      try {
        const side = await require('../gigSides').sideOf(gig, req.user.id);
        return side.isPoster || side.isWorker || same(gig.preferred_helper_id, req.user.id) ? next() : missing();
      } catch (failed) { return next(failed); }
    });
  } catch (err) { return next(err); }
}

module.exports = { FLAG, RULES, isOn, page, ask, read, list, answer, sweep, guard };
