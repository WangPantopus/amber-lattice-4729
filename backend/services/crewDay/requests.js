'use strict';

/**
 * A household asks for a street day: of one crew ("Ask this crew for a day"), or of any. One that names no crew goes to the
 * local businesses that do this work (crews.js), as a notice and in their Crew Days; the first to open a day answers it, and
 * so does any crew that opens a day there that it chose to be found by. Pantopus hears too, and looks for a crew where there
 * is none. The household then has an invitation to share, with nobody to chase and no money to collect.
 *
 * A crew hears the street, the service and the note, never who asked or from which house. Three crews hear at a time, and
 * three more a day later while nobody has offered or begun a day. One home is a quiet notice; the second home on a street is
 * the one alert.
 *
 * What the household said about its request beyond its columns is in `pilot`: `neighbors` (homes near it may see that somebody
 * wants this, never who: off unless they say so), `fit` (interest.fitFrom), `advance` (asked for a month more than 30 days
 * off: crews hear once it is near, and the household said it is still right or three days passed), `still_right_at` and `renewed_at`.
 *
 * What happened to an open request is on its timeline: `request_sent` (who was told), `request_passed` (a business that
 * can't) and `request_started` (a business that set up a day for it). A request of one crew keeps its day in `fulfilled_by`
 * from the draft on; an open one only once a day is open, so a draft nobody opens never holds it.
 */

const { DateTime } = require('luxon');

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const { getBusinessIdsWithPermissions } = require('../../utils/businessPermissions');
const rules = require('./rules');
const store = require('./store');
const streetBlocks = require('./streetBlocks');
const crews = require('./crews');
const notices = require('./notices');
const interest = require('./interest');
const paidRoutes = require('./paidRoutes');

const pool = () => require('./pool');
const reservations = () => require('./reservations');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;
// An open request asked for "any time" is looked for this long.
const OPEN_DAYS = 60;
// It is told this long before it ends, and can keep it open.
const ENDING_DAYS = 3;
// A crew asked by name is reminded after a day; after two the household may ask others too.
const REMIND_AFTER_DAYS = 1;
const ASK_OTHERS_AFTER_DAYS = 2;
// How many crews hear of a request at once.
const CREWS_AT_ONCE = 3;
// A crew that was asked counts as one of them for a day (an hour less, so that the daily look is never a minute early).
const ASKED_FOR_MS = 23 * 60 * 60 * 1000;
const CONFIRM_WAIT_DAYS = 3;
const NAMED_DAYS = 10;

// "123 Maple Lane" → "Maple Lane": the street, never the house.
function streetOf(line) {
  return String(line || '').replace(/^\s*\d+[A-Za-z]?\s+/, '').split(',')[0].trim().slice(0, 80) || 'your street';
}

/** POST /api/crew-days/requests { service, home_id, months, note, business_id? } */
async function create(userId, body = {}) {
  if (!rules.SERVICE_KEYS.includes(body.service)) throw invalid('Pick a service.', 'service');
  const homes = await store.myHomes(userId);
  if (!homes.length) throw new CrewDayError(422, 'HOME_REQUIRED', 'Add your home first.');
  const home = body.home_id ? homes.find((h) => String(h.id) === String(body.home_id)) : homes[0];
  if (!home?.point) throw invalid("We couldn't find that home.", 'home_id');
  const timezone = rules.timezoneFor(home.point.latitude, home.point.longitude);
  const months = interest.monthsFrom(body.months, timezone);
  const note = body.note == null ? null : String(body.note).trim();
  if (note && note.length > 500) throw invalid('Keep the note to 500 characters.', 'note');
  if (body.service === 'other' && !note) throw invalid('Say what work you need, so the right crews hear about it.', 'note');
  const crewId = body.business_id ? String(body.business_id) : null;
  if (crewId) {
    const facts = /^[0-9a-f-]{36}$/i.test(crewId) ? (await store.crewFacts([crewId])).get(crewId) : null;
    if (!facts?.published || await blockService.isBlocked(userId, crewId)) throw invalid("That crew isn't taking requests right now.", 'business_id');
    if ((await require('./days').crewAccess(crewId, userId)).hasAccess) throw new CrewDayError(409, 'OWN_CREW', 'This is your own business. Create the day instead.');
  }
  // Asked twice (a second tap, or the same thing again): the one that is waiting. "Something else" can be two things.
  let same = supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').eq('created_by', userId).eq('service', body.service).eq('request_home_id', home.id);
  same = crewId ? same.eq('business_user_id', crewId) : same.is('business_user_id', null);
  if (!crewId && body.service === 'other') same = same.eq('request_note', note);
  const { data: waiting } = await same.limit(1).maybeSingle();
  if (waiting) return waiting;
  const street = streetOf(home.line);
  const { data: request, error } = await supabaseAdmin.from('CrewDay').insert({
    kind: 'request', business_user_id: crewId, created_by: userId, service: body.service,
    title: `${rules.SERVICES[body.service].label} on ${street}`.slice(0, 80), street_label: street,
    city: home.city || 'Unknown', state: home.state || 'WA', center_latitude: home.point.latitude,
    center_longitude: home.point.longitude, timezone,
    request_months: months, request_note: note || null, request_home_id: home.id, status: 'requested',
    pilot: { neighbors: body.neighbors === true, fit: interest.fitFrom(body.fit, body.service), ...(!crewId && activeFrom(months, timezone) > rules.todayIn(timezone) ? { advance: true } : {}) },
  }).select('*').single();
  if (error) throw store.unavailable('request_create', error);
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'request_created', visibleTo: 'operator' });
  if (crewId) await notices.requestForCrew(request).catch(() => {});
  else if (active(request)) {
    // The request stands whatever happens here: a crew that wasn't told now is told by the daily look (keepLooking).
    const told = await tell(request).catch((err) => { logger.warn('crewDay.request_not_sent', { requestId: request.id, error: err.message }); return []; });
    await notices.requestNew(request, told.length).catch(() => {});
  }
  return request;
}

// ── A month that is still far off ──────────────────────────────

/** From when crews are asked: 30 days before the first month it names, and at once for any time. */
function activeFrom(months, timezone) {
  if (!months?.length || months.includes('any')) return '';
  return DateTime.fromFormat([...months].sort()[0], 'yyyy-MM', { zone: timezone }).minus({ days: rules.HORIZON_DAYS }).toISODate();
}
/** Whether crews see and hear of it now. One asked before this existed carries no `advance`, and is as it was. */
function active(request, now = new Date()) {
  if (!request.pilot?.advance || request.pilot.still_right_at) return true;
  const from = activeFrom(request.request_months, request.timezone);
  // It was for a later month once and is for any month now.
  if (!from) return true;
  return rules.todayIn(request.timezone, now) >= DateTime.fromISO(from).plus({ days: CONFIRM_WAIT_DAYS }).toISODate();
}
const monthIsClose = (request, now = new Date()) => !active(request, now) && rules.todayIn(request.timezone, now) >= activeFrom(request.request_months, request.timezone);

async function patchPilot(request, fields) {
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ pilot: { ...request.pilot, ...fields }, updated_at: nowIso() }).eq('id', request.id).eq('status', 'requested').eq('updated_at', request.updated_at).select('*').maybeSingle();
  if (error) throw store.unavailable('request_change', error);
  if (!data) throw new CrewDayError(409, 'CHANGED', 'This request just changed. Refresh and try again.');
  return data;
}

/** The person's own request, still waiting. */
async function own(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || String(request.created_by) !== String(userId)) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  if (request.status !== 'requested') throw new CrewDayError(409, 'CHANGED', 'This request was already answered.');
  return request;
}

