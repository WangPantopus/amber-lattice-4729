'use strict';

/**
 * "Ways I Can Help" (Real-World Dispatch, Stage 2, Sub-Wave 2B; D2-INV-3): a person's own, private choice to be asked
 * for small free favors (Pool A) or for paid help (Pool B). One row a person in "HelperPreference".
 *
 *  - Everything is off until the person turns it on, and nobody else ever reads their row: there is no directory, no
 *    search, no mark on a profile. The router (people.js) reads it to decide whom to ask, and tells a requester only
 *    a count, never below a floor.
 *  - Only a verified resident who is an adult can opt in to anything. Paid help also needs a verified phone and
 *    payouts ready, and the switch `real_world_dispatch_paid_help` (off until the independent-helper terms are signed).
 *  - The categories are two fixed allow-lists (trades.js). Work a licence covers is on neither, so it can never be
 *    offered by a person: a category outside the lists is refused here, by the router and by the database.
 *  - The month's counts are the database's (`claim_first_accept_invite`): never written here.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');
const flag = require('./flag');
const trades = require('./trades');
const homes = require('./homes');
const { fail, unavailable, validation, isUuid, same } = require('./errors');
const { checkHomePermission, isVerifiedResident } = require('../../utils/homePermissions');
const { currentOccupancy, livesIn, resolveHomeRole } = require('../../utils/homeAccessPolicy');
const { staleAffectsTrust } = require('../../utils/verificationAge');

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LIMITS = {
  favors: { radius: [0.2, 15], cap: [0, 30], defaults: { radius_miles: 1.5, monthly_cap: 2 } },
  paid: { radius: [0.5, 25], cap: [0, 100], defaults: { radius_miles: 3, monthly_cap: 8 } },
};
const MIN_RATE_CENTS = 500;
const MAX_RATE_CENTS = 50_000;
const LINKS = { verify_phone: '/app/settings/account', set_up_payouts: '/app/wallet', verify_home: '/app/homes' };

const monthKey = (at = new Date()) => at.toISOString().slice(0, 7);
const options = (keys) => keys.map((key) => ({ key, label: trades.tradeOf(key)?.label || key }));
const shortTime = (value) => (value ? String(value).slice(0, 5) : null);

async function readRow(userId) {
  const { data, error } = await supabaseAdmin.from('HelperPreference').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/**
 * Whether a person counts as an adult in a dispatch: a date of birth that says so, or their own "I'm 18 or older";
 * never when the date of birth, or any home's record of them (a child or a teen), says younger.
 * @returns {Promise<boolean>}
 */
async function isAdult(userId) {
  return (await ageKnown(userId)) === 'adult';
}

/** 'adult', 'young', or 'unsaid' while nothing says either: they are asked once ("Are you 18 or older?"). */
async function ageKnown(userId) {
  const [status, young] = await Promise.all([
    require('../adultAttestation').adultStatus(userId).catch((err) => {
      logger.warn('dispatch.adult_check_failed', { error: err.message });
      throw unavailable();
    }),
    homes.listedAsMinor(userId),
  ]);
  const { data: user, error } = await supabaseAdmin.from('User').select('date_of_birth').eq('id', userId).maybeSingle();
  if (error) throw unavailable();
  if (status.ineligible || young) return 'young';
  return status.attestedAt || user?.date_of_birth ? 'adult' : 'unsaid';
}

/**
 * Whether a person may be a helper at all: an adult (a date of birth that says so, or their own "I'm 18 or older";
 * never when the date of birth or a home's record says younger) who is a verified resident somewhere.
 * @returns {Promise<{ adult: boolean, verifiedHome: boolean, needs: string[] }>}
 */
async function standing(userId) {
  const [grown, homeIds, account] = await Promise.all([
    isAdult(userId), homes.verifiedHomeIds(userId),
    supabaseAdmin.from('User').select('account_type').eq('id', userId).maybeSingle(),
  ]);
  if (account.error) throw unavailable();
  // A helper is a person's own account: a business, or any other kind of account, is never asked as a person (the
  // database refuses such an invite too).
  const adult = grown && account.data?.account_type === 'individual';
  return { adult, verifiedHome: homeIds.length > 0, needs: [...(homeIds.length ? [] : ['verified_home']), ...(adult ? [] : ['adult'])] };
}

