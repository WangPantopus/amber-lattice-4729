'use strict';

/**
 * A crew's street days (docs/product/crew-day/README.md): setting one up, editing it within the rules, opening it, and
 * deciding a conditional one.
 *
 *  - A day opens only for a published business with payouts switched on. One whose documents Pantopus has checked opens at
 *    once; any other waits for Pantopus to look at it. A day Pantopus set up for a crew waits for the crew's own yes.
 *  - 'guaranteed': every reservation is honoured whoever else books. 'conditional': it goes ahead once `min_homes` homes
 *    have committed by `decide_by` (the database decides, once), or sooner when the crew says so at the same prices; past
 *    the deadline it closes and nobody pays. Once it goes ahead nothing takes that back or changes a price.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { checkBusinessPermission } = require('../../utils/businessPermissions');
const rules = require('./rules');
const store = require('./store');
const notices = require('./notices');

const { CrewDayError } = rules;

function invalid(message, field) {
  return new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
}

function text(value, { field, label, min = 0, max }) {
  if (value === undefined || value === null) {
    if (min > 0) throw invalid(`${label} is required.`, field);
    return null;
  }
  if (typeof value !== 'string') throw invalid(`${label} must be text.`, field);
  const trimmed = value.trim();
  if (trimmed.length < min) throw invalid(min > 0 ? `${label} is required.` : `${label} is too short.`, field);
  if (trimmed.length > max) throw invalid(`${label} must be at most ${max} characters.`, field);
  return trimmed.length ? trimmed : null;
}

function integer(value, { field, label, min, max }) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw invalid(`${label} must be a whole number from ${min} to ${max}.`, field);
  return n;
}

function money(value, { field, label }) {
  const n = Number(value);
  // $1 to $10,000 a home.
  if (!Number.isInteger(n) || n < 100 || n > 1000000) throw invalid(`${label} needs a price from $1 to $10,000.`, field);
  return n;
}

function optionId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function parseOptions(list, existing = []) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 6) {
    throw invalid('Add one to six price options.', 'price_options');
  }
  const known = new Set(existing.map((o) => o.id));
  const seen = new Set();
  return list.map((raw, i) => {
    const label = text(raw?.label, { field: `price_options.${i}.label`, label: 'Each option', min: 1, max: 60 });
    const needsLook = Boolean(raw?.needs_look);
    const id = raw?.id && known.has(raw.id) && !seen.has(raw.id) ? raw.id : optionId('opt');
    seen.add(id);
    return {
      id,
      label,
      price_cents: needsLook ? null : money(raw?.price_cents, { field: `price_options.${i}.price_cents`, label: label }),
      needs_look: needsLook,
      ...(!needsLook && raw?.usual_item_id ? { usual_item_id: String(raw.usual_item_id) } : {}),
    };
  });
}

function parseAddOns(list, existing = []) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 4) throw invalid('Add at most four extras.', 'add_ons');
  const known = new Set(existing.map((a) => a.id));
  const seen = new Set();
  return list.map((raw, i) => {
    const label = text(raw?.label, { field: `add_ons.${i}.label`, label: 'Each extra', min: 1, max: 60 });
    const id = raw?.id && known.has(raw.id) && !seen.has(raw.id) ? raw.id : optionId('add');
    const needsLook = Boolean(raw?.needs_look);
    seen.add(id);
    return { id, label, price_cents: needsLook ? null : money(raw?.price_cents, { field: `add_ons.${i}.price_cents`, label }), needs_look: needsLook };
  });
}

function parseLines(list, { field, max, words }) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > max) throw invalid(`List at most ${words}.`, field);
  return list.map((item, i) => text(item, { field: `${field}.${i}`, label: 'Each item', min: 1, max: 120 }));
}

/**
 * The crew's other jobs that day, as hours, joined where they overlap. What is left of the window is what the route can
 * use; a day never offers more homes than fit in it.
 */
function parseBusy(list, windowStart, windowEnd) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 8) throw invalid('List at most eight other jobs.', 'busy');
  const spans = list.map((raw, i) => {
    const start = parseTime(raw?.start, `busy.${i}.start`, 'Each other job');
    const end = parseTime(raw?.end, `busy.${i}.end`, 'Each other job');
    if (end <= start) throw invalid('Each other job has to end after it starts.', `busy.${i}.end`);
    return { start, end };
  }).filter((span) => span.end > windowStart && span.start < windowEnd).sort((a, b) => a.start.localeCompare(b.start));
  return spans.reduce((out, span) => {
    const last = out[out.length - 1];
    if (last && span.start <= last.end) last.end = span.end > last.end ? span.end : last.end;
    else out.push({ ...span });
    return out;
  }, []);
}

const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Minutes of the window that no other job takes. */
function freeMinutes(windowStart, windowEnd, busy = []) {
  const [from, to] = [minutesOf(rules.hhmm(windowStart)), minutesOf(rules.hhmm(windowEnd))];
  return to - from - busy.reduce((sum, span) => sum + Math.max(0, Math.min(to, minutesOf(span.end)) - Math.max(from, minutesOf(span.start))), 0);
}

