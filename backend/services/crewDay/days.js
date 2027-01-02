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
const paidRoutes = require('./paidRoutes');
const checks = require('./checks');
const pilot = require('./pilot');
const compare = require('./compare');
const lengths = require('./lengths');
const taxAdded = require('./taxAdded');
const packages = require('./packages');
const places = require('./places');
const teams = require('./teams');
const calendars = require('./calendars');

const { CrewDayError } = rules;
const RAIN_WITHIN_DAYS = 14;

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

function parseOptions(list, existing = [], service = null) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 6) {
    throw invalid('Add one to six price options.', 'price_options');
  }
  const taken = new Set();
  const added = taxAdded.parse(list, existing, {
    label: (raw, i) => text(raw?.label, { field: `price_options.${i}.label`, label: 'Each option', min: 1, max: 60 }),
    money: (value, field, label) => money(value, { field, label }),
    idFor: (raw) => { const id = raw?.id && existing.some((o) => o.id === raw.id) && !taken.has(raw.id) ? raw.id : optionId('opt'); taken.add(id); return id; },
    takes: (raw, i, { id, label }) => (raw.takes === undefined ? existing.find((o) => o.id === id && o.label === label)?.takes : require('./fits').takesFrom(raw.takes, service, `price_options.${i}.takes`)),
  });
  if (added) return added;
  const packaged = packages.parse(list, existing, service, { newId: () => optionId('opt'), kept: compare.kept, priceOf: (value, field, label) => money(value, { field, label }) });
  if (packaged) return packaged;
  const known = new Set(existing.map((o) => o.id));
  const seen = new Set();
  return list.map((raw, i) => {
    const label = text(raw?.label, { field: `price_options.${i}.label`, label: 'Each option', min: 1, max: 60 });
    const needsLook = Boolean(raw?.needs_look);
    const id = raw?.id && known.has(raw.id) && !seen.has(raw.id) ? raw.id : optionId('opt');
    // Which homes it is for. An older app doesn't send it: what was said before stays while the option keeps its name.
    const before = existing.find((o) => o.id === id && o.label === label)?.takes;
    const takes = needsLook ? null : raw?.takes === undefined ? before : require('./fits').takesFrom(raw.takes, service, `price_options.${i}.takes`);
    seen.add(id);
    return {
      id,
      label,
      price_cents: needsLook ? null : money(raw?.price_cents, { field: `price_options.${i}.price_cents`, label: label }),
      needs_look: needsLook,
      ...(takes ? { takes } : {}),
      ...(!needsLook && raw?.usual_item_id ? { usual_item_id: String(raw.usual_item_id) } : {}),
      ...(needsLook ? {} : compare.kept(raw, existing.find((o) => o.id === id), `price_options.${i}.same_work`)),
    };
  });
}

const MINUTES = { min: 10, max: 600 };
/**
 * How long each kind of home takes, and the day's number: { options, minutes }. Either no kind has minutes of its own, or every kind has them, and then the day's number is
 * the longest, or what an older app said beyond it: whatever gives out a place counts with that one, so a day never takes more homes than fit. For the crew alone, never in what a home reads.
 *
 * `raw`: the options as they were sent, or undefined. `sent`: the day's number as it was sent, or undefined. `before`: { options, minutes } as they stood.
 * An app from before this sends the day's number alone: a kind keeps its own while it keeps its id and name, and those that had the longest follow a new number.
 */
function kindMinutes(options, { raw, sent, before }) {
  const day = sent === undefined ? before.minutes : sent;
  const longest = (list) => Math.max(...list.map((o) => o.minutes));
  const without = ({ minutes: _minutes, ...option }) => option;
  if (Array.isArray(raw) && raw.some((o) => o?.minutes !== undefined)) {
    if (raw.every((o) => o?.minutes == null)) return { options: options.map(without), minutes: day };
    const own = options.map((option, i) => ({ ...option, minutes: integer(raw[i]?.minutes ?? day, { field: `price_options.${i}.minutes`, label: `The minutes for ${option.label}`, ...MINUTES }) }));
    return { options: own, minutes: longest(own) };
  }
  const had = (option) => before.options.find((o) => o.id === option.id && o.label === option.label)?.minutes;
  if (day == null || !options.some(had)) return { options: options.map(without), minutes: day };
  const own = options.map((option) => { const its = had(option); return { ...option, minutes: !its || its > day || its === before.minutes ? day : its }; });
  // None is longer than what this app said for the day, so that stands, also when the longest kind went.
  return { options: own, minutes: day };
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

/** The free stretches of the window, in minutes. */
function stretchesOf(windowStart, windowEnd, busy) {
  const [from, to] = [minutesOf(rules.hhmm(windowStart)), minutesOf(rules.hhmm(windowEnd))];
  const out = [];
  let at = from;
  for (const span of [...busy, { start: windowEnd, end: windowEnd }]) {
    out.push(Math.min(to, minutesOf(rules.hhmm(span.start))) - at);
    at = Math.max(at, minutesOf(rules.hhmm(span.end)));
  }
  return out.filter((minutes) => minutes > 0);
}
/** Homes that fit the time left, each in one stretch: two short gaps never make one visit. */
function homesThatFit(windowStart, windowEnd, busy, minutesPerHome) {
  return stretchesOf(windowStart, windowEnd, busy).reduce((homes, minutes) => homes + Math.floor(minutes / minutesPerHome), 0);
}

function parseTime(value, field, label) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(String(value || ''));
  if (!m) throw invalid(`${label} needs a time like 09:00.`, field);
  return `${m[1]}:${m[2]}`;
}

