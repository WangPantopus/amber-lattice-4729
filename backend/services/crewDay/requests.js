'use strict';

/**
 * A household asks for a street day: of one crew ("Ask this crew for a day"), or of any (Pantopus looks for one). It says
 * "Waiting for the crew" until that crew opens a day for it; then the household has an invitation to share, with nobody to
 * chase and no money to collect. A crew hears the street and the service, never who asked or from which house.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const notices = require('./notices');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();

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
  const crewId = body.business_id ? String(body.business_id) : null;
  if (crewId) {
    const facts = /^[0-9a-f-]{36}$/i.test(crewId) ? (await store.crewFacts([crewId])).get(crewId) : null;
    if (!facts?.published || await blockService.isBlocked(userId, crewId)) throw invalid("That crew isn't taking requests right now.", 'business_id');
    if ((await require('./days').crewAccess(crewId, userId)).hasAccess) throw new CrewDayError(409, 'OWN_CREW', 'This is your own business. Create the day instead.');
    const { data: waiting } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').eq('created_by', userId)
      .eq('business_user_id', crewId).eq('service', body.service).limit(1).maybeSingle();
    if (waiting) return waiting;
  }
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
  await (crewId ? notices.requestForCrew(request) : notices.requestNew(request)).catch(() => {});
  return request;
}

/** A request as its household sees it. `crew` and `day`: who was asked, and the day that answered it. */
function card(request, crew = null, day = null) {
  const waiting = request.fulfilled_by ? 'The crew is setting up your day' : crew ? 'Waiting for the crew' : 'Looking for a crew';
  const status = { requested: waiting, offer_ready: 'Your day is open', no_crew: "Can't make it this time" }[request.status];
  return {
    id: request.id, title: request.title, service: request.service, service_label: (rules.SERVICES[request.service] || rules.SERVICES.other).label,
    street_label: request.street_label, city: request.city, state: request.state, months: request.request_months || [], note: request.request_note,
    status: request.status, status_text: status, answer_note: request.review_note, answered_at: request.reviewed_at, created_at: request.created_at,
    crew: crew ? store.publicCrew(crew) : null,
    offer: day && ['open', 'in_progress'].includes(day.status) ? { crew_day_id: day.id, code: day.share_code, title: day.title } : null,
  };
}

/** The requests a crew hasn't answered: the street, the service and when, never who asked. */
async function waitingFor(businessUserId) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('business_user_id', businessUserId).eq('status', 'requested')
    .is('fulfilled_by', null).order('created_at').limit(50);
  if (error) throw store.unavailable('crew_requests', error);
  return (data || []).map((r) => ({ id: r.id, title: r.title, service: r.service, service_label: (rules.SERVICES[r.service] || rules.SERVICES.other).label,
    street_label: r.street_label, city: r.city, state: r.state, months: r.request_months || [], note: r.request_note, created_at: r.created_at,
    // Where a day would start from: the street, to the nearest hundred meters or so, never the house.
    center: { latitude: Math.round(r.center_latitude * 1000) / 1000, longitude: Math.round(r.center_longitude * 1000) / 1000 } }));
}

async function forCrew(requestId, businessUserId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || request.business_user_id !== businessUserId || request.status !== 'requested') throw invalid("We couldn't find that request.", 'request_id');
  return request;
}

/** The crew started a day for a request. The household hears once it opens. */
async function link(request, day) {
  const { error } = await supabaseAdmin.from('CrewDay').update({ fulfilled_by: day.id, updated_at: nowIso() }).eq('id', request.id);
  if (error) throw store.unavailable('request_link', error);
}

/** A day opened: whoever asked for it gets its invitation. */
async function answerFrom(day) {
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'offer_ready', reviewed_at: nowIso(), updated_at: nowIso() }).eq('kind', 'request')
    .eq('fulfilled_by', day.id).eq('status', 'requested').select('*');
  if (error) throw store.unavailable('request_answer', error);
  for (const request of data || []) await notices.requestAnswered(request, day).catch(() => {}); // eslint-disable-line no-await-in-loop
}

/** POST /requests/:id/decline { note }: the crew it asked can't come. */
async function decline(requestId, userId, body = {}) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request?.business_user_id || !(await require('./days').crewAccess(request.business_user_id, userId, 'profile.edit')).hasAccess) {
    throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  }
  if (request.status !== 'requested') throw new CrewDayError(409, 'CHANGED', 'This request was already answered.');
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'no_crew', review_note: require('./bookings').text(body.note, 300), reviewed_by: userId, reviewed_at: nowIso(), updated_at: nowIso() })
    .eq('id', request.id).eq('status', 'requested').select('*').maybeSingle();
  if (error || !data) throw store.unavailable('request_decline', error);
  await notices.requestAnswered(data, null).catch(() => {});
  return data;
}

/** POST /requests/:id/withdraw: whoever asked takes it back. */
async function withdraw(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || String(request.created_by) !== String(userId)) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  const { error } = await supabaseAdmin.from('CrewDay').delete().eq('id', request.id).eq('kind', 'request');
  if (error) throw store.unavailable('request_withdraw', error);
  return { withdrawn: true };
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
    .update({ ...fields, reviewed_by: operatorId, reviewed_at: now, updated_at: now }).eq('id', request.id).select('*').single();
  if (error) throw store.unavailable('request_answer', error);
  await store.addEvent({ day: updated, actorUserId: operatorId, actorRole: 'operator', kind: 'request_answered',
    data: { action: body.action, crew_day_id: offer?.id || null }, visibleTo: 'operator' });
  await notices.requestAnswered(updated, offer).catch(() => {});
  const admin = require('./admin');
  const people = await admin.households([updated.created_by]);
  return admin.requestCard(updated, people.get(String(updated.created_by)));
}

module.exports = { create, answer, card, streetOf, waitingFor, forCrew, link, answerFrom, decline, withdraw };