function parseTime(value, field, label) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(String(value || ''));
  if (!m) throw invalid(`${label} needs a time like 09:00.`, field);
  return `${m[1]}:${m[2]}`;
}

/**
 * The whole New Crew Day form, merged over the stored day for an edit, checked as one: a day is always complete, so
 * a draft can be opened at any time. `checkTiming` (off for an open day, whose date and window can't change) refuses a
 * date in the past or a booking window that closes within the hour.
 */
function parseForm(input, base = {}, { now = new Date(), checkTiming = true } = {}) {
  const pick = (key) => (input[key] !== undefined ? input[key] : base[key]);
  const service = pick('service');
  if (!rules.SERVICE_KEYS.includes(service)) throw invalid('Pick a service.', 'service');
  const streetLabel = text(pick('street_label'), { field: 'street_label', label: 'The street or area name', min: 1, max: 80 });
  const city = text(pick('city'), { field: 'city', label: 'The city', min: 1, max: 80 });
  const state = text(pick('state'), { field: 'state', label: 'The state', min: 2, max: 40 });
  const center = input.center !== undefined ? input.center
    : (base.center_latitude != null ? { latitude: base.center_latitude, longitude: base.center_longitude } : null);
  const latitude = Number(center?.latitude);
  const longitude = Number(center?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw invalid('Pick where the crew starts on the map.', 'center');
  }
  const radius = integer(pick('radius_m'), { field: 'radius_m', label: 'The reach in meters', ...rules.RADIUS_M });
  const timezone = base.timezone || rules.timezoneFor(latitude, longitude);
  const serviceDate = String(pick('service_date') || '');
  const date = DateTime.fromISO(serviceDate, { zone: timezone });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !date.isValid) throw invalid('Pick the date.', 'service_date');
  const today = rules.todayIn(timezone, now);
  if (checkTiming && serviceDate < today) throw invalid('Pick a date from today on.', 'service_date');
  if (checkTiming && date.diff(DateTime.fromISO(today, { zone: timezone }), 'days').days > rules.HORIZON_DAYS) {
    throw invalid(`Pick a date in the next ${rules.HORIZON_DAYS} days.`, 'service_date');
  }
  const windowStart = parseTime(pick('window_start'), 'window_start', 'The arrival window');
  const windowEnd = parseTime(pick('window_end'), 'window_end', 'The arrival window');
  if (windowEnd <= windowStart) throw invalid('The arrival window has to end after it starts.', 'window_end');
  const capacity = integer(pick('capacity'), { field: 'capacity', label: 'How many homes you can take', ...rules.CAPACITY });
  const busy = parseBusy(pick('busy'), windowStart, windowEnd);
  const minutesPerHome = pick('minutes_per_home') == null ? null
    : integer(pick('minutes_per_home'), { field: 'minutes_per_home', label: 'The minutes a home takes', min: 10, max: 600 });
  if (minutesPerHome) {
    const fits = rules.contiguousFitCount(windowStart, windowEnd, busy, minutesPerHome);
    if (capacity > fits) {
      throw invalid(fits > 0 ? `Only ${fits} ${fits === 1 ? 'home fits' : 'homes fit'} in the contiguous time you have left that day.` : 'Your other jobs leave no contiguous slot long enough for a stop.', 'capacity');
    }
  }
  const commitment = pick('commitment') || 'guaranteed';
  if (!['guaranteed', 'conditional'].includes(commitment)) throw invalid('Choose a guaranteed day or a group minimum.', 'commitment');
  const conditional = commitment === 'conditional';
  const minHomes = conditional ? integer(pick('min_homes'), { field: 'min_homes', label: 'The minimum', min: 2, max: capacity }) : null;
  const startsAt = rules.localInstant(serviceDate, windowStart, timezone);
  const endsAt = rules.localInstant(serviceDate, windowEnd, timezone);
  const closesRaw = input.booking_closes_at !== undefined ? input.booking_closes_at
    : (input.service_date !== undefined || input.window_start !== undefined || input.window_end !== undefined ? null : base.booking_closes_at);
  // Default booking_closes_at to window_end so walk-up neighbors can join while the crew is on the street.
  const closesAt = closesRaw
    ? DateTime.fromISO(String(closesRaw)).toUTC()
    : endsAt.toUTC();
  if (!closesAt.isValid) throw invalid('Booking needs a closing time.', 'booking_closes_at');
  if (closesAt > endsAt.toUTC()) throw invalid('Booking has to close by the end of the arrival window.', 'booking_closes_at');
  if (checkTiming && closesAt.toJSDate() <= new Date(now.getTime() + 30 * 60 * 1000)) {
    throw invalid('Booking needs to stay open a while. Pick a later date or a later closing time.', 'booking_closes_at');
  }
  let decideBy = null;
  if (conditional) {
    const latest = startsAt.minus({ hours: rules.DECIDE_BEFORE_HOURS });
    const raw = input.decide_by !== undefined ? input.decide_by : (input.service_date !== undefined || input.window_start !== undefined ? null : base.decide_by);
    decideBy = raw ? DateTime.fromISO(String(raw)).toUTC() : DateTime.max(startsAt.minus({ days: 7 }).set({ hour: 18, minute: 0 }), DateTime.min(latest, DateTime.fromJSDate(now).plus({ days: 1 }))).toUTC();
    if (!decideBy.isValid) throw invalid('Pick the date you decide by.', 'decide_by');
    if (decideBy > latest.toUTC()) throw invalid('Decide at least two days before the visit, so homes can plan and cards can be held.', 'decide_by');
    if (decideBy > closesAt) throw invalid('Decide before booking closes.', 'decide_by');
    if (checkTiming && decideBy.toJSDate() <= new Date(now.getTime() + 60 * 60 * 1000)) {
      throw invalid('Give homes time to join. Pick a later date, or make it a guaranteed day.', 'decide_by');
    }
  }
  const priceOptions = parseOptions(pick('price_options'), base.price_options || []);
  const addOns = parseAddOns(pick('add_ons'), base.add_ons || []);
  const title = input.title !== undefined
    ? (text(input.title, { field: 'title', label: 'The title', min: 1, max: 80 }))
    : (base.title && input.service === undefined && input.street_label === undefined
      ? base.title : rules.titleFor(service, streetLabel));
  return {
    service,
    title,
    street_label: streetLabel,
    city,
    state,
    center_latitude: latitude,
    center_longitude: longitude,
    radius_m: radius,
    timezone,
    service_date: serviceDate,
    window_start: windowStart,
    window_end: windowEnd,
    capacity,
    booking_closes_at: closesAt.toISO(),
    commitment,
    min_homes: minHomes,
    decide_by: decideBy?.toISO() || null,
    show_count: conditional && Boolean(pick('show_count')),
    discoverable: pick('discoverable') === undefined ? true : Boolean(pick('discoverable')),
    minutes_per_home: minutesPerHome,
    busy,
    reply_hours: pick('reply_hours') == null ? 24 : integer(pick('reply_hours'), { field: 'reply_hours', label: 'The hours you take to answer', min: 1, max: 72 }),
    tax_rate_bp: pick('tax_rate_bp') == null ? 0 : integer(pick('tax_rate_bp'), { field: 'tax_rate_bp', label: 'The sales tax', min: 0, max: 1500 }),
    included: parseLines(pick('included'), { field: 'included', max: 6, words: 'six things the crew does' }),
    excluded: parseLines(pick('excluded'), { field: 'excluded', max: 4, words: 'four things that are extra' }),
    outside_only: pick('outside_only') === undefined || pick('outside_only') === null ? true : Boolean(pick('outside_only')),
    prep_note: text(pick('prep_note'), { field: 'prep_note', label: 'The note for households', max: 500 }),
    price_options: priceOptions,
    add_ons: addOns,
  };
}