/** POST /requests/:id/change { neighbors?, still_right?, renew?, months?, fit?, ask_others? }: what its household changes while it waits. */
async function change(requestId, userId, body = {}) {
  let request = await own(requestId, userId);
  if (body.ask_others === true) return askOthers(request, userId);
  const was = active(request);
  const fields = {};
  if (typeof body.neighbors === 'boolean') fields.neighbors = body.neighbors;
  if (body.fit !== undefined) {
    fields.fit = interest.fitFrom(body.fit, request.service, request.pilot?.fit);
    await reservations().mustStillFit(request.service, (await interest.keysOf([request])).get(String(request.id)), userId, fields.fit);
  }
  if (body.renew === true) {
    if (!endsAt(request)) throw invalid('Only a request for any month is kept open longer.', 'renew');
    fields.renewed_at = nowIso();
  }
  if (body.still_right === true) fields.still_right_at = nowIso();
  if (body.months !== undefined) {
    const months = interest.monthsFrom(body.months, request.timezone);
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ request_months: months, updated_at: nowIso() }).eq('id', request.id).eq('updated_at', request.updated_at).select('*').maybeSingle();
    if (error) throw store.unavailable('request_months', error);
    if (!data) throw new CrewDayError(409, 'CHANGED', 'This request just changed. Refresh and try again.');
    request = data;
    if (activeFrom(months, request.timezone) > rules.todayIn(request.timezone)) Object.assign(fields, { advance: true, still_right_at: null });
    // Whoever picks a month that is near, or any, has just said that it is right.
    else if (request.pilot?.advance) fields.still_right_at = nowIso();
  }
  if (!Object.keys(fields).length && body.months === undefined) throw invalid('Nothing to change.');
  if (Object.keys(fields).length) request = await patchPilot(request, fields);
  if (!was && active(request) && !request.business_user_id) await tell(request, (await storiesOf([request.id])).get(String(request.id))).catch((err) => logger.warn('crewDay.request_not_sent', { requestId: request.id, error: err.message }));
  return request;
}

/** A crew asked by name hasn't answered: its household lets the other local crews see it too. */
async function askOthers(request, userId) {
  if (!request.business_user_id) return request;
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ business_user_id: null, updated_at: nowIso() }).eq('id', request.id).eq('status', 'requested').is('fulfilled_by', null).select('*').maybeSingle();
  if (error) throw store.unavailable('request_open', error);
  if (!data) throw new CrewDayError(409, 'CHANGED', 'The crew is already setting up your day.');
  await store.addEvent({ day: data, actorUserId: userId, actorRole: 'household', kind: 'request_opened_up', data: { business_user_id: request.business_user_id }, visibleTo: 'operator' });
  if (active(data)) await tell(data).catch((err) => logger.warn('crewDay.request_not_sent', { requestId: data.id, error: err.message }));
  return data;
}

// ── An open request's own story ────────────────────────────────

const noStory = () => ({ told: new Set(), toldAt: new Map(), passed: new Set(), offered: new Set(), started: new Map(), again: false });
/** What happened to these requests so far: request id → { told, passed, offered: business ids, toldAt: business id → when, started: business id → the day it still has for it }. */
async function storiesOf(ids) {
  const stories = new Map(ids.map((id) => [String(id), noStory()]));
  if (!ids.length) return stories;
  const pages = await Promise.all(crews.chunks(ids, 100).map((some) => supabaseAdmin.from('CrewDayEvent').select('crew_day_id, kind, data, created_at').in('crew_day_id', some)
    .in('kind', ['request_sent', 'request_passed', 'request_started', 'offer_sent', 'offer_chosen', 'offer_unchosen']).order('created_at').limit(1000)));
  for (const { error } of pages) if (error) throw store.unavailable('request_stories', error);
  for (const { crew_day_id: id, kind, data: d, created_at: at } of pages.flatMap((page) => page.data || [])) {
    const story = stories.get(String(id));
    if (kind === 'request_sent') for (const crew of d.business_user_ids || []) { story.told.add(String(crew)); story.toldAt.set(String(crew), at); }
    if (kind === 'offer_sent') story.offered.add(String(d.business_user_id));
    if (kind === 'request_passed') story.passed.add(String(d.business_user_id));
    if (kind === 'offer_chosen' || kind === 'offer_unchosen') story.again = d.again === true;
    if (kind === 'request_started') story.started.set(String(d.business_user_id), String(d.crew_day_id));
  }
  // A day that was called off, or whose date went by as a draft, is no answer any more: the crew can start again.
  const days = await store.daysById([...stories.values()].flatMap((story) => [...story.started.values()]));
  for (const { started } of stories.values()) {
    for (const [crew, id] of started) {
      const day = days.get(id);
      if (!day || day.status === 'cancelled' || (rules.NOT_OPENED.includes(day.status) && day.service_date < rules.todayIn(day.timezone))) started.delete(crew);
    }
  }
  return stories;
}

/** How many more crews may be asked now: three at most have it before them at once. One that answered, or was asked a day ago, no longer counts. */
function roomFor(story, now = Date.now()) {
  const waiting = [...story.told].filter((id) => !story.passed.has(id) && !story.offered.has(id) && !story.started.has(id) && now - Date.parse(story.toldAt.get(id)) < ASKED_FOR_MS);
  return Math.max(0, CREWS_AT_ONCE - waiting.length);
}

/** Tells the next few local crews that do this work and haven't heard yet, best first. Answers the ones told now. */
async function tell(request, story = noStory(), { homes = 1 } = {}) {
  const room = roomFor(story);
  if (!room) return [];
  const found = (await crews.forRequest(request, { limit: CREWS_AT_ONCE + story.told.size + story.passed.size })).filter((crew) => !story.told.has(crew.id) && !story.passed.has(crew.id)).slice(0, room);
  return sendTo(request, found, { homes });
}
/** Asks exactly these crews, in this order. */
async function sendTo(request, found, { homes = 1, byUserId = null } = {}) {
  if (!found.length) return [];
  // Written first, so that a stop halfway never tells the same crew twice.
  await store.addEvent({ day: request, actorUserId: byUserId, actorRole: byUserId ? 'operator' : 'system', kind: 'request_sent', data: { business_user_ids: found.map((crew) => crew.id) }, visibleTo: 'operator' });
  for (const crew of found) await notices.requestNearby(request, crew.id, crews.distanceText(crew.meters), { homes }).catch(() => {}); // eslint-disable-line no-await-in-loop
  return found;
}

/** The second home on a street: the crews that heard quietly hear once more, and the next few with them. Once for a request. */
async function secondHome(request) {
  if (!active(request)) return;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', request.id).eq('kind', 'request_second_home').limit(1);
  if (error || data.length) return;
  await store.addEvent({ day: request, actorRole: 'system', kind: 'request_second_home', visibleTo: 'operator' });
  const story = (await storiesOf([request.id])).get(String(request.id));
  const again = (await crews.forRequest(request, { limit: story.told.size || CREWS_AT_ONCE })).filter((crew) => story.told.has(crew.id) && !story.passed.has(crew.id));
  for (const crew of again) await notices.requestNearby(request, crew.id, crews.distanceText(crew.meters), { homes: 2 }).catch(() => {}); // eslint-disable-line no-await-in-loop
  if (!again.length) await tell(request, story, { homes: 2 });
}

const openRequests = () => supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('business_user_id', null);

