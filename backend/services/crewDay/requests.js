'use strict';

/**
 * A household asks for a street day: of one crew ("Ask this crew for a day"), or of any.
 *
 *  - Privacy-safe Street Interest Pool (`CrewDayInterest`): neighbors within 1,600 m see that "X homes near Maple Lane
 *    want Gutter Cleaning" (never the starter's name, house number, or free-text note) and can tap "Count me in".
 *  - Staged crew alerts: top 5 matched local crews hear first (calm alert at 1 home, priority alert at 2+ homes),
 *    expanding to 12 after 24 hours if quiet. Requests for months beyond the 30-day publish horizon are stored as
 *    Advance Interest (`active_from`) until entering the 30-day window.
 *  - Up to 3 Quick Proposals (`CrewDayProposal`): crews submit a date, window, capacity, and pricing tiers (24h expiry,
 *    withdrawable before selection). The starter sees the first proposal immediately and chooses which crew opens the
 *    Crew Day; every household (starter + neighbors) independently reviews its own price and books.
 *  - Per-home compatibility: opening a day only answers requests and interest joiners whose area and wanted months fit
 *    the day's actual date and reach — incompatible homes stay waiting for a matching crew.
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
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const OPEN_DAYS = 60;
const NAMED_REMIND_HOURS = 24;
const NAMED_EXPAND_HOURS = 48;
const NAMED_DAYS = 10;
const PROPOSAL_DEFAULT_HOURS = 24;
// Remind starter halfway through the proposal window (12h on a 24h proposal), unlock neighbor fallback at 75% (18h on a 24h proposal).
const PROPOSAL_REMIND_RATIO = 0.5;
const PROPOSAL_FALLBACK_RATIO = 0.75;

function proposalRemindAt(proposal) {
  const start = Date.parse(proposal.created_at);
  const end = Date.parse(proposal.expires_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return proposal.expires_at;
  return new Date(start + Math.round((end - start) * PROPOSAL_REMIND_RATIO)).toISOString();
}

function proposalFallbackAt(proposal) {
  const start = Date.parse(proposal.created_at);
  const end = Date.parse(proposal.expires_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return proposal.expires_at;
  return new Date(start + Math.round((end - start) * PROPOSAL_FALLBACK_RATIO)).toISOString();
}

/** Distinct service properties represented by a request plus its Street Interest Pool joiners. */
function distinctHomeCount(request, joiners = []) {
  const homes = new Set();
  if (request) homes.add(String(request.request_home_id || request.created_by || request.id));
  for (const row of joiners || []) {
    homes.add(String(row.home_id || row.user_id));
  }
  return homes.size;
}

// "123 Maple Lane" → "Maple Lane": the street, never the house.
function streetOf(line) {
  return String(line || '').replace(/^\s*\d+[A-Za-z]?\s+/, '').split(',')[0].trim().slice(0, 80) || 'your street';
}

function isAdvance(request, now = new Date()) {
  if (!request?.active_from) return false;
  return String(request.active_from) > rules.todayIn(request.timezone, now);
}

function computeActiveFrom(months, timezone, now = new Date()) {
  if (!Array.isArray(months) || !months.length || months.includes('any')) return null;
  const earliest = [...months].sort()[0];
  const monthStart = DateTime.fromFormat(earliest, 'yyyy-MM', { zone: timezone || rules.DEFAULT_TIMEZONE }).startOf('month');
  if (!monthStart.isValid) return null;
  const today = DateTime.fromISO(rules.todayIn(timezone, now), { zone: timezone || rules.DEFAULT_TIMEZONE });
  if (monthStart.diff(today, 'days').days > rules.HORIZON_DAYS) {
    return monthStart.minus({ days: rules.HORIZON_DAYS }).toISODate();
  }
  return null;
}

/** POST /api/crew-days/requests { service, home_id, months, note, business_id? } */
async function create(userId, body = {}) {
  if (!rules.SERVICE_KEYS.includes(body.service)) throw invalid('Pick a service.', 'service');
  // pricing: true lets people whose home verification is still pending ask for a Crew Day just as they can check a price.
  const homes = await store.myHomes(userId, { pricing: true });
  if (!homes.length) throw new CrewDayError(422, 'HOME_REQUIRED', 'Add your home first.');
  const home = body.home_id ? homes.find((h) => String(h.id) === String(body.home_id)) : homes[0];
  if (!home?.point) throw invalid("We couldn't find that home.", 'home_id');
  const tz = rules.timezoneFor(home.point.latitude, home.point.longitude);
  const thisMonth = DateTime.now().setZone(tz).startOf('month');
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
  // Dedup by (user, service, home, crew) so a user with two homes can request for each home separately.
  let same = supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested')
    .eq('created_by', userId).eq('service', body.service).eq('request_home_id', home.id);
  same = crewId ? same.eq('business_user_id', crewId) : same.is('business_user_id', null);
  if (!crewId && body.service === 'other') same = same.eq('request_note', note);
  const { data: waiting } = await same.limit(1).maybeSingle();
  if (waiting) return waiting;

  const street = streetOf(home.line);
  const activeFrom = crewId ? null : computeActiveFrom(months, tz);
  const { data: request, error } = await supabaseAdmin.from('CrewDay').insert({
    kind: 'request', business_user_id: crewId, created_by: userId, service: body.service,
    title: `${rules.SERVICES[body.service].label} on ${street}`.slice(0, 80), street_label: street,
    city: home.city || 'Unknown', state: home.state || 'WA', center_latitude: home.point.latitude,
    center_longitude: home.point.longitude, timezone: tz,
    request_months: months, request_note: note || null, request_home_id: home.id,
    active_from: activeFrom, status: 'requested',
  }).select('*').single();
  if (error) throw store.unavailable('request_create', error);
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'request_created', visibleTo: 'operator' });

  if (crewId) {
    await notices.requestForCrew(request).catch(() => {});
  } else if (!isAdvance(request)) {
    // First wave: top 5 matched local crews; expands up to 12 after 24h in keepLooking().
    const { matched, delivered } = await tell(request, noStory(), { limit: crews.INITIAL_TOLD })
      .catch((err) => { logger.warn('crewDay.request_not_sent', { requestId: request.id, error: err.message }); return { matched: [], delivered: [] }; });
    await notices.requestNew(request, delivered.length || matched.length).catch(() => {});
  }
  return request;
}

// ── An open request's own story, interest & proposals ──────────

const noStory = () => ({ told: new Set(), delivered: new Set(), passed: new Set(), started: new Map(), interestCount: 0, proposals: [] });

