'use strict';

/**
 * Local requests: a business chooses kinds of work and an area, and a few new public tasks a day are shown to it to quote.
 *
 *  - The choice is the business's own: "BusinessProfile".commerce_settings.local_requests, off until somebody with
 *    quotes.manage turns it on. Only such a person reads it, changes it or answers.
 *  - A task shown to it is a 'task.matched' line (businessLeads.js writes them through reserve_task_leads).
 *  - What it reads of a task is what the public task says, with a distance from the shown area: never the street, the
 *    notes about getting in, who posted it, or how many others have it.
 *  - The distance, and the business's own location it was measured from, are the ones on that line. Neither is worked out
 *    again, and neither is ever told to the poster.
 *  - Its answer is an ordinary quote (services/quotes), once for a task. Passing is a dismissed task, told to nobody.
 *  - Nothing here sends a notice. The customer hears of a quote as of any other.
 */

const { createHash } = require('node:crypto');
const { DateTime } = require('luxon');
const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../../utils/pagingValues');
const parsePoint = require('../../utils/parsePostGISPoint');
const { isFeatureEnabled } = require('../featureFlagService');
const { money, businessClock, feeBasisFor } = require('../businessMoney/shared');
const { licenceForAll, distanceOf } = require('../dispatch/candidates');
const { whenLabel, dayLabel } = require('../dispatch/scope');
const { placeName } = require('../businessCommerce/soldAt');
const trades = require('../dispatch/trades');

const FLAG = 'business_task_leads';
const PERMISSION = 'quotes.manage';
const MAX_KINDS = 8;
const RADII = [5, 10, 20];
const PER_DAY = 3;
const LISTED_DAYS = 14;
const LISTED = 30;
const MILE = 1609.344;
// Work Pantopus shows to a business on its own. Watching an empty home is never announced, so it is never matched.
const KINDS = trades.TRADES.filter((trade) => ['regulated', 'home', 'personal'].includes(trade.group) && trade.key !== 'house_watching');
const KIND_KEYS = new Set(KINDS.map((trade) => trade.key));
const PASS_REASONS = { too_far: 'Too far', too_busy: 'Too busy', not_our_work: 'Not our kind of work', price: 'The price is too low' };
const PAUSES = ['tomorrow', 'monday', 'open'];

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error) => fail(422, 'VALIDATION', error, { field });
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't check your local requests. Please try again.");
const gone = () => fail(409, 'REQUEST_CLOSED', 'This request is no longer open.');

const isOn = (user) => isFeatureEnabled(FLAG, user);

// ── What the business chose ──────────────────────────────────

/** The stored choice, or what a business that never chose has. */
function choiceOf(profile) {
  const kept = profile?.commerce_settings?.local_requests;
  const s = kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
  return {
    on: s.on === true,
    kinds: (Array.isArray(s.kinds) ? s.kinds : []).filter((key) => KIND_KEYS.has(key)),
    radius_miles: RADII.includes(s.radius_miles) ? s.radius_miles : 10,
    per_day: Number.isInteger(s.per_day) && s.per_day >= 1 && s.per_day <= PER_DAY ? s.per_day : PER_DAY,
    min_job_cents: Number.isInteger(s.min_job_cents) && s.min_job_cents > 0 ? s.min_job_cents : null,
    paused: s.paused === true,
    paused_until: s.paused_until || null,
    on_by: s.on_by || null,
    rev: Number.isInteger(s.rev) ? s.rev : 0,
  };
}

const pausedNow = (choice, now = Date.now()) => choice.paused && (!choice.paused_until || Date.parse(choice.paused_until) > now);

async function profileOf(businessId) {
  const { data, error } = await db.from('BusinessProfile').select('business_type, is_published, commerce_settings, updated_at')
    .eq('business_user_id', businessId).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw fail(404, 'NOT_FOUND', 'Not found');
  return data;
}

async function placesOf(businessId) {
  const { data, error } = await db.from('BusinessLocation').select('location').eq('business_user_id', businessId)
    .eq('is_active', true).not('location', 'is', null).limit(200);
  if (error) throw unavailable();
  return (data || []).map((row) => parsePoint(row.location)).filter(Boolean);
}

/**
 * The business's locations by name (id → "Downtown, Camas"), for which one a task was near: of the open ones only when
 * there are several, and of a closed one always. By name and town alone, since some keep their street to themselves.
 */