/** The open requests this business could answer, nearest first: [{ request, meters }]. */
async function openFor(businessUserId) {
  const place = await crews.placeOf(businessUserId);
  if (!place) return [];
  const { data, error } = await crews.inReach(openRequests(), place).order('created_at', { ascending: false }).limit(300);
  if (error) throw store.unavailable('open_requests', error);
  const mine = await crews.mayAnswer(businessUserId, place, (data || []).filter((request) => active(request)));
  const stories = await storiesOf(mine.map(({ request }) => request.id));
  const id = String(businessUserId);
  // One it already set up a day for shows as that day.
  return mine.filter(({ request }) => {
    const story = stories.get(String(request.id));
    return !story.passed.has(id) && !story.started.has(id);
  });
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where a request that is still waiting stands, for its household: a few words, and what happens next. */
// After a choice that was lifted: all that any home of the street reads of it.
const AGAIN = 'The street can choose again. ';
function waitingText(request, crew, story, offers = []) {
  if (request.fulfilled_by) return ['The crew is setting up your day', "We'll tell you as soon as it opens."];
  const checking = offers.find((offer) => offer.status === 'chosen');
  if (checking) return [`${checking.crew?.name || 'The crew'} is checking its calendar`, checking.waits_for_pantopus ? 'Nothing is booked and no money moves. Pantopus still looks for somebody on duty that day. Then the crew has a few hours to answer.' : `Nothing is booked and no money moves. They answer by ${checking.confirm_by_text}.`];
  const pending = offers.filter((offer) => offer.status === 'pending');
  // In a pool a crew's day opens beside the other offers.
  const open = offers.filter((offer) => offer.open_day);
  if (open.some((offer) => offer.open_day.booking_id)) return ['Your visit is on a day that\'s open', 'Its own page has your total and what happens next.'];
  if (open.length) return [open.length > 1 ? `${open.length} days are open` : 'A day is open', `Check your total, and reserve if you still want it.${pending.length ? ` ${count(pending.length, 'more offer waits', 'more offers wait')} for your answer.` : ''}`];
  const why = pending.some((offer) => offer.can.choose) ? null : pending.find((offer) => offer.choose_text)?.choose_text;
  const again = story.again ? AGAIN : '';
  if (pending.length) return [count(pending.length, 'offer'), why ? `${again}Compare the days and prices. ${why}` : `${again}Compare the days and prices, then ask one crew to confirm. Every home still books for itself.`];
  if (monthIsClose(request)) return [`${interest.monthsText(request.request_months)} is close. Still right?`, 'Check your home and months, so crews see current details.'];
  if (!active(request)) return ['Saved for later', `We ask crews from ${rules.formatDay(activeFrom(request.request_months, request.timezone))}.`];
  if (crew && Date.now() - Date.parse(request.created_at) > ASK_OTHERS_AFTER_DAYS * DAY_MS) return [`${crew.name} hasn't answered`, 'They had 48 hours. You can ask other local crews too, or keep waiting.'];
  if (crew) return ['Waiting for the crew', null];
  if (story.started.size) return ['A crew is setting up a day', "We'll tell you as soon as it opens."];
  const heard = [...story.told].filter((id) => !story.passed.has(id)).length;
  if (heard) return [`Sent to ${count(heard, 'local crew')}`, "They see your street and what you need, not your name or house. We'll tell you when one opens a day."];
  if (story.told.size) return ['Looking for a crew', "The crews near you can't come this time. We're still looking, and any new one will hear about your street."];
  return ['Looking for a crew', "No crew near you does this on Pantopus yet. We're looking for one, and any that joins will hear about your street."];
}

/** A request as its household sees it. `crew` and `day`: who was asked, and the day that answered it. `apart`: a day this person can't book (./streetBlocks.js), so it isn't linked. */
function card(request, crew = null, day = null, story = noStory(), { offers = [], homes = 1, no = null, apart = false } = {}) {
  // Its day was called off: it is waiting again (the clock says so on the row within minutes).
  const again = request.status === 'offer_ready' && day?.status === 'cancelled';
  const [waiting, next] = again ? ['Looking again', "That day was called off. We'll tell you when another one opens."]
    : request.status === 'requested' ? waitingText(request, crew, story, offers) : apart ? [null, 'You can ask for a day of your own.'] : [];
  // Ended by nobody: no crew came, or the one asked never answered.
  const unanswered = crew ? 'No answer' : 'No crew this time';
  const status = { requested: waiting, offer_ready: again ? waiting : apart ? 'This street has its day' : 'Your day is open', no_crew: request.reviewed_by ? "Can't make it this time" : unanswered }[request.status];
  return {
    id: request.id, title: request.title, service: request.service, service_label: (rules.SERVICES[request.service] || rules.SERVICES.other).label,
    street_label: request.street_label, city: request.city, state: request.state, months: request.request_months || [], note: request.request_note,
    // The line under the state: the crew's own words once answered; before that, what happens next.
    status: again ? 'requested' : request.status, status_text: status, answer_note: next || request.review_note, answered_at: request.reviewed_at, created_at: request.created_at,
    crew: crew ? store.publicCrew(crew) : null,
    offer: day && !apart && ['open', 'in_progress'].includes(day.status) ? { crew_day_id: day.id, code: day.share_code, title: day.title } : null,
    neighbors: request.pilot?.neighbors === true, fit: request.pilot?.fit || {}, homes_text: interest.bandText(homes), offers, last_no: request.status === 'requested' ? no : null, months_text: interest.monthsText(request.request_months),
    ends_text: request.status === 'requested' && endsAt(request) ? `Ends ${rules.formatDay(endsAt(request).toISODate())}` : null,
    can: {
      ask_others: Boolean(crew) && request.status === 'requested' && !request.fulfilled_by && Date.now() - Date.parse(request.created_at) > ASK_OTHERS_AFTER_DAYS * DAY_MS,
      still_right: request.status === 'requested' && monthIsClose(request), renew: request.status === 'requested' && Boolean(endsAt(request)) && endsAt(request).diffNow('days').days <= ENDING_DAYS,
      show_neighbors: request.status === 'requested' && !crew && request.service !== 'other', withdraw: ['requested', 'offer_ready'].includes(request.status),
    },
    steps: stepsOf(request, crew, story, offers, day),
  };
}

/** When a request for any month ends unless its household keeps it open; null for one that names its months. */
const endsAt = (request) => (request.request_months?.includes('any') ? DateTime.fromISO(request.pilot?.renewed_at || request.created_at).setZone(request.timezone).plus({ days: OPEN_DAYS }) : null);

/** What happened and what comes next, in order: [{ title, text, state: done | now | next }]. */
function stepsOf(request, crew, story, offers, day) {
  const at = (iso) => rules.formatDeadline(iso, request.timezone);
  const opened = Boolean(day) && ['open', 'in_progress', 'done'].includes(day.status);
  const chosen = offers.some((offer) => offer.status === 'chosen');
  const live = offers.filter((offer) => ['pending', 'chosen'].includes(offer.status)).length;
  const asked = Boolean(crew) || story.told.size > 0;
  const steps = [['You asked', at(request.created_at), true],
    [crew ? `${crew.name} was asked` : 'Crews were asked', asked ? (crew ? at(request.created_at) : `${count(story.told.size, 'crew')} that ${story.told.size === 1 ? 'covers' : 'cover'} ${request.city}`) : active(request) ? 'None near you yet' : 'Once your month is close', asked],
    ['Offers', opened ? 'One became your day' : live ? count(live, 'offer') : 'None yet', chosen || opened],
    ['A crew confirms its time', opened ? rules.formatDay(day.service_date, { long: true }) : chosen ? 'It is checking its calendar' : 'Only after you choose one', opened], ['You reserve, if you like', 'Your own price and card', false]];
  const now = steps.findIndex(([, , done]) => !done);
  return steps.map(([title, text], i) => ({ title, text, state: i < now ? 'done' : i === now ? 'now' : 'next' }));
}

/** Whether a request still belongs in its household's list: not once its day is over, or they have their own visit on it. */
function stillShown(request, day, visitDayIds) {
  if (request.status !== 'offer_ready') return true;
  return Boolean(day) && ['open', 'in_progress', 'cancelled'].includes(day.status) && !visitDayIds.has(String(day.id));
}

const NEAR_EACH_OTHER_M = rules.RADIUS_M.max;
const pointOf = (r) => ({ latitude: Number(r.center_latitude), longitude: Number(r.center_longitude) });

const sameStreet = (a, b) => a.service === b.service && a.street_label.toLowerCase() === b.street_label.toLowerCase()
  && rules.distanceMeters(pointOf(a), pointOf(b)) <= NEAR_EACH_OTHER_M;

/** The open requests a business could answer, as streets: homes that want the same work on one street are one, answered together. */
function byStreet(open) {
  const streets = [];
  for (const one of open) {
    const street = one.request.service === 'other' ? null : streets.find((s) => sameStreet(s[0].request, one.request));
    if (street) street.push(one); else streets.push([one]);
  }
  return streets;
}

/**
 * The streets of a pool (./pool.js) where this crew has an offer that runs, with every request that was there when it offered and that it isn't shown any more, for example
 * because whoever asked has a block with it. The offer is the whole street's: the crew keeps reading the street for the other homes, and neither a number nor a missing
 * line tells it what happened. A request made later stays hidden.
 */
async function runningIn(businessUserId, open) {
  if (!pool().takesPart(businessUserId)) return [];
  const pending = `and(status.eq.pending,expires_at.gt.${new Date().toISOString()})`;
  const running = (which) => supabaseAdmin.from('CrewDayProposal').select('created_at, request:request_id!inner(*)').eq('business_user_id', businessUserId).or(which).limit(100);
  let { data, error } = await running(`${pending},and(status.eq.chosen,pooled.is.true)`);
  // A database from before the trips that fill themselves (./tripGroups.js) has none of them.
  if (error?.code === '42703') ({ data, error } = await running(pending));
  if (error) throw store.unavailable('crew_pool_offers', error);
  const [known, missing] = [new Set(open.map((one) => String(one.request.id))), new Map()];
  for (const offer of data.filter(({ request }) => pool().isPooled(request))) {
    // eslint-disable-next-line no-await-in-loop -- a few offers of one crew
    for (const request of await pool().street(offer.request)) if (!known.has(String(request.id)) && (request.id === offer.request.id || request.created_at <= offer.created_at)) missing.set(String(request.id), request);
  }
  const point = missing.size ? await crews.placeOf(businessUserId) : null;
  return [...missing.values()].map((request) => ({ request, meters: point ? rules.distanceMeters(point, pointOf(request)) : 0 }));
}

/** Streets that have another crew's day by now, while this crew's own offer there still runs: it is in line should that day be called off, and may take it back. */
async function besideOthers(businessUserId) {
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('request:request_id!inner(*)').eq('business_user_id', businessUserId).eq('status', 'pending').gt('expires_at', new Date().toISOString())
    .not('request.fulfilled_by', 'is', null).limit(100);
  if (error) throw store.unavailable('crew_other_offers', error);
  const all = [...new Map(data.map(({ request }) => [String(request.id), request])).values()].filter((request) => !pool().isPooled(request));
  // Whoever asked and has a block with this crew is shown to it no more, here as in the rest of its list.
  const blocks = await streetBlocks.between(all.map((request) => request.created_by).filter(Boolean), [businessUserId]);
  const tied = all.filter((request) => !request.created_by || !blocks.has(request.created_by, businessUserId));
  const dayOf = await store.daysById(tied.map((request) => request.fulfilled_by));
  const point = tied.length ? await crews.placeOf(businessUserId) : null;
  return tied.filter((request) => { const day = dayOf.get(String(request.fulfilled_by)); return day && day.status !== 'draft' && String(day.business_user_id) !== String(businessUserId); })
    .map((request) => ({ request, meters: request.business_user_id ? null : point ? rules.distanceMeters(point, pointOf(request)) : 0 }));
}

/**
 * What a crew can answer: the streets that asked for it by name first, then the open ones near it. The street, the service
 * and when, never who asked.
 */
async function waitingFor(businessUserId) {
  const [named, open] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('business_user_id', businessUserId).eq('status', 'requested')
      .is('fulfilled_by', null).order('created_at').limit(50),
    // The crew's own list still opens when the wider look can't be made.
    openFor(businessUserId).catch((err) => { logger.warn('crewDay.open_requests_unread', { businessUserId, error: err.message }); return []; }),
  ]);
  if (named.error) throw store.unavailable('crew_requests', named.error);
  const kept = await runningIn(businessUserId, open);
  // In the order the list has anyway: nearest first, then the newest.
  if (kept.length) { open.push(...kept); open.sort((one, two) => one.meters - two.meters || String(two.request.created_at).localeCompare(String(one.request.created_at))); }
  const beside = await besideOthers(businessUserId).catch((err) => { logger.warn('crewDay.other_offers_unread', { businessUserId, error: err.message }); return []; });
  const everyone = [...named.data, ...open.map((o) => o.request), ...beside.map((o) => o.request)];
  const offersOf = require('./offers');
  const [rows, keys, offers, again] = await Promise.all([interest.rowsOf(everyone.map((r) => r.id)), interest.keysOf(everyone), offersOf.rowsOf(everyone.map((r) => r.id)), offersOf.askedAgain(everyone.map((r) => r.id))]);
  // A choice that was lifted reads as that for the crew too, also before the clock wrote it down.
  const chosen = [...offers.values()].flat().filter((o) => o.status === 'chosen');
  const blocks = await streetBlocks.between(chosen.map((o) => o.chosen_by), chosen.map((o) => o.business_user_id));
  for (const [id, list] of offers) offers.set(id, streetBlocks.afterBlocks(list, blocks));
  // For each offer of its own that still runs: how many homes of that street and around it really fit it (./fits.js).
  const [works, inPool] = [await offersOf.worksFor([...offers.values()].flat().filter((o) => String(o.business_user_id) === String(businessUserId)), await paidRoutes.view('crew')), pool().takesPart(businessUserId)];
  const groupOf = await require('./tripGroups').forCrew([...offers.values()].flat().filter((o) => String(o.business_user_id) === String(businessUserId)), new Map(everyone.map((r) => [String(r.id), r])));
  const aheadOf = await require('./yesAhead').forCrew([...offers.values()].flat().filter((o) => String(o.business_user_id) === String(businessUserId)), new Map(everyone.map((r) => [String(r.id), r])));
  const answered = await offersOf.answeredByOthers(everyone, businessUserId, offers);
  const fitting = await offersOf.fitting([...offers.values()].flat().filter((o) => String(o.business_user_id) === String(businessUserId)), everyone, rows, keys);
  return [...named.data.map((request) => [{ request, meters: null }]), ...byStreet(open).slice(0, 30), ...beside.map((one) => [one])].map((street) => {
    const { request: r, meters } = street[0];
    const asked = street.map((one) => one.request);
    // Other homes that want the same thing within one Crew Day's reach: how full a day there could be.
    const here = interest.homesOf(asked, rows, keys);
    const others = [...interest.homesOf(everyone.filter((o) => !o.fulfilled_by && o.service === r.service && o.service !== 'other' && !asked.includes(o)
      && rules.distanceMeters(pointOf(o), pointOf(r)) <= NEAR_EACH_OTHER_M), rows, keys)].filter((key) => !here.has(key)).length;
    const theirs = asked.flatMap((o) => offers.get(String(o.id)));
    const own_ = theirs.filter((o) => String(o.business_user_id) === String(businessUserId)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    // In a pool it may have one for each request of the street. The newest that still runs stands first, and all that run are there.
    const running = own_.filter(offersOf.isLive);
    const mine = running[running.length - 1] || own_[own_.length - 1] || null;
    const placeFor = (o) => asked.find((one) => one.id === o.request_id) || street[0].request;
    const seen = (o) => ({ ...offersOf.forItsCrew(o, placeFor(o), { answered: answered.get(String(o.request_id)) }), fits_text: fitting.get(String(o.id)) || null, ...(works.get(String(o.id)) || {}), ...(require('./tripGroups').isOn() ? { group: null } : {}), ...(groupOf.get(String(o.id)) || {}), ...(aheadOf.get(String(o.id)) || {}) });
    const live = theirs.filter(offersOf.isLive);
    const months = [...new Set(asked.flatMap((o) => o.request_months || []))];
    const notes = [...new Set(asked.map((o) => rules.withoutContact(o.request_note)).filter(Boolean))].join('\u201D \u201C') || null;
    const told = here.size > 1 ? `${interest.bandText(here.size)} near ${r.street_label} want this. They get your invitation the moment the day opens.`
      : `A home on ${r.street_label} asked for this. They get your invitation the moment the day opens.`;
    const detail = [meters === null ? 'Asked for you by name.' : `${crews.distanceText(meters).replace(/^a/, 'A')} from you. Open to any local crew.`,
      here.size > 1 ? `${interest.bandText(here.size)} here want it.` : null, others ? `${others === 1 ? 'Another home close by wants' : `${interest.band(others)}+ more homes close by want`} the same.` : null];
    return { id: r.id, title: r.title, service: r.service, service_label: (rules.SERVICES[r.service] || rules.SERVICES.other).label,
      street_label: r.street_label, city: r.city, state: r.state, months: months.includes('any') ? ['any'] : months.sort(), created_at: r.created_at,
      // Every app puts quotation marks around it.
      note: notes,
      pooled: asked.some((o) => pool().isPooled(o)), pool: inPool && asked.some((o) => pool().isPooled(o)) ? pool().forOffers() : null,
      fit_text: interest.fitText(asked.flatMap((o) => [o.pilot?.fit, ...(rows.get(String(o.id)) || []).map((row) => row.fit)]), r.service), offer_from: offersOf.firstDates(r),
      // It has another crew's day: it waits for nobody, and only this crew's own offer is left to look at.
      answered: answered.has(String(mine?.request_id)) || beside.some((one) => one.request === r), any_crew: meters !== null, homes: interest.band(here.size), homes_text: interest.bandText(here.size),
      // Only whether there is room for an offer: a crew never learns that another sent one, or its price.
      my_offer: mine && seen(mine), my_offers: asked.some((o) => pool().isPooled(o)) ? running.map(seen).sort((a, b) => a.service_date.localeCompare(b.service_date)) : null, asked_again: Boolean(mine) && again.has(mine.id), can_offer: !running.length && live.length < 3 && !asked.some((o) => o.fulfilled_by) && (inPool || !asked.some((o) => pool().isPooled(o))), detail: detail.filter(Boolean).join(' '),
      // While the crew sets up the day for it.
      setup_note: [told, notes ? `They said: \u201C${notes}\u201D` : null].filter(Boolean).join(' '),
      // Where a day would start from: the street, to the nearest hundred meters or so, never the house.
      center: { latitude: Math.round(r.center_latitude * 1000) / 1000, longitude: Math.round(r.center_longitude * 1000) / 1000 } };
  });
}