async function interestMapOf(requestIds) {
  const map = new Map(requestIds.map((id) => [String(id), []]));
  if (!requestIds.length) return map;
  const pages = await Promise.all(crews.chunks(requestIds, 100).map((some) => supabaseAdmin.from('CrewDayInterest')
    .select('*').in('request_id', some).order('created_at')));
  for (const { data, error } of pages) {
    if (error) throw store.unavailable('interest_read', error);
    for (const row of data || []) map.get(String(row.request_id))?.push(row);
  }
  return map;
}

async function proposalsMapOf(requestIds, { pendingOnly = false } = {}) {
  const map = new Map(requestIds.map((id) => [String(id), []]));
  if (!requestIds.length) return map;
  const pages = await Promise.all(crews.chunks(requestIds, 100).map((some) => {
    let q = supabaseAdmin.from('CrewDayProposal').select('*').in('request_id', some).order('created_at');
    if (pendingOnly) q = q.eq('status', 'pending');
    return q;
  }));
  for (const { data, error } of pages) {
    if (error) throw store.unavailable('proposals_read', error);
    for (const row of data || []) map.get(String(row.request_id))?.push(row);
  }
  return map;
}

/** What happened to these requests so far: request id → { told, delivered, passed, started, interestCount, proposals }. */
async function storiesOf(ids) {
  const stories = new Map(ids.map((id) => [String(id), noStory()]));
  if (!ids.length) return stories;
  const [pages, interestMap, proposalMap] = await Promise.all([
    Promise.all(crews.chunks(ids, 100).map((some) => supabaseAdmin.from('CrewDayEvent').select('crew_day_id, kind, data').in('crew_day_id', some)
      .in('kind', ['request_sent', 'request_passed', 'request_started']).order('created_at').limit(1000))),
    interestMapOf(ids),
    proposalsMapOf(ids, { pendingOnly: true }),
  ]);
  for (const { error } of pages) if (error) throw store.unavailable('request_stories', error);
  for (const { crew_day_id: id, kind, data: d } of pages.flatMap((page) => page.data || [])) {
    const story = stories.get(String(id));
    if (kind === 'request_sent') {
      const matched = d.business_user_ids || [];
      const delivered = Array.isArray(d.delivered_business_user_ids) ? d.delivered_business_user_ids : matched;
      for (const crew of matched) story.told.add(String(crew));
      for (const crew of delivered) story.delivered.add(String(crew));
    }
    if (kind === 'request_passed') story.passed.add(String(d.business_user_id));
    if (kind === 'request_started') story.started.set(String(d.business_user_id), String(d.crew_day_id));
  }
  const reqMap = await store.daysById(ids);
  for (const id of ids) {
    const story = stories.get(String(id));
    const req = reqMap.get(String(id));
    const joiners = interestMap.get(String(id)) || [];
    story.interestCount = Math.max(0, distinctHomeCount(req, joiners) - (req ? 1 : 0));
    story.proposals = proposalMap.get(String(id)) || [];
  }
  const days = await store.daysById([...stories.values()].flatMap((story) => [...story.started.values()]));
  for (const { started } of stories.values()) {
    for (const [crew, id] of started) {
      const day = days.get(id);
      if (!day || day.status === 'cancelled' || (['draft', 'declined'].includes(day.status) && day.service_date < rules.todayIn(day.timezone))) started.delete(crew);
    }
  }
  return stories;
}

/** Tells local crews that do this work and haven't heard yet. Records matched and actually delivered counts separately. */
async function tell(request, story = noStory(), { limit = crews.TOLD_AT_ONCE, priority = false, homes = 1 } = {}) {
  const found = (await crews.forRequest(request, { limit })).filter((crew) => !story.told.has(crew.id) && !story.passed.has(crew.id));
  if (!found.length) return { matched: [], delivered: [] };
  const delivered = [];
  for (const crew of found) {
    // eslint-disable-next-line no-await-in-loop -- small set of 5-12 crews
    const res = await notices.requestNearby(request, crew.id, crews.distanceText(crew.meters), { priority, homes }).catch(() => ({ delivered: false }));
    if (res?.delivered) delivered.push(crew);
  }
  await store.addEvent({
    day: request, actorRole: 'system', kind: 'request_sent',
    data: { business_user_ids: found.map((c) => c.id), delivered_business_user_ids: delivered.map((c) => c.id) },
    visibleTo: 'operator',
  });
  return { matched: found, delivered };
}

const openRequests = () => supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('business_user_id', null);