async function placeNames(businessId) {
  const { data, error } = await db.from('BusinessLocation').select('id, label, city, is_active').eq('business_user_id', businessId)
    .order('is_active', { ascending: false }).order('id').limit(1000);
  if (error) throw unavailable();
  const several = data.filter((row) => row.is_active).length > 1;
  return new Map(data.filter((row) => several || !row.is_active).map((row) => {
    const name = placeName({ label: row.label, city: row.city });
    return [row.id, name && (row.is_active ? name : `${name}, closed since`)];
  }));
}

const licensedFor = async (businessId, keys) => (await licenceForAll(businessId, keys)).active === true;

/** Whether the person who turned it on may still do so. Matching stops with their permission. */
async function stillAllowed(businessId, choice) {
  const { hasPermission } = require('../../utils/businessPermissions');
  return Boolean(choice.on_by) && await hasPermission(businessId, choice.on_by, PERMISSION, { throwOnError: true }) === true;
}

/** The settings screen: the choice, what can be chosen, and what stands in the way. */
async function view(businessId) {
  const profile = await profileOf(businessId);
  const choice = choiceOf(profile);
  const { canAskQuote } = require('../quotes/askForQuote');
  const regulated = KINDS.filter((kind) => kind.licenseRequired);
  const [places, zone, quotable, licensed, allowed] = await Promise.all([
    placesOf(businessId), businessClock(businessId),
    canAskQuote({ businessId, businessType: profile.business_type }),
    Promise.all(regulated.map((kind) => licensedFor(businessId, [kind.key]))),
    choice.on ? stillAllowed(businessId, choice) : true,
  ]);
  const has = new Map(regulated.map((kind, i) => [kind.key, licensed[i]]));
  const needs = [
    ...(profile.is_published ? [] : ['publish']), ...(places.length ? [] : ['location']), ...(quotable ? [] : ['service']),
    ...(allowed ? [] : ['turn_on_again']),
  ];
  const paused = pausedNow(choice);
  return {
    on: choice.on,
    kinds: choice.kinds,
    radius_miles: choice.radius_miles,
    per_day: choice.per_day,
    min_job_cents: choice.min_job_cents,
    paused,
    paused_until: paused ? choice.paused_until : null,
    paused_until_text: paused && choice.paused_until ? dayLabel(choice.paused_until, zone) : null,
    revision: choice.rev,
    // In this order; the screen says what to do about the first.
    needs,
    // A chosen kind whose licence isn't in force any more: nothing of it is shown until it is.
    kinds_without_licence: choice.kinds.filter((key) => has.get(key) === false),
    options: {
      kinds: KINDS.map((kind) => ({ key: kind.key, label: kind.label, license_required: kind.licenseRequired, available: has.get(kind.key) !== false })),
      radius_miles: RADII, per_day: [1, 2, 3], max_kinds: MAX_KINDS,
    },
  };
}

/** Changes the stored choice, if it is still the one the person saw. The other keys of commerce_settings stay. */
async function write(businessId, revision, change) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const profile = await profileOf(businessId);
    const before = choiceOf(profile);
    if (before.rev !== revision) throw fail(409, 'LOCAL_REQUESTS_CHANGED', 'Somebody changed this. Check it and save again.');
    const after = { ...before, ...change(before), rev: before.rev + 1 };
    const { data, error } = await db.from('BusinessProfile')
      .update({ commerce_settings: { ...(profile.commerce_settings || {}), local_requests: after } })
      .eq('business_user_id', businessId).eq('updated_at', profile.updated_at).select('business_user_id');
    if (error) break;
    if (data.length) return { before, after };
  }
  throw fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
}

/** Saves the choices, on or off. The caller has checked the permission and the body's shape. */
async function save(businessId, actorId, body) {
  const kinds = [...new Set(body.kinds)];
  if (kinds.some((key) => !KIND_KEYS.has(key))) throw invalid('kinds', 'Choose kinds of work from the list.');
  if (kinds.length > MAX_KINDS) throw invalid('kinds', `Choose up to ${MAX_KINDS} kinds of work.`);
  if (body.on) {
    if (!kinds.length) throw invalid('kinds', 'Choose at least one kind of work.');
    for (const key of kinds) {
      const kind = trades.tradeOf(key);
      if (kind.licenseRequired && !(await licensedFor(businessId, [key]))) {
        throw fail(422, 'LICENSE_NEEDED', `${kind.label} needs a license. Add a license or leave it out.`, { field: 'kinds', kind: key });
      }
    }
    if (!(await placesOf(businessId)).length) throw fail(422, 'LOCATION_NEEDED', 'Add a location first, so we know which tasks are near you.');
  }
  const { before, after } = await write(businessId, body.expected_revision, () => ({
    on: body.on, kinds, radius_miles: body.radius_miles, per_day: body.per_day, min_job_cents: body.min_job_cents || null,
    // Turning it off ends a pause, so turning it on again later isn't quietly paused.
    ...(body.on ? { on_by: actorId } : { on_by: null, paused: false, paused_until: null }),
  }));
  noted(businessId, actorId, before.on === after.on ? 'local_requests.change' : after.on ? 'local_requests.on' : 'local_requests.off');
  return view(businessId);
}