/** What a crew with no street waiting reads instead, so it knows how one gets there. */
async function noneWaitingText(businessUserId) {
  const missing = await crews.unheard(businessUserId).catch(() => null);
  if (missing === 'place') return 'Add where you work from, and streets near you that need a crew will show here.';
  if (missing === 'work') return 'List the work you do on your page, like gutter cleaning or pressure washing. Streets near you that ask for it will show here.';
  return 'No street near you is asking right now. When one wants work you do, we tell you and it shows here.';
}

/** Business Home's line: { count, line }, or null while no street waits. */
async function waitingLine(businessUserId) {
  const waiting = (await waitingFor(businessUserId)).filter((street) => !street.answered);
  if (!waiting.length) return null;
  const homes = waiting.reduce((total, r) => total + r.homes, 0);
  const line = waiting.length > 1 ? `${homes} homes near you want a Crew Day` : waiting[0].any_crew ? `${waiting[0].street_label} wants a Crew Day` : `${waiting[0].street_label} asked you for a Crew Day`;
  return { count: homes, line };
}

async function forCrew(requestId, businessUserId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  const theirs = request?.status === 'requested' && (request.business_user_id ? request.business_user_id === businessUserId
    : (await openFor(businessUserId)).some((o) => o.request.id === request.id));
  if (!theirs) {
    throw invalid(!request || request.business_user_id ? "We couldn't find that request." : request.fulfilled_by ? 'Another crew already opened a day for this street.'
      : request.status !== 'requested' ? 'This request is closed.' : !active(request) ? 'This street asked for a later month. You can offer a day closer to it.' : 'This request isn\'t open to you right now.', 'request_id');
  }
  return request;
}

