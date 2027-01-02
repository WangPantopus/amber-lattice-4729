'use strict';

/**
 * Grow my Crew Day (docs/product/crew-day/README.md): for each coming day of a crew that still takes homes, what is free, whether
 * homes nearby want this work, what one more home would leave, and what the crew can do about it by hand.
 *
 *  - It only reads. Every step is a tap on the page that has it, nothing is sent and nobody is enrolled.
 *  - Interest is counted by address, only homes that fit the day (./fits.js), and said as 2+, 5+ or 10+ homes. One home alone is never said, nor who, which street or which house.
 *  - What one more home would leave is an estimate for whoever sees money at the crew. From three finished days of the same work on it goes
 *    by what those really took, failed and gave back; whatever isn't known is named in `assumes` and never counted as zero in silence.
 *  - Nothing Pantopus reckons for itself is in it.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const interest = require('./interest');
const paidRoutes = require('./paidRoutes');
const worth = require('./worth');

const { CrewDayError } = rules;
const DAYS_SHOWN = 12;
const LEARN = { least: 3, most: 20, years: 2 };
const m = rules.formatReceipt;
const about = (cents) => (cents < 0 ? `-$${Math.round(-cents / 100).toLocaleString('en-US')}` : `$${Math.round(cents / 100).toLocaleString('en-US')}`);
const homesText = (n) => `${n} ${n === 1 ? 'home' : 'homes'}`;

// ── What this crew's own days show ─────────────────────────────

/** Pure: from finished days [{ day, rows, events }]: { days, minutes_at, minutes_between, least_minutes_at (its quickest day), failed, back }, and which days with how many homes, from which date on. What can't be told is null. */
function learnedFrom(days) {
  const sum = (list) => list.reduce((total, one) => total + one, 0);
  const at = days.map(({ day, rows }) => ({ minutes: worth.atHomes(rows, day), homes: worth.worked(rows).length })).filter((one) => one.minutes !== null);
  const ways = days.map(({ day, rows }) => worth.between(rows, day)).filter(Boolean);
  const done = sum(days.map(({ rows }) => worth.worked(rows).length));
  const failed = sum(days.map(({ day, rows, events }) => worth.tries(rows, events, day.timezone).homes));
  const paid = days.flatMap(({ rows }) => rows.filter((b) => b.paid_at));
  const off = (b) => (b.line_items || []).filter((item) => item.kind === 'credit').reduce((total, item) => total - item.price_cents, 0);
  const asked = sum(paid.map((b) => b.price_cents - rules.givenBackBefore(b) + off(b)));
  return { days: days.length, since: days.map(({ day }) => day.service_date).sort()[0], day_ids: days.map(({ day }) => day.id), homes_of: Object.fromEntries(days.map(({ day, rows }) => [day.id, worth.worked(rows).length])),
    least_minutes_at: at.length >= LEARN.least ? Math.min(...at.map((one) => one.minutes / one.homes)) : null, minutes_at: at.length >= LEARN.least ? sum(at.map((one) => one.minutes)) / sum(at.map((one) => one.homes)) : null, minutes_between: ways.length >= LEARN.least ? sum(ways.map((one) => one.minutes)) / sum(ways.map((one) => one.ways)) : null,
    failed: done + failed ? failed / (done + failed) : 0, back: asked ? sum(paid.map((b) => off(b) + (b.refunded_cents || 0) - rules.givenBackBefore(b))) / asked : null };
}

/** The same for a crew's newest finished days of this work, or null under three of them. */
async function learned(businessId, service) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*, work:CrewDayBooking!inner(id)').not('work.done_at', 'is', null).eq('kind', 'offer').eq('business_user_id', businessId).eq('service', service).in('status', ['open', 'in_progress', 'done'])
    .gte('service_date', DateTime.now().minus({ years: LEARN.years }).toISODate()).order('service_date', { ascending: false }).order('id').limit(LEARN.most);
  if (error) throw store.unavailable('grow_learned', error);
  const days = (data || []).map(({ work: _work, ...day }) => day);
  if (days.length < LEARN.least) return null;
  const ids = days.map((day) => day.id);
  const [rowsOf, records] = await Promise.all([store.bookingsByDay(ids), require('./results').recordsOf(ids)]);
  const over = days.map((day) => ({ day, rows: rowsOf.get(String(day.id)) || [], events: records.get(String(day.id)) })).filter(({ rows }) => !rows.some((b) => rules.ON_ROUTE.includes(b.status) && !b.missed_at));
  return over.length >= LEARN.least ? learnedFrom(over) : null;
}

