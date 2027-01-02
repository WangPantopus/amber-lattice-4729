'use strict';

/**
 * Crew Day reads and writes that every part shares: days, their bookings, the event timeline, and the facts about a
 * crew's business (published, payouts, documents, rating, fee).
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { notEndedYet } = require('../../utils/homeAccessPolicy');
const { CrewDayError } = require('./rules');

function unavailable(where, error) {
  logger.error(`crewDay.${where}.read_failed`, { error: error?.message });
  return new CrewDayError(503, 'UNAVAILABLE', 'Crew Days are taking a moment to load. Please try again.');
}

async function getDay(id, { kind = null } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null;
  let query = supabaseAdmin.from('CrewDay').select('*').eq('id', id);
  if (kind) query = query.eq('kind', kind);
  const { data, error } = await query.maybeSingle();
  if (error) throw unavailable('day', error);
  return data || null;
}

async function getDayByCode(code) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('share_code', code).eq('kind', 'offer')
    .maybeSingle();
  if (error) throw unavailable('day_by_code', error);
  return data || null;
}

// The database answers with at most so many rows and doesn't say when it left some out (max_rows in supabase/config.toml).
const MOST_ROWS = 1000;
/** All rows of these ids. An answer that came back full may be cut off: it is read again in halves, and for one id alone it counts as unread. */
async function wholePart(ids, read) {
  const answer = await read(ids);
  if (answer.error || (answer.data || []).length < MOST_ROWS) return answer;
  if (ids.length < 2) return { data: null, error: { message: 'More rows than one answer holds' } };
  const half = Math.ceil(ids.length / 2);
  const [first, second] = await Promise.all([wholePart(ids.slice(0, half), read), wholePart(ids.slice(half), read)]);
  return { data: [...(first.data || []), ...(second.data || [])], error: first.error || second.error || null };
}
/** A long list of ids is asked for in parts: they travel in the address of the request, which has a limit. */
async function inParts(ids, size, read) {
  const parts = [];
  for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
  const answers = await Promise.all(parts.map((part) => wholePart(part, read)));
  const failed = answers.find((one) => one.error);
  return { data: answers.flatMap((one) => one.data || []), error: failed ? failed.error : null };
}

/** The given days, by id. */
async function daysById(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const { data, error } = await inParts(unique, 100, (some) => supabaseAdmin.from('CrewDay').select('*').in('id', some));
  if (error) throw unavailable('days', error);
  return new Map((data || []).map((d) => [String(d.id), d]));
}

/** Every home of the given days that proved who it is, oldest first, grouped by day id. */
async function bookingsByDay(dayIds) {
  const map = new Map(dayIds.map((id) => [String(id), []]));
  if (dayIds.length === 0) return map;
  const { data, error } = await inParts(dayIds, 50, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('crew_day_id', some).neq('status', 'unverified')
    .order('created_at', { ascending: true }).order('id'));
  if (error) throw unavailable('bookings', error);
  // Before anybody counts them: whether a home that moved to another date still has its place here.
  await require('./moved').ready();
  for (const row of data || []) map.get(String(row.crew_day_id))?.push(row);
  return map;
}

/** The number an app gives one press (`client_request_id`): the same when it's sent again after a lost answer. Null where an app sends none. */
function pressOf(body) {
  const press = typeof body?.client_request_id === 'string' ? body.client_request_id.trim() : '';
  return press.length >= 8 && press.length <= 100 ? press : null;
}
/** The id of what one press writes, from what it is about: the same press never writes it twice. */
function idOfPress(...parts) {
  const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** False only where `id` is given and stands already: the same press wrote it before. */
async function addEvent({ id = null, day, booking = null, actorUserId = null, actorRole, kind, data = {}, visibleTo, must = false }) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({
    ...(id ? { id } : {}),
    crew_day_id: day.id,
    booking_id: booking ? booking.id : null,
    actor_user_id: actorUserId,
    actor_role: actorRole,
    kind,
    data,
    visible_to: visibleTo,
  });
  if (id && error?.code === '23505') return false;
  // The timeline is a record of what happened; a failed write is logged, never a reason to undo the action.
  // `must`: the line is the thing itself, as a message is. Then nobody reads that it was sent.
  if (error) logger.error('crewDay.event.write_failed', { crewDayId: day.id, kind, error: error.message });
  if (error && must) throw Object.assign(unavailable('event_needed', error), { message: 'This couldn\'t be sent just now. Please try again.' });
  return true;
}