/** The open request and the others on its street this business would answer with it. */
async function streetOfRequest(request, businessUserId) {
  return (byStreet(await openFor(businessUserId)).find((street) => street.some((one) => one.request.id === request.id)) || []).map((one) => one.request);
}

/** The crew started a day for a request. The household hears once it opens. */
async function link(request, day, { byUserId = null } = {}) {
  if (!request.business_user_id) {
    for (const one of await streetOfRequest(request, day.business_user_id)) {
      await store.addEvent({ day: one, actorUserId: byUserId, actorRole: byUserId ? 'operator' : 'crew', kind: 'request_started', data: { business_user_id: day.business_user_id, crew_day_id: day.id }, visibleTo: 'operator' }); // eslint-disable-line no-await-in-loop
    }
    return;
  }
  const { error } = await supabaseAdmin.from('CrewDay').update({ fulfilled_by: day.id, updated_at: nowIso() }).eq('id', request.id);
  if (error) throw store.unavailable('request_link', error);
}

const wants = (request, day) => interest.wants(request.request_months, day.service_date);

/** The requests a day that just opened answers: made for them, or (a day its crew chose to be found by) close enough and in time. */
async function answeredBy(day) {
  const [named, started, open] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('fulfilled_by', day.id).eq('status', 'requested'),
    supabaseAdmin.from('CrewDayEvent').select('crew_day_id').eq('kind', 'request_started').eq('data->>crew_day_id', day.id),
    day.discoverable ? crews.inReach(openRequests(), pointOf(day)).eq('service', day.service).limit(300) : { data: [] },
  ]);
  for (const result of [named, started, open]) if (result.error) throw store.unavailable('request_answer', result.error);
  const near = [];
  for (const request of (open.data || []).filter((r) => rules.inArea(day, pointOf(r)) && wants(r, day))) {
    // eslint-disable-next-line no-await-in-loop -- a handful on one street
    if (request.created_by && !await blockService.isBlocked(request.created_by, day.business_user_id)) near.push(request);
  }
  // A day in another month answers nobody who asked for this one: that request goes on.
  const made = [...(await store.daysById(started.data.map((e) => e.crew_day_id))).values()].filter((r) => ['requested', 'offer_ready'].includes(r.status) && r.fulfilled_by !== day.id && wants(r, day));
  const own_ = new Set([...made, ...named.data].map((request) => String(request.id)));
  return new Map([...near, ...made, ...named.data].map((request) => [String(request.id), { ...request, made: own_.has(String(request.id)) }]));
}

/** A day opened: whoever asked for one there gets its invitation. The first day answers a request; a later one is news. */
async function answerFrom(day) {
  const answered = await answeredBy(day);
  const joined = await interest.rowsOf([...answered.keys()]);
  const keys = await interest.keysOf([...answered.values()]);
  const { data: fromOffer, error: unread } = await supabaseAdmin.from('CrewDayProposal').select('id').eq('crew_day_id', day.id).limit(1).maybeSingle();
  if (unread) throw store.unavailable('request_offer', unread);
  // A day with fewer places than the street has homes fills a gap of its crew. Whoever it reaches hears of it, and the street goes on
  // looking. One that was made for this very request answers it, whatever its size.
  const small = (request) => !request.made && !request.business_user_id && day.capacity < interest.homesOf([request], joined, keys).size;
  const told = new Set([...answered.values()].filter((request) => !small(request) && !pool().isPooled(request)).map((request) => String(request.created_by)));
  for (const request of answered.values()) {
    // A pooled street isn't used up by a day either (./pool.js). One that came from an offer there tells its own street, with other words for
    // whoever said yes (./offers.js).
    if (pool().isPooled(request) && fromOffer) continue; // eslint-disable-line no-continue
    if (small(request) || pool().isPooled(request)) {
      const reached = [request.created_by, ...joined.get(String(request.id)).filter((one) => interest.suits(one, day)).map((one) => one.user_id)].filter(Boolean).map(String);
      for (const id of new Set(reached.filter((one) => !told.has(one)))) {
        told.add(id);
        // eslint-disable-next-line no-await-in-loop
        if (!await blockService.isBlocked(id, day.business_user_id)) await notices.interestAnswered(request, day, id).catch(() => {});
      }
      continue; // eslint-disable-line no-continue
    }
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'offer_ready', fulfilled_by: day.id, review_note: null, reviewed_at: nowIso(), updated_at: nowIso() })
      .eq('id', request.id).eq('status', 'requested').select('*').maybeSingle();
    if (error) throw store.unavailable('request_answer', error);
    await notices.requestAnswered(data || request, day).catch(() => {}); // eslint-disable-line no-await-in-loop
    // eslint-disable-next-line no-await-in-loop -- whoever wrote it, once
    if (data) await require('./offers').tellOthers(data, day).catch((err) => logger.warn('crewDay.other_offers_untold', { requestId: request.id, error: err.message }));
    // The homes that joined hear too, each for itself, when the day reaches them in a month they asked for.
    for (const row of joined.get(String(request.id)).filter((one) => !told.has(String(one.user_id)) && interest.suits(one, day))) {
      told.add(String(row.user_id));
      // eslint-disable-next-line no-await-in-loop
      if (!await blockService.isBlocked(row.user_id, day.business_user_id)) await notices.interestAnswered(request, day, String(row.user_id)).catch(() => {});
    }
  }
}