/**
 * The same for somebody who sees the money and may not edit the days: without how long visits took and how many came to nothing. Three days of one
 * home each, two of them on this person's own route, would tell the third (./results.js keeps that back too). `failed` is null then, never 0.
 */
const withoutVisits = (knows) => knows && { ...knows, minutes_at: null, minutes_between: null, least_minutes_at: null, failed: null };

// ── One more home ──────────────────────────────────────────────

/** The price most homes of this day pay, or its lowest fixed one: { price_cents, tax_cents, usual, minutes } or null when it has none. `minutes`: what homes of that price take. */
function priceOf(day, rows) {
  const count = new Map();
  const { ownMinutes } = require('./dayTime');
  // Two kinds may cost the same: then the longer one, so that an hour never looks better than it is.
  const takes = new Map();
  const longer = (price, minutes) => takes.set(price, Math.max(takes.get(price) || 0, minutes || 0));
  for (const b of rows.filter((one) => rules.COMMITTED.includes(one.status) && one.price_cents)) { const { price_cents: price } = rules.basePart(b); if (price <= 0) continue; count.set(price, (count.get(price) || 0) + 1); longer(price, ownMinutes(b, day)); }
  const most = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  const lowest = day.price_options.filter((option) => !option.needs_look && option.price_cents).map((option) => option.price_cents).sort((a, b) => a - b)[0];
  const price = most || lowest;
  if (!most) for (const option of day.price_options.filter((one) => !one.needs_look && one.price_cents === lowest)) longer(lowest, option.minutes || day.minutes_per_home);
  return price ? { minutes: takes.get(price) || null, price_cents: price, tax_cents: rules.taxInside(price, day.tax_rate_bp), usual: Boolean(most) } : null;
}

async function oneMore(day, rows, knows) {
  const price = priceOf(day, rows);
  if (!price) return null;
  const share = await require('./money').shareOf(day, price.price_cents, price.tax_cents, 'pantopus');
  const failed = knows?.failed ?? 0;
  const back = knows?.back ?? 0;
  const keeps = Math.round((share.net_cents - price.tax_cents) * (1 - failed) * (1 - back));
  const whole = knows && knows.minutes_at !== null && knows.minutes_between !== null;
  const minutes = whole ? knows.minutes_at + knows.minutes_between : price.minutes;
  const perHour = minutes ? Math.round((keeps * 60) / minutes) : null;
  const percent = (part) => `${Math.max(1, Math.round(part * 100))}%`;
  return {
    keeps_cents: keeps, per_hour_cents: perHour, minutes: minutes ? Math.round(minutes) : null,
    text: `One more home would leave you about ${about(keeps)} after ${price.tax_cents ? 'sales tax and ' : ''}fees, before your own costs${perHour === null ? '' : `, about ${about(perHour)} for an hour`}.`,
    rests_on: { days: knows?.days ?? 0, text: knows ? `From your last ${knows.days} finished days of this work.` : null },
    counted: knows ? [whole ? `${Math.round(knows.minutes_at)} minutes at a home and ${Math.round(knows.minutes_between)} to the next` : null, failed ? `You couldn't work at ${percent(failed)} of homes` : null, back ? `${percent(back)} was taken off or went back` : null].filter(Boolean) : [],
    assumes: [
      price.usual ? `Assumes ${m(price.price_cents)}, what most homes on this day pay, and a home that is new to you.` : `Assumes ${m(price.price_cents)}, this day's lowest price, and a home that is new to you.`,
      whole ? null : minutes ? `Goes by the ${price.minutes} minutes you set for ${price.minutes === day.minutes_per_home ? 'one home' : 'such a home'}. Driving to it isn't in this, unless you counted it there.` : 'You didn\'t say how long a home takes, so there is no amount for an hour.',
      knows ? null : `Homes where you couldn't work and money you give back aren't in this. We know that after ${LEARN.least} finished days of this work.`,
      knows && knows.failed === null ? 'Homes where you couldn\'t work aren\'t in this.' : null,
      knows && knows.back === null ? 'Money you give back isn\'t in this: none of those days is paid yet.' : null,
    ].filter(Boolean),
  };
}

