'use strict';

/**
 * A household asks for a street day: of one crew ("Ask this crew for a day"), or of any. One that names no crew goes to the
 * local businesses that do this work (crews.js), as a notice and in their Crew Days; the first to open a day answers it, and
 * so does any crew that opens a day there that it chose to be found by. Pantopus hears too, and looks for a crew where there
 * is none. The household then has an invitation to share, with nobody to chase and no money to collect.
 *
 * A crew hears the street, the service and the note, never who asked or from which house.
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
const crews = require('./crews');
const notices = require('./notices');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;
// An open request asked for "any time" is looked for this long.
const OPEN_DAYS = 60;
// A crew asked by name is reminded once, and the household hears it may ask others.
const REMIND_AFTER_DAYS = 2;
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
  const thisMonth = DateTime.now().setZone(rules.DEFAULT_TIMEZONE).startOf('month');
  const allowed = new Set(Array.from({ length: 6 }, (_, i) => thisMonth.plus({ months: i }).toFormat('yyyy-LL')));
  const months = Array.isArray(body.months) && body.months.length ? [...new Set(body.months.map(String))] : ['any'];
  if (!(months.length === 1 && months[0] === 'any') && !months.every((m) => allowed.has(m))) {
    throw invalid('Pick months in the next six, or any time.', 'months');
  }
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
  let same = supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').eq('created_by', userId).eq('service', body.service);
  same = crewId ? same.eq('business_user_id', crewId) : same.is('business_user_id', null).eq('request_home_id', home.id);
  if (!crewId && body.service === 'other') same = same.eq('request_note', note);
  const { data: waiting } = await same.limit(1).maybeSingle();
  if (waiting) return waiting;
  const street = streetOf(home.line);
  const { data: request, error } = await supabaseAdmin.from('CrewDay').insert({
    kind: 'request', business_user_id: crewId, created_by: userId, service: body.service,
    title: `${rules.SERVICES[body.service].label} on ${street}`.slice(0, 80), street_label: street,
    city: home.city || 'Unknown', state: home.state || 'WA', center_latitude: home.point.latitude,
    center_longitude: home.point.longitude, timezone: rules.timezoneFor(home.point.latitude, home.point.longitude),
    request_months: months, request_note: note || null, request_home_id: home.id, status: 'requested',
  }).select('*').single();
  if (error) throw store.unavailable('request_create', error);
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'request_created', visibleTo: 'operator' });
  if (crewId) await notices.requestForCrew(request).catch(() => {});
  else {
    // The request stands whatever happens here: a crew that wasn't told now is told by the daily look (keepLooking).
    const told = await tell(request).catch((err) => { logger.warn('crewDay.request_not_sent', { requestId: request.id, error: err.message }); return []; });
    await notices.requestNew(request, told.length).catch(() => {});
  }
  return request;
}

// ── An open request's own story ────────────────────────────────

const noStory = () => ({ told: new Set(), passed: new Set(), started: new Map() });
/** What happened to these requests so far: request id → { told, passed: business ids, started: business id → the day it still has for it }. */
async function storiesOf(ids) {
  const stories = new Map(ids.map((id) => [String(id), noStory()]));
  if (!ids.length) return stories;
  const pages = await Promise.all(crews.chunks(ids, 100).map((some) => supabaseAdmin.from('CrewDayEvent').select('crew_day_id, kind, data').in('crew_day_id', some)
    .in('kind', ['request_sent', 'request_passed', 'request_started']).order('created_at').limit(1000)));
  for (const { error } of pages) if (error) throw store.unavailable('request_stories', error);
  for (const { crew_day_id: id, kind, data: d } of pages.flatMap((page) => page.data || [])) {
    const story = stories.get(String(id));
    if (kind === 'request_sent') for (const crew of d.business_user_ids || []) story.told.add(String(crew));
    if (kind === 'request_passed') story.passed.add(String(d.business_user_id));
    if (kind === 'request_started') story.started.set(String(d.business_user_id), String(d.crew_day_id));
  }
  // A day that was called off, or whose date went by as a draft, is no answer any more: the crew can start again.
  const days = await store.daysById([...stories.values()].flatMap((story) => [...story.started.values()]));
  for (const { started } of stories.values()) {
    for (const [crew, id] of started) {
      const day = days.get(id);
      if (!day || day.status === 'cancelled' || (['draft', 'declined'].includes(day.status) && day.service_date < rules.todayIn(day.timezone))) started.delete(crew);
    }
  }
  return stories;
}

/** Tells the local crews that do this work and haven't heard yet. Answers the ones told now. */
async function tell(request, story = noStory()) {
  const found = (await crews.forRequest(request)).filter((crew) => !story.told.has(crew.id) && !story.passed.has(crew.id));
  if (!found.length) return [];
  // Written first, so that a stop halfway never tells the same crew twice.
  await store.addEvent({ day: request, actorRole: 'system', kind: 'request_sent', data: { business_user_ids: found.map((crew) => crew.id) }, visibleTo: 'operator' });
  for (const crew of found) await notices.requestNearby(request, crew.id, crews.distanceText(crew.meters)).catch(() => {}); // eslint-disable-line no-await-in-loop
  return found;
}