// ── Access ─────────────────────────────────────────────────────

async function crewAccess(businessUserId, userId, permission = null) {
  const access = await checkBusinessPermission(businessUserId, userId, permission, { throwOnError: true });
  return access;
}

async function requireCrew(day, userId, permission = null) {
  if (!day || day.kind !== 'offer') throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  const access = await crewAccess(day.business_user_id, userId, permission);
  if (!access.hasAccess) {
    if (permission) {
      const member = await crewAccess(day.business_user_id, userId);
      if (member.hasAccess) {
        throw new CrewDayError(403, 'NOT_ALLOWED', "Only the business's owners and editors can change a Crew Day.");
      }
    }
    throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  }
  return access;
}

/**
 * Who may work a day's homes and read what they wrote: the people on its route, and the business's owners and editors.
 * Anyone else on the team sees the day, never a home's messages, and can't report its work or move it.
 */
async function requireRoute(day, userId) {
  await requireCrew(day, userId);
  if ((day.assigned_user_ids || []).map(String).includes(String(userId))) return;
  if ((await crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess) return;
  throw new CrewDayError(403, 'NOT_ON_ROUTE_TEAM', 'Only the people working this route can open its homes. Ask an owner to add you.');
}

/** The crew's own catalog price for the same work, read now: the only thing a saving is ever shown against. */
async function withUsualPrices(businessUserId, options) {
  const ids = [...new Set(options.map((o) => o.usual_item_id).filter(Boolean))];
  if (!ids.length) return options;
  if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw invalid('Pick the usual price from your catalog.', 'price_options');
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, price_cents, price_max_cents, status, kind')
    .eq('business_user_id', businessUserId).in('id', ids);
  if (error) throw store.unavailable('usual_prices', error);
  const itemOf = new Map((data || []).map((item) => [item.id, item]));
  return options.map(({ usual_price_cents: _old, ...option }) => {
    const item = itemOf.get(option.usual_item_id);
    // Only a published, single price for a service, and only when it is higher: anything else isn't a saving.
    const holds = item && item.kind === 'service' && item.status === 'active' && item.price_cents && !item.price_max_cents && item.price_cents > option.price_cents;
    if (holds) return { ...option, usual_price_cents: item.price_cents };
    const { usual_item_id: _gone, ...plain } = option;
    return plain;
  });
}

const FORM_FIELDS = ['service', 'title', 'street_label', 'city', 'state', 'center', 'radius_m', 'service_date', 'window_start', 'window_end', 'capacity',
  'booking_closes_at', 'commitment', 'min_homes', 'decide_by', 'show_count', 'discoverable', 'minutes_per_home', 'busy', 'reply_hours', 'tax_rate_bp',
  'included', 'excluded', 'outside_only', 'prep_note', 'price_options', 'add_ons'];
// An open day keeps its place, date and window (it moves only by offering new dates) and how it is decided; homes that
// reserved keep their prices whatever the list says.
const OPEN_EDITABLE = ['capacity', 'show_count', 'discoverable', 'reply_hours', 'included', 'excluded', 'outside_only', 'prep_note', 'price_options', 'add_ons'];

function editableFields(day) {
  if (['draft', 'declined', 'pending_review', 'awaiting_crew'].includes(day.status)) return FORM_FIELDS;
  if (['open', 'in_progress'].includes(day.status)) return OPEN_EDITABLE;
  return [];
}

function notReady(ready) {
  return new CrewDayError(409, 'BUSINESS_NOT_READY',
    ready.missing.includes('publish_page') ? 'Publish your business page and set up payouts before opening a Crew Day.' : 'Set up payouts before opening a Crew Day.',
    { missing: ready.missing });
}

async function insertWithCode(row) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- another code only when this one is taken
    const { data, error } = await supabaseAdmin.from('CrewDay').insert({ ...row, share_code: rules.newShareCode() }).select('*').single();
    if (!error) return data;
    if (error.code !== '23505') {
      logger.error('crewDay.create.insert_failed', { error: error.message });
      break;
    }
  }
  throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't save your Crew Day. Please try again.");
}