/**
 * Server only. Bind a short urgent window to the named residence, never the
 * first home on the account. Omit expectedVersion only when starting a window.
 * A claim must also compare the stored version under lock. This check alone
 * grants neither eligibility to work nor permission to send a notice.
 */
async function urgentMembershipVersion(input) {
  const { userId, homeId, until } = input || {};
  if (typeof userId !== 'string' || !isUuid(userId) || typeof homeId !== 'string' || !isUuid(homeId)) return null;
  const checking = Object.hasOwn(input, 'expectedVersion');
  if (checking && (typeof input.expectedVersion !== 'string' || !isUuid(input.expectedVersion))) return null;
  if (typeof until !== 'string' || !/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(until)) return null;
  const end = DateTime.fromISO(until, { setZone: true }).toMillis();
  const remaining = end - Date.now();
  if (!Number.isFinite(end) || remaining <= 0 || remaining > 120 * 60_000) return null;

  const access = await checkHomePermission(homeId, userId, 'home.view');
  const row = access?.occupancy;
  if (!access?.hasAccess || !isVerifiedResident(access) || !livesIn(row)
    || !same(row.user_id, userId) || !same(row.home_id, homeId) || row.age_band !== 'adult'
    || resolveHomeRole(row) === 'restricted_member' || !isUuid(row.membership_version)) return null;
  // Both the grant and the window are exclusive of their end instant.
  if (end <= Date.now() || !currentOccupancy(row, end - 1) || staleAffectsTrust(row.verified_at, end - 1)) return null;
  // The urgent window also has to fit the explicit verification deadline.
  if (row.verification_expires_at != null && !(Date.parse(row.verification_expires_at) >= end)) return null;
  if (checking && !same(row.membership_version, input.expectedVersion)) return null;
  return row.membership_version;
}

/** What paid help still needs of this person: a verified phone, payouts ready. */
async function paidNeeds(userId) {
  const [phone, payouts] = await Promise.all([
    require('../accountPhone').hasVerifiedPhone(userId).catch(() => false),
    require('../businessMoney/shared').payoutAccountReady(userId).then(Boolean).catch(() => false),
  ]);
  return [...(phone ? [] : ['phone']), ...(payouts ? [] : ['payouts'])];
}

/** The month's count as it stands today: a count kept under another month's key is last month's. */
const countThisMonth = (key, count) => (key === monthKey() ? Number(count) || 0 : 0);

function view(row, { stand, paidOn, needs }) {
  const pref = row || {};
  const favorCount = countThisMonth(pref.favor_month_key, pref.favor_month_count);
  const favorCap = pref.favor_monthly_cap ?? LIMITS.favors.defaults.monthly_cap;
  const paidCount = countThisMonth(pref.paid_month_key, pref.paid_month_count);
  const paidCap = pref.paid_monthly_cap ?? LIMITS.paid.defaults.monthly_cap;
  const guidance = {};
  for (const [key, rate] of Object.entries(pref.rate_guidance || {})) {
    if (trades.PAID_HELP_CATEGORIES.includes(key) && rate && Number.isInteger(rate.cents)) {
      guidance[key] = { kind: rate.kind === 'hourly' ? 'hourly' : 'flat', cents: rate.cents, text: `${money(rate.cents)}${rate.kind === 'hourly' ? ' an hour' : ''}` };
    }
  }
  return {
    paused: Boolean(pref.paused),
    can_help: stand.adult && stand.verifiedHome,
    needs: stand.needs,
    favors: {
      enabled: Boolean(pref.favors_enabled),
      categories: (pref.favor_categories || []).filter((key) => trades.FAVOR_CATEGORIES.includes(key)),
      radius_miles: Number(pref.favor_radius_miles ?? LIMITS.favors.defaults.radius_miles),
      monthly_cap: favorCap,
      month_count: favorCount,
      cap_reached: favorCount >= favorCap,
    },
    // With the paid switch off for this person there is no paid section: nothing but `available: false`.
    paid: !paidOn ? { available: false } : {
      available: true,
      enabled: Boolean(pref.paid_help_enabled),
      categories: (pref.paid_categories || []).filter((key) => trades.PAID_HELP_CATEGORIES.includes(key)),
      radius_miles: Number(pref.paid_radius_miles ?? LIMITS.paid.defaults.radius_miles),
      monthly_cap: paidCap,
      month_count: paidCount,
      cap_reached: paidCount >= paidCap,
      rate_guidance: guidance,
      can_enable: needs.length === 0,
      needs,
    },
    quiet_hours: pref.quiet_hours_start_local && pref.quiet_hours_end_local
      ? { start_local: shortTime(pref.quiet_hours_start_local), end_local: shortTime(pref.quiet_hours_end_local) } : null,
    availability_windows: Array.isArray(pref.availability_windows) ? pref.availability_windows : [],
    category_options: { favors: options(trades.FAVOR_CATEGORIES), paid: paidOn ? options(trades.PAID_HELP_CATEGORIES) : [] },
    links: LINKS,
    updated_at: pref.updated_at ? new Date(pref.updated_at).toISOString() : null,
  };
}

