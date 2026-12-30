'use strict';

/**
 * Who brought a home to its crew (docs/product/crew-day/README.md): written down once, with the first invoice of its visit, and
 * never changed. For staff. It is a record and never a rate: what a home's money is priced at is decided where it always was
 * (./money.js, basisFor), and the crew reads that and nothing of this.
 *
 * The first that is true:
 *  - `known`: the payer paid this crew before, or somebody at this address paid it for a Crew Day. `why` says which, since a house
 *    can have a new owner. Another kind of work doesn't make a home new; the kind stands beside it.
 *  - `at_truck`: it joined at the truck.
 *  - `introduced`: Pantopus has a trace of its own: this home or person asked for the work or counted itself in before it came. Or its
 *    app says that it came from a place inside Pantopus.
 *  - `own_link`: it came by the link the crew shares. A link proves nothing by itself: who has it can take the mark off or add it.
 *  - none of them: `unsure`. Never guessed.
 *
 * `would_be` stands beside it: the terms this home would have if they went by the record, for staff to compare. Only a trace of
 * Pantopus's own shows a first introduction. A link, the truck, an app's word, somebody at the address who paid before, and what
 * can't be told are the crew's own. Nobody is charged by it, and neither a crew nor a home is told that somebody else at an address
 * was a customer.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const cards = require('./cards');
const rules = require('./rules');
const store = require('./store');

const CAME = 'came_by';
const BROUGHT = 'brought_by';
const VIAS = ['crew', 'neighbor', 'nearby', 'request', 'invite', 'search'];
/** The crew's own doing: its link, and an invitation it sent to somebody who had been its customer. */
const CREWS_OWN = ['crew', 'invite'];

/** What shows by itself, on the server, that Pantopus brought a home. A wish for this crew by name shows that it knew the crew. */
const PROOF = ['request', 'counted_in'];

const viaOf = (body) => (VIAS.includes(body?.via) ? body.via : null);
/** The link with its mark. */
const marked = (url, via) => `${url}${url.includes('?') ? '&' : '?'}via=${via}`;

function idOf(...parts) {
  const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** Written once for each visit, whoever comes first. */
async function keep(kind, day, booking, data) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: idOf(kind, booking.id), crew_day_id: day.id, booking_id: booking.id, actor_role: 'system', kind, visible_to: 'operator', data }], { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable(kind, error);
}

/** Where its app says it came from, at its first step. Nobody waits for it. */
function came(day, booking, body) {
  const via = viaOf(body);
  if (via) keep(CAME, day, booking, { via }).catch((err) => logger.warn('crewDay.came_by_unsaved', { bookingId: booking.id, error: err.message }));
}

const answered = async (query, where) => {
  const { data, error } = await query;
  if (error) throw store.unavailable(where, error);
  return data || [];
};

/** Somebody at this address paid this crew for an earlier Crew Day, and not all of it went back. */
async function addressPaid(day, booking) {
  if (!booking.address_key) return false;
  const rows = await answered(supabaseAdmin.from('CrewDayBooking').select('id, price_cents, refunded_cents, day:crew_day_id!inner(business_user_id)').eq('day.business_user_id', day.business_user_id)
    .eq('address_key', booking.address_key).neq('id', booking.id).not('paid_at', 'is', null).limit(100), 'brought_address');
  return rows.some((b) => b.refunded_cents < b.price_cents);
}