/** The open requests this business could answer, nearest first: [{ request, meters }]. Excludes future advance-interest requests. */
async function openFor(businessUserId) {
  const place = await crews.placeOf(businessUserId);
  if (!place) return [];
  const { data, error } = await crews.inReach(openRequests(), place).order('created_at', { ascending: false }).limit(300);
  if (error) throw store.unavailable('open_requests', error);
  const active = (data || []).filter((r) => !isAdvance(r));
  const mine = await crews.mayAnswer(businessUserId, place, active);
  const stories = await storiesOf(mine.map(({ request }) => request.id));
  const id = String(businessUserId);
  return mine.filter(({ request }) => {
    const story = stories.get(String(request.id));
    return !story.passed.has(id) && !story.started.has(id);
  });
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where a request that is still waiting stands, for its household: accurate matched vs delivered vs proposal counts. */
function waitingText(request, crew, story) {
  if (request.fulfilled_by) return ['The crew is setting up your day', "We'll tell you as soon as it opens."];
  if (isAdvance(request)) {
    return ['Advance interest saved', `Neighbors near ${request.street_label} can join now. We'll alert local crews on ${rules.formatDay(request.active_from)}.`];
  }
  const pendingProposals = (story.proposals || []).filter((p) => p.status === 'pending' && Date.parse(p.expires_at) > Date.now());
  if (pendingProposals.length) {
    return [
      `${count(pendingProposals.length, 'crew proposal')} ready`,
      'Compare dates and starting prices, then pick a crew to open your street\'s Crew Day. Every neighbor books for themselves.',
    ];
  }
  if (crew) return ['Waiting for the crew', null];
  if (story.started.size) return ['A crew is setting up a day', "We'll tell you as soon as it opens."];
  const delivered = [...story.delivered].filter((id) => !story.passed.has(id)).length;
  const matched = [...story.told].filter((id) => !story.passed.has(id)).length;
  if (delivered) return [`Sent to ${count(delivered, 'local crew')}`, "They see your street and what you need, not your name or house. We'll tell you as soon as one proposes a date or opens a day."];
  if (matched) return [`Listed for ${count(matched, 'local crew')}`, "Matched local crews see your street in their Crew Days list. We'll tell you when one proposes a date or opens a day."];
  if (story.told.size) return ['Looking for a crew', "The crews near you can't come this time. We're still looking, and any new one will hear about your street."];
  return ['Looking for a crew', "No crew near you does this on Pantopus yet. We're looking for one, and any that joins will hear about your street."];
}

function formatProposalCard(proposal, crewFacts, { canChoose = false } = {}) {
  const prices = (proposal.price_options || []).filter((o) => !o.needs_look && o.price_cents);
  const lowest = prices.length ? prices.reduce((a, b) => (b.price_cents < a.price_cents ? b : a)) : null;
  return {
    id: proposal.id,
    request_id: proposal.request_id,
    status: proposal.status,
    crew: store.publicCrew(crewFacts),
    service_date: proposal.service_date,
    date_text: rules.formatDay(proposal.service_date, { long: true }),
    window_start: rules.hhmm(proposal.window_start),
    window_end: rules.hhmm(proposal.window_end),
    window_text: rules.formatWindow(proposal.window_start, proposal.window_end),
    capacity: proposal.capacity,
    radius_m: proposal.radius_m,
    commitment: proposal.commitment,
    min_homes: proposal.min_homes,
    price_from_cents: lowest?.price_cents || null,
    price_options: proposal.price_options || [],
    add_ons: proposal.add_ons || [],
    included: proposal.included || [],
    note: proposal.note || null,
    expires_at: proposal.expires_at,
    neighbor_fallback_at: proposalFallbackAt(proposal),
    can_choose: canChoose,
    created_at: proposal.created_at,
  };
}

/** A request as its household sees it. */
function card(request, crew = null, day = null, story = noStory(), proposalFacts = new Map()) {
  const again = request.status === 'offer_ready' && day?.status === 'cancelled';
  const [waiting, next] = again ? ['Looking again', "That day was called off. We'll tell you when another one opens."]
    : request.status === 'requested' ? waitingText(request, crew, story) : [];
  const unanswered = crew ? 'No answer' : 'No crew this time';
  const status = { requested: waiting, offer_ready: again ? waiting : 'Your day is open', no_crew: request.reviewed_by ? "Can't make it this time" : unanswered }[request.status];
  const liveProposals = (story.proposals || []).filter((p) => p.status === 'pending' && Date.parse(p.expires_at) > Date.now());
  const crewsMatched = [...story.told].filter((id) => !story.passed.has(id)).length;
  const crewsDelivered = [...story.delivered].filter((id) => !story.passed.has(id)).length;
  const crewsReplied = liveProposals.length + story.started.size;
  const canExpand = Boolean(request.business_user_id && request.status === 'requested' && !request.fulfilled_by
    && Date.now() - Date.parse(request.created_at) >= NAMED_EXPAND_HOURS * HOUR_MS);
  return {
    id: request.id, title: request.title, service: request.service, service_label: (rules.SERVICES[request.service] || rules.SERVICES.other).label,
    street_label: request.street_label, city: request.city, state: request.state, months: request.request_months || [], note: request.request_note,
    status: again ? 'requested' : request.status, status_text: status, answer_note: next || request.review_note, answered_at: request.reviewed_at, created_at: request.created_at,
    advance_interest: isAdvance(request),
    active_from: request.active_from || null,
    interested_homes: 1 + (story.interestCount || 0),
    crews_matched: crewsMatched,
    crews_delivered: crewsDelivered,
    crews_replied: crewsReplied,
    can_expand: canExpand,
    proposals: liveProposals.map((p) => formatProposalCard(p, proposalFacts.get(String(p.business_user_id)), { canChoose: true })),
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

/** The open requests a business could answer, as streets: homes that want the same work on one street are grouped together. */
function byStreet(open) {
  const streets = [];
  for (const one of open) {
    const street = one.request.service === 'other' ? null : streets.find((s) => sameStreet(s[0].request, one.request));
    if (street) street.push(one); else streets.push([one]);
  }
  return streets;
}

/** Month summary across a group of requests + interest rows, never dropping specific month preferences when one home picked 'any'. */
function summarizeMonths(monthLists) {
  const counts = new Map();
  let anyCount = 0;
  for (const list of monthLists) {
    const m = Array.isArray(list) && list.length ? list : ['any'];
    if (m.includes('any')) {
      anyCount += 1;
    } else {
      for (const month of m) counts.set(month, (counts.get(month) || 0) + 1);
    }
  }
  const specific = [...counts.keys()].sort();
  return {
    // Only report ['any'] when EVERY home is flexible; otherwise preserve the specific months requested!
    months: specific.length ? specific : ['any'],
    includes_any: anyCount > 0,
    month_breakdown: [
      ...specific.map((month) => ({ month, homes: counts.get(month) })),
      ...(anyCount > 0 ? [{ month: 'any', homes: anyCount }] : []),
    ],
  };
}

/**
 * What a crew can answer: the streets that asked for it by name first, then the open ones near it.
 * Includes Street Interest Pool counts, honest month breakdown, scrubbed notes, and proposal status.
 */
async function waitingFor(businessUserId) {
  const [named, open] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('business_user_id', businessUserId).eq('status', 'requested')
      .is('fulfilled_by', null).order('created_at').limit(50),
    openFor(businessUserId).catch((err) => { logger.warn('crewDay.open_requests_unread', { businessUserId, error: err.message }); return []; }),
  ]);
  if (named.error) throw store.unavailable('crew_requests', named.error);
  const everyone = [...named.data, ...open.map((o) => o.request)];
  const allIds = everyone.map((r) => r.id);
  const [interestMap, proposalMap] = await Promise.all([interestMapOf(allIds), proposalsMapOf(allIds, { pendingOnly: true })]);

  return [...named.data.map((request) => [{ request, meters: null }]), ...byStreet(open).slice(0, 30)].map((street) => {
    const { request: r, meters } = street[0];
    const asked = street.map((one) => one.request);
    const interestRows = asked.flatMap((o) => interestMap.get(String(o.id)) || []);
    const starterHomes = new Set(asked.map((o) => String(o.request_home_id || o.id)));
    const allHomes = new Set(starterHomes);
    for (const joiner of interestRows) allHomes.add(String(joiner.home_id || joiner.user_id));
    const totalHere = allHomes.size;

    const others = new Set(everyone.filter((o) => o.service === r.service && o.service !== 'other' && !starterHomes.has(String(o.request_home_id || o.id))
      && rules.distanceMeters(pointOf(o), pointOf(r)) <= NEAR_EACH_OTHER_M).map((o) => String(o.request_home_id || o.id))).size;

    const monthSummary = summarizeMonths([...asked.map((o) => o.request_months), ...interestRows.map((i) => i.months)]);
    const notes = [...new Set(asked.map((o) => rules.scrubContactInfo(o.request_note)).filter(Boolean))].join('\u201D \u201C') || null;
    const pendingProposals = asked.flatMap((o) => proposalMap.get(String(o.id)) || []).filter((p) => Date.parse(p.expires_at) > Date.now());
    const myProposal = pendingProposals.find((p) => String(p.business_user_id) === String(businessUserId)) || null;

    const told = totalHere > 1 ? `${totalHere} homes near ${r.street_label} want this. Compatible homes get your invitation the moment the day opens.`
      : `A home on ${r.street_label} asked for this. They get your invitation the moment the day opens.`;
    const detail = [
      meters === null ? 'Asked for you by name.' : `${crews.distanceText(meters).replace(/^a/, 'A')} from you. Open to any local crew.`,
      totalHere > 1 ? `${totalHere} homes interested.` : null,
      others ? `${count(others, 'more home')} close by ${others === 1 ? 'wants' : 'want'} the same.` : null,
      pendingProposals.length ? `${pendingProposals.length} of 3 proposals submitted.` : null,
    ];
    return {
      id: r.id, title: r.title, service: r.service, service_label: (rules.SERVICES[r.service] || rules.SERVICES.other).label,
      street_label: r.street_label, city: r.city, state: r.state,
      months: monthSummary.months,
      includes_any: monthSummary.includes_any,
      month_breakdown: monthSummary.month_breakdown,
      created_at: r.created_at,
      note: notes,
      any_crew: meters !== null,
      homes: totalHere,
      pending_proposals: pendingProposals.length,
      can_propose: pendingProposals.length < 3 && !myProposal,
      my_proposal_id: myProposal?.id || null,
      detail: detail.filter(Boolean).join(' '),
      setup_note: [told, notes ? `They said: \u201C${notes}\u201D` : null].filter(Boolean).join(' '),
      center: { latitude: Math.round(r.center_latitude * 1000) / 1000, longitude: Math.round(r.center_longitude * 1000) / 1000 },
    };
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

const wants = (months, serviceDate) => (months || ['any']).some((month) => month === 'any' || month === String(serviceDate).slice(0, 7));

/** Per-home compatibility check: service matches, inside reach, and month matches. */
function requestFitsDay(request, day) {
  return request.service === day.service
    && rules.inArea(day, pointOf(request))
    && wants(request.request_months, day.service_date);
}

/** Pre-publish fit check so crews see how many nearby interested homes actually fit their chosen date and radius. */
async function fitCheck({ businessUserId, service, center_latitude: lat, center_longitude: lng, radius_m: radiusM, service_date: serviceDate, requestId = null }) {
  const probe = { service, center_latitude: lat, center_longitude: lng, radius_m: radiusM, service_date: serviceDate };
  const [namedRes, open] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('business_user_id', businessUserId).eq('status', 'requested').eq('service', service).is('fulfilled_by', null),
    openFor(businessUserId).catch(() => []),
  ]);
  const pool = [...(namedRes.data || []), ...open.map((o) => o.request).filter((r) => r.service === service)];
  const nearby = pool.filter((r) => (requestId && r.id === requestId) || rules.distanceMeters(pointOf(r), { latitude: lat, longitude: lng }) <= rules.RADIUS_M.max);
  const interestMap = await interestMapOf(nearby.map((r) => r.id));

  let matchingHomes = 0;
  let totalNearbyHomes = 0;
  let skippedWrongMonth = 0;
  let skippedOutOfArea = 0;
  const matchingRequests = [];

  for (const r of nearby) {
    totalNearbyHomes += 1;
    const areaOk = rules.inArea(probe, pointOf(r));
    const monthOk = wants(r.request_months, serviceDate);
    if (areaOk && monthOk) {
      matchingHomes += 1;
      matchingRequests.push(r.id);
    } else if (!areaOk) {
      skippedOutOfArea += 1;
    } else {
      skippedWrongMonth += 1;
    }
    for (const joiner of interestMap.get(String(r.id)) || []) {
      totalNearbyHomes += 1;
      const jArea = rules.inArea(probe, { latitude: joiner.latitude, longitude: joiner.longitude });
      const jMonth = wants(joiner.months, serviceDate);
      if (jArea && jMonth) matchingHomes += 1;
      else if (!jArea) skippedOutOfArea += 1;
      else skippedWrongMonth += 1;
    }
  }
  const summaryText = totalNearbyHomes === 0
    ? 'No open street requests nearby for this service right now.'
    : `${matchingHomes} of ${totalNearbyHomes} interested ${totalNearbyHomes === 1 ? 'home' : 'homes'} fit this date and area.`;
  return {
    matching_homes: matchingHomes,
    total_nearby_homes: totalNearbyHomes,
    matching_requests: matchingRequests,
    skipped_wrong_month: skippedWrongMonth,
    skipped_out_of_area: skippedOutOfArea,
    summary_text: summaryText,
  };
}

/**
 * The requests a day that just opened actually answers: checks per-home area and month compatibility on EVERY candidate
 * (including request_started rows) so wrong-month or out-of-area requests are never closed prematurely.
 */
async function answeredBy(day) {
  const [named, started, open] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('fulfilled_by', day.id).eq('status', 'requested'),
    supabaseAdmin.from('CrewDayEvent').select('crew_day_id').eq('kind', 'request_started').eq('data->>crew_day_id', day.id),
    day.discoverable ? crews.inReach(openRequests(), pointOf(day)).eq('service', day.service).limit(300) : { data: [] },
  ]);
  for (const result of [named, started, open]) if (result.error) throw store.unavailable('request_answer', result.error);
  const candidates = new Map();
  for (const r of named.data || []) candidates.set(String(r.id), { request: r, explicit: true });
  const startedDays = [...(await store.daysById((started.data || []).map((e) => e.crew_day_id))).values()]
    .filter((r) => r.status === 'requested' && r.fulfilled_by !== day.id);
  for (const r of [...startedDays, ...(open.data || [])]) {
    if (!candidates.has(String(r.id))) candidates.set(String(r.id), { request: r, explicit: false });
  }
  const matched = new Map();
  for (const [id, { request, explicit }] of candidates) {
    // Even started/open requests MUST fit the day's actual area and wanted month!
    if (!explicit && !requestFitsDay(request, day)) continue;
    if (explicit && !wants(request.request_months, day.service_date)) continue;
    // eslint-disable-next-line no-await-in-loop -- a handful on one street
    if (request.created_by && await blockService.isBlocked(request.created_by, day.business_user_id)) continue;
    matched.set(id, request);
  }
  return matched;
}