/** When a pause ends, by the business's own clock; null for "until I start again". */
function pauseEnd(until, zone, now = Date.now()) {
  if (until === 'open') return null;
  const today = DateTime.fromMillis(now, { zone }).startOf('day');
  return today.plus({ days: until === 'tomorrow' ? 1 : 8 - today.weekday }).toUTC().toISO();
}

async function pause(businessId, actorId, { expected_revision: revision, until }) {
  const ends = until ? pauseEnd(until, await businessClock(businessId)) : null;
  await write(businessId, revision, (before) => {
    if (!before.on) throw fail(409, 'LOCAL_REQUESTS_OFF', 'Local requests are off.');
    return { paused: Boolean(until), paused_until: ends };
  });
  noted(businessId, actorId, until ? 'local_requests.pause' : 'local_requests.resume');
  return view(businessId);
}

function noted(businessId, actorId, action) {
  void require('../../utils/businessPermissions').writeAuditLog(businessId, actorId, action, 'BusinessProfile', null, {});
}

// ── What fits ────────────────────────────────────────────────

/** What a task asks for and the licences it takes; null for work that isn't shown to a business on its own. */
function workOf(task) {
  const kind = trades.classify([task.category, task.title, task.description].join(' '));
  if (kind.dispatchKind !== 'service' || !KIND_KEYS.has(kind.category)
    || task.licences?.includes('home_inspector') || task.licences?.includes(null)) return null;
  const licensed = Boolean(task.licences?.length || trades.licenseRequiredFor(kind.category, task.work));
  return {
    key: kind.category, label: kind.categoryLabel,
    licences: licensed ? [...new Set([...trades.tradesToLicense(kind.category, task.work), ...(task.licences || [])])] : [],
    household: kind.category === 'cleaning' && trades.asksForHouseCleaning([task.title, task.description].join(' ')),
  };
}

/** The choice covers this task's kind and price. A task without a set price is never too small. */
function wants(choice, work, task) {
  if (!choice.kinds.includes(work.key)) return false;
  // The older way to post a task leaves its pay type empty; its price is then a set one, as priceText shows it.
  const cents = ['hourly', 'offers'].includes(task.shown.pay_type) ? 0 : Math.round(Number(task.shown.price) * 100);
  return !(choice.min_job_cents && cents > 0 && cents < choice.min_job_cents);
}

/** What only the business's own rows can say: it may be paid and asked, no block, its licence in force. */
async function mayHave(businessId, profile, task, work, posterId) {
  const { canAskQuote } = require('../quotes/askForQuote');
  const { payeeRefusal } = require('../gigEligibility');
  if (!profile.is_published || profile.business_type === 'pop_up_temporary') return false;
  if (await task.excludes(businessId) || await payeeRefusal(businessId) !== null) return false;
  if (!(await canAskQuote({ businessId, businessType: profile.business_type, viewerId: posterId }))) return false;
  if (await hiddenFrom(businessId, posterId)) return false;
  if (work.household && !(await cleansHomes(businessId))) return false;
  return !work.licences.length || licensedFor(businessId, work.licences);
}

async function hiddenFrom(businessId, posterId) {
  const { data, error } = await db.from('BusinessCustomer').select('user_id').eq('business_user_id', businessId)
    .eq('user_id', posterId).not('hidden_at', 'is', null).limit(1);
  if (error) throw unavailable();
  return data.length > 0;
}

/** A specialist (a carpet or window cleaner) isn't shown a household clean: candidates.js's rule, by the same words. */
async function cleansHomes(businessId) {
  const [{ data: profile, error }, { data: user, error: unread }] = await Promise.all([
    db.from('BusinessProfile').select('categories, description').eq('business_user_id', businessId).maybeSingle(),
    db.from('User').select('name').eq('id', businessId).maybeSingle(),
  ]);
  if (error || unread) throw unavailable();
  return trades.offersHouseCleaning([...(profile?.categories || []), user?.name, String(profile?.description || '').slice(0, 300)]);
}