// ── Homes that want this work ──────────────────────────────────

/** How many homes near this day want its work and fit it (./fits.js): { homes, text }. `room`: how many more it can take. */
async function wanting(day, room) {
  if (day.service === 'other') return { homes: 0, text: null };
  const pad = { lat: day.radius_m / 111000, lng: day.radius_m / (111000 * Math.max(0.2, Math.cos((day.center_latitude * Math.PI) / 180))) };
  // A request's own home may lie in the area while its neighbors' don't, and the other way round.
  const near = interest.NEAR_M / 111000;
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('service', day.service).in('status', ['requested', 'offer_ready'])
    .gte('center_latitude', day.center_latitude - pad.lat - near).lte('center_latitude', day.center_latitude + pad.lat + near).gte('center_longitude', day.center_longitude - pad.lng - 2 * near).lte('center_longitude', day.center_longitude + pad.lng + 2 * near)
    .order('created_at', { ascending: false }).limit(300);
  if (error) throw store.unavailable('grow_interest', error);
  const crew = String(day.business_user_id);
  // Another crew's day that answered it may have done the work already.
  const requests = [];
  for (const r of (data || []).filter((one) => (!one.business_user_id || String(one.business_user_id) === crew) && (one.status === 'requested' || String(one.fulfilled_by) === String(day.id)))) {
    if (r.created_by && !await blockService.isBlocked(r.created_by, crew)) requests.push(r); // eslint-disable-line no-await-in-loop -- those near one street
  }
  const [joined, keys] = await Promise.all([interest.rowsOf(requests.map((r) => r.id)), interest.keysOf(requests)]);
  return require('./fits').count(day, { requests, rows: joined, keys, room });
}

// ── A day ──────────────────────────────────────────────────────

async function dayOf(day, rows, reader, learnedOf) {
  const reads = require('./reads');
  const onRoute = (day.assigned_user_ids || []).map(String).includes(String(reader.userId));
  const card = reads.dayCard(day, rows.filter((b) => !rules.asking(b)), { opens: reader.canEdit || onRoute, canEdit: reader.canEdit, seesMoney: reader.seesMoney });
  const places = require('./lengths').leftOn(day, rows) ?? require('./places').leftOf(day, card.committed);
  const least = require('./dayTime').shortest(day);
  // Whoever only looks would tell from it that somebody is busy, and for how long (./reads.js, crewDay).
  const { free, longest } = reads.freeOn(reader.canEdit ? await require('./places').withOutside(day) : day, rows);
  const enough = day.minutes_per_home ? longest >= least : null;
  const fits = places > 0 && enough !== false;
  const waiting = rows.filter((b) => b.status === 'waitlisted').length;
  const quietly = (what, promise, otherwise) => promise.catch((err) => { logger.warn('crewDay.grow_unread', { crewDayId: day.id, what, error: err.message }); return otherwise; });
  const [wanted, invitable, knows] = await Promise.all([quietly('interest', wanting(day, require('./fits').roomFor(places, day.minutes_per_home ? free : null, least)), { text: null }), reader.canEdit ? require('./hearAgain').count(day) : 0, reader.seesMoney && fits ? quietly('learned', learnedOf(day.service), null) : null]);
  const canAdd = Boolean(reader.canEdit && waiting && !places && enough && !day.pilot?.places?.wanted && day.capacity < rules.CAPACITY.max);
  // On a full day free minutes only say something to who could add a place.
  const time = day.minutes_per_home && (places || canAdd);
  return {
    id: day.id, title: day.title, date: day.service_date, date_text: card.date_text, window_text: card.window_text, state: card.state,
    places_left: places, places_text: places ? `${places} ${places === 1 ? 'place' : 'places'} left` : 'Full', free_minutes: time ? free : null, free_text: time ? `${free} minutes free` : null,
    fits, fits_text: !places ? 'This day is full.' : enough === false ? 'No more homes fit in the time that is free.' : enough ? 'One more home fits.' : null,
    waiting, interest_text: wanted.text ? `${wanted.text} nearby want this work and fit this day` : null,
    one_more: reader.seesMoney && fits ? await oneMore(day, rows, reader.canEdit ? knows : withoutVisits(knows)) : null,
    // What helps most comes first. Past customers are invited only while a home still fits.
    actions: [
      canAdd ? { key: 'add_place', label: 'Add a place', text: `${homesText(waiting)} ${waiting === 1 ? 'waits' : 'wait'}. Add a place, and the first is asked by itself.`, waiting } : null,
      { key: 'share', label: 'Share the link', text: null, url: card.share_url },
      reader.canEdit && fits && invitable ? { key: 'invite', label: 'Invite past customers', text: `${homesText(invitable)} nearby said you may tell them about new days.`, homes: invitable } : null,
      reader.canEdit && !day.discoverable ? { key: 'be_found', label: 'Let homes nearby find it', text: 'Only homes with the link see this day now.' } : null,
    ].filter(Boolean),
  };
}