/** The backup date a crew may name when it sets a day up: after the day itself, within two weeks. Never held, never moved to by itself. */
function parseRainDate(raw, serviceDate, windowStart, windowEnd) {
  if (raw == null) return null;
  const date = String(raw.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !DateTime.fromISO(date).isValid || date <= serviceDate || date > DateTime.fromISO(serviceDate).plus({ days: RAIN_WITHIN_DAYS }).toISODate()) {
    throw invalid(`Pick a rain date in the ${RAIN_WITHIN_DAYS} days after the visit, or leave it out.`, 'rain_date');
  }
  const start = parseTime(raw.window_start ?? windowStart, 'rain_date', 'The rain date');
  const end = parseTime(raw.window_end ?? windowEnd, 'rain_date', 'The rain date');
  if (end <= start) throw invalid('The rain date has to end after it starts.', 'rain_date');
  return { date, window_start: start, window_end: end };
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
  const saidMinutes = pick('minutes_per_home') == null ? null : integer(pick('minutes_per_home'), { field: 'minutes_per_home', label: 'The minutes a home takes', ...MINUTES });
  // That the insurance covers it was said of one kind of work: another kind is asked anew.
  const stood = (base.price_options || []).map(({ covered, ...option }) => (covered === undefined || base.service !== service ? option : { ...option, covered }));
  // Nor does it come along on the same option, as the website sent it when somebody only picked another kind.
  const yes = base.service && base.service !== service ? (base.price_options || []).find((option) => option.covered !== undefined)?.id : null;
  const sentOptions = yes && Array.isArray(input.price_options) ? input.price_options.map((raw) => (raw?.id === yes ? { ...raw, covered: undefined } : raw)) : input.price_options;
  const listed = parseOptions(sentOptions !== undefined ? sentOptions : stood, stood, service);
  const { options: priceOptions, minutes: minutesPerHome } = kindMinutes(listed,
    { raw: packages.rawMinutes(listed, input.price_options), sent: input.minutes_per_home === undefined ? undefined : saidMinutes, before: { options: base.price_options || [], minutes: base.minutes_per_home ?? null } });
  if (minutesPerHome) {
    // Where a day may mix lengths, the most homes are all of the shortest kind.
    const kinds = lengths.on() ? lengths.kindsOf({ price_options: priceOptions, minutes_per_home: minutesPerHome }) : null;
    const fits = homesThatFit(windowStart, windowEnd, busy, kinds ? kinds[0].minutes : minutesPerHome);
    if (capacity > fits) {
      throw invalid(fits > 0 ? `Only ${fits} ${fits === 1 ? 'home fits' : 'homes fit'} in the time you have left that day.` : 'Your other jobs take the whole window.', 'capacity');
    }
  }
  const commitment = pick('commitment') || 'guaranteed';
  if (!['guaranteed', 'conditional'].includes(commitment)) throw invalid('Choose a guaranteed day or a group minimum.', 'commitment');
  const conditional = commitment === 'conditional';
  const minHomes = conditional ? integer(pick('min_homes'), { field: 'min_homes', label: 'The minimum', min: 2, max: capacity }) : null;
  // Else a few long homes could take the time, and the day never reach its minimum.
  if (minHomes && minutesPerHome && lengths.on()) {
    const always = homesThatFit(windowStart, windowEnd, busy, minutesPerHome);
    if (minHomes > always) throw invalid(`${always === 1 ? 'Only 1 home fits' : `Only ${always} homes fit`} if each takes ${minutesPerHome} minutes, so the minimum can't be higher${always < 2 ? '. Make it a guaranteed day' : ''}.`, 'min_homes');
  }
  const startsAt = rules.localInstant(serviceDate, windowStart, timezone);
  const closesRaw = input.booking_closes_at !== undefined ? input.booking_closes_at
    : (input.service_date !== undefined || input.window_start !== undefined ? null : base.booking_closes_at);
  const closesAt = closesRaw
    ? DateTime.fromISO(String(closesRaw)).toUTC()
    : DateTime.max(startsAt.minus({ hours: 24 }), DateTime.min(startsAt.minus({ hours: 1 }), DateTime.fromJSDate(now).plus({ hours: 2 }))).toUTC();
  if (!closesAt.isValid) throw invalid('Booking needs a closing time.', 'booking_closes_at');
  if (closesAt > startsAt.toUTC()) throw invalid('Booking has to close before the crew arrives.', 'booking_closes_at');
  if (checkTiming && closesAt.toJSDate() <= new Date(now.getTime() + 30 * 60 * 1000)) {
    throw invalid('Booking needs to stay open a while. Pick a later date or a later closing time.', 'booking_closes_at');
  }
  let decideBy = null;
  if (conditional && rules.byHeldCards({ commitment, pilot: base.pilot })) decideBy = startsAt.minus({ hours: rules.DECIDE_HELD_HOURS }).toUTC();
  else if (conditional) {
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
  const rainDate = parseRainDate(input.rain_date !== undefined ? input.rain_date : base.pilot?.rain_date, serviceDate, windowStart, windowEnd);
  const taxRate = pick('tax_rate_bp') == null ? 0 : integer(pick('tax_rate_bp'), { field: 'tax_rate_bp', label: 'The sales tax', min: 0, max: 1500 });
  const notTaxed = input.not_taxed !== undefined ? input.not_taxed === true : base.pilot?.not_taxed === true;
  if (input.not_taxed === true && taxRate > 0) throw invalid('Enter the sales tax, or say that this work isn\'t taxed. Not both.', 'tax_rate_bp');
  const addOns = parseAddOns(pick('add_ons'), base.add_ons || []);
  taxAdded.mustStandAlone(priceOptions, addOns);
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
    discoverable: Boolean(pick('discoverable')),
    minutes_per_home: minutesPerHome,
    busy,
    reply_hours: pick('reply_hours') == null ? 24 : integer(pick('reply_hours'), { field: 'reply_hours', label: 'The hours you take to answer', min: 1, max: 72 }),
    tax_rate_bp: taxRate,
    included: parseLines(pick('included'), { field: 'included', max: 6, words: 'six things the crew does' }),
    excluded: parseLines(pick('excluded'), { field: 'excluded', max: 4, words: 'four things that are extra' }),
    outside_only: pick('outside_only') === undefined || pick('outside_only') === null ? true : Boolean(pick('outside_only')),
    prep_note: text(pick('prep_note'), { field: 'prep_note', label: 'The note for households', max: 500 }),
    price_options: priceOptions,
    add_ons: addOns,
    // `not_taxed`: the crew's own word that this work isn't taxed. A rate of 0 alone says nothing.
    pilot: { ...(base.pilot || {}), rain_date: rainDate, not_taxed: notTaxed && taxRate === 0 },
  };
}