// ── The list ─────────────────────────────────────────────────

/** The tasks shown to the business that it neither answered nor passed on, newest first, each with what its line says. */
async function shownTo(businessId, gigId = null) {
  let query = db.from('BusinessAuditLog').select('target_id, created_at, metadata').eq('business_user_id', businessId)
    .eq('action', 'task.matched').gte('created_at', new Date(Date.now() - LISTED_DAYS * 86400000).toISOString());
  if (gigId) query = query.eq('target_id', gigId);
  const { data: rows, error } = await query.order('created_at', { ascending: false }).limit(LISTED);
  if (error) throw unavailable();
  if (!rows.length) return [];
  const ids = rows.map((row) => row.target_id);
  const [quoted, passed] = await Promise.all([
    db.from('BusinessQuote').select('source_gig_id').eq('business_user_id', businessId).in('source_gig_id', ids),
    db.from('dismissed_gigs').select('gig_id').eq('user_id', businessId).in('gig_id', ids),
  ]);
  if (quoted.error || passed.error) throw unavailable();
  const over = new Set([...quoted.data.map((row) => row.source_gig_id), ...passed.data.map((row) => row.gig_id)]);
  return rows.filter((row) => !over.has(row.target_id)).map((row) => ({
    gigId: row.target_id, at: row.created_at, version: row.metadata?.scope_version,
    placeId: row.metadata?.location_id || null, miles: Number(row.metadata?.distance_miles) || null,
  }));
}

const SCHEDULE_WORDS = { asap: 'As soon as possible', today: 'Today', flexible: 'Flexible' };
function whenText(shown, zone) {
  const start = shown.time_window_start || shown.scheduled_start;
  if (start) return shown.time_window_end ? whenLabel(start, shown.time_window_end, zone) : dayLabel(start, zone);
  return SCHEDULE_WORDS[shown.schedule_type] || null;
}

function priceText({ pay_type: type, price }) {
  const cents = Math.round(Number(price) * 100);
  if (type === 'offers' || !(cents > 0)) return 'Open to offers';
  return type === 'hourly' ? `${money(cents)} an hour` : money(cents);
}

/** A task as the business may have it now, with its poster for the server alone; null when it may not any more. */
async function current(businessId, row, context) {
  const { gigId } = row;
  const { inquiryTask } = require('./publication');
  const { data: gig, error } = await db.from('Gig').select('user_id').eq('id', gigId).eq('status', 'open').maybeSingle();
  if (error) throw unavailable();
  if (!gig) return null;
  // Somebody else offering doesn't take it from a business that already has it; a hire or a payment does.
  const task = await inquiryTask(gigId, gig.user_id, null, undefined, { withOffers: true });
  const work = task && workOf(task);
  if (!work || !(await isOn(gig.user_id)) || !(await mayHave(businessId, context.profile, task, work, gig.user_id))) return null;
  // A task that moved counts a new version: the distance on the line is no longer its distance, so it isn't said.
  const miles = row.version === task.scopeVersion ? row.miles : null;
  return {
    posterId: gig.user_id, task, work,
    lead: {
      id: gigId, title: task.title, description: task.description, kind: work.key, kind_label: work.label,
      distance_text: miles === null ? null : distanceOf(miles * MILE).text, place_text: context.names.get(row.placeId) || null,
      when_text: whenText(task.shown, context.zone), price_text: priceText(task.shown),
      task_path: `/app/gigs/${gigId}`,
    },
  };
}

async function contextOf(businessId) {
  const [profile, names, zone] = await Promise.all([profileOf(businessId), placeNames(businessId), businessClock(businessId)]);
  return { profile, names, zone };
}

async function list(businessId) {
  const [rows, context] = await Promise.all([shownTo(businessId), contextOf(businessId)]);
  const leads = [];
  for (let i = 0; i < rows.length; i += 5) {
    const found = await Promise.all(rows.slice(i, i + 5).map(async (row) => {
      const now = await current(businessId, row, context);
      return now && { ...now.lead, shown_at: new Date(row.at).toISOString() };
    }));
    leads.push(...found.filter(Boolean));
  }
  const choice = choiceOf(context.profile);
  const paused = pausedNow(choice);
  return { leads, count: leads.length, on: choice.on, paused,
    paused_until_text: paused && choice.paused_until ? dayLabel(choice.paused_until, context.zone) : null };
}