const openRequests = () => supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('business_user_id', null);

/** The open requests this business could answer, nearest first: [{ request, meters }]. */
async function openFor(businessUserId) {
  const place = await crews.placeOf(businessUserId);
  if (!place) return [];
  const { data, error } = await crews.inReach(openRequests(), place).order('created_at', { ascending: false }).limit(300);
  if (error) throw store.unavailable('open_requests', error);
  const mine = await crews.mayAnswer(businessUserId, place, data || []);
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
function waitingText(request, crew, story) {
  if (request.fulfilled_by) return ['The crew is setting up your day', "We'll tell you as soon as it opens."];
  if (crew) return ['Waiting for the crew', null];
  if (story.started.size) return ['A crew is setting up a day', "We'll tell you as soon as it opens."];
  const heard = [...story.told].filter((id) => !story.passed.has(id)).length;
  if (heard) return [`Sent to ${count(heard, 'local crew')}`, "They see your street and what you need, not your name or house. We'll tell you when one opens a day."];
  if (story.told.size) return ['Looking for a crew', "The crews near you can't come this time. We're still looking, and any new one will hear about your street."];
  return ['Looking for a crew', "No crew near you does this on Pantopus yet. We're looking for one, and any that joins will hear about your street."];
}

/** A request as its household sees it. `crew` and `day`: who was asked, and the day that answered it. */
function card(request, crew = null, day = null, story = noStory()) {
  // Its day was called off: it is waiting again (the clock says so on the row within minutes).
  const again = request.status === 'offer_ready' && day?.status === 'cancelled';
  const [waiting, next] = again ? ['Looking again', "That day was called off. We'll tell you when another one opens."]
    : request.status === 'requested' ? waitingText(request, crew, story) : [];
  // Ended by nobody: no crew came, or the one asked never answered.
  const unanswered = crew ? 'No answer' : 'No crew this time';
  const status = { requested: waiting, offer_ready: again ? waiting : 'Your day is open', no_crew: request.reviewed_by ? "Can't make it this time" : unanswered }[request.status];
  return {
    id: request.id, title: request.title, service: request.service, service_label: (rules.SERVICES[request.service] || rules.SERVICES.other).label,
    street_label: request.street_label, city: request.city, state: request.state, months: request.request_months || [], note: request.request_note,
    // The line under the state: the crew's own words once answered; before that, what happens next.
    status: again ? 'requested' : request.status, status_text: status, answer_note: next || request.review_note, answered_at: request.reviewed_at, created_at: request.created_at,
    crew: crew ? store.publicCrew(crew) : null,
    offer: day && ['open', 'in_progress'].includes(day.status) ? { crew_day_id: day.id, code: day.share_code, title: day.title } : null,
  };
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
  const everyone = [...named.data, ...open.map((o) => o.request)];
  return [...named.data.map((request) => [{ request, meters: null }]), ...byStreet(open).slice(0, 30)].map((street) => {
    const { request: r, meters } = street[0];
    const asked = street.map((one) => one.request);
    // Other homes that want the same thing within one Crew Day's reach: how full a day there could be.
    const here = new Set(asked.map((o) => String(o.request_home_id)));
    const others = new Set(everyone.filter((o) => o.service === r.service && o.service !== 'other' && !here.has(String(o.request_home_id))
      && rules.distanceMeters(pointOf(o), pointOf(r)) <= NEAR_EACH_OTHER_M).map((o) => String(o.request_home_id))).size;
    const months = [...new Set(asked.flatMap((o) => o.request_months || []))];
    const notes = [...new Set(asked.map((o) => o.request_note).filter(Boolean))].join('\u201D \u201C') || null;
    const told = here.size > 1 ? `${here.size} homes on ${r.street_label} asked for this. They get your invitation the moment the day opens.`
      : `A home on ${r.street_label} asked for this. They get your invitation the moment the day opens.`;
    const detail = [meters === null ? 'Asked for you by name.' : `${crews.distanceText(meters).replace(/^a/, 'A')} from you. Open to any local crew.`,
      here.size > 1 ? `${here.size} homes here asked.` : null, others ? `${count(others, 'more home')} close by ${others === 1 ? 'wants' : 'want'} the same.` : null];
    return { id: r.id, title: r.title, service: r.service, service_label: (rules.SERVICES[r.service] || rules.SERVICES.other).label,
      street_label: r.street_label, city: r.city, state: r.state, months: months.includes('any') ? ['any'] : months.sort(), created_at: r.created_at,
      // Every app puts quotation marks around it.
      note: notes,
      any_crew: meters !== null, homes: here.size, detail: detail.filter(Boolean).join(' '),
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
  const waiting = await waitingFor(businessUserId);
  if (!waiting.length) return null;
  const homes = waiting.reduce((total, r) => total + r.homes, 0);
  const line = waiting.length > 1 ? `${homes} homes near you want a Crew Day` : waiting[0].any_crew ? `${waiting[0].street_label} wants a Crew Day` : `${waiting[0].street_label} asked you for a Crew Day`;
  return { count: homes, line };
}

async function forCrew(requestId, businessUserId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  const theirs = request?.status === 'requested' && (request.business_user_id ? request.business_user_id === businessUserId
    : (await openFor(businessUserId)).some((o) => o.request.id === request.id));
  if (!theirs) throw invalid(request && !request.business_user_id ? 'Another crew already opened a day for this street.' : "We couldn't find that request.", 'request_id');
  return request;
}

/** The open request and the others on its street this business would answer with it. */
async function streetOfRequest(request, businessUserId) {
  return (byStreet(await openFor(businessUserId)).find((street) => street.some((one) => one.request.id === request.id)) || []).map((one) => one.request);
}

/** The crew started a day for a request. The household hears once it opens. */
async function link(request, day) {
  if (!request.business_user_id) {
    for (const one of await streetOfRequest(request, day.business_user_id)) {
      await store.addEvent({ day: one, actorRole: 'crew', kind: 'request_started', data: { business_user_id: day.business_user_id, crew_day_id: day.id }, visibleTo: 'operator' }); // eslint-disable-line no-await-in-loop
    }
    return;
  }
  const { error } = await supabaseAdmin.from('CrewDay').update({ fulfilled_by: day.id, updated_at: nowIso() }).eq('id', request.id);
  if (error) throw store.unavailable('request_link', error);
}

const wants = (request, day) => (request.request_months || []).some((month) => month === 'any' || month === String(day.service_date).slice(0, 7));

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
  const made = [...(await store.daysById(started.data.map((e) => e.crew_day_id))).values()].filter((r) => ['requested', 'offer_ready'].includes(r.status) && r.fulfilled_by !== day.id);
  return new Map([...near, ...made, ...named.data].map((request) => [String(request.id), request]));
}

/** A day opened: whoever asked for one there gets its invitation. The first day answers a request; a later one is news. */
async function answerFrom(day) {
  for (const request of (await answeredBy(day)).values()) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'offer_ready', fulfilled_by: day.id, review_note: null, reviewed_at: nowIso(), updated_at: nowIso() })
      .eq('id', request.id).eq('status', 'requested').select('*').maybeSingle();
    if (error) throw store.unavailable('request_answer', error);
    await notices.requestAnswered(data || request, day).catch(() => {}); // eslint-disable-line no-await-in-loop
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
  const started = [request.fulfilled_by, ...((await storiesOf([request.id])).get(String(request.id)).started.values())];
  const { error } = await supabaseAdmin.from('CrewDay').delete().eq('id', request.id).eq('kind', 'request');
  if (error) throw store.unavailable('request_withdraw', error);
  if (request.status === 'requested') {
    const days = await store.daysById(started).catch(() => new Map());
    // eslint-disable-next-line no-await-in-loop -- a crew or two
    for (const day of days.values()) if (['draft', 'pending_review'].includes(day.status)) await notices.requestWithdrawn(request, day).catch(() => {});
  }
  return { withdrawn: true };
}

// ── What the clock does ────────────────────────────────────────

const monthsOver = (request, now) => {
  const months = request.request_months || [];
  const today = rules.todayIn(request.timezone, now);
  return months.includes('any') ? now - Date.parse(request.created_at) > OPEN_DAYS * DAY_MS : months.every((month) => month < today.slice(0, 7));
};

/** Ends the requests nobody answered in time, with what to do next, and reminds a crew asked by name once. Safe to run again. */
async function runWaiting({ now = new Date() } = {}) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('fulfilled_by', null)
    .lt('created_at', new Date(now.getTime() - REMIND_AFTER_DAYS * DAY_MS).toISOString()).order('created_at').limit(500);
  if (error) throw store.unavailable('waiting_requests', error);
  const result = { ended: 0, reminded: 0 };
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
      const { data: before } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', request.id).eq('kind', 'request_reminded').limit(1);
      if (!before || before.length) continue;
      await store.addEvent({ day: request, actorRole: 'system', kind: 'request_reminded', visibleTo: 'operator' });
      await notices.requestForCrew(request, { reminder: true }).catch(() => {});
      result.reminded += 1;
    }
    /* eslint-enable no-await-in-loop */
  }
  return result;
}

/** Once a day: crews that joined, or began to say they do this work, hear about the streets still waiting near them. */
async function keepLooking() {
  const { data, error } = await openRequests().order('created_at').limit(500);
  if (error) throw store.unavailable('open_requests', error);
  const stories = await storiesOf((data || []).map((r) => r.id));
  let told = 0;
  for (const request of data || []) told += (await tell(request, stories.get(String(request.id)))).length; // eslint-disable-line no-await-in-loop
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

module.exports = { create, answer, card, stillShown, storiesOf, streetOf, waitingFor, noneWaitingText, waitingLine, forCrew, link, answerFrom, decline, withdraw, runWaiting, keepLooking };