/**
 * POST /requests/:id/decline { note, business_id? }: the crew it asked can't come, and the household hears. For an open
 * request it is one crew passing: it leaves that crew's list, and nobody is told. Apps before December 27, 2026 don't say
 * which business passes: then it is every one this person runs that could have answered.
 */
async function decline(requestId, userId, body = {}) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (request && !request.business_user_id) return pass(request, userId, body.business_id);
  if (!request || !(await require('./days').crewAccess(request.business_user_id, userId, 'profile.edit')).hasAccess) {
    throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  }
  if (request.status !== 'requested') throw new CrewDayError(409, 'CHANGED', 'This request was already answered.');
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'no_crew', review_note: require('./bookings').text(body.note, 300), reviewed_by: userId, reviewed_at: nowIso(), updated_at: nowIso() })
    .eq('id', request.id).eq('status', 'requested').select('*').maybeSingle();
  if (error || !data) throw store.unavailable('request_decline', error);
  await notices.requestAnswered(data, null).catch(() => {});
  return data;
}

async function pass(request, userId, businessId = null) {
  const runs = (await getBusinessIdsWithPermissions(userId, ['profile.edit'])).map(String).filter((id) => !businessId || id === String(businessId));
  let passed = 0;
  /* eslint-disable no-await-in-loop -- the few businesses one person runs, and the few homes on one street */
  for (const id of runs) {
    for (const one of await streetOfRequest(request, id)) {
      await store.addEvent({ day: one, actorUserId: userId, actorRole: 'crew', kind: 'request_passed', data: { business_user_id: id }, visibleTo: 'operator' });
      passed += 1;
    }
  }
  /* eslint-enable no-await-in-loop */
  if (!passed) throw new CrewDayError(404, 'NOT_FOUND', 'That street already has a crew, or took its request back.');
  return request;
}

/** POST /requests/:id/withdraw: whoever asked takes it back. A crew already setting up a day for it hears. */
async function withdraw(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || String(request.created_by) !== String(userId)) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  if (await handOn(request)) return { withdrawn: true };
  const started = [request.fulfilled_by, ...((await storiesOf([request.id])).get(String(request.id)).started.values())];
  // Offers to a pool belong to the street: they go to another request of it, with every yes they have.
  if (pool().isPooled(request)) {
    const [, next] = await pool().street(request);
    if (next) await supabaseAdmin.from('CrewDayProposal').update({ request_id: next.id, updated_at: nowIso() }).eq('request_id', request.id);
    // What this home reserved ends with it, free, and its card is forgotten. A visit that came of it stays.
    await reservations().leftStreet(request.id, userId);
  }
  const { error } = await supabaseAdmin.from('CrewDay').delete().eq('id', request.id).eq('kind', 'request');
  if (error) throw store.unavailable('request_withdraw', error);
  if (request.status === 'requested') {
    const days = await store.daysById(started).catch(() => new Map());
    // eslint-disable-next-line no-await-in-loop -- a crew or two
    for (const day of days.values()) if (['draft', 'pending_review', 'awaiting_crew'].includes(day.status)) await notices.requestWithdrawn(request, day).catch(() => {});
  }
  return { withdrawn: true };
}

/**
 * Whoever asked leaves, and other homes joined: the street's request goes on as the first of them asked for it, with its own
 * place, months and details, and nothing of the home that left. Answers whether it did.
 */
async function handOn(request) {
  if (request.status !== 'requested' || request.business_user_id) return false;
  const rows = (await interest.rowsOf([request.id])).get(String(request.id));
  const left = (await interest.keysOf([request])).get(String(request.id));
  const others = rows.filter((row) => String(row.user_id) !== String(request.created_by));
  // In a pool each person has their own voice: with nobody else on it, it goes on for another person of the same home (./pool.js).
  const next = others.find((row) => row.address_key !== left) || (pool().isPooled(request) ? others[0] : null);
  const home = next && (await store.myHomes(next.user_id)).find((one) => String(one.id) === String(next.home_id));
  if (!home?.point) return false;
  const street = streetOf(home.line);
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ created_by: next.user_id, request_home_id: next.home_id, request_note: null, request_months: next.months, street_label: street, city: home.city || request.city, state: home.state || request.state,
    title: `${rules.SERVICES[request.service].label} on ${street}`.slice(0, 80), center_latitude: next.latitude, center_longitude: next.longitude, pilot: { ...request.pilot, fit: next.fit, neighbors: true }, updated_at: nowIso() })
    .eq('id', request.id).eq('status', 'requested').eq('updated_at', request.updated_at).select('id').maybeSingle();
  if (error || !data) throw store.unavailable('request_hand_on', error || new Error('it changed'));
  await supabaseAdmin.from('CrewDayInterest').delete().eq('id', next.id);
  await supabaseAdmin.from('CrewDayInterest').delete().eq('request_id', request.id).eq('user_id', request.created_by);
  await pool().forget(request.id, request.created_by);
  return true;
}

// ── What the clock does ────────────────────────────────────────

const monthsOver = (request, now) => {
  const months = request.request_months || [];
  const today = rules.todayIn(request.timezone, now);
  return months.includes('any') ? now > endsAt(request).toJSDate() : months.every((month) => month < today.slice(0, 7));
};

/** Ends the requests nobody answered in time, with what to do next, and reminds a crew asked by name once. Safe to run again. */
async function runWaiting({ now = new Date() } = {}) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('fulfilled_by', null)
    .lt('created_at', new Date(now.getTime() - REMIND_AFTER_DAYS * DAY_MS).toISOString()).order('created_at').limit(500);
  if (error) throw store.unavailable('waiting_requests', error);
  const result = { ended: 0, reminded: 0, asked_household: 0 };
  const end = async (request, note) => {
    const { data: ended, error: unsaved } = await supabaseAdmin.from('CrewDay').update({ status: 'no_crew', review_note: note, reviewed_at: now.toISOString(), updated_at: now.toISOString() })
      .eq('id', request.id).eq('status', 'requested').is('fulfilled_by', null).select('*').maybeSingle();
    if (unsaved) throw store.unavailable('request_end', unsaved);
    if (!ended) return;
    result.ended += 1;
    await notices.requestAnswered(ended, null).catch(() => {});
  };
  for (const request of data || []) {
    /* eslint-disable no-await-in-loop -- few requests wait this long */
    const waited = now - Date.parse(request.created_at);
    if (monthsOver(request, now)) await end(request, 'No crew opened a day in time. You can ask again whenever you like.');
    else if (request.business_user_id && waited > NAMED_DAYS * DAY_MS) await end(request, "They didn't answer. You can ask for the same day from any local crew instead.");
    else if (request.business_user_id) {
      if (await once(request, 'request_reminded')) {
        await notices.requestForCrew(request, { reminder: true }).catch(() => {});
        result.reminded += 1;
      }
      if (waited > ASK_OTHERS_AFTER_DAYS * DAY_MS && await once(request, 'request_others_offered')) {
        await notices.requestQuestion(request, 'ask_others').catch(() => {});
        result.asked_household += 1;
      }
    } else if (monthIsClose(request, now)) {
      if (await once(request, 'request_month_close')) {
        await notices.requestQuestion(request, 'still_right').catch(() => {});
        result.asked_household += 1;
      }
    } else if (endsAt(request) && endsAt(request).toMillis() - now < ENDING_DAYS * DAY_MS && await once(request, 'request_ending', request.pilot?.renewed_at)) {
      await notices.requestQuestion(request, 'renew').catch(() => {});
      result.asked_household += 1;
    }
    /* eslint-enable no-await-in-loop */
  }
  return result;
}