/** A day opened: compatible requests become offer_ready, and compatible Street Interest Pool neighbors are invited. */
async function answerFrom(day) {
  const matched = await answeredBy(day);
  if (!matched.size) return;
  const interestMap = await interestMapOf([...matched.keys()]);
  const notifiedUsers = new Set();
  for (const request of matched.values()) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'offer_ready', fulfilled_by: day.id, review_note: null, reviewed_at: nowIso(), updated_at: nowIso() })
      .eq('id', request.id).eq('status', 'requested').select('*').maybeSingle();
    if (error) throw store.unavailable('request_answer', error);
    const updated = data || request;
    if (updated.created_by) notifiedUsers.add(String(updated.created_by));
    await notices.requestAnswered(updated, day).catch(() => {}); // eslint-disable-line no-await-in-loop
    // Invite compatible neighbors who tapped "Count me in" on this street request (they independently choose whether to book).
    for (const joiner of interestMap.get(String(request.id)) || []) {
      const uid = String(joiner.user_id);
      if (notifiedUsers.has(uid)) continue;
      if (!rules.inArea(day, { latitude: joiner.latitude, longitude: joiner.longitude })) continue;
      if (!wants(joiner.months, day.service_date)) continue;
      // eslint-disable-next-line no-await-in-loop
      if (await blockService.isBlocked(uid, day.business_user_id)) continue;
      notifiedUsers.add(uid);
      await notices.neighborInvited(uid, updated, day).catch(() => {}); // eslint-disable-line no-await-in-loop
    }
  }
}