async function update(day, fields, statuses = [day.status]) {
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', day.id).in('status', statuses)
    .select('*').maybeSingle();
  if (error) {
    logger.error('crewDay.day.update_failed', { crewDayId: day.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
  }
  if (!data) throw new CrewDayError(409, 'CHANGED', 'This Crew Day just changed. Refresh and try again.');
  return data;
}

/** Opens a day for booking, or sends it to Pantopus first when the crew's documents haven't been checked. */
async function open(day, userId, { reviewed = false } = {}) {
  const ready = await store.readiness(day.business_user_id);
  if (!ready.ready) throw notReady(ready);
  parseForm({}, day); // still ahead, with booking open long enough
  const now = new Date().toISOString();
  if (!reviewed && !ready.documents_verified && !day.prepared_by) {
    const waiting = await update(day, { status: 'pending_review', submitted_at: now });
    await store.addEvent({ day: waiting, actorUserId: userId, actorRole: 'crew', kind: 'day_submitted', visibleTo: 'crew' });
    await notices.reviewNeeded(waiting, { businessName: ready.facts?.name }).catch(() => {});
    return waiting;
  }
  const guaranteed = day.commitment === 'guaranteed';
  const opened = await update(day, { status: 'open', submitted_at: day.submitted_at || now, ...(guaranteed ? { confirmed_at: now, confirmed_by: 'guaranteed', confirm_notified_at: now } : {}),
    price_options: await withUsualPrices(day.business_user_id, day.price_options) });
  await store.addEvent({ day: opened, actorUserId: userId, actorRole: reviewed ? 'operator' : 'crew', kind: 'day_opened', visibleTo: 'both' });
  await require('./requests').answerFrom(opened).catch((err) => logger.warn('crewDay.request_not_answered', { crewDayId: opened.id, error: err.message }));
  return opened;
}

async function editorOf(businessUserId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessUserId || ''))) throw invalid('Pick the business running this Crew Day.', 'business_id');
  if ((await crewAccess(businessUserId, userId, 'profile.edit')).hasAccess) return;
  throw (await crewAccess(businessUserId, userId)).hasAccess
    ? new CrewDayError(403, 'NOT_ALLOWED', "Only the business's owners and editors can set up a Crew Day.")
    : new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
}

/**
 * POST / { business_id, …the form, open?, repeat_of?, request_id?, save_template? }: a new day, as a draft or opened now.
 * `operatorId`: Pantopus sets it up for the crew, which approves it before anyone can open the link.
 */