/** Whether this is the first time for a request (since `since`), written down as it is asked. */
async function once(request, kind, since = null) {
  let query = supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', request.id).eq('kind', kind);
  if (since) query = query.gte('created_at', since);
  const { data, error } = await query.limit(1);
  if (error || data.length) return false;
  await store.addEvent({ day: request, actorRole: 'system', kind, visibleTo: 'operator' });
  return true;
}

/** Once a day: the next few crews hear of a street that nobody offered a day or began one for, and so do crews that joined, or
 * began to say they do this work. */
async function keepLooking() {
  const { data, error } = await openRequests().order('created_at').limit(500);
  if (error) throw store.unavailable('open_requests', error);
  const waiting = (data || []).filter((request) => active(request));
  const offersOf = require('./offers');
  const [stories, offers, rows, keys] = await Promise.all([storiesOf(waiting.map((r) => r.id)), offersOf.rowsOf(waiting.map((r) => r.id)), interest.rowsOf(waiting.map((r) => r.id)), interest.keysOf(waiting)]);
  let told = 0;
  for (const request of waiting) {
    const story = stories.get(String(request.id));
    if (story.started.size || offers.get(String(request.id)).some(offersOf.isLive)) continue;
    told += (await tell(request, story, { homes: interest.homesOf([request], rows, keys).size })).length; // eslint-disable-line no-await-in-loop
  }
  return { told };
}

/** POST /api/admin/crew-days/requests/:id { action: offer_ready, crew_day_id } or { action: no_crew, note } */
async function answer(requestId, operatorId, body = {}) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  const now = new Date().toISOString();
  let fields;
  let offer = null;
  if (body.action === 'offer_ready') {
    offer = await store.getDay(body.crew_day_id, { kind: 'offer' });
    if (!offer || offer.status !== 'open') throw invalid('Pick an open Crew Day.', 'crew_day_id');
    fields = { status: 'offer_ready', fulfilled_by: offer.id, review_note: body.note ? String(body.note).trim().slice(0, 500) : null };
  } else if (body.action === 'no_crew') {
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    if (!note) throw invalid('Write a note for the household.', 'note');
    fields = { status: 'no_crew', review_note: note };
  } else {
    throw invalid('Pick offer_ready or no_crew.', 'action');
  }
  const { data: updated, error } = await supabaseAdmin.from('CrewDay')
    .update({ ...fields, reviewed_by: operatorId, reviewed_at: now, updated_at: now }).eq('id', request.id).eq('status', 'requested').select('*').maybeSingle();
  if (error) throw store.unavailable('request_answer', error);
  if (!updated) throw new CrewDayError(409, 'CHANGED', 'This request was already answered.');
  await store.addEvent({ day: updated, actorUserId: operatorId, actorRole: 'operator', kind: 'request_answered',
    data: { action: body.action, crew_day_id: offer?.id || null }, visibleTo: 'operator' });
  await notices.requestAnswered(updated, offer).catch(() => {});
}

// ── One request, as whoever opens it reads it ─────────────────

/** GET /requests/:id: its own household's, one a home joined, or one that a home near it may join. */
async function page(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  const starter = request && String(request.created_by) === String(userId);
  const rows = request ? (await interest.rowsOf([request.id])).get(String(request.id)) : [];
  const mine = rows.filter((row) => String(row.user_id) === String(userId));
  if (!request || (!starter && !mine.length)) return { role: 'nearby', request: await interest.read(requestId, userId) };
  return { role: starter ? 'starter' : 'joined', request: (await pages([request], userId)).get(String(request.id)) };
}

/** The same way in a pool: nobody chooses for the street, and it isn't over when one day opens. `reservation`: what this person reserved here. `booked`: this person has a visit on one of its days, whatever became of that day's offer. */
function poolSteps(steps, offers, reservation = null, booked = false) {
  const reserved = ['open', 'assigned', 'visit'].includes(reservation?.status) && !reservation.saving ? reservation : null;
  const [yes, open] = [offers.some((o) => o.works), offers.some((o) => o.status === 'opened')];
  const all = [...steps.slice(0, 3).map((step) => ({ title: step.title, text: step.text, done: step.state === 'done' })), { title: 'You say what works', text: yes ? 'You did. Change it any time.' : 'As many days as you like', done: yes }, { title: 'A crew opens its day', text: open ? 'One is open' : 'We tell you', done: open }, { title: 'You confirm, if you like', text: 'The day, the work, the total and your card', done: false }];
  // Who reserved has said it all: it isn't asked to confirm anything any more.
  if (reserved) all.splice(3, 3, { title: 'You reserved', text: reserved.status === 'visit' ? 'Once, for this street' : 'Nothing is held or charged yet', done: true }, { title: 'A crew says yes', text: reserved.status === 'visit' ? 'It did' : reserved.status === 'assigned' ? 'One is checking' : 'We tell you', done: reserved.status === 'visit' }, { title: 'Your visit', text: 'We don\'t ask you again', done: false });
  // Whoever booked a day is through, also without having said before what works.
  else if (booked) all.splice(3, 3, { ...all[3], text: yes ? all[3].text : 'You picked a day', done: true }, { ...all[4], text: 'It did', done: true }, { title: 'You\'ve reserved', text: 'Your visit has its own page', done: true });
  const running = offers.filter((o) => ['pending', 'chosen'].includes(o.status)).length;
  // An offer whose day opened is still one they had, beside those that run.
  const had = running && running + offers.filter((o) => o.status === 'opened').length;
  if (offers.length || booked) all[2] = { ...all[2], text: running || !(open || booked) ? count(had, 'offer') : 'One became a day', done: true };
  if (booked && !reserved) all.forEach((step) => { step.done = true; });
  const first = all.findIndex((step) => !step.done);
  const now = first < 0 ? all.length : first;
  return all.map(({ title, text }, i) => ({ title, text, state: i < now ? 'done' : i === now ? 'now' : 'next' }));
}

/** These requests as this person reads them, by id: whole for whoever asked, without the asker's own words for a home that joined. */
/**
 * What a home can do while no offer fits it, best first: [{ key, title, text, code?, date? }]. `day`: an open day near it for the same work,
 * which one home reserves by itself. `months`, `neighbors`, `ask_others`: a change of its own request. Its request stays as it is whatever it picks.
 */
async function alternativesFor(request, { point, userId, months, whole, offers }) {
  if (request.status !== 'requested' || request.fulfilled_by || offers.some((o) => ['pending', 'chosen'].includes(o.status) && o.fits_my_home)) return [];
  const near = request.service === 'other' ? [] : await require('./reads').nearby([point], userId, { limit: 3, service: request.service });
  const out = near.map((day) => ({ key: 'day', code: day.code, date: day.service_date, title: `${day.crew?.name || 'A crew'} comes on ${rules.formatDay(day.service_date)}`,
    text: `${interest.wants(months, day.service_date) ? '' : 'Not a month you asked for. '}${day.commitment === 'guaranteed' ? 'It goes ahead in any case, so you don\'t wait for your street.' : `It goes ahead with ${day.min_homes} homes.`} See your price.` }));
  if (months?.length && !months.includes('any')) out.push({ key: 'months', title: 'Take any month', text: 'More crews can come when the month is open.' });
  if (whole.can.show_neighbors && !whole.neighbors) out.push({ key: 'neighbors', title: 'Let neighbors count themselves in', text: 'Several homes are worth a trip sooner. They see the street and the work, never who asked.' });
  if (whole.can.ask_others) out.push({ key: 'ask_others', title: 'Ask other local crews too', text: 'The one you asked keeps your request.' });
  return out;
}