// ── Privacy-Safe Street Interest Pool (D3) ─────────────────────

/** GET /nearby-requests: open requests within 1,600 m of the user's homes (no starter name, house number, or note). */
async function nearbyRequests(userId) {
  const homes = await store.myHomes(userId, { pricing: true });
  const points = homes.map((h) => h.point).filter(Boolean);
  if (!points.length) return [];
  const { data, error } = await openRequests().order('created_at', { ascending: false }).limit(300);
  if (error) throw store.unavailable('nearby_requests', error);
  const blocked = await blockService.blockedUserIds(userId);
  const near = (data || []).filter((r) => String(r.created_by) !== String(userId)
    && !blocked.has(String(r.created_by))
    && points.some((p) => rules.distanceMeters(p, pointOf(r)) <= rules.RADIUS_M.max));
  if (!near.length) return [];
  const ids = near.map((r) => r.id);
  const [interestMap, proposalMap] = await Promise.all([interestMapOf(ids), proposalsMapOf(ids, { pendingOnly: true })]);
  const bizIds = [...new Set([...proposalMap.values()].flat().map((p) => p.business_user_id))];
  const facts = await store.crewFacts(bizIds);

  return near.slice(0, 20).map((r) => {
    const joiners = interestMap.get(String(r.id)) || [];
    const joined = joiners.some((j) => String(j.user_id) === String(userId));
    const distinctHomes = distinctHomeCount(r, joiners);
    const showCount = distinctHomes >= 2;
    const serviceLabel = (rules.SERVICES[r.service] || rules.SERVICES.other).label;
    const pending = (proposalMap.get(String(r.id)) || []).filter((p) => Date.parse(p.expires_at) > Date.now());
    const neighborCanChoose = joined && pending.some((p) => Date.now() >= Date.parse(proposalFallbackAt(p)));
    return {
      id: r.id,
      service: r.service,
      service_label: serviceLabel,
      street_label: r.street_label,
      city: r.city,
      state: r.state,
      months: r.request_months || ['any'],
      // Hide counts at 1 home so a single requester's street activity stays private; surface counts once 2+ distinct homes join.
      show_count: showCount,
      interested_homes: showCount ? distinctHomes : null,
      headline_text: showCount
        ? `${distinctHomes} homes near ${r.street_label} want ${serviceLabel.toLowerCase()}`
        : `Interested in ${serviceLabel.toLowerCase()} near ${r.street_label}?`,
      joined,
      advance_interest: isAdvance(r),
      active_from: r.active_from || null,
      pending_proposals_count: pending.length,
      proposals: joined ? pending.map((p) => formatProposalCard(p, facts.get(String(p.business_user_id)), { canChoose: neighborCanChoose })) : [],
    };
  });
}

/** POST /requests/:id/interest: neighbor taps "Count me in" on an open street request. Deduplicates by home_id so co-residents never double-count a stop. */
async function joinInterest(requestId, userId, body = {}) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || request.status !== 'requested' || request.business_user_id) {
    throw new CrewDayError(404, 'NOT_FOUND', "This street request isn't open for interest.");
  }
  if (String(request.created_by) === String(userId)) {
    throw new CrewDayError(409, 'ALREADY_REQUESTER', 'You started this request already.');
  }
  if (await blockService.isBlocked(userId, request.created_by)) {
    throw new CrewDayError(404, 'NOT_FOUND', "This street request isn't available.");
  }
  const homes = await store.myHomes(userId, { pricing: true });
  const home = body.home_id ? homes.find((h) => String(h.id) === String(body.home_id))
    : homes.find((h) => h.point && rules.distanceMeters(h.point, pointOf(request)) <= rules.RADIUS_M.max);
  if (!home?.point) throw new CrewDayError(422, 'HOME_REQUIRED', 'Add a home near this street to join.');
  if (request.request_home_id && String(home.id) === String(request.request_home_id)) {
    throw new CrewDayError(409, 'ALREADY_REQUESTED_HOME', 'Someone at your home already started this request.');
  }
  if (rules.distanceMeters(home.point, pointOf(request)) > rules.RADIUS_M.max) {
    throw new CrewDayError(422, 'OUT_OF_AREA', `This request is for homes near ${request.street_label}.`);
  }
  const tz = request.timezone || rules.DEFAULT_TIMEZONE;
  const thisMonth = DateTime.now().setZone(tz).startOf('month');
  const allowed = new Set(Array.from({ length: 6 }, (_, i) => thisMonth.plus({ months: i }).toFormat('yyyy-LL')));
  const months = Array.isArray(body.months) && body.months.length ? [...new Set(body.months.map(String))] : (request.request_months || ['any']);
  if (!(months.length === 1 && months[0] === 'any') && !months.every((m) => allowed.has(m))) {
    throw invalid('Pick months in the next six, or any time.', 'months');
  }

  const { data: existing } = await supabaseAdmin.from('CrewDayInterest').select('id').eq('request_id', request.id).eq('user_id', userId).maybeSingle();
  if (!existing && home.id) {
    const { data: sameHome } = await supabaseAdmin.from('CrewDayInterest').select('id').eq('request_id', request.id).eq('home_id', home.id).maybeSingle();
    if (sameHome) throw new CrewDayError(409, 'HOME_ALREADY_JOINED', 'Your home is already counted on this street request.');
  }
  const { error } = await supabaseAdmin.from('CrewDayInterest').upsert({
    request_id: request.id,
    user_id: userId,
    home_id: home.id || null,
    street_label: streetOf(home.line),
    latitude: home.point.latitude,
    longitude: home.point.longitude,
    months,
  }, { onConflict: 'request_id,user_id' });
  if (error) {
    if (error.code === '23505') throw new CrewDayError(409, 'HOME_ALREADY_JOINED', 'Your home is already counted on this street request.');
    throw store.unavailable('interest_join', error);
  }

  const { data: allJoiners } = await supabaseAdmin.from('CrewDayInterest').select('home_id, user_id').eq('request_id', request.id);
  const totalHomes = distinctHomeCount(request, allJoiners || []);

  // When a street request hits 2+ distinct interested homes for the first time (and is active), send priority alert to matched crews.
  if (!existing && totalHomes === 2 && !isAdvance(request)) {
    const story = (await storiesOf([request.id])).get(String(request.id)) || noStory();
    const matched = await crews.forRequest(request, { limit: crews.INITIAL_TOLD }).catch(() => []);
    for (const crew of matched.filter((c) => !story.passed.has(c.id))) {
      // eslint-disable-next-line no-await-in-loop
      await notices.requestNearby(request, crew.id, crews.distanceText(crew.meters), { priority: true, homes: totalHomes }).catch(() => {});
    }
  }
  return { joined: true, request_id: request.id, interested_homes: totalHomes };
}