async function create(userId, body = {}, { operatorId = null, originKind = null } = {}) {
  const businessUserId = String(body.business_id || '');
  if (!operatorId) await editorOf(businessUserId, userId);
  const form = parseForm(body);
  form.price_options = await withUsualPrices(businessUserId, form.price_options);
  let repeatOf = null;
  if (body.repeat_of) {
    const previous = await store.getDay(body.repeat_of, { kind: 'offer' });
    if (!previous || previous.business_user_id !== businessUserId) throw invalid("We couldn't find the Crew Day to repeat.", 'repeat_of');
    repeatOf = previous.id;
  }
  const request = body.request_id ? await require('./requests').forCrew(body.request_id, businessUserId) : null;
  const resolvedOrigin = originKind || (operatorId ? 'operator' : request ? 'request' : 'crew');
  const day = await insertWithCode({ kind: 'offer', business_user_id: businessUserId, created_by: operatorId ? null : userId, ...form,
    origin_kind: resolvedOrigin,
    assigned_user_ids: await teamOnly(businessUserId, body.assigned_user_ids), status: operatorId ? 'awaiting_crew' : 'draft', prepared_by: operatorId, repeat_of: repeatOf });
  await store.addEvent({ day, actorUserId: userId, actorRole: operatorId ? 'operator' : 'crew', kind: 'day_created', data: repeatOf ? { repeat_of: repeatOf } : {}, visibleTo: 'crew' });
  if (request) await require('./requests').link(request, day);
  if (body.save_template && !operatorId) await persistTemplate(businessUserId, form, userId).catch((err) => logger.warn('crewDay.template_not_saved', { businessUserId, error: err.message }));
  if (operatorId) await notices.dayPrepared(day).catch(() => {});
  return body.open && !operatorId ? open(day, userId) : day;
}