/** GET /api/dispatch/helper-preferences: the person's own row, as off as the table's defaults when there is none. */
async function read(user) {
  const [row, stand, paidOn] = await Promise.all([readRow(user.id), standing(user.id), flag.paidHelpFor(user)]);
  return view(row, { stand, paidOn, needs: paidOn ? await paidNeeds(user.id) : [] });
}

// ── Checking what a person sends ─────────────────────────────

function categoriesOf(value, allowed, field) {
  if (!Array.isArray(value) || value.length > allowed.length) throw validation(field, 'Choose from the list.');
  const keys = [...new Set(value.map((key) => String(key)))];
  // Anything outside the list is refused, never dropped quietly: this is where a regulated trade would come in.
  if (keys.some((key) => !allowed.includes(key))) throw fail(422, 'CATEGORY_NOT_ALLOWED', "That kind of help can't be offered here.", { field });
  return keys;
}

function numberIn(value, [low, high], field, { whole = false } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < low || number > high || (whole && !Number.isInteger(number))) {
    throw validation(field, `Choose ${low} to ${high}.`);
  }
  return whole ? number : Math.round(number * 10) / 10;
}

function sectionOf(body, name, allowed) {
  if (body == null) return null;
  if (typeof body !== 'object' || Array.isArray(body)) throw validation(name, "That isn't right.");
  const limits = LIMITS[name];
  return {
    ...(body.enabled !== undefined ? { enabled: body.enabled === true } : {}),
    ...(body.categories !== undefined ? { categories: categoriesOf(body.categories, allowed, `${name}.categories`) } : {}),
    ...(body.radius_miles !== undefined ? { radius_miles: numberIn(body.radius_miles, limits.radius, `${name}.radius_miles`) } : {}),
    ...(body.monthly_cap !== undefined ? { monthly_cap: numberIn(body.monthly_cap, limits.cap, `${name}.monthly_cap`, { whole: true }) } : {}),
  };
}

function ratesOf(value) {
  if (value == null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw validation('paid.rate_guidance', "That isn't right.");
  const out = {};
  for (const [key, rate] of Object.entries(value)) {
    if (!trades.PAID_HELP_CATEGORIES.includes(key)) throw fail(422, 'CATEGORY_NOT_ALLOWED', "That kind of help can't be offered here.", { field: 'paid.rate_guidance' });
    if (rate == null) continue;
    const cents = Number(rate.cents);
    if (!['hourly', 'flat'].includes(rate.kind) || !Number.isInteger(cents) || cents < MIN_RATE_CENTS || cents > MAX_RATE_CENTS) {
      throw validation('paid.rate_guidance', `A rate can be ${money(MIN_RATE_CENTS)} to ${money(MAX_RATE_CENTS)}, by the hour or flat.`);
    }
    out[key] = { kind: rate.kind, cents };
  }
  return out;
}

function quietHoursOf(value) {
  if (value === undefined) return undefined;
  if (value === null) return { quiet_hours_start_local: null, quiet_hours_end_local: null };
  if (typeof value !== 'object' || !TIME.test(String(value.start_local || '')) || !TIME.test(String(value.end_local || '')) || value.start_local === value.end_local) {
    throw validation('quiet_hours', 'Choose when quiet hours start and end.');
  }
  return { quiet_hours_start_local: value.start_local, quiet_hours_end_local: value.end_local };
}

function windowsOf(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 14) throw validation('availability_windows', "That isn't right.");
  return value.map((window) => {
    const days = Array.isArray(window?.days) ? [...new Set(window.days.map(Number))].sort() : [];
    if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
      || !TIME.test(String(window.start_local || '')) || !TIME.test(String(window.end_local || '')) || window.start_local >= window.end_local) {
      throw validation('availability_windows', 'Choose days and a start before an end.');
    }
    return { days, start_local: window.start_local, end_local: window.end_local };
  });
}