/** DELETE /requests/:id/interest: leave a Street Interest Pool. */
async function leaveInterest(requestId, userId) {
  const { error } = await supabaseAdmin.from('CrewDayInterest').delete().eq('request_id', requestId).eq('user_id', userId);
  if (error) throw store.unavailable('interest_leave', error);
  const [request, { data: allJoiners }] = await Promise.all([
    store.getDay(requestId, { kind: 'request' }).catch(() => null),
    supabaseAdmin.from('CrewDayInterest').select('home_id, user_id').eq('request_id', requestId),
  ]);
  return { left: true, request_id: requestId, interested_homes: distinctHomeCount(request, allJoiners || []) };
}

// ── Up to 3 Quick Crew Proposals (D4) ──────────────────────────

/** POST /requests/:id/proposals: crew submits a quick proposal (max 3 pending, 24h expiry, withdrawable). */
async function createProposal(requestId, userId, body = {}) {
  const days = require('./days');
  const businessUserId = String(body.business_id || '');
  await days.editorOf(businessUserId, userId);
  const ready = await store.readiness(businessUserId);
  if (!ready.ready) {
    throw new CrewDayError(409, 'BUSINESS_NOT_READY', 'Publish your business page and set up payouts before proposing a Crew Day.', { missing: ready.missing });
  }
  const request = await forCrew(requestId, businessUserId);
  const tz = request.timezone || rules.DEFAULT_TIMEZONE;
  const serviceDate = String(body.service_date || '');
  const dateDt = DateTime.fromISO(serviceDate, { zone: tz });
  const today = rules.todayIn(tz);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !dateDt.isValid || serviceDate < today) throw invalid('Pick a date from today on.', 'service_date');
  if (dateDt.diff(DateTime.fromISO(today, { zone: tz }), 'days').days > rules.HORIZON_DAYS) {
    throw invalid(`Pick a date in the next ${rules.HORIZON_DAYS} days.`, 'service_date');
  }
  if (!wants(request.request_months, serviceDate)) {
    throw invalid('Pick a date inside the months this street asked for.', 'service_date');
  }
  const windowStart = days.parseTime(body.window_start || '09:00', 'window_start', 'The arrival window');
  const windowEnd = days.parseTime(body.window_end || '14:00', 'window_end', 'The arrival window');
  if (windowEnd <= windowStart) throw invalid('The arrival window has to end after it starts.', 'window_end');
  const capacity = Number(body.capacity ?? rules.SERVICES[request.service]?.default_capacity ?? 6);
  if (!Number.isInteger(capacity) || capacity < rules.CAPACITY.min || capacity > rules.CAPACITY.max) {
    throw invalid(`How many homes you can take must be ${rules.CAPACITY.min} to ${rules.CAPACITY.max}.`, 'capacity');
  }
  const radiusM = Number(body.radius_m ?? 400);
  if (!Number.isInteger(radiusM) || radiusM < rules.RADIUS_M.min || radiusM > rules.RADIUS_M.max) {
    throw invalid(`Reach must be ${rules.RADIUS_M.min} to ${rules.RADIUS_M.max} meters.`, 'radius_m');
  }
  const minutesPerHome = body.minutes_per_home == null ? null : Number(body.minutes_per_home);
  if (minutesPerHome != null) {
    if (!Number.isInteger(minutesPerHome) || minutesPerHome < 10 || minutesPerHome > 600) throw invalid('Minutes per home must be 10 to 600.', 'minutes_per_home');
    const fits = rules.contiguousFitCount(windowStart, windowEnd, [], minutesPerHome);
    if (capacity > fits) throw invalid(`Only ${fits} ${fits === 1 ? 'home fits' : 'homes fit'} in that arrival window.`, 'capacity');
  }
  const commitment = body.commitment || 'conditional';
  if (!['guaranteed', 'conditional'].includes(commitment)) throw invalid('Choose guaranteed or conditional.', 'commitment');
  const minHomes = commitment === 'conditional' ? Number(body.min_homes ?? Math.min(2, capacity)) : null;
  if (commitment === 'conditional' && (!Number.isInteger(minHomes) || minHomes < 2 || minHomes > capacity)) {
    throw invalid(`Minimum homes must be 2 to ${capacity}.`, 'min_homes');
  }
  const taxRateBp = body.tax_rate_bp == null ? 0 : Number(body.tax_rate_bp);
  if (!Number.isInteger(taxRateBp) || taxRateBp < 0 || taxRateBp > 1500) throw invalid('Sales tax must be 0 to 1500 bp.', 'tax_rate_bp');
  const priceOptions = await days.withUsualPrices(businessUserId, days.parseOptions(body.price_options));
  const addOns = days.parseAddOns(body.add_ons);
  const included = days.parseLines(body.included ?? rules.SERVICES[request.service]?.included ?? [], { field: 'included', max: 6, words: 'six things the crew does' });
  const excluded = days.parseLines(body.excluded, { field: 'excluded', max: 4, words: 'four things that are extra' });
  const note = body.note == null ? null : String(body.note).trim().slice(0, 300) || null;
  const prepNote = body.prep_note == null ? null : String(body.prep_note).trim().slice(0, 500) || null;
  const expiresHours = Math.min(72, Math.max(4, Number(body.expires_hours) || PROPOSAL_DEFAULT_HOURS));
  const latestUseful = rules.localInstant(serviceDate, windowStart, tz).minus({ hours: 2 });
  const expiresAt = DateTime.min(DateTime.now().plus({ hours: expiresHours }), latestUseful).toUTC();
  if (!expiresAt.isValid || expiresAt <= DateTime.now().plus({ minutes: 30 })) {
    throw invalid('Pick a later date so neighbors have time to respond.', 'service_date');
  }

  const { data: proposal, error } = await supabaseAdmin.from('CrewDayProposal').insert({
    request_id: request.id,
    business_user_id: businessUserId,
    created_by: userId,
    service_date: serviceDate,
    window_start: windowStart,
    window_end: windowEnd,
    capacity,
    radius_m: radiusM,
    commitment,
    min_homes: minHomes,
    minutes_per_home: minutesPerHome,
    tax_rate_bp: taxRateBp,
    price_options: priceOptions,
    add_ons: addOns,
    included,
    excluded,
    outside_only: body.outside_only === undefined ? true : Boolean(body.outside_only),
    prep_note: prepNote,
    note,
    status: 'pending',
    expires_at: expiresAt.toISO(),
  }).select('*').single();

  if (error) {
    if (/CREW_DAY_PROPOSALS_FULL/.test(error.message)) throw new CrewDayError(409, 'PROPOSALS_FULL', 'Three crews have already proposed dates for this street.');
    if (/CREW_DAY_REQUEST_CLOSED/.test(error.message)) throw new CrewDayError(409, 'REQUEST_CLOSED', 'This street already has a Crew Day open.');
    if (error.code === '23505') throw new CrewDayError(409, 'ALREADY_PROPOSED', 'Your business already submitted a proposal for this street.');
    throw store.unavailable('proposal_create', error);
  }

  const facts = (await store.crewFacts([businessUserId])).get(businessUserId);
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'crew', kind: 'proposal_sent', data: { proposal_id: proposal.id, business_user_id: businessUserId }, visibleTo: 'operator' });
  await notices.proposalReceived(request, proposal, facts).catch(() => {});
  return formatProposalCard(proposal, facts, { canChoose: false });
}