/** Saves per-service defaults so repeat Crew Days take seconds to set up. */
async function persistTemplate(businessUserId, form, actorUserId = null) {
  const row = {
    business_user_id: businessUserId,
    service: form.service,
    price_options: form.price_options,
    add_ons: form.add_ons || [],
    included: form.included || [],
    excluded: form.excluded || [],
    outside_only: form.outside_only !== false,
    prep_note: form.prep_note || null,
    minutes_per_home: form.minutes_per_home || null,
    default_capacity: form.capacity || rules.SERVICES[form.service]?.default_capacity || 6,
    default_radius_m: form.radius_m || 400,
    tax_rate_bp: form.tax_rate_bp || 0,
    updated_by: actorUserId,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabaseAdmin.from('CrewDayTemplate')
    .upsert(row, { onConflict: 'business_user_id,service' }).select('*').single();
  if (error) throw store.unavailable('template_save', error);
  return data;
}

/** GET /business/:id/templates: saved per-service presets for this business. */
async function templatesOf(businessUserId, userId = null) {
  if (userId) {
    if (!/^[0-9a-f-]{36}$/i.test(String(businessUserId)) || !(await crewAccess(businessUserId, userId)).hasAccess) {
      throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
    }
  }
  const { data, error } = await supabaseAdmin.from('CrewDayTemplate').select('*').eq('business_user_id', businessUserId).order('service');
  if (error) throw store.unavailable('templates', error);
  return data || [];
}

/** PUT /business/:id/templates/:service: explicitly create or update one service template. */
async function saveTemplate(businessUserId, userId, service, body = {}) {
  await editorOf(businessUserId, userId);
  if (!rules.SERVICE_KEYS.includes(service)) throw invalid('Pick a service.', 'service');
  const priceOptions = await withUsualPrices(businessUserId, parseOptions(body.price_options));
  const addOns = parseAddOns(body.add_ons);
  const form = {
    service,
    price_options: priceOptions,
    add_ons: addOns,
    included: parseLines(body.included, { field: 'included', max: 6, words: 'six things the crew does' }),
    excluded: parseLines(body.excluded, { field: 'excluded', max: 4, words: 'four things that are extra' }),
    outside_only: body.outside_only === undefined || body.outside_only === null ? true : Boolean(body.outside_only),
    prep_note: text(body.prep_note, { field: 'prep_note', label: 'The note for households', max: 500 }),
    minutes_per_home: body.minutes_per_home == null ? null : integer(body.minutes_per_home, { field: 'minutes_per_home', label: 'The minutes a home takes', min: 10, max: 600 }),
    capacity: (body.default_capacity ?? body.capacity) == null ? (rules.SERVICES[service]?.default_capacity || 6) : integer(body.default_capacity ?? body.capacity, { field: 'capacity', label: 'How many homes you can take', ...rules.CAPACITY }),
    radius_m: (body.default_radius_m ?? body.radius_m) == null ? 400 : integer(body.default_radius_m ?? body.radius_m, { field: 'radius_m', label: 'The reach in meters', ...rules.RADIUS_M }),
    tax_rate_bp: body.tax_rate_bp == null ? 0 : integer(body.tax_rate_bp, { field: 'tax_rate_bp', label: 'The sales tax', min: 0, max: 1500 }),
  };
  return persistTemplate(businessUserId, form, userId);
}

/**
 * POST /business/:id/fit-check { service, center, radius_m, service_date, request_id? }:
 * tells the crew how many interested homes near this pin match the chosen date and reach before publishing.
 */
async function fitCheck(businessUserId, userId, body = {}) {
  await editorOf(businessUserId, userId);
  if (!rules.SERVICE_KEYS.includes(body.service)) throw invalid('Pick a service.', 'service');
  const latitude = Number(body.center?.latitude);
  const longitude = Number(body.center?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw invalid('Pick where the crew starts on the map.', 'center');
  const radiusM = integer(body.radius_m ?? 400, { field: 'radius_m', label: 'The reach in meters', ...rules.RADIUS_M });
  const serviceDate = String(body.service_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !DateTime.fromISO(serviceDate).isValid) throw invalid('Pick the date.', 'service_date');
  return require('./requests').fitCheck({
    businessUserId,
    service: body.service,
    center_latitude: latitude,
    center_longitude: longitude,
    radius_m: radiusM,
    service_date: serviceDate,
    requestId: body.request_id || null,
  });
}

/** Only people on the business's team can be put on a route. */
async function teamOnly(businessUserId, ids) {
  if (ids == null) return [];
  if (!Array.isArray(ids) || ids.length > 12) throw invalid('Pick up to twelve people.', 'assigned_user_ids');
  const unique = [...new Set(ids.map(String))];
  for (const id of unique) {
    // eslint-disable-next-line no-await-in-loop -- a handful of people
    if (!/^[0-9a-f-]{36}$/i.test(id) || !(await crewAccess(businessUserId, id)).hasAccess) throw invalid("Someone you picked isn't on your team any more.", 'assigned_user_ids');
  }
  return unique;
}

async function edit(dayId, userId, body = {}) {
  const day = await store.getDay(dayId);
  await requireCrew(day, userId, 'profile.edit');
  const asked = FORM_FIELDS.filter((field) => body[field] !== undefined);
  const team = body.assigned_user_ids !== undefined ? { assigned_user_ids: await teamOnly(day.business_user_id, body.assigned_user_ids) } : {};
  if (!asked.length && !Object.keys(team).length) throw invalid('Nothing to change.');
  const allowed = editableFields(day);
  const refused = asked.filter((field) => !allowed.includes(field));
  if (refused.length) {
    throw new CrewDayError(409, 'NOT_EDITABLE', allowed.length ? 'An open Crew Day keeps its street, date and hours. Offer new dates to move it.' : "This Crew Day can't be changed any more.",
      { fields: refused });
  }
  let changes = {};
  if (asked.length) {
    const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
    const committed = rows.filter((b) => rules.COMMITTED.includes(b.status));
    const form = parseForm(body, day, { checkTiming: !['open', 'in_progress'].includes(day.status) });
    if (form.capacity < committed.length) {
      throw new CrewDayError(409, 'CAPACITY_BELOW_BOOKED', `${committed.length} homes have reserved, so the day needs room for at least ${committed.length}.`);
    }
    // A home still asking for something the list drops would have nothing left to price.
    const kept = new Set([...form.price_options, ...form.add_ons].map((o) => o.id));
    if (rows.some((b) => ['waitlisted', ...rules.ASKING].includes(b.status) && [b.option_id, ...(b.add_on_ids || [])].some((id) => id && !kept.has(id)))) {
      throw new CrewDayError(409, 'OPTION_IN_USE', 'A home is asking about that option. Change its price instead of removing it.');
    }
    form.price_options = await withUsualPrices(day.business_user_id, form.price_options);
    const follows = { center_latitude: ['center'], center_longitude: ['center'], timezone: ['center'], title: ['title', 'service', 'street_label'],
      booking_closes_at: ['booking_closes_at', 'service_date', 'window_start', 'window_end'], decide_by: ['decide_by', 'commitment', 'service_date', 'window_start'],
      min_homes: ['min_homes', 'commitment'], show_count: ['show_count', 'commitment'] };
    changes = Object.fromEntries(Object.entries(form).filter(([key]) => (follows[key] || [key]).some((field) => asked.includes(field))));
  }
  const updated = await update(day, { ...changes, ...team });
  await store.addEvent({ day: updated, actorUserId: userId, actorRole: 'crew', kind: 'day_edited', data: { fields: [...asked, ...Object.keys(team)] }, visibleTo: 'crew' });
  if (changes.capacity > day.capacity) await require('./bookings').offerSpots(day.id).catch(() => {});
  return updated;
}

/** Opens a Crew Day directly from a chosen CrewDayProposal (D4). Never auto-books any household. */
async function createFromProposal(proposal, request) {
  const businessUserId = String(proposal.business_user_id);
  const ready = await store.readiness(businessUserId);
  if (!ready.ready) throw notReady(ready);
  const body = {
    business_id: businessUserId,
    service: request.service,
    street_label: request.street_label,
    city: request.city,
    state: request.state,
    center: { latitude: Number(request.center_latitude), longitude: Number(request.center_longitude) },
    radius_m: proposal.radius_m || 400,
    service_date: proposal.service_date,
    window_start: rules.hhmm(proposal.window_start),
    window_end: rules.hhmm(proposal.window_end),
    capacity: proposal.capacity,
    commitment: proposal.commitment || 'conditional',
    min_homes: proposal.commitment === 'conditional' ? proposal.min_homes : null,
    show_count: proposal.commitment === 'conditional',
    discoverable: true,
    minutes_per_home: proposal.minutes_per_home || null,
    tax_rate_bp: proposal.tax_rate_bp || 0,
    included: proposal.included || [],
    excluded: proposal.excluded || [],
    outside_only: proposal.outside_only !== false,
    prep_note: proposal.prep_note || null,
    price_options: proposal.price_options,
    add_ons: proposal.add_ons || [],
  };
  const form = parseForm(body);
  form.price_options = await withUsualPrices(businessUserId, form.price_options);
  const day = await insertWithCode({
    kind: 'offer',
    business_user_id: businessUserId,
    created_by: proposal.created_by || null,
    ...form,
    origin_kind: 'request',
    assigned_user_ids: [],
    status: 'draft',
  });
  await store.addEvent({ day, actorUserId: proposal.created_by || null, actorRole: 'crew', kind: 'day_created', data: { proposal_id: proposal.id, request_id: request.id }, visibleTo: 'crew' });
  // Link request.fulfilled_by while still 'requested' so open() -> requests.answerFrom() atomically marks offer_ready and notifies starter + compatible interest neighbors.
  await supabaseAdmin.from('CrewDay').update({ fulfilled_by: day.id, updated_at: new Date().toISOString() }).eq('id', request.id).eq('status', 'requested');
  return open(day, proposal.created_by || null);
}

/** POST /:id/open: a draft, a declined day put right, or the one Pantopus prepared, opened by the crew itself. */
async function openDay(dayId, userId) {
  const day = await store.getDay(dayId);
  await requireCrew(day, userId, 'profile.edit');
  if (['open', 'pending_review'].includes(day.status)) return day;
  if (!['draft', 'declined', 'awaiting_crew'].includes(day.status)) throw new CrewDayError(409, 'DAY_NOT_DRAFT', "This Crew Day can't be opened now.");
  return open(day, userId);
}

/** Every reserved home hears that a conditional day goes ahead, once. */
async function announceConfirmed(day, { except = null } = {}) {
  const { data: mine } = await supabaseAdmin.from('CrewDay').update({ confirm_notified_at: new Date().toISOString() }).eq('id', day.id)
    .not('confirmed_at', 'is', null).is('confirm_notified_at', null).select('*').maybeSingle();
  if (!mine) return;
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => b.status === 'booked');
  await store.addEvent({ day: mine, actorRole: 'system', kind: 'day_confirmed', data: { by: mine.confirmed_by, homes: homes.length }, visibleTo: 'both' });
  for (const home of homes) if (home.id !== except) await notices.dayConfirmed(mine, home).catch(() => {}); // eslint-disable-line no-await-in-loop
  await notices.dayConfirmedForCrew(mine, homes.length).catch(() => {});
}

/** POST /:id/confirm: the crew goes ahead before the minimum, at the same prices. */
async function confirmEarly(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await requireCrew(day, userId, 'profile.edit');
  if (day.confirmed_at) return day;
  if (day.status !== 'open' || new Date() >= new Date(day.decide_by)) throw new CrewDayError(409, 'DAY_NOT_OPEN', "This day can't be confirmed now.");
  const { data: confirmed, error } = await supabaseAdmin.from('CrewDay').update({ confirmed_at: new Date().toISOString(), confirmed_by: 'crew', updated_at: new Date().toISOString() })
    .eq('id', day.id).eq('status', 'open').is('confirmed_at', null).select('*').maybeSingle();
  if (error) throw store.unavailable('confirm', error);
  const now = confirmed || await store.getDay(day.id);
  if (!now.confirmed_at) throw new CrewDayError(409, 'CHANGED', 'This Crew Day just changed. Refresh and try again.');
  await announceConfirmed(now);
  return now;
}

/** A conditional day whose deadline passed short of its minimum: it closes, everyone hears, and nobody pays. */
async function closeShort(day, now = new Date()) {
  const at = now.toISOString();
  const { data: closed, error } = await supabaseAdmin.from('CrewDay').update({ status: 'cancelled', cancelled_by: 'system', cancel_reason: 'minimum_not_met', cancelled_at: at, updated_at: at })
    .eq('id', day.id).eq('status', 'open').eq('commitment', 'conditional').is('confirmed_at', null).lte('decide_by', at).select('*').maybeSingle();
  if (error) throw store.unavailable('close_short', error);
  if (!closed) return false;
  await store.addEvent({ day: closed, actorRole: 'system', kind: 'day_cancelled', data: { reason: 'minimum_not_met' }, visibleTo: 'both' });
  await require('./changes').endHomes(closed, 'system', 'minimum_not_met');
  await notices.dayFellThrough(closed).catch(() => {});
  return true;
}

/** Pantopus's answer to a day that waits for it. */
async function review(dayId, operatorId, { approve, note }) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  if (day.status !== 'pending_review') throw new CrewDayError(409, 'NOT_WAITING', "This Crew Day isn't waiting for approval.");
  const reviewNote = text(note, { field: 'note', label: approve ? 'The note' : 'A note for the crew', min: approve ? 0 : 1, max: 500 });
  const reviewed = { ...day, ...await update(day, { review_note: reviewNote, reviewed_by: operatorId, reviewed_at: new Date().toISOString(), ...(approve ? {} : { status: 'declined' }) }) };
  if (approve) {
    const opened = await open(reviewed, operatorId, { reviewed: true });
    await notices.dayApproved(opened).catch(() => {});
    return opened;
  }
  await store.addEvent({ day: reviewed, actorUserId: operatorId, actorRole: 'operator', kind: 'day_declined', data: { note: reviewNote }, visibleTo: 'crew' });
  await notices.dayDeclined(reviewed).catch(() => {});
  return reviewed;
}