/**
 * PUT /api/dispatch/helper-preferences: any subset of the person's choices. Nothing is saved when any part is refused.
 */
async function write(user, body) {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) throw validation('body', "That isn't right.");
  const [row, stand, paidOn] = await Promise.all([readRow(user.id), standing(user.id), flag.paidHelpFor(user)]);
  if (!stand.verifiedHome) throw fail(403, 'VERIFIED_HOME_REQUIRED', 'Verify your home first: help is only ever between verified homes.');
  if (!stand.adult) throw fail(403, 'ADULTS_ONLY', 'You need to be 18 or older to offer help here.');
  // The paid section does not exist while its switch is off: a key of it is refused, not ignored.
  if (body.paid !== undefined && !paidOn) throw fail(422, 'NOT_AVAILABLE', "Paid help isn't available yet.");

  const favors = sectionOf(body.favors, 'favors', trades.FAVOR_CATEGORIES);
  const paid = sectionOf(body.paid, 'paid', trades.PAID_HELP_CATEGORIES);
  const rates = body.paid ? ratesOf(body.paid.rate_guidance) : undefined;
  const next = {
    ...(body.paused !== undefined ? { paused: body.paused === true } : {}),
    ...(favors?.enabled !== undefined ? { favors_enabled: favors.enabled } : {}),
    ...(favors?.categories ? { favor_categories: favors.categories } : {}),
    ...(favors?.radius_miles !== undefined ? { favor_radius_miles: favors.radius_miles } : {}),
    ...(favors?.monthly_cap !== undefined ? { favor_monthly_cap: favors.monthly_cap } : {}),
    ...(paid?.enabled !== undefined ? { paid_help_enabled: paid.enabled } : {}),
    ...(paid?.categories ? { paid_categories: paid.categories } : {}),
    ...(paid?.radius_miles !== undefined ? { paid_radius_miles: paid.radius_miles } : {}),
    ...(paid?.monthly_cap !== undefined ? { paid_monthly_cap: paid.monthly_cap } : {}),
    ...(rates !== undefined ? { rate_guidance: rates } : {}),
    ...(quietHoursOf(body.quiet_hours) || {}),
    ...(windowsOf(body.availability_windows) !== undefined ? { availability_windows: windowsOf(body.availability_windows) } : {}),
  };
  const merged = { ...(row || {}), ...next };
  if (merged.favors_enabled && !(merged.favor_categories || []).length) throw validation('favors.categories', 'Choose at least one kind of favor.');
  if (merged.paid_help_enabled && !(merged.paid_categories || []).length) throw validation('paid.categories', 'Choose at least one kind of help.');
  // Turning paid help on, or keeping it on while changing anything of it (or coming back from a pause), needs the
  // phone and the payouts, checked now against what the row will say after this write (`merged`), not only what this
  // call sent. Pausing, favors and quiet hours are never held up by it.
  if (merged.paid_help_enabled === true && (body.paid !== undefined || next.paused === false)) {
    const needs = await paidNeeds(user.id);
    if (needs.includes('phone')) throw fail(409, 'PHONE_VERIFICATION_REQUIRED', 'Verify your phone number first.', { needs });
    if (needs.includes('payouts')) throw fail(409, 'PAYOUTS_NOT_READY', 'Set up payouts first, so you can be paid.', { needs });
  }
  const { error } = await supabaseAdmin.from('HelperPreference')
    .upsert({ user_id: user.id, ...next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) {
    logger.error('dispatch.helper_preferences_not_saved', { error: error.message, code: error.code });
    throw unavailable("We couldn't save that. Please try again.");
  }
  return read(user);
}

module.exports = { read, write, standing, urgentMembershipVersion, isAdult, ageKnown, paidNeeds, monthKey, countThisMonth, LIMITS, MIN_RATE_CENTS, MAX_RATE_CENTS };