/** POST /proposals/:id/withdraw: crew releases its date hold before the street picks it. */
async function withdrawProposal(proposalId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(proposalId || ''))) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that proposal.");
  const { data: proposal, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('id', proposalId).maybeSingle();
  if (error) throw store.unavailable('proposal_read', error);
  if (!proposal) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that proposal.");
  await require('./days').editorOf(proposal.business_user_id, userId);
  if (proposal.status === 'withdrawn') return { withdrawn: true, proposal_id: proposal.id };
  if (proposal.status !== 'pending') throw new CrewDayError(409, 'CHANGED', "This proposal can't be withdrawn now.");
  const { data: updated, error: upErr } = await supabaseAdmin.from('CrewDayProposal')
    .update({ status: 'withdrawn', updated_at: nowIso() }).eq('id', proposal.id).eq('status', 'pending').select('*').maybeSingle();
  if (upErr) throw store.unavailable('proposal_withdraw', upErr);
  if (!updated) throw new CrewDayError(409, 'CHANGED', 'This proposal just changed.');
  return { withdrawn: true, proposal_id: updated.id };
}

/**
 * POST /proposals/:id/choose: starter (or an interested neighbor after 24h fallback) recommends a crew proposal,
 * opening the Crew Day for the street. Never books or charges any household automatically!
 */
async function chooseProposal(proposalId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(proposalId || ''))) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that proposal.");
  const { data: proposal, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('id', proposalId).maybeSingle();
  if (error) throw store.unavailable('proposal_read', error);
  if (!proposal) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that proposal.");
  const request = await store.getDay(proposal.request_id, { kind: 'request' });
  if (!request) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that street request.");

  const isStarter = String(request.created_by) === String(userId);
  if (!isStarter) {
    const { data: interest } = await supabaseAdmin.from('CrewDayInterest').select('id')
      .eq('request_id', request.id).eq('user_id', userId).maybeSingle();
    if (!interest) throw new CrewDayError(403, 'NOT_ALLOWED', 'Only the starter or an interested neighbor on this street can choose a proposal.');
    const fallbackAt = proposalFallbackAt(proposal);
    if (Date.now() < Date.parse(fallbackAt)) {
      throw new CrewDayError(409, 'STARTER_FIRST', `The neighbor who started this request gets first choice until ${rules.formatDeadline(fallbackAt, request.timezone)}.`);
    }
  }

  if (proposal.status === 'chosen' && proposal.crew_day_id) {
    const existingDay = await store.getDay(proposal.crew_day_id, { kind: 'offer' });
    return { proposal_id: proposal.id, crew_day_id: existingDay?.id || proposal.crew_day_id, code: existingDay?.share_code || null, status: existingDay?.status || null };
  }
  if (proposal.status !== 'pending' || Date.parse(proposal.expires_at) <= Date.now()) {
    throw new CrewDayError(409, 'PROPOSAL_EXPIRED', 'This proposal is no longer available.');
  }
  if (request.status !== 'requested') throw new CrewDayError(409, 'REQUEST_CLOSED', 'A Crew Day is already open for this street.');

  // Atomically claim the proposal first so two taps can never open two days.
  const { data: claimed, error: claimErr } = await supabaseAdmin.from('CrewDayProposal')
    .update({ status: 'chosen', chosen_by_user_id: userId, updated_at: nowIso() })
    .eq('id', proposal.id).eq('status', 'pending').select('*').maybeSingle();
  if (claimErr) throw store.unavailable('proposal_claim', claimErr);
  if (!claimed) throw new CrewDayError(409, 'CHANGED', 'A proposal was just chosen for this street.');

  let day;
  try {
    day = await require('./days').createFromProposal(claimed, request);
  } catch (err) {
    // Roll proposal back to pending if Crew Day creation failed (e.g. date became invalid).
    await supabaseAdmin.from('CrewDayProposal').update({ status: 'pending', chosen_by_user_id: null, updated_at: nowIso() }).eq('id', claimed.id).eq('status', 'chosen');
    throw err;
  }

  await supabaseAdmin.from('CrewDayProposal').update({ crew_day_id: day.id, updated_at: nowIso() }).eq('id', claimed.id);
  const { data: others } = await supabaseAdmin.from('CrewDayProposal')
    .update({ status: 'declined', updated_at: nowIso() })
    .eq('request_id', request.id).eq('status', 'pending').neq('id', claimed.id).select('*');

  // Notify chosen crew and declined crews; starter + compatible Street Interest neighbors were already invited by open() -> answerFrom().
  await notices.proposalOutcome(request, claimed, day, true).catch(() => {});
  for (const declined of others || []) {
    // eslint-disable-next-line no-await-in-loop
    await notices.proposalOutcome(request, declined, null, false).catch(() => {});
  }

  return {
    proposal_id: claimed.id,
    crew_day_id: day.id,
    code: day.share_code,
    status: day.status,
    message: day.status === 'open'
      ? 'Crew Day is open! Review your own price to book — no neighbor is booked automatically.'
      : 'Crew Day submitted for Pantopus review. Everyone interested will be notified as soon as it opens.',
  };
}