/** Events of a day for one audience: 'crew', 'household' (of one booking), or 'operator' (everything). */
async function eventsFor(dayId, audience, { bookingId = null, limit = 200 } = {}) {
  // The newest ones, answered oldest first.
  let query = supabaseAdmin.from('CrewDayEvent').select('id, booking_id, actor_role, kind, data, visible_to, created_at')
    .order('created_at', { ascending: false }).limit(limit);
  // A visit keeps its whole history, also from a day it moved away from.
  query = bookingId ? query.eq('booking_id', bookingId) : query.eq('crew_day_id', dayId);
  if (audience === 'crew') query = query.in('visible_to', ['crew', 'both']);
  if (audience === 'household') query = query.in('visible_to', ['household', 'both']);
  // Who read what, and who else wanted a home, is for ./people.js alone, not for staff's pages in general. What became of a payment tap is for its payer (./tries.js).
  if (!['crew', 'household'].includes(audience)) query = query.not('kind', 'in', '(address_read,second_try,people_viewed,identity_revealed,card_try)');
  // What a week's prices came to is about no day at all (./prices.js): it only has to stand somewhere.
  query = query.neq('kind', 'usual_price');
  if (bookingId) query = query.eq('booking_id', bookingId);
  const { data, error } = await query;
  if (error) throw unavailable('events', error);
  return (data || []).reverse();
}

/**
 * Whom a worker on the route calls when something goes wrong: the phone number on the business's own page, as { text, number }.
 * There is no number kept for a crew alone. One the owner took off the page is empty here too. Null without one, and when it
 * can't be read: the route never waits for it.
 */
async function managerPhone(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessProfile').select('public_phone').eq('business_user_id', businessUserId).maybeSingle();
  if (error) logger.warn('crewDay.manager_phone_unread', { error: error.message });
  const number = require('../fastCheck/phoneProvider').normalizeUsNumber(data?.public_phone);
  return number ? { text: require('../businessClaim/proofs').displayPhone(number), number } : null;
}

/**
 * What a household, the crew and the operator see about a crew's business: name and page, the "Insured and
 * registered" mark (documents verified by Pantopus), reviews, and the operator's facts (published, payouts on).
 */