/** One task that was shown to this business and is still open to it. Throws the same refusal whatever the reason. */
async function open(businessId, gigId) {
  if (!isUuid(gigId)) throw fail(404, 'NOT_FOUND', 'Not found');
  const [row] = await shownTo(businessId, gigId);
  if (!row) throw gone();
  const found = await current(businessId, row, await contextOf(businessId));
  if (!found) throw gone();
  return found;
}

// ── Answering ────────────────────────────────────────────────

/**
 * Who brought this customer, for a quote to a task's poster: 'pantopus' only for somebody the business doesn't know.
 * Its customer record decides first (feeBasisFor). Without one, anybody it has billed, booked, worked for, talked with,
 * or whose connection its sender is (the people it could bill anyway) is its own, as is somebody who first came from
 * its own page or link. Throws when it can't be read: a price is never shown on a guess.
 */
async function basisFor(businessId, actorId, posterId) {
  const { knownInvoiceRecipients } = require('../businessMoney/invoices');
  const quotes = require('../quotes/quotes');
  const { data: record, error } = await db.from('BusinessCustomer').select('user_id').eq('business_user_id', businessId)
    .eq('user_id', posterId).maybeSingle();
  if (error) throw unavailable();
  if (record) return feeBasisFor({ businessUserId: businessId, customerUserId: posterId });
  const [source, known] = await Promise.all([
    quotes.attributionSource(businessId, posterId), knownInvoiceRecipients(businessId, actorId, posterId),
  ]);
  if (source) return quotes.DISCOVERED_SOURCES.has(source) ? 'pantopus' : 'own';
  return known.size ? 'own' : 'pantopus';
}

/** One quote for a business and a task, whoever on the team sends it and however often. */
function requestIdFor(businessId, gigId) {
  const h = createHash('sha256').update(`local-request:${businessId}:${gigId}`.toLowerCase()).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function preview(businessId, actorId, gigId, body) {
  const { posterId } = await open(businessId, gigId);
  const basis = await basisFor(businessId, actorId, posterId);
  const priced = await require('../quotes/quotes').preview(businessId, { ...body, customer_user_id: posterId }, { basis });
  // Sent back with the quote: what was shown is what is charged, or the quote isn't sent.
  return { ...priced, fee_basis: basis };
}

async function quote({ businessId, businessName, actorId, gigId, body }) {
  const quotes = require('../quotes/quotes');
  const { fee_basis: shown, ...words } = body;
  const sendAs = (posterId, basis) => quotes.send({
    businessId, businessName, actorId, invited: true, source: { gigId, basis },
    body: { ...words, customer_user_id: posterId, client_request_id: requestIdFor(businessId, gigId) },
  });
  // A retry after a lost answer finds the quote it already sent, whatever became of the task since.
  const { data: sent, error } = await db.from('BusinessQuote').select('customer_user_id, fee_basis')
    .eq('business_user_id', businessId).eq('client_request_id', requestIdFor(businessId, gigId)).maybeSingle();
  if (error) throw unavailable();
  if (sent) return sendAs(sent.customer_user_id, sent.fee_basis);

  const { posterId, task } = await open(businessId, gigId);
  const basis = await basisFor(businessId, actorId, posterId);
  if (basis !== shown) throw fail(409, 'QUOTE_TERMS_CHANGED', 'What you get for this has changed. Check it and send again.');
  if (!(await task.current())) throw gone();
  return sendAs(posterId, basis);
}

async function pass(businessId, gigId, reason) {
  if (!isUuid(gigId)) throw fail(404, 'NOT_FOUND', 'Not found');
  const [row] = await shownTo(businessId, gigId);
  if (!row) return; // answered, passed already, or never shown: nothing to say
  const { error } = await db.from('dismissed_gigs').upsert({
    user_id: businessId, gig_id: gigId, reason: reason ? PASS_REASONS[reason] : null, dismissed_at: new Date().toISOString(),
  }, { onConflict: 'user_id,gig_id' });
  if (error) {
    logger.warn('localRequests.pass_failed', { businessId, error: error.message });
    throw unavailable();
  }
}

module.exports = {
  FLAG, PERMISSION, RADII, PER_DAY, PASS_REASONS, PAUSES,
  isOn, choiceOf, pausedNow, pauseEnd, profileOf, stillAllowed, workOf, wants, mayHave,
  view, save, pause, list, preview, quote, pass,
};