/** POST /requests/:id/expand: opens a named-crew request to all matched local crews (1-tap after 48h). */
async function expandToAllCrews(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || String(request.created_by) !== String(userId)) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  if (request.status !== 'requested' || request.fulfilled_by) throw new CrewDayError(409, 'CHANGED', 'This request was already answered.');
  if (!request.business_user_id) return { expanded: true, request_id: request.id, already_open: true };
  const { data: updated, error } = await supabaseAdmin.from('CrewDay')
    .update({ business_user_id: null, updated_at: nowIso() })
    .eq('id', request.id).eq('status', 'requested').is('fulfilled_by', null).select('*').maybeSingle();
  if (error || !updated) throw store.unavailable('request_expand', error);
  await store.addEvent({ day: updated, actorUserId: userId, actorRole: 'household', kind: 'request_expanded', visibleTo: 'operator' });
  const { matched, delivered } = await tell(updated, noStory(), { limit: crews.INITIAL_TOLD })
    .catch(() => ({ matched: [], delivered: [] }));
  return { expanded: true, request_id: updated.id, crews_matched: matched.length, crews_delivered: delivered.length };
}

/**
 * POST /requests/:id/decline { note, business_id? }: the crew it asked can't come, and the household hears.
 * For an open request it is one crew passing: it leaves that crew's list, and nobody is told.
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
  /* eslint-disable no-await-in-loop */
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
    // eslint-disable-next-line no-await-in-loop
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

/** Ends unanswered requests, reminds named crews at 24h, offers 1-tap expand at 48h, and runs proposal expiry/reminders. */
async function runWaiting({ now = new Date() } = {}) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('fulfilled_by', null)
    .lt('created_at', new Date(now.getTime() - NAMED_REMIND_HOURS * HOUR_MS).toISOString()).order('created_at').limit(500);
  if (error) throw store.unavailable('waiting_requests', error);
  const result = { ended: 0, reminded: 0, expand_offered: 0, proposals_expired: 0, proposals_reminded: 0 };
  const end = async (request, note) => {
    const { data: ended, error: unsaved } = await supabaseAdmin.from('CrewDay').update({ status: 'no_crew', review_note: note, reviewed_at: now.toISOString(), updated_at: now.toISOString() })
      .eq('id', request.id).eq('status', 'requested').is('fulfilled_by', null).select('*').maybeSingle();
    if (unsaved) throw store.unavailable('request_end', unsaved);
    if (!ended) return;
    result.ended += 1;
    await notices.requestAnswered(ended, null).catch(() => {});
  };
  for (const request of data || []) {
    /* eslint-disable no-await-in-loop */
    const waited = now - Date.parse(request.created_at);
    if (monthsOver(request, now)) {
      await end(request, 'No crew opened a day in time. You can ask again whenever you like.');
    } else if (request.business_user_id && waited > NAMED_DAYS * DAY_MS) {
      await end(request, "They didn't answer. You can ask for the same day from any local crew instead.");
    } else if (request.business_user_id) {
      const { data: events } = await supabaseAdmin.from('CrewDayEvent').select('kind')
        .eq('crew_day_id', request.id).in('kind', ['request_reminded', 'request_expand_offered']);
      const seen = new Set((events || []).map((e) => e.kind));
      if (!seen.has('request_reminded') && waited >= NAMED_REMIND_HOURS * HOUR_MS) {
        await store.addEvent({ day: request, actorRole: 'system', kind: 'request_reminded', visibleTo: 'operator' });
        await notices.requestForCrew(request, { reminder: true }).catch(() => {});
        result.reminded += 1;
      }
      if (!seen.has('request_expand_offered') && waited >= NAMED_EXPAND_HOURS * HOUR_MS) {
        await store.addEvent({ day: request, actorRole: 'system', kind: 'request_expand_offered', visibleTo: 'operator' });
        await notices.requestNamedSlow(request).catch(() => {});
        result.expand_offered += 1;
      }
    }
    /* eslint-enable no-await-in-loop */
  }

  // Expire pending proposals past expires_at, and remind the starter halfway through the proposal window (hour 12 of 24) before neighbor fallback unlocks at 75% (hour 18).
  const at = now.toISOString();
  const { data: expired } = await supabaseAdmin.from('CrewDayProposal')
    .update({ status: 'expired', updated_at: at })
    .eq('status', 'pending').lte('expires_at', at).select('id');
  result.proposals_expired = (expired || []).length;

  const { data: waitingProps } = await supabaseAdmin.from('CrewDayProposal').select('*')
    .eq('status', 'pending').is('reminded_at', null).gt('expires_at', at).limit(200);
  const dueToRemind = (waitingProps || []).filter((p) => now.getTime() >= Date.parse(proposalRemindAt(p)));
  const byReq = new Map();
  for (const p of dueToRemind) byReq.set(String(p.request_id), [...(byReq.get(String(p.request_id)) || []), p]);
  const reqMap = await store.daysById([...byReq.keys()]);
  for (const [reqId, props] of byReq) {
    const req = reqMap.get(reqId);
    if (!req || req.status !== 'requested') continue;
    // eslint-disable-next-line no-await-in-loop
    await supabaseAdmin.from('CrewDayProposal').update({ reminded_at: at, updated_at: at })
      .in('id', props.map((p) => p.id)).is('reminded_at', null);
    // eslint-disable-next-line no-await-in-loop
    await notices.proposalReminder(req, props.length).catch(() => {});
    result.proposals_reminded += 1;
  }

  return result;
}

/** Once a day: activates advance-interest requests entering the 30-day window and expands quiet open requests up to 12 crews. */
async function keepLooking({ now = new Date() } = {}) {
  const { data, error } = await openRequests().order('created_at').limit(500);
  if (error) throw store.unavailable('open_requests', error);
  const ready = (data || []).filter((r) => !isAdvance(r, now));
  const stories = await storiesOf(ready.map((r) => r.id));
  let told = 0;
  for (const request of ready) {
    const story = stories.get(String(request.id));
    // Skip expansion if a proposal is already pending on this request.
    if ((story.proposals || []).some((p) => p.status === 'pending' && Date.parse(p.expires_at) > now.getTime())) continue;
    const limit = story.told.size === 0 ? crews.INITIAL_TOLD : crews.TOLD_AT_ONCE;
    // eslint-disable-next-line no-await-in-loop
    const res = await tell(request, story, { limit, homes: 1 + story.interestCount }).catch(() => ({ delivered: [] }));
    told += res.delivered.length;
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

module.exports = {
  create, answer, card, stillShown, storiesOf, streetOf, waitingFor, noneWaitingText, waitingLine, forCrew, link,
  answerFrom, fitCheck, decline, withdraw, runWaiting, keepLooking,
  nearbyRequests, joinInterest, leaveInterest, createProposal, withdrawProposal, chooseProposal, expandToAllCrews,
  isAdvance, proposalRemindAt, proposalFallbackAt,
};