/** This person's own visits on these days, those whose work was done for free too: Map of day id → visit id. */
async function visitsOn(dayIds, userId) {
  const ids = [...new Set(dayIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id, status, done_at, cancel_reason').eq('household_user_id', userId).in('crew_day_id', ids);
  if (error) throw store.unavailable('pool_visits', error);
  return new Map(data.filter((b) => rules.COMMITTED.includes(b.status) || rules.workDone(b)).map((b) => [String(b.crew_day_id), b.id]));
}
async function pages(list, userId) {
  const offersOf = require('./offers');
  const ids = list.map((r) => r.id);
  const [rows, keys, offers, again, stories, dayOf, paid] = await Promise.all([interest.rowsOf(ids), interest.keysOf(list), offersOf.rowsOf(ids), offersOf.askedAgain(ids), storiesOf(ids), store.daysById(list.map((r) => r.fulfilled_by)), paidRoutes.view('household')]);
  // In a pool a home reads every offer to its street, and its own yeses.
  const pools = new Map();
  for (const r of list.filter((one) => pool().isPooled(one))) {
    /* eslint-disable no-await-in-loop -- a person's one or two streets */
    const all = await pool().street(r);
    const theirs = [...(await offersOf.rowsOf(all.map((one) => one.id))).values()].flat().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    offers.set(String(r.id), theirs);
    pools.set(String(r.id), { viewer: userId, homes: await pool().homesOf(all, userId), yeses: await pool().yesesTo(theirs.map((o) => o.id)), dayOfOffer: await store.daysById(theirs.map((o) => o.crew_day_id)), visits: await visitsOn(theirs.map((o) => o.crew_day_id), userId) });
    /* eslint-enable no-await-in-loop */
  }
  const opened = require('./opened');
  for (const one of list) if (!pools.has(String(one.id))) offers.set(String(one.id), opened.offersFor(one, dayOf.get(String(one.fulfilled_by)), offers.get(String(one.id))));
  const visitOn = await visitsOn(list.map((one) => one.fulfilled_by), userId);
  // Each request as this person reads it: crews across a block, and what they offered, aren't there.
  const everyOffer = [...offers.values()].flat();
  const blocks = await streetBlocks.between([...streetBlocks.peopleOf(everyOffer, [...rows.values()].flat(), userId), ...[...pools.values()].flatMap((one) => [...one.yeses.values()].flat().map((yes) => yes.user_id))], [...everyOffer.map((o) => o.business_user_id), ...[...dayOf.values()].map((day) => day.business_user_id), ...[...stories.values()].flatMap((story) => [...story.told, ...story.passed, ...story.started.keys()])]);
  const streets = new Map(list.map((r) => { const id = String(r.id); return [id, streetBlocks.forPerson({ request: r, offers: offers.get(id), rows: rows.get(id), story: stories.get(id), viewer: userId, blocks })]; }));
  for (const [id, one] of pools) one.yeses = pool().standingYeses(one.yeses, new Map(offers.get(id).map((o) => [String(o.id), o.business_user_id])), blocks, { viewer: userId, timezone: list.find((r) => String(r.id) === id).timezone });
  const [facts, nos, untaxed] = await Promise.all([store.crewFacts([...list.map((r) => r.business_user_id), ...[...offers.values()].flat().map((o) => o.business_user_id)]), offersOf.lastNo(ids, new Map([...streets].map(([id, street]) => [id, street.offers]))), offersOf.untaxedOf(everyOffer)]);
  const words = await require('./matching').wordsFor(list.filter((r) => r.status === 'requested')).catch(() => new Map());
  return new Map(await Promise.all(list.map(async (r) => {
    const id = String(r.id);
    const starter = String(r.created_by) === String(userId);
    const street = streets.get(id);
    const own_ = street.rows.filter((row) => String(row.user_id) === String(userId));
    const fit = (starter ? r.pilot?.fit : own_[0]?.fit) || null;
    const shown = await require('./reasons').withInsurance(require('./beside').withPrices(r, offersOf.forHomes(r, street.offers, facts, { starter, rows: own_, everyone: street.rows, asked: again, untaxed, paid, starterKey: keys.get(id), busy: street.busy, pooled: pools.get(id) || null }), street.offers, fit));
    const its = dayOf.get(String(r.fulfilled_by)) || null;
    const whole = card(r, facts.get(String(r.business_user_id)) || null, its, { ...street.story, again: street.lifted || street.story.again }, { apart: Boolean(its) && blocks.has(userId, its.business_user_id), offers: shown, homes: interest.homesOf([r], interest.seenRows(r, rows), keys).size, no: nos.has(id) ? offersOf.forHomesNo(nos.get(id), r, facts) : null });
    const point = starter || !own_[0] ? { latitude: r.center_latitude, longitude: r.center_longitude } : { latitude: own_[0].latitude, longitude: own_[0].longitude };
    // A page without them is a page all the same.
    whole.alternatives = await alternativesFor(r, { point, userId, months: starter ? r.request_months : own_[0]?.months || ['any'], whole: starter ? whole : { can: {} }, offers: shown }).catch(() => []);
    whole.next_word = words.get(id) || null;
    if (reservations().isOn(r) && pools.has(id)) {
      const { can, mine } = await reservations().forPage(r, pools.get(id).homes, street.offers, facts, paid, userId);
      whole.reservation = mine;
      for (const o of shown) o.can.reserve = can.has(String(o.id));
    }
    if (pools.has(id)) Object.assign(whole, { pool: { text: pool().EACH_TEXT }, answer_note: shown.some((o) => o.can.works) && !shown.some((o) => o.open_day) ? 'Say which days work for you, as many as you like.' : whole.answer_note, steps: poolSteps(whole.steps, shown, whole.reservation, pools.get(id).visits.size > 0) });
    whole.beside = require('./beside').of(r, shown, street.offers, fit);
    // The home itself: the one the day was asked for, or this person's own among those that joined.
    const reasons = require('./reasons').of(r, shown, street.offers, starter ? { months: r.request_months, fit, latitude: r.center_latitude, longitude: r.center_longitude } : own_[0] || null,
      { several: new Set([...(starter ? [keys.get(id) || null] : []), ...own_.map((row) => row.address_key), ...(pools.get(id)?.homes || []).map((home) => home.address_key)]).size > 1 });
    if (reasons) whole.fit_order = reasons;
    const visit = visitOn.get(String(r.fulfilled_by));
    if (starter) return [id, opened.withVisit(whole, visit)];
    const { note: _note, neighbors: _neighbors, fit: _fit, ends_text: _ends, steps, can: _can, months: _months, months_text: _text, answer_note: answerNote, ...theirs } = whole;
    const months = own_[0]?.months || ['any'];
    return [id, opened.withVisit({ ...theirs, answer_note: r.status !== 'requested' ? null : !pools.has(id) && !street.busy && shown.some((o) => o.status === 'pending') && !shown.some((o) => o.status === 'chosen' || o.can.choose)
      ? `${street.lifted || street.story.again ? AGAIN : ''}Compare the days and prices, and recommend one. ${paid.open ? 'The home that asked chooses first.' : paid.text}` : answerNote, months, months_text: interest.monthsText(months), fit: own_[0]?.fit || {}, joined: true, can: { leave: true }, steps: steps.map((step, i) => (i ? step : { ...step, title: 'You\'re in', text: pools.get(id)?.visits.size || visit ? 'You joined this street' : 'Nothing is booked' })) }, visit)];
  })));
}

/** The requests this person's homes joined that still wait or have just been answered. */
async function joinedBy(userId) {
  const { data, error } = await supabaseAdmin.from('CrewDayInterest').select('request_id').eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
  if (error) throw store.unavailable('interest_mine', error);
  return [...(await store.daysById(data.map((row) => row.request_id))).values()].filter((r) => ['requested', 'offer_ready'].includes(r.status) && String(r.created_by) !== String(userId));
}

module.exports = { openFor, activeFrom, roomFor, sendTo, CREWS_AT_ONCE, change, page, pages, joinedBy, secondHome, active, create, answer, card, stillShown, storiesOf, streetOf, waitingFor, noneWaitingText, waitingLine, forCrew, link, answerFrom, decline, withdraw, runWaiting, keepLooking };