/** Whether the crew said how its work is taxed: a rate inside its prices, or its own word that there is none. Pantopus never decides it. Prices before tax need no word: each home's tax is looked up (./taxAdded.js). */
const taxSaid = (day) => taxAdded.has(day.price_options) || day.tax_rate_bp > 0 || day.pilot?.not_taxed === true;
const TAX_NEEDED = 'Say how much sales tax is inside your prices, or that this work isn\'t taxed.';
// What to do in an app made before the choice: it shows these words as they are.
const ELSEWHERE = {
  day: 'save the day as a draft here, then open it on pantopus.com, in your business under Crew Days',
  draft: 'open this day on pantopus.com, in your business under Crew Days',
  offer: 'send the offer from pantopus.com, in your business under Crew Days',
};
/** Before homes can see it. */
function mustSayTax(day, what) {
  if (!taxSaid(day)) throw invalid(`${TAX_NEEDED} If this app doesn't have that choice, ${ELSEWHERE[what]}.`, 'tax_rate_bp');
}
/** The same in words, for the crew. */
function taxText(day) {
  if (taxAdded.has(day.price_options)) return `Your prices are before tax. Each home's sales tax comes on top, by its address. ${require('./workTax').NOTES.open}`;
  if (day.tax_rate_bp > 0) return `Sales tax of ${day.tax_rate_bp / 100}% is inside your prices. ${require('./workTax').NOTES.open}`;
  if (day.pilot?.not_taxed) return 'You said that this work isn\'t taxed.';
  return ['draft', 'declined', 'awaiting_crew'].includes(day.status) ? TAX_NEEDED : 'No sales tax is set.';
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

const onItsRoute = (day, userId) => (day.assigned_user_ids || []).map(String).includes(String(userId));
/** Of somebody who is in the business already (requireCrew): on the day's route, or may edit. */
async function opensHomes(day, userId) {
  return onItsRoute(day, userId) || (await crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess;
}
/** The same for many days of one business, asked once: a function that says it of each. */
async function homesOpener(businessUserId, userId) {
  const { hasAccess } = await crewAccess(businessUserId, userId, 'profile.edit');
  return (day) => hasAccess || onItsRoute(day, userId);
}

/**
 * Who may work a day's homes and read what they wrote: the people on its route, and the business's owners and editors.
 * Anyone else on the team sees the day, never a home's messages, and can't report its work or move it.
 */
async function requireRoute(day, userId) {
  await requireCrew(day, userId);
  if (await opensHomes(day, userId)) return;
  throw new CrewDayError(403, 'NOT_ON_ROUTE_TEAM', 'Only the people working this route can open its homes. Ask an owner to add you.');
}

const FORM_FIELDS = ['service', 'title', 'street_label', 'city', 'state', 'center', 'radius_m', 'service_date', 'window_start', 'window_end', 'capacity',
  'booking_closes_at', 'commitment', 'min_homes', 'decide_by', 'show_count', 'discoverable', 'minutes_per_home', 'busy', 'reply_hours', 'tax_rate_bp', 'not_taxed',
  'included', 'excluded', 'outside_only', 'prep_note', 'price_options', 'add_ons', 'rain_date'];
// An open day keeps its place, date and window (it moves only by offering new dates) and how it is decided; homes that
// reserved keep their prices whatever the list says.
const OPEN_STATES = { draft: 1, declined: 1, pending_review: 1, awaiting_crew: 1, open: 1, in_progress: 1 };
const OPEN_EDITABLE = ['capacity', 'show_count', 'discoverable', 'reply_hours', 'included', 'excluded', 'outside_only', 'prep_note', 'price_options', 'add_ons'];

const TEAM_FIELDS = ['team_id', 'equipment_ids', 'assigned_user_ids'];
const FORMED = {
  center: (day) => [day.center_latitude, day.center_longitude],
  // On an open day nobody sets it, and it moves by itself: when duty goes, and when other dates are offered.
  booking_closes_at: (day) => (['open', 'in_progress'].includes(day.status) ? null : day.booking_closes_at),
  // The number the crew set: how many fit right now moves with its calendar (./places.js).
  capacity: (day) => day.pilot?.places?.wanted || day.capacity,
  not_taxed: (day) => day.pilot?.not_taxed === true,
  rain_date: ({ pilot: { rain_date: rain } = {} }) => (rain ? [rain.date, rain.window_start, rain.window_end] : null),
  equipment_ids: (day) => (day.equipment_ids || []).map(String).sort(),
  assigned_user_ids: (day) => (day.assigned_user_ids || []).map(String).sort(),
};
const VERSIONED = [...FORM_FIELDS, ...TEAM_FIELDS];
const MARK = 4;
/** What a form was opened with, as `form_version`: a few characters for each field somebody can set. Places, bookings, duty and the time of the last write aren't in it: those move by themselves. */
const formVersion = (day) => `1.${VERSIONED.map((field) => crypto.createHash('sha256').update(JSON.stringify([field, (FORMED[field] ? FORMED[field](day) : day[field]) ?? null])).digest('base64url').slice(0, MARK)).join('')}`;
/** Before a form is saved: somebody else may have saved this day since it was opened. An app that doesn't send the version saves as before. */
function mustBeSameForm(day, said) {
  const now = formVersion(day);
  if (said == null || said === now) return;
  const at = (version, i) => version.slice(2 + i * MARK, 2 + (i + 1) * MARK);
  const fields = String(said).length === now.length ? VERSIONED.filter((_, i) => at(String(said), i) !== at(now, i)) : [];
  throw new CrewDayError(409, 'CHANGED', 'Somebody changed this day meanwhile. Look at it again before you save.', { fields });
}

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

async function update(day, fields, statuses = [day.status], { asRead = Boolean(fields.pilot) } = {}) {
  const query = supabaseAdmin.from('CrewDay').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', day.id).in('status', statuses);
  // `pilot` is written whole, and who is on duty stands in it too (./duty.js): only over what was read.
  const { data, error } = await (asRead ? query.eq('updated_at', day.updated_at) : query).select('*').maybeSingle();
  // Somebody took this team, or something it brings, in the same moment: the calendar it shares with appointments said no, and nothing was changed.
  if (error?.code === '23P01') throw new CrewDayError(409, 'TEAM_TAKEN', 'This team, or something it brings, was just taken for these hours. Refresh and look again.', { field: 'team_id' });
  if (error) {
    logger.error('crewDay.day.update_failed', { crewDayId: day.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
  }
  if (!data) throw new CrewDayError(409, 'CHANGED', 'This Crew Day just changed. Refresh and try again.');
  return data;
}

const week = () => require('./pilotWeek');
/** A day with prices before tax, with the estimates of now: a rate can have changed since its form was saved. Every other day as it is. */
async function withEstimates(day) {
  const now = await taxAdded.estimated(day);
  // The lookup says nothing this moment: the estimates stay on the draft, and the day stays closed.
  if (taxAdded.has(day.price_options) && now.price_options.some((option) => option.price_cents === null)) throw require('./workTax').notKnownFor(day);
  const moved = now !== day && (now.tax_rate_bp !== day.tax_rate_bp || now.price_options.some((option, i) => option.price_cents !== day.price_options[i].price_cents));
  return moved ? update(day, { tax_rate_bp: now.tax_rate_bp, price_options: now.price_options }) : day;
}
/** Opens a day for booking, or sends it to Pantopus first when the crew's documents haven't been checked. */
async function open(given, userId, { reviewed = false, asSent = false, checked = false, homes = null, ahead = null } = {}) {
  const day = await withEstimates(given);
  const ready = await store.readiness(day.business_user_id);
  if (!ready.ready) throw notReady(ready);
  // With room for its least number of homes: a day that can't get them together is promised to nobody.
  await paidRoutes.mustHoldLeast('crew', day, { homes, about: { day } });
  // Before anybody is looked for to be on duty. Without the pilot's limits that includes whether this kind of work may open at all.
  const free = pilot.setting.ended();
  if (free) await packages.mayBeSeen(day);
  if (pilot.takesPart(day.business_user_id)) await require('./insured').must(day.business_user_id, day.service_date, reviewed ? 'staff' : asSent ? 'offer' : 'open');
  if (pilot.takesPart(day.business_user_id)) await require('./duty').must(day, day.service_date, 'crew', 'open');
  pilot.mustTake('crew', day);
  await require('./alarms').mustBeTested().catch((err) => { checks.refused({ day, gate: 'people' }); throw err; });
  const start = rules.localInstant(day.service_date, day.window_start, day.timezone);
  // Still ahead, with booking open long enough. From here on the minimum is counted in cards that hold, a day before the visit;
  // homes still need their time before the reservations are counted.
  parseForm(day.commitment === 'conditional' ? { decide_by: start.minus({ hours: rules.DECIDE_BEFORE_HOURS }).toUTC().toISO() } : {}, day);
  if (!reviewed && !asSent) mustSayTax(day, 'draft');
  await teams.mustFit(day);
  if (!free) await packages.mayBeSeen(day);
  await require('./oneRoute').mustBeFree(day);
  // Staff who only looked at the documents say nothing about anybody's calendar: the crew did when it sent the day.
  if (!reviewed) await calendars.mustRead(day, { checked, userId });
  const calendar = await places.atOpening(day, { asSent, reviewed });
  const now = new Date().toISOString();
  if (!reviewed && !ready.documents_verified && !day.prepared_by) {
    const waiting = await update(day, { status: 'pending_review', submitted_at: now });
    await store.addEvent({ day: waiting, actorUserId: userId, actorRole: 'crew', kind: 'day_submitted', visibleTo: 'crew' });
    await notices.reviewNeeded(waiting, { businessName: ready.facts?.name }).catch(() => {});
    return waiting;
  }
  await require('./trials').mustFit(day);
  const first = await week().whyNotFirst(day.service_date, day.id);
  if (first) throw new CrewDayError(409, 'PILOT_FIRST', first, { field: 'service_date' });
  const guaranteed = day.commitment === 'guaranteed';
  const weekBack = await week().take(day);
  // The route's number last: nothing after it is refused but by a change that somebody made meanwhile.
  const route = await require('./trials').take(day).catch(async (err) => { await weekBack(); throw err; });
  const giveBack = async () => { await route.giveBack(); await weekBack(); };
  // Read again: somebody may have accepted this date, or given it up, since.
  const newest = await store.getDay(day.id);
  // Everything above was asked for the date that was read first.
  if (newest?.service_date !== day.service_date) { await giveBack(); throw new CrewDayError(409, 'CHANGED', 'This Crew Day just changed. Refresh and try again.'); }
  if (!pilot.dutyStands(newest, day.service_date)) { await giveBack(); throw new CrewDayError(409, 'NEEDS_DUTY', pilot.dutyText('open', day.service_date)); }
  const barriers = await teams.mark(newest).catch(async (err) => { await giveBack(); throw err; });
  const opened = await require('./oneRoute').taking(newest, newest.assigned_user_ids, () => update({ ...newest, status: day.status }, { status: 'open', pilot: { ...require('./payouts').opened(newest), ...pilot.mark(), ...route.pilot, ...rules.holdRule(day.commitment), ...calendar, ...barriers }, submitted_at: day.submitted_at || now,
    ...(guaranteed ? {} : { decide_by: start.minus({ hours: rules.DECIDE_HELD_HOURS }).toUTC().toISO() }), ...(guaranteed ? { confirmed_at: now, confirmed_by: 'guaranteed', confirm_notified_at: now } : {}) })).catch(async (err) => { await giveBack(); throw err; });
  await store.addEvent({ day: opened, actorUserId: ahead ? null : userId, actorRole: ahead ? 'system' : reviewed ? 'operator' : 'crew', kind: 'day_opened', data: day.tax_rate_bp > 0 ? {} : { not_taxed: day.pilot?.not_taxed === true }, visibleTo: 'both' });
  // Before anybody can be given a home's address.
  await notices.addressNote(opened).catch((err) => logger.warn('crewDay.address_note_untold', { crewDayId: opened.id, error: err.message }));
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
 * POST / { business_id, …the form, open?, repeat_of?, request_id? }: a new day, as a draft or opened now. `operatorId`:
 * Pantopus sets it up for the crew, which approves it before anyone can open the link.
 */
/** `from`: the offer a day is opened from. Its options and extras keep their ids: homes agreed to exactly these (./reservations.js). */
async function create(userId, body = {}, { operatorId = null, from = null, ahead = null } = {}) {
  const businessUserId = String(body.business_id || '');
  if (!operatorId) await editorOf(businessUserId, userId);
  const form = await taxAdded.estimated(parseForm(body, from ? { price_options: from.price_options, add_ons: from.add_ons } : {}));
  form.price_options = await compare.withUsualPrices(businessUserId, form.price_options, form);
  let repeatOf = null;
  let itsTeam; // the team of the day it repeats
  if (body.repeat_of) {
    const previous = await store.getDay(body.repeat_of, { kind: 'offer' });
    if (!previous || previous.business_user_id !== businessUserId) throw invalid("We couldn't find the Crew Day to repeat.", 'repeat_of');
    repeatOf = previous.id;
    itsTeam = previous.team_id || undefined;
    // Said for the day it repeats, about the same work: it still holds.
    if (previous.pilot?.not_taxed && previous.service === form.service && !form.tax_rate_bp && body.not_taxed === undefined) form.pilot.not_taxed = true;
  }
  // While paid routes are closed, or closed for this crew, the day stays the draft it is.
  const wants = Boolean(body.open) && !operatorId && pilot.takesPart(businessUserId) && (await paidRoutes.view('crew')).open;
  // Nobody can be on duty yet for a day that isn't there: it is saved as a draft, and Pantopus hears that somebody is wanted.
  const waits = wants && pilot.onlyDuty({ ...form, business_user_id: businessUserId });
  const opens = wants && !waits;
  const free = pilot.setting.ended();
  // As opening asks first, and before it is saved: else every press would leave another draft.
  if (wants) await paidRoutes.mustHoldLeast('crew', form, { business: businessUserId });
  if (wants && free) await packages.mayBeSeen(form);
  if (opens) {
    await require('./alarms').mustBeTested();
    pilot.mustTake('crew', { ...form, business_user_id: businessUserId });
    mustSayTax(form, 'day');
    if (!free) await packages.mayBeSeen(form);
  }
  // Null for a business without teams, and while that part is off.
  const its = await teams.pick(businessUserId, body.team_id === undefined ? { ...body, team_id: itsTeam } : body);
  const team = await teamOnly(businessUserId, its ? its.assigned_user_ids : body.assigned_user_ids);
  const ofTeam = its ? { team_id: its.team_id, equipment_ids: its.equipment_ids } : {};
  // Whether its homes fit beside the crew's other jobs is asked before it is saved: a refusal leaves no draft behind, and nobody is looked for to be on duty.
  if (wants) await require('./insured').must(businessUserId, form.service_date, 'save');
  const asDay = { ...form, id: null, business_user_id: businessUserId, assigned_user_ids: team, ...ofTeam };
  if (wants) await teams.mustFit(asDay);
  if (wants) await require('./oneRoute').mustBeFree(asDay, team);
  if (wants) await calendars.mustRead(asDay, { checked: body.calendar_checked });
  if (wants) await places.atOpening(asDay);
  const request = body.request_id ? await require('./requests').forCrew(body.request_id, businessUserId) : null;
  const day = await insertWithCode({ kind: 'offer', business_user_id: businessUserId, created_by: operatorId ? null : userId, ...form,
    assigned_user_ids: team, ...ofTeam, status: operatorId ? 'awaiting_crew' : 'draft', prepared_by: operatorId, repeat_of: repeatOf });
  await store.addEvent({ day, actorUserId: ahead ? null : userId, actorRole: ahead ? 'system' : operatorId ? 'operator' : 'crew', kind: 'day_created', data: repeatOf ? { repeat_of: repeatOf } : {}, visibleTo: 'crew' });
  if (request) await require('./requests').link(request, day, { byUserId: operatorId });
  if (operatorId) await notices.dayPrepared(day).catch(() => {});
  if (waits) await require('./duty').want(day, day.service_date).catch((err) => logger.warn('crewDay.duty_unasked', { crewDayId: day.id, error: err.message }));
  return opens ? open(day, userId, { checked: body.calendar_checked }) : waits ? store.getDay(day.id) : day;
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

/** PATCH /:id { …fields, form_version? }. With the version it is saved only over the day that was read. When that moved in between and nobody touched the form, it is tried once more. */
async function edit(dayId, userId, body = {}) {
  return saveForm(dayId, userId, body).catch((err) => {
    if (body.form_version == null || err.code !== 'CHANGED' || err.extra?.fields) throw err;
    return saveForm(dayId, userId, body);
  });
}

const listOf = (day) => [...(day.price_options || []), ...(day.add_ons || [])];
/**
 * What a list of prices may not lose, each the first one of it or null: { asked, given, turned }. `asked`: a home still asks for something that it drops. `given`: one has something at a price that it
 * drops or makes another kind of (a price to be looked at, another package, tax inside or before tax). `turned`: one asks for something whose price turns from tax inside to before tax, or back. A given price stands only while its option is on the list (./rules.js, priceStands): without it the home could not be charged. And its time on
 * the route goes by it (./dayTime.js, ownMinutes). What it costs others and how long it takes stay free.
 */
function usedIn(before, after, rows) {
  const { gone, other, turned } = lostFrom(before, after);
  const firstOf = (homes, ids) => listOf(before).find((o) => ids.has(o.id) && homes.some((b) => [b.option_id, ...(b.add_on_ids || [])].includes(o.id))) || null;
  const asking = rows.filter((b) => ['waitlisted', ...rules.ASKING].includes(b.status));
  return { given: firstOf(rows.filter((b) => rules.COMMITTED.includes(b.status) || rules.priceStands(b)), other), asked: firstOf(asking, gone), turned: firstOf(asking, turned) };
}
/** The ids that a new list drops (`gone`), with those the ones it makes another kind of (`other`), and those whose price turns from tax inside to before tax or back (`turned`). */
function lostFrom(before, after) {
  const now = new Map(listOf(after).map((o) => [o.id, o]));
  const added = (o) => taxAdded.isAdded(o);
  const kindOf = (o) => JSON.stringify([Boolean(o.needs_look), o.package || null, added(o)]);
  const gone = listOf(before).filter((o) => !now.has(o.id));
  return { gone: new Set(gone.map((o) => o.id)), turned: new Set(listOf(before).filter((o) => now.has(o.id) && added(o) !== added(now.get(o.id))).map((o) => o.id)), other: new Set([...gone, ...listOf(before).filter((o) => now.has(o.id) && kindOf(o) !== kindOf(now.get(o.id)))].map((o) => o.id)) };
}
/** A day that waits for Pantopus has no visits yet, but homes that agreed to its offer's prices (./offers.js, homesKept). */
const withKept = async (rows, day) => (['open', 'in_progress'].includes(day.status) ? rows : [...rows, ...await require('./offers').agreedOn(day)]);
function mustKeepUsed(before, after, rows) {
  const { asked, given, turned } = usedIn(before, after, rows);
  const inUse = (option, text) => new CrewDayError(409, 'OPTION_IN_USE', text, { field: 'price_options', option_id: option.id });
  if (given) throw inUse(given, `A home has “${given.label}” at the price it was given. Keep it, and change its price for others if you need to.`);
  if (asked) throw inUse(asked, `A home is asking about “${asked.label}”. Change its price instead of removing it.`);
  if (turned) throw inUse(turned, `A home is asking about “${turned.label}”. Whether its price has the sales tax inside can change once no home is asking.`);
}
/**
 * The same once more when the new list stands: a home can have got its price since it was asked. Whoever says yes looks at the list after its claim (./bookings.js, place), and here the
 * homes are read after the list: one of the two sees the other. Where a home was first, all of this save is taken back.
 */
async function stillKept(before, saved, keys) {
  if (!lostFrom(before, saved).other.size) return;
  const rows = (await store.bookingsByDay([saved.id])).get(String(saved.id));
  try {
    mustKeepUsed(before, saved, await withKept(rows, saved));
  } catch (err) {
    if (err.code !== 'OPTION_IN_USE') throw err;
    const back = (names) => Object.fromEntries(names.map((key) => [key, before[key]]));
    await update(saved, back(keys), [saved.status], { asRead: true }).catch(async (again) => {
      if (again.code !== 'CHANGED') throw again;
      // Somebody else wrote to the day in between: theirs stays, and the list alone goes back.
      const now = await store.getDay(saved.id);
      await update(now, back(['price_options', 'add_ons']), [now.status], { asRead: true });
    }).catch((lost) => logger.error('crewDay.list_not_put_back', { crewDayId: saved.id, error: lost.message }));
    throw err;
  }
}

async function saveForm(dayId, userId, body) {
  const day = await store.getDay(dayId);
  await requireCrew(day, userId, 'profile.edit');
  mustBeSameForm(day, body.form_version);
  const asked = FORM_FIELDS.filter((field) => body[field] !== undefined);
  // Its team, its people or what it brings: they go together.
  const its = TEAM_FIELDS.some((key) => body[key] !== undefined) && (day.team_id || body.team_id) ? await teams.pick(day.business_user_id, body, day) : null;
  if (its && !Object.keys(OPEN_STATES).includes(day.status)) throw new CrewDayError(409, 'NOT_EDITABLE', "This Crew Day can't be changed any more.", { fields: ['team_id'] });
  const stays = its && day.team_id === its.team_id ? teams.idsOf(day.assigned_user_ids) : [];
  if (its) await teamOnly(day.business_user_id, its.assigned_user_ids.filter((id) => !stays.includes(id)));
  const team = its || (body.assigned_user_ids !== undefined ? { assigned_user_ids: await teamOnly(day.business_user_id, body.assigned_user_ids) } : {});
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
    const form = await taxAdded.estimated(parseForm(body, day, { checkTiming: !['open', 'in_progress'].includes(day.status) }));
    if (asked.includes('capacity') && ['open', 'in_progress'].includes(day.status)) require('./trials').mustKeep(day, form.capacity);
    const there = committed.filter((b) => require('./moved').holds(b, day)).length;
    if (form.capacity < there) {
      throw new CrewDayError(409, 'CAPACITY_BELOW_BOOKED', `${there} homes have reserved, so the day needs room for at least ${there}.`);
    }
    mustKeepUsed(day, form, await withKept(rows, { ...day, ...form }));
    const kept = new Set(form.price_options.map((o) => o.id));
    const byKind = form.price_options.some((o) => o.minutes);
    // A home whose kind went before anybody said minutes for one counts with the day's number, so that never goes down while it is there.
    if (byKind && ['open', 'in_progress'].includes(day.status) && committed.some((b) => !kept.has(b.option_id))) form.minutes_per_home = Math.max(form.minutes_per_home, day.minutes_per_home || 0);
    // The same for one with a private price that its crew said minutes for.
    if (form.minutes_per_home && ['open', 'in_progress'].includes(day.status)) form.minutes_per_home = Math.max(form.minutes_per_home, ...committed.map((b) => lengths.saidFor(b) || 0));
    form.price_options = await compare.withUsualPrices(day.business_user_id, form.price_options, { ...day, ...form }, rows);
    const follows = { center_latitude: ['center'], center_longitude: ['center'], timezone: ['center'], title: ['title', 'service', 'street_label'],
      booking_closes_at: ['booking_closes_at', 'service_date', 'window_start'], decide_by: ['decide_by', 'commitment', 'service_date', 'window_start'],
      min_homes: ['min_homes', 'commitment'], show_count: ['show_count', 'commitment'], minutes_per_home: ['minutes_per_home', 'price_options'],
      // The estimates of prices before tax go by the street and the date. Nothing else moves them.
      ...(taxAdded.has(form.price_options) || taxAdded.has(day.price_options) ? { tax_rate_bp: ['price_options', 'center', 'service_date', 'service'], price_options: ['price_options', 'center', 'service_date', 'service'] } : {}), pilot: ['rain_date', 'tax_rate_bp', 'not_taxed'] };
    changes = Object.fromEntries(Object.entries(form).filter(([key]) => (follows[key] || [key]).some((field) => asked.includes(field))));
    // Homes read an estimate on a day that is open: without a rate for the street now, its prices stay as they are.
    if (changes.price_options && ['open', 'in_progress'].includes(day.status) && taxAdded.has(form.price_options) && form.price_options.some((o) => o.price_cents === null)) await require('./workTax').mustKnowDay(form);
    // The day's number alone, from an app that knows no other: the kinds follow it.
    if (asked.includes('minutes_per_home') && [...day.price_options, ...form.price_options].some((o) => o.minutes)) changes.price_options = form.price_options;
  }
  // On a day that takes homes: no more than fit beside what came onto the calendar since. The number that stands already is no change.
  const relength = Boolean(lengths.kept(day)) && lengths.changed(day, { ...day, ...changes });
  // The apps send the whole form with any change: the number that stands says nothing among other fields, unless the app says that the crew picked it (`capacity_picked`).
  const picked = changes.capacity !== undefined && body.capacity_picked === true;
  const said = picked || (changes.capacity !== undefined && (changes.capacity !== day.capacity || asked.length === 1));
  if ((changes.capacity !== undefined || changes.minutes_per_home > (day.minutes_per_home || 0) || relength) && ['open', 'in_progress'].includes(day.status)) {
    // A number goes by the crew's calendars as they are now.
    if (changes.capacity !== undefined) await calendars.look(day);
    const { capacity, pilot: kept } = await places.change(day, changes.capacity ?? day.capacity, changes.minutes_per_home, changes.price_options, { said, picked });
    if (changes.capacity !== undefined) changes = { ...changes, capacity, ...(kept ? { pilot: { ...kept, ...(changes.pilot || {}), places: kept.places } } : {}) };
  }
  // Its kinds or their minutes changed: which mixes fit is worked out anew, in the same save.
  const freed = places.isHeld(day) && said && Boolean(lengths.kept(day));
  if ((changes.price_options || changes.minutes_per_home || freed) && ['open', 'in_progress'].includes(day.status) && (lengths.kept(day) || await lengths.ready())) {
    changes.pilot = await places.recount(day, { ...day, ...changes }, (await store.bookingsByDay([day.id])).get(String(day.id)));
  }
  // On a day that is open whoever comes on has to be free then. A draft asks when it opens.
  const comesOn = ['open', 'in_progress'].includes(day.status) ? (team.assigned_user_ids || []).filter((id) => !(day.assigned_user_ids || []).map(String).includes(id)) : [];
  const live = ['open', 'in_progress'].includes(day.status);
  const after = { ...day, ...changes, ...team };
  // Another team, or something else it brings, onto a day that is open: it has to fit and to be free. What stays is never in the way.
  if (its && live && (its.team_id !== day.team_id || its.equipment_ids.some((id) => !teams.idsOf(day.equipment_ids).includes(id)))) {
    if (!after.minutes_per_home) places.mustSayMinutes(after);
    await teams.mustFit(after);
  }
  const things = its && live ? { equipment: its.equipment_ids.filter((id) => !teams.idsOf(day.equipment_ids).includes(id)), team: its.team_id === day.team_id ? null : its.team_id } : null;
  if (its && live && (comesOn.length || things.team)) {
    const coming = { people: comesOn, team: things.team };
    await calendars.mustRead(after, { ...coming, checked: body.calendar_checked, userId });
    await calendars.mustBeFree(after, coming);
  }
  const marked = its && live && its.team_id !== day.team_id ? await teams.mark(after) : null;
  if (marked?.barriers) changes = { ...changes, pilot: { ...(changes.pilot || day.pilot || {}), ...marked } };
  const updated = await require('./oneRoute').taking(its ? after : day, comesOn, () => update(day, { ...changes, ...team }, [day.status], body.form_version == null ? {} : { asRead: true }), things);
  await stillKept(day, updated, [...Object.keys(changes), ...Object.keys(team)]);
  if (team.assigned_user_ids) await require('./people').teamChanged(updated, day.assigned_user_ids, updated.assigned_user_ids, userId).catch((err) => logger.warn('crewDay.team_unsaved', { crewDayId: day.id, error: err.message }));
  await store.addEvent({ day: updated, actorUserId: userId, actorRole: 'crew', kind: 'day_edited', data: { fields: [...asked, ...Object.keys(team)] }, visibleTo: 'crew' });
  if (changes.capacity > day.capacity || freed || (lengths.kept(updated) && changes.price_options)) await require('./bookings').offerSpots(day.id).catch(() => {});
  return updated;
}

/** POST /:id/open { not_taxed? }: a draft, a declined day put right, or the one Pantopus prepared, opened by the crew itself. `asSent`: from an offer that homes chose. */
async function openDay(dayId, userId, body = {}, { asSent = false, homes = null, ahead = null } = {}) {
  let day = await store.getDay(dayId);
  await requireCrew(day, userId, 'profile.edit');
  if (['open', 'pending_review'].includes(day.status)) return day;
  if (!['draft', 'declined', 'awaiting_crew'].includes(day.status)) throw new CrewDayError(409, 'DAY_NOT_DRAFT', "This Crew Day can't be opened now.");
  if (body.not_taxed === true && !taxSaid(day)) day = await update(day, { pilot: { ...day.pilot, not_taxed: true } });
  return open(day, userId, { asSent, homes, ahead, checked: body.calendar_checked });
}

/**
 * The trip goes without the homes whose lost hold its decision waited for, and they may still join it: from now on with the time that any home has on such a day, and never with less than it was told.
 * Written before anybody hears that the day goes ahead: a server that stops in between leaves a day that nobody was told about, and the next one begins here again.
 */
async function timeToJoin(day) {
  if (!day.confirmed_at || day.confirm_notified_at || !rules.byHeldCards(day)) return;
  const money = require('./money');
  const homes = ((await store.bookingsByDay([day.id])).get(String(day.id)) || []).filter((b) => b.status === 'booked' && !b.started_at && confirmsLate(b, day));
  for (const home of homes) {
    const by = money.fixBy(home, day);
    // Changed since: it gave its card, or has another time already.
    if (Date.parse(by) > Date.parse(home.hold_fix_by)) await money.patch(home.id, { hold_fix_by: by }, (q) => q.eq('hold_state', 'failed').eq('hold_failure', home.hold_failure).eq('hold_fix_by', home.hold_fix_by)); // eslint-disable-line no-await-in-loop -- one, as a rule
  }
}

/** Every reserved home hears that a conditional day goes ahead, once. */
async function announceConfirmed(day, { except = null } = {}) {
  await timeToJoin(day);
  const { data: mine } = await supabaseAdmin.from('CrewDay').update({ confirm_notified_at: new Date().toISOString() }).eq('id', day.id)
    .not('confirmed_at', 'is', null).is('confirm_notified_at', null).select('*').maybeSingle();
  if (!mine) return;
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => b.status === 'booked');
  await store.addEvent({ day: mine, actorRole: 'system', kind: 'day_confirmed', data: { by: mine.confirmed_by, homes: homes.filter(rules.sure).length }, visibleTo: 'both' });
  for (const home of homes) if (home.id !== except) await notices.dayConfirmed(mine, home).catch(() => {}); // eslint-disable-line no-await-in-loop
  await notices.dayConfirmedForCrew(mine, homes.filter(rules.sure).length).catch(() => {});
}

/** POST /:id/confirm { homes }: the crew goes ahead before the minimum, at the same prices. `homes`: how many its page said are sure; they are counted again as it confirms (./sure.js). */
async function confirmEarly(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await requireCrew(day, userId, 'profile.edit');
  if (day.confirmed_at) return day;
  const now = await require('./sure').confirm(day, body.homes ?? null);
  await announceConfirmed(now);
  return now;
}

/**
 * The one decision about a day whose minimum is counted in cards that hold, a day before its first visit. The database counts
 * and decides in one step (crew_day_decide_held). True when something was decided.
 */
async function decide(day) {
  // A home that completed the minimum a moment ago: the others' cards are asked before anything is decided.
  await require('./money').holdDay(day);
  // One that is giving another card has let its first hold go for a moment: neither counted nor missing, it is waited for, as long as the database waits for a card that is being asked.
  // After that it isn't counted, whatever our own record says of the hold that its bank was asked to end, and its place waits for the bank (rules.bankUntil).
  const rows = ((await store.bookingsByDay([day.id])).get(String(day.id)) || []).filter((b) => b.status === 'booked');
  const changing = rows.filter((b) => rules.betweenCards(b) || rules.changingCard(b));
  // One whose hold is lost is waited for in the same time: until its bank has answered (the clock asks it, askDate.finishMoves), and then until the home has confirmed its card again. Only a new hold counts.
  // Not where the trip couldn't reach its minimum with them either: then nobody waits for nothing.
  const lost = rules.waitsForLost(day) ? rows.filter((b) => rules.holdLost(b) || confirmsLate(b, day)) : [];
  const missing = rows.filter((b) => rules.cardRefused(b) && !b.hold_claimed_at && !changing.includes(b) && !lost.includes(b)).length;
  if ((changing.length || (lost.length && rows.length - missing >= day.min_homes)) && Date.now() < rules.decideEnd(day)) return false;
  for (const home of changing.filter(rules.changingCard)) if (!await require('./money').notCounted(home, day)) return false; // eslint-disable-line no-await-in-loop -- one, as a rule
  const { data: outcome, error } = await supabaseAdmin.rpc('crew_day_decide_held', { p_day_id: day.id, p_review_hours: rules.CHARGE_DELAY_HOURS });
  // One of its homes is being changed this very moment: nothing was decided, and the next run asks again.
  if (error?.code === '55P03') {
    logger.info('crewDay.decision_later', { crewDayId: day.id });
    return false;
  }
  if (error) throw store.unavailable('decide', error);
  if (outcome === 'confirmed') {
    await announceConfirmed(await store.getDay(day.id));
  } else if (outcome === 'short') {
    // For Pantopus's staff alone: it would have gone with them. The crew reads no reason.
    const held = rows.filter((b) => b.hold_state === 'placed' && !rules.notHeld(b)).length;
    if (lost.length && held < day.min_homes && held + lost.length >= day.min_homes) await store.addEvent({ day, actorRole: 'system', kind: 'short_by_lost_hold', data: { homes: lost.length, held }, visibleTo: 'operator' });
    await fellThrough(await store.getDay(day.id));
  }
  return ['confirmed', 'short'].includes(outcome);
}
/** Its bank said that its hold is gone while the decision waited, and it was asked to confirm its card until the end of that (money.confirmBy). */
const confirmsLate = (b, day) => b.hold_state === 'failed' && b.hold_failure === require('./again').LOST && Date.parse(b.hold_fix_by) > Date.parse(day.decide_by);
/**
 * Whether the place of such a home still waits for that decision, although its own time is over: both end at the same moment, and the decision can fail just then, or its server go away before the home has its
 * new time (timeToJoin). Then its place stays until the day is decided and its homes were told, at most until its visit would begin.
 */
const waitsForDecision = (b, day) => rules.byHeldCards(day) && !day.worth?.min_proceeds_cents && day.status === 'open' && !(day.confirmed_at && day.confirm_notified_at) && confirmsLate(b, day)
  && Date.now() < rules.localInstant(b.service_date, b.window_start, day.timezone).toMillis();

/** A conditional day whose deadline passed short of its minimum: it closes, everyone hears, and nobody pays. */
async function closeShort(day, now = new Date()) {
  const at = now.toISOString();
  const { data: closed, error } = await supabaseAdmin.from('CrewDay').update({ status: 'cancelled', cancelled_by: 'system', cancel_reason: 'minimum_not_met', cancelled_at: at, updated_at: at })
    .eq('id', day.id).eq('status', 'open').eq('commitment', 'conditional').is('confirmed_at', null).lte('decide_by', at).select('*').maybeSingle();
  if (error) throw store.unavailable('close_short', error);
  if (!closed) return false;
  return fellThrough(closed);
}
/** What follows a day that closed short of its minimum: its homes hear, and whatever is held is let go. */
async function fellThrough(closed) {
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
    const opened = await open(reviewed, operatorId, { reviewed: true, homes: await require('./offers').homesKept(day) });
    await notices.dayApproved(opened).catch(() => {});
    await require('./offers').approved(opened).catch((err) => logger.warn('crewDay.pool_later', { crewDayId: opened.id, error: err.message }));
    return opened;
  }
  await store.addEvent({ day: reviewed, actorUserId: operatorId, actorRole: 'operator', kind: 'day_declined', data: { note: reviewNote }, visibleTo: 'crew' });
  await notices.dayDeclined(reviewed).catch(() => {});
  return reviewed;
}

// ── What a crew saves for its next day ─────────────────────────

const TEMPLATE_FIELDS = ['price_options', 'add_ons', 'included', 'excluded', 'outside_only', 'prep_note', 'tax_rate_bp', 'capacity', 'radius_m', 'minutes_per_home'];

/** A template's rain date, { days_after, window_start, window_end }: so many days after the visit, and its own hours or none. A date is never kept. */
function parseTemplateRain(raw) {
  if (raw === null) return null;
  const typed = typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const after = integer(typed.days_after, { field: 'rain', label: 'The days until the rain date', min: 1, max: RAIN_WITHIN_DAYS });
  if (typed.window_start == null && typed.window_end == null) return { days_after: after };
  const start = parseTime(typed.window_start, 'rain', 'The rain date');
  const end = parseTime(typed.window_end, 'rain', 'The rain date');
  if (end <= start) throw invalid('The rain date has to end after it starts.', 'rain');
  return { days_after: after, window_start: start, window_end: end };
}
/** What a crew kept, checked again when it is read: nothing but this server ever wrote it, but the database promises no shape. One that doesn't hold is none. */
function keptRain(raw) {
  if (raw == null) return null;
  try { return parseTemplateRain(raw); } catch (_) { return null; }
}
const sayRain = (rain) => (rain ? { days_after: rain.days_after, window_start: rain.window_start || null, window_end: rain.window_end || null,
  text: `${rain.days_after === 1 ? 'The day after' : `${rain.days_after} days later`}, ${rain.window_start ? rules.formatWindow(rain.window_start, rain.window_end) : 'at the same hours'}` } : null);
const templateView = (row) => ({ rain: sayRain(keptRain(row.rain)), service: row.service, service_label: rules.SERVICES[row.service]?.label || row.service, updated_at: row.updated_at, ...Object.fromEntries(TEMPLATE_FIELDS.map((key) => [key, row[key]])) });

// Whether the database has the column yet. Once seen it stays; a missing one is looked for again after a minute. Until then a template has no rain date.
const NO_COLUMN = ['42703', 'PGRST204'];
const column = { there: false, at: 0 };
async function hasRain() {
  if (!column.there && Date.now() - column.at > 60 * 1000) {
    const { error } = await supabaseAdmin.from('CrewDayTemplate').select('rain').limit(1);
    if (error && !NO_COLUMN.includes(error.code)) return false;
    Object.assign(column, { there: !error, at: Date.now() });
  }
  return column.there;
}
/** How far a template's rain date may lie, for a form; null while there is none to keep. */
const rainDays = async () => (await hasRain().catch(() => false) ? RAIN_WITHIN_DAYS : null);

/** GET /business/:id/templates: what it saved, one for each service. Prices and terms only: never a street, a home or a customer. */
async function templatesOf(businessUserId, userId) {
  await editorOf(businessUserId, userId);
  const { data, error } = await supabaseAdmin.from('CrewDayTemplate').select('*').eq('business_user_id', businessUserId).order('service');
  if (error) throw store.unavailable('templates', error);
  return data.filter((row) => rules.SERVICES[row.service]).map(templateView);
}

/** PUT /business/:id/templates/:service: saved or replaced. Days and offers made from it before keep their own terms. */
async function saveTemplate(businessUserId, userId, service, body = {}) {
  await editorOf(businessUserId, userId);
  if (!rules.SERVICES[service]) throw invalid('Pick a service.', 'service');
  const number = (key, label, limits) => (body[key] == null ? null : integer(body[key], { field: key, label, ...limits }));
  // Refused before anything is saved, also where it couldn't be kept yet.
  const rain = body.rain === undefined ? undefined : parseTemplateRain(body.rain);
  const listed = parseOptions(body.price_options, [], service);
  const { options, minutes } = kindMinutes(listed, { raw: packages.rawMinutes(listed, body.price_options), sent: number('minutes_per_home', 'The minutes a home takes', MINUTES), before: { options: [], minutes: null } });
  taxAdded.mustStandAlone(options, body.add_ons);
  const row = {
    business_user_id: businessUserId, service, price_options: await compare.withUsualPrices(businessUserId, options), add_ons: parseAddOns(body.add_ons),
    included: parseLines(body.included, { field: 'included', max: 6, words: 'six things the crew does' }), excluded: parseLines(body.excluded, { field: 'excluded', max: 4, words: 'four things that are extra' }),
    outside_only: body.outside_only == null ? true : Boolean(body.outside_only), prep_note: text(body.prep_note, { field: 'prep_note', label: 'The note for households', max: 500 }),
    tax_rate_bp: number('tax_rate_bp', 'The sales tax', { min: 0, max: 1500 }) || 0, capacity: number('capacity', 'How many homes you can take', rules.CAPACITY), radius_m: number('radius_m', 'The reach in meters', rules.RADIUS_M),
    minutes_per_home: minutes, updated_by: userId, updated_at: new Date().toISOString(),
    // An app that doesn't know it sends nothing, and then what is kept stays. Only `null` takes it out. Before the column is there nothing can be kept, and
    // the rest is saved all the same.
    ...(rain !== undefined && await hasRain() ? { rain } : {}),
  };
  const { data, error } = await supabaseAdmin.from('CrewDayTemplate').upsert(row, { onConflict: 'business_user_id,service' }).select('*').single();
  if (error) throw store.unavailable('template_save', error);
  return templateView(data);
}

/** DELETE /business/:id/templates/:service */
async function removeTemplate(businessUserId, userId, service) {
  await editorOf(businessUserId, userId);
  const { error } = await supabaseAdmin.from('CrewDayTemplate').delete().eq('business_user_id', businessUserId).eq('service', String(service));
  if (error) throw store.unavailable('template_remove', error);
  return { removed: true };
}

// ── Filling a day that has room left ───────────────────────────

/**
 * GET /business/:id/jobs?date=: what the crew already has on a date, as hours, to work out the time left. Its own
 * calendar only: no customer's name or address is in the answer, and none of it is ever shown on an invitation.
 * `calendar_times`, only while calendars outside Pantopus are on: when somebody is busy in one, as { what, start, end, time_text, team_name?, other_team? }. A form shows them and keeps none:
 * whatever stands in `jobs` a form may save as the day's own other work, and there it would outlast the calendar. They are counted live instead (./places.js).
 * With `start`, `end` and `team` as the form has them, `daylight` and `team` say what else speaks for or against that date (./dateCheck.js).
 */
async function jobsOn(businessUserId, userId, date, { day: dayId = null, rain_for: rainFor = null, start, end, team, ...form } = {}) {
  if (!(await crewAccess(businessUserId, userId, 'profile.edit')).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !DateTime.fromISO(date).isValid) throw invalid('Pick the date.', 'date');
  if (rainFor && (!/^\d{4}-\d{2}-\d{2}$/.test(String(rainFor)) || !DateTime.fromISO(rainFor).isValid)) throw invalid('Pick the date.', 'rain_for');
  const day = dayId ? await store.getDay(String(dayId), { kind: 'offer' }).catch(() => null) : null;
  const own = day && String(day.business_user_id) === String(businessUserId) ? day : null;
  const { jobs, main_timezone: _main, ...rest } = await jobsFor(businessUserId, date, own?.timezone);
  const { its, names, asDay } = await ofForm(businessUserId, date, own, rest.timezone, { start, end, team, ...form });
  // Without its date: a busy time of exactly these hours is theirs too.
  const mine = its && new Set((await teams.only({ ...asDay, service_date: null }, jobs)).map((job) => job.id));
  const { daylight, team: people } = await require('./dateCheck').look({ businessUserId, date, day: own, zone: rest.timezone, asked: { start, end, team }, ofTeam: its && asDay });
  const shown = (job) => ({ ...toShow(job), ...(names ? { team_name: names.get(job.team_id) || null, other_team: mine ? !mine.has(job.id) : false } : {}) });
  const outside = jobs.filter((job) => job.calendar).map(shown).map(({ id: _id, calendar: _calendar, ...time }) => time);
  return { ...rest, jobs: jobs.filter((job) => !job.calendar).map(shown), ...(calendars.on() ? { calendar_times: outside } : {}), daylight, team: people, pilot_day: pilot.takesPart(businessUserId) ? await week().forDate(date, { day: own, rainFor, zone: rest.timezone }) : null };
}

/** A job without what only the server counts with. */
const toShow = ({ span: _span, team: _team, ids: _ids, before: _before, host: _host, team_id: _teamId, equipment: _equipment, ...job }) => job;
/** The day as its form stands, with the team it asks for: { its, names, asDay }. All null for a business without teams. */
async function ofForm(businessUserId, date, own, timezone, asked) {
  const names = await teams.names(businessUserId);
  if (!names?.size) return { its: null, names: null, asDay: null };
  const list = (value) => (value === undefined ? undefined : String(value).split(',').filter(Boolean));
  const its = await teams.pick(businessUserId, { team_id: asked.team_id || undefined, equipment_ids: list(asked.equipment_ids), assigned_user_ids: list(asked.team) }, own).catch((err) => { if (err.status !== 422) throw err; return null; });
  if (!its) return { its: null, names, asDay: null };
  const number = (value, before) => (value === undefined || !Number.isFinite(Number(value)) ? before : Number(value));
  return { its, names, asDay: { id: null, form: true, ...(own || {}), business_user_id: businessUserId, timezone, service: asked.service || own?.service, service_date: date,
    window_start: asked.start || own?.window_start, window_end: asked.end || own?.window_end, center_latitude: number(asked.latitude, own?.center_latitude), center_longitude: number(asked.longitude, own?.center_longitude), radius_m: number(asked.radius_m, own?.radius_m), ...its } };
}

/**
 * One stretch of the crew's time on `date` as the clock in `zone` says it: { start, end }, cut at that day's midnights, or null when nothing of it is on that date.
 * By the clock on the wall: in the hour that comes twice in autumn, a stretch that ends no later than it starts there is left out. No Crew Day runs between 1 and 2 at night.
 */
function onDate(startMs, endMs, date, zone) {
  const [from, to] = [startMs, endMs].map((ms) => DateTime.fromMillis(ms, { zone }));
  const midnight = DateTime.fromISO(date, { zone }).startOf('day');
  if (to <= midnight || from >= midnight.plus({ days: 1 })) return null;
  const local = (at, edge) => (at.toISODate() === date ? at.toFormat('HH:mm') : edge);
  const [start, end] = [local(from, '00:00'), local(to, '23:59')];
  return end > start ? { start, end } : null;
}

/** The clock of the business's main address. */
async function homeZone(businessUserId) {
  const { data: profile } = await supabaseAdmin.from('BusinessProfile').select('primary_location_id').eq('business_user_id', businessUserId).maybeSingle();
  const { data: place } = profile?.primary_location_id
    ? await supabaseAdmin.from('BusinessLocation').select('timezone').eq('id', profile.primary_location_id).maybeSingle() : { data: null };
  return place?.timezone && DateTime.now().setZone(place.timezone).isValid ? place.timezone : rules.DEFAULT_TIMEZONE;
}

/**
 * What the crew has on a date, as the clock of the street says it: `street` is that street's zone, and without one the business's main address stands for it. A Crew Day
 * or a visit somewhere else is there at the hours it really takes, by its own street's clock.
 *
 * `before` is on a job only where the two clocks differ: the hours it was counted with until this went by the street's clock, or null when it wasn't seen at all
 * (./places.js keeps the places of a day that opened then).
 *
 * `also`: visits on their way to a time, counted as if they stood there (./sameTime.js). `asKept`: calendars outside Pantopus also while they are switched off.
 */
async function jobsFor(businessUserId, date, street = null, also = [], { asKept = false } = {}) {
  const main = await homeZone(businessUserId);
  const zone = street && DateTime.now().setZone(street).isValid ? street : main;
  const from = DateTime.fromISO(date, { zone });
  const [start, end] = [from.toUTC().toISO(), from.plus({ days: 1 }).toUTC().toISO()];
  // A date elsewhere is never more than one away from this one.
  const near = [-1, 0, 1].map((n) => DateTime.fromISO(date).plus({ days: n }).toISODate());
  // Whose each job is, for a business with teams (./teams.js, only).
  const withTeams = teams.on();
  const more = withTeams ? ', team_id, equipment_ids' : '';
  // When somebody is busy in a calendar of their own, outside Pantopus: the hours alone.
  const outside = await calendars.jobs(businessUserId, from.minus({ days: 1 }).toMillis(), from.plus({ days: 2 }).toMillis(), { asKept });
  const whose = (row) => (withTeams ? { team_id: row.team_id, equipment: row.equipment_ids || [] } : {});
  // Each list to its end, and none of it if a part can't be read: a job that is left out is a place that isn't there.
  const every = (what, query) => require('./clock').everyRow(query, `jobs_${what}`);
  const [bookings, asked, days, stand] = await Promise.all([
    // A booking takes the time around it too, as the booking pages count it. One from before that was written down has only its own.
    every('bookings', () => supabaseAdmin.from('Booking').select(`id, start_at, end_at, guard_start, guard_end${withTeams ? ', host_user_id' : ''}`).eq('owner_type', 'business').eq('owner_id', businessUserId).in('status', ['pending', 'confirmed'])
      .or(teams.bookingOverlap(start, end))),
    every('requests', () => supabaseAdmin.from('Dispatch').select('id, scheduled_start_at, scheduled_end_at').eq('accepted_fulfiller_id', businessUserId).in('status', ['scheduled', 'changed', 'in_motion'])
      .lt('scheduled_start_at', end).gt('scheduled_end_at', start)),
    every('days', () => supabaseAdmin.from('CrewDay').select(`id, title, service_date, window_start, window_end, timezone, assigned_user_ids${more}`).eq('business_user_id', businessUserId).eq('kind', 'offer').in('status', ['open', 'in_progress'])
      .in('service_date', near)),
    // Visits that aren't within their Crew Day's own hours: moved here from another date, or to other hours of this one (./busy.js counts the same).
    every('visits', () => supabaseAdmin.from('CrewDayBooking').select(`id, service_date, window_start, window_end, day:crew_day_id!inner(id, title, service_date, window_start, window_end, timezone, assigned_user_ids, business_user_id${more})`).eq('day.business_user_id', businessUserId)
      .in('service_date', near).in('status', ['booked', 'on_the_way'])),
  ]);
  const busy = require('./busy');
  const spot = (b) => [b.id, b.service_date, rules.hhmm(b.window_start), rules.hhmm(b.window_end)].join(' ');
  const visits = [...stand, ...also.filter((b) => !stand.some((one) => spot(one) === spot(b)))];
  // Its own clock says the very hours it was opened with, also where they are cut nowhere.
  const placed = (row, theirs) => {
    if (theirs === zone) return row.service_date === date ? { start: rules.hhmm(row.window_start), end: rules.hhmm(row.window_end) } : null;
    const { startMs, endMs } = busy.spanOf(row.service_date, rules.hhmm(row.window_start), rules.hhmm(row.window_end), theirs);
    return onDate(startMs, endMs, date, zone);
  };
  const moment = (first, last) => [first, last].map((at) => (typeof at === 'number' ? at : Date.parse(at)));
  const earlier = (hours) => (zone === main ? {} : { before: hours });
  const asBefore = (row) => earlier(row.service_date === date ? { start: rules.hhmm(row.window_start), end: rules.hhmm(row.window_end) } : null);
  const timed = (id, what, first, last) => { const span = onDate(...moment(first, last), date, zone); return span && { id, what, ...span, ...earlier(onDate(...moment(first, last), date, main)) }; };
  // Homes of one day that share a time are one job, `ids` all of them.
  const moved = new Map();
  for (const visit of visits.filter((b) => !busy.inside(b, b.day)).sort((a, b) => a.window_start.localeCompare(b.window_start))) {
    const span = placed(visit, visit.day.timezone);
    const key = span && `${visit.day.id} ${span.start} ${span.end}`;
    if (key && moved.has(key)) { const job = moved.get(key); job.homes += 1; job.ids.push(visit.id); }
    else if (key) moved.set(key, { id: visit.id, what: visit.day.title, ...span, crew_day_id: visit.day.id, homes: 1, ids: [visit.id], team: visit.day.assigned_user_ids || [], ...whose(visit.day), ...asBefore(visit) });
  }
  const jobs = [
    ...bookings.map((b) => { const [first, last] = [b.guard_start || b.start_at, b.guard_end || b.end_at]; const around = Date.parse(first) < Date.parse(b.start_at) || Date.parse(last) > Date.parse(b.end_at);
      const job = timed(b.id, around ? 'Booking, with the time around it' : 'Booking', first, last);
      const host = teams.hostOf(b, businessUserId);
      return job && host ? { ...job, host } : job; }),
    ...asked.map((d) => timed(d.id, 'Accepted request', d.scheduled_start_at, d.scheduled_end_at)),
    ...days.map((d) => { const span = placed(d, d.timezone); return span && { id: d.id, what: d.title, ...span, team: d.assigned_user_ids || [], ...whose(d), ...asBefore(d) }; }),
    ...moved.values(),
    ...outside.map((o) => { const job = timed(o.id, o.what, o.startMs, o.endMs); return job && { ...job, calendar: true, span: { startMs: o.startMs, endMs: o.endMs }, team: o.team, team_id: o.team_id, equipment: [] }; }),
  ].filter((job) => job && job.end > job.start).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
  return { date, timezone: zone, main_timezone: main, jobs: jobs.map((job) => ({ ...job, time_text: rules.formatWindow(job.start, job.end) })) };
}

/** What the crew already has while a rain date would run, read now: [] when it is free. */
async function rainClashes(day, rain = day.pilot?.rain_date) {
  if (!rain) return [];
  return (await teams.only(day, (await jobsFor(day.business_user_id, rain.date, day.timezone)).jobs)).filter((job) => job.id !== day.id && job.crew_day_id !== day.id && job.start < rain.window_end && job.end > rain.window_start);
}

/** The crew's own services with one clear price, to show a saving against. */
async function usualPrices(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, name, price_cents, price_max_cents, price_unit, currency').eq('business_user_id', businessUserId)
    .eq('kind', 'service').eq('status', 'active').gt('price_cents', 0).is('price_max_cents', null).order('name').limit(100);
  if (error) throw store.unavailable('usual_prices', error);
  return (data || []).filter(compare.isFixed).map(({ id, name, price_cents }) => ({ id, name, price_cents }));
}

module.exports = {
  parseForm, taxSaid, mustSayTax, taxText, crewAccess, requireCrew, requireRoute, opensHomes, homesOpener, FORM_FIELDS, editableFields, formVersion, freeMinutes, create, edit, openDay, announceConfirmed, waitsForDecision, confirmEarly, closeShort, decide, review, jobsOn,
  usualPrices, update, rainClashes, jobsFor, toShow, homeZone, onDate, editorOf, withUsualPrices: compare.withUsualPrices, homesThatFit, stretchesOf, templatesOf, saveTemplate, removeTemplate, rainDays,
};