async function crewFacts(businessUserIds) {
  const ids = [...new Set(businessUserIds.filter(Boolean).map(String))];
  const facts = new Map();
  if (ids.length === 0) return facts;
  const [users, profiles, accounts] = await Promise.all([
    inParts(ids, 100, (some) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url, average_rating, review_count').in('id', some)),
    inParts(ids, 100, (some) => supabaseAdmin.from('BusinessProfile')
      .select('business_user_id, is_published, verification_status, founding_badge, founding_benefit_expires_at')
      .in('business_user_id', some)),
    inParts(ids, 100, (some) => supabaseAdmin.from('StripeAccount').select('user_id, payouts_enabled, charges_enabled').in('user_id', some)),
  ]);
  for (const result of [users, profiles, accounts]) if (result.error) throw unavailable('crew_facts', result.error);
  const profileOf = new Map((profiles.data || []).map((p) => [String(p.business_user_id), p]));
  const accountOf = new Map((accounts.data || []).map((a) => [String(a.user_id), a]));
  for (const u of users.data || []) {
    const profile = profileOf.get(String(u.id)) || {};
    const account = accountOf.get(String(u.id)) || {};
    const count = Number(u.review_count) || 0;
    facts.set(String(u.id), {
      business_user_id: u.id,
      name: u.name,
      username: u.username,
      avatar_url: u.profile_picture_url || null,
      verified: ['document_verified', 'government_verified'].includes(profile.verification_status),
      rating: count > 0 && u.average_rating != null
        ? { average: Math.round(Number(u.average_rating) * 10) / 10, count } : null,
      published: Boolean(profile.is_published),
      payouts_enabled: Boolean(account.payouts_enabled),
      founding: Boolean(profile.founding_badge)
        && (!profile.founding_benefit_expires_at || new Date(profile.founding_benefit_expires_at) > new Date()),
    });
  }
  return facts;
}

/** Public crew row: no operator facts. */
function publicCrew(facts) {
  if (!facts) return null;
  const { business_user_id: businessUserId, name, username, avatar_url: avatarUrl, verified, rating } = facts;
  return { business_user_id: businessUserId, name, username, avatar_url: avatarUrl, verified, rating };
}

const OFFER_NEEDS = { publish_page: 'publish your page', set_up_payouts: 'set up payouts', verify_documents: 'have your documents checked by Pantopus' };
/** What a crew still has to do before it can send an offer, in one sentence. Null when nothing is missing. */
function offerText(missing) {
  const list = missing.map((key) => OFFER_NEEDS[key]);
  return list.length ? `Before you can send an offer, ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]}.` : null;
}

/**
 * Can this business run a Crew Day: a published page and payouts switched on. One whose documents Pantopus has checked
 * opens its days itself; any other day waits for Pantopus to look at it first. A business whose payouts look off is asked Stripe once more, since the account can
 * finish onboarding before its webhook arrives.
 */
async function readiness(businessUserId) {
  let facts = (await crewFacts([businessUserId])).get(String(businessUserId));
  if (facts && !facts.payouts_enabled) {
    try {
      const { data: account } = await supabaseAdmin.from('StripeAccount').select('stripe_account_id')
        .eq('user_id', businessUserId).maybeSingle();
      if (account?.stripe_account_id) {
        const stripeService = require('../../stripe/stripeService');
        const synced = await stripeService.getConnectAccount(businessUserId);
        if (synced?.account?.payouts_enabled) facts = { ...facts, payouts_enabled: true };
      }
    } catch (err) {
      logger.warn('crewDay.readiness.stripe_sync_failed', { businessUserId, error: err.message });
    }
  }
  const missing = [];
  if (!facts?.published) missing.push('publish_page');
  if (!facts?.payouts_enabled) missing.push('set_up_payouts');
  // A day of its own can wait for Pantopus to look at it; an offer to homes that asked can't.
  const offerMissing = [...missing, ...(facts?.verified ? [] : ['verify_documents'])];
  return {
    published: Boolean(facts?.published),
    payouts_enabled: Boolean(facts?.payouts_enabled),
    documents_verified: Boolean(facts?.verified),
    missing,
    ready: missing.length === 0,
    can_offer: offerMissing.length === 0,
    offer_missing: offerMissing,
    offer_text: offerText(offerMissing),
    facts,
  };
}

/**
 * The person's homes in Pantopus with their points: households they belong to in a trusted state (never a pending
 * claim) and homes they own (the same rule as Plans' viewer).
 *
 * `pricing`: also one they are still proving, which their own list of homes shows them already. Only its place is used,
 * as a typed address is, and `trusted: false` keeps the home itself off the booking.
 */
async function myHomes(userId, { pricing = false, strictPoint = false } = {}) {
  const homeColumns = 'id, address, address2, city, state, zipcode, location, map_center_lat, map_center_lng';
  const [occupancies, owned] = await Promise.all([
    supabaseAdmin.from('HomeOccupancy').select(`verification_status, verification_source, home:home_id (${homeColumns})`)
      .eq('user_id', userId).eq('is_active', true).or(notEndedYet()),
    supabaseAdmin.from('Home').select(homeColumns).eq('owner_id', userId),
  ]);
  if (occupancies.error) throw unavailable('homes', occupancies.error);
  if (owned.error) throw unavailable('homes', owned.error);
  const parsePostGISPoint = require('../../utils/parsePostGISPoint');
  const homes = new Map();
  const add = (home, trusted = true) => {
    if (!home || homes.has(String(home.id))) return;
    const point = parsePostGISPoint(home.location);
    // Missing map coordinates are not a point at zero for a live match.
    const latitude = Number(point?.latitude ?? home.map_center_lat ?? (strictPoint ? NaN : null));
    const longitude = Number(point?.longitude ?? home.map_center_lng ?? (strictPoint ? NaN : null));
    homes.set(String(home.id), {
      id: home.id, trusted, line: home.address2 ? `${home.address}, ${home.address2}` : home.address, city: home.city,
      state: home.state, zip: home.zipcode,
      point: Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null,
    });
  };
  for (const row of occupancies.data || []) {
    if (['verified', 'provisional', 'provisional_bootstrap'].includes(row.verification_status)
      && row.verification_source !== 'probation') add(row.home);
  }
  for (const home of owned.data || []) add(home);
  if (pricing) for (const row of occupancies.data || []) add(row.home, false);
  return [...homes.values()];
}

/** The household's saved card, if this Stripe payment method is theirs (the add-card flow stores it locally). */
async function savedCard(userId, paymentMethodId) {
  if (!paymentMethodId) return null;
  const { data, error } = await supabaseAdmin.from('PaymentMethod')
    .select('stripe_payment_method_id, card_brand, card_last4, payment_method_type')
    .eq('user_id', userId).eq('stripe_payment_method_id', paymentMethodId).maybeSingle();
  if (error) throw unavailable('payment_method', error);
  return data || null;
}

module.exports = { pressOf, idOfPress,
  myHomes,
  savedCard,
  unavailable,
  getDay,
  getDayByCode,
  bookingsByDay,
  addEvent,
  eventsFor,
  crewFacts,
  publicCrew,
  readiness,
  daysById,
  inParts,
  managerPhone,
};