// ── Filling a day that has room left ───────────────────────────

/**
 * GET /business/:id/jobs?date=: what the crew already has on a date, as hours, to work out the time left. Its own
 * calendar only: no customer's name or address is in the answer, and none of it is ever shown on an invitation.
 */
async function jobsOn(businessUserId, userId, date) {
  if (!(await crewAccess(businessUserId, userId, 'profile.edit')).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !DateTime.fromISO(date).isValid) throw invalid('Pick the date.', 'date');
  const { data: profile } = await supabaseAdmin.from('BusinessProfile').select('primary_location_id').eq('business_user_id', businessUserId).maybeSingle();
  const { data: place } = profile?.primary_location_id
    ? await supabaseAdmin.from('BusinessLocation').select('timezone').eq('id', profile.primary_location_id).maybeSingle() : { data: null };
  const zone = place?.timezone && DateTime.now().setZone(place.timezone).isValid ? place.timezone : rules.DEFAULT_TIMEZONE;
  const from = DateTime.fromISO(date, { zone });
  const [start, end] = [from.toUTC().toISO(), from.plus({ days: 1 }).toUTC().toISO()];
  const [bookings, asked, days] = await Promise.all([
    supabaseAdmin.from('Booking').select('id, start_at, end_at').eq('owner_type', 'business').eq('owner_id', businessUserId).in('status', ['pending', 'confirmed'])
      .lt('start_at', end).gt('end_at', start).order('start_at').limit(30),
    supabaseAdmin.from('Dispatch').select('id, scheduled_start_at, scheduled_end_at').eq('accepted_fulfiller_id', businessUserId).in('status', ['scheduled', 'changed', 'in_motion'])
      .lt('scheduled_start_at', end).gt('scheduled_end_at', start).order('scheduled_start_at').limit(30),
    supabaseAdmin.from('CrewDay').select('id, title, window_start, window_end').eq('business_user_id', businessUserId).eq('kind', 'offer').in('status', ['open', 'in_progress'])
      .eq('service_date', date).limit(10),
  ]);
  for (const result of [bookings, asked, days]) if (result.error) throw store.unavailable('jobs', result.error);
  const local = (iso, edge) => {
    const at = DateTime.fromISO(iso).setZone(zone);
    return at.toISODate() === date ? at.toFormat('HH:mm') : edge;
  };
  const jobs = [
    ...bookings.data.map((b) => ({ id: b.id, what: 'Booking', start: local(b.start_at, '00:00'), end: local(b.end_at, '23:59') })),
    ...asked.data.map((d) => ({ id: d.id, what: 'Accepted request', start: local(d.scheduled_start_at, '00:00'), end: local(d.scheduled_end_at, '23:59') })),
    ...days.data.map((d) => ({ id: d.id, what: d.title, start: rules.hhmm(d.window_start), end: rules.hhmm(d.window_end) })),
  ].filter((job) => job.end > job.start).sort((a, b) => a.start.localeCompare(b.start));
  return { date, timezone: zone, jobs: jobs.map((job) => ({ ...job, time_text: rules.formatWindow(job.start, job.end) })) };
}

/** The crew's own services with one clear price, to show a saving against. */
async function usualPrices(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, name, price_cents').eq('business_user_id', businessUserId)
    .eq('kind', 'service').eq('status', 'active').gt('price_cents', 0).is('price_max_cents', null).order('name').limit(100);
  if (error) throw store.unavailable('usual_prices', error);
  return data || [];
}

module.exports = {
  parseForm, parseOptions, parseAddOns, parseLines, parseTime, withUsualPrices, crewAccess, requireCrew, requireRoute, editorOf, FORM_FIELDS, editableFields, freeMinutes, create, createFromProposal, edit, openDay, announceConfirmed, confirmEarly, closeShort, review, jobsOn,
  usualPrices, update, templatesOf, saveTemplate, fitCheck,
};