/** What this person may see and do at this crew: { userId, canEdit, seesMoney }. */
async function readerOf(businessId, userId) {
  const { crewAccess } = require('./days');
  const [canEdit, finance] = await Promise.all([crewAccess(businessId, userId, 'profile.edit'), crewAccess(businessId, userId, 'finance.view')]);
  return { userId, canEdit: canEdit.hasAccess, seesMoney: canEdit.hasAccess || finance.hasAccess };
}

/** One coming day as its card on that page, for somebody of its crew, or null when it takes no homes now (./namedReads.js). `day` and `rows` were read, and whose they are was asked. */
async function forDay(day, rows, userId) {
  const reader = await readerOf(day.business_user_id, userId);
  return { reader, card: require('./bookings').isTaking(day) ? await dayOf(day, rows, reader, (service) => learned(day.business_user_id, service)) : null };
}

/** GET /business/:id/grow */
async function page(businessId, userId) {
  const { crewAccess } = require('./days');
  if (!/^[0-9a-f-]{36}$/i.test(String(businessId)) || !(await crewAccess(businessId, userId)).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that business.');
  const [reader, routes] = await Promise.all([readerOf(businessId, userId), paidRoutes.view('crew')]);
  // Beside whether anything paid is taken at all: whether this crew takes part.
  const paid = require('./pilot').forCrew(routes, businessId);
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('business_user_id', businessId).eq('status', 'open').gt('booking_closes_at', new Date().toISOString()).order('service_date').order('window_start').limit(50);
  if (error) throw store.unavailable('grow_days', error);
  const all = (data || []).filter((day) => require('./bookings').isTaking(day));
  const taking = all.slice(0, DAYS_SHOWN);
  const rowsOf = await store.bookingsByDay(taking.map((day) => day.id));
  // One look at the past for each kind of work, however many days have it.
  const kept = new Map();
  const learnedOf = (service) => { if (!kept.has(service)) kept.set(service, learned(businessId, service)); return kept.get(service); };
  const days = await Promise.all(taking.map((day) => dayOf(day, rowsOf.get(String(day.id)) || [], reader, learnedOf)));
  return { days, paid_routes: paid, more_text: all.length > DAYS_SHOWN ? `These are your next ${DAYS_SHOWN} days.` : null, empty_text: days.length ? null : 'None of your coming days takes more homes right now. When you open one, what you can still do for it shows here.' };
}

module.exports = { page, forDay, learned, learnedFrom, withoutVisits };