/** What Pantopus itself knows of this home's wish for the work before it came to the day: 'request', 'request_named', 'counted_in' or null. */
async function traceOf(day, booking) {
  const before = booking.created_at;
  const requests = () => supabaseAdmin.from('CrewDay').select('id, business_user_id, center_latitude, center_longitude, request_home_id').eq('kind', 'request').eq('service', day.service).lte('created_at', before);
  const joined = () => supabaseAdmin.from('CrewDayInterest').select('id, latitude, longitude, request:request_id!inner(service)').eq('request.service', day.service).lte('created_at', before);
  const [byPerson, byHome, inByPerson, inByHome] = await Promise.all([
    booking.household_user_id ? answered(requests().eq('created_by', booking.household_user_id).limit(50), 'brought_requests') : [],
    booking.home_id ? answered(requests().eq('request_home_id', booking.home_id).limit(50), 'brought_requests') : [],
    booking.household_user_id ? answered(joined().eq('user_id', booking.household_user_id).limit(50), 'brought_interest') : [],
    booking.address_key ? answered(joined().eq('address_key', booking.address_key).limit(50), 'brought_interest') : [],
  ]);
  // A person's wish for another home of theirs, across town, says nothing about this one.
  const asked = [...byHome, ...byPerson.filter((r) => rules.inArea(day, { latitude: r.center_latitude, longitude: r.center_longitude }))]
    .filter((r) => !r.business_user_id || String(r.business_user_id) === String(day.business_user_id));
  if (asked.some((r) => !r.business_user_id)) return 'request';
  if (inByHome.length || inByPerson.some((row) => rules.inArea(day, row))) return 'counted_in';
  return asked.length ? 'request_named' : null;
}

async function find(day, booking, via) {
  const viewer = cards.paysAsGuest(booking) ? { id: null, guest: { email: await require('./links').firstAddress(booking) } } : { id: booking.household_user_id };
  if (await require('../businessMoney/crewDayLinks').paidBefore({ business_user_id: day.business_user_id, crew_day_link_id: 'none' }, viewer)) return { who: 'known', why: 'payer' };
  if (await addressPaid(day, booking)) return { who: 'known', why: 'address' };
  if (booking.proposal?.walk_up) return { who: 'at_truck', why: 'walk_up' };
  const trace = await traceOf(day, booking);
  if (trace) return { who: 'introduced', why: trace };
  if (CREWS_OWN.includes(via)) return { who: 'own_link', why: `via_${via}` };
  return via ? { who: 'introduced', why: `via_${via}` } : { who: null, unsure: true, why: 'no_trace' };
}

/** With a visit's invoice. The first one's stands; a later one, for an extra or a hold made again, finds it there. Never throws. */
async function record(day, booking, basis) {
  try {
    const found = async (via) => { const one = await find(day, booking, via); return { ...one, would_be: one.who === 'introduced' && PROOF.includes(one.why) ? 'pantopus' : 'own' }; };
    const [said] = await answered(supabaseAdmin.from('CrewDayEvent').select('data').eq('id', idOf(CAME, booking.id)).limit(1), CAME);
    const via = said?.data?.via || null;
    await keep(BROUGHT, day, booking, { ...await found(via), via, service: day.service, basis });
  } catch (err) {
    logger.warn('crewDay.brought_by_unsaved', { bookingId: booking.id, error: err.message });
  }
}

const TEXT = { payer: 'Paid this crew before', address: 'Somebody at this address paid this crew before. It may have changed hands.', walk_up: 'Joined at the truck', request: 'Asked for this work on Pantopus', counted_in: 'Counted itself in on Pantopus',
  request_named: 'Asked for this crew by name on Pantopus', via_crew: 'Came by the crew\'s own link, as the link says', via_invite: 'Came by the crew\'s invitation, as the link says', via_neighbor: 'Came by a neighbor\'s link, as the link says',
  via_nearby: 'Found it under nearby days, as the app says', via_request: 'Came from its request, as the app says', via_search: 'Found it by search, as the app says', no_trace: 'Can\'t be told' };
/** For staff: Map of booking id → { who, unsure, why, via, service, basis, would_be, text }. */
async function of(rows) {
  const { data, error } = await store.inParts(rows.map((b) => b.id), 100, (some) => supabaseAdmin.from('CrewDayEvent').select('booking_id, data').in('booking_id', some).eq('kind', BROUGHT));
  if (error) throw store.unavailable(BROUGHT, error);
  return new Map((data || []).map(({ booking_id: id, data: d }) => [String(id), { who: d.who || null, unsure: d.unsure === true, why: d.why, via: d.via || null, service: d.service, basis: d.basis || null, would_be: d.would_be || null, text: TEXT[d.why] || TEXT.no_trace }]));
}

module.exports = { marked, came, record, of };
