'use strict';

/**
 * One pickup day counted for the shop that held it: what was picked up, and how many of those customers have picked up from it
 * again on a later day. Only the shop's own pickup orders, which it sees one by one in its queue: no name, no money, nothing about
 * another shop. Written here once, words and all; an app only draws it. Nothing is stored.
 *
 * Picked up is orderTender.wasPickedUp: the customer's code or the shop's own tap. What nobody knows is said as that: an order the
 * clock closed isn't picked up, and a customer without an account can't be known again.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const tender = require('./orderTender');
const { locationZone } = require('../scheduling/businessHours');
const { readAllRows } = require('../businessMoney/shared');
const { words, line } = require('../campaignMoney/resultsPage');

const { num, plural } = words;
// The zone the order's own page falls back to (orderViews.scheduleKeys).
const DEFAULT_ZONE = 'America/Los_Angeles';
// An order is placed at most this long before the day it is picked up: orders for later go 14 days ahead.
const AHEAD_DAYS = 15;
// The newest orders looked at for the day to open on.
const RECENT = 200;
const OPEN = ['placed', 'accepted', 'preparing', 'ready'];
const COLUMNS = 'id, customer_user_id, status, location_id, pickup_proof, handed_over_by_user_id, scheduled_for_at, ready_by_at, placed_at';

const unavailable = () => Object.assign(new Error("We couldn't read that just now. Please try again."), { statusCode: 503, code: 'UNAVAILABLE' });
const badDay = () => Object.assign(new Error('Choose a day.'), { statusCode: 400, code: 'VALIDATION', field: 'day' });

// Handed over at the car is a pickup too.
const ordersOf = (businessUserId, columns, options) => supabaseAdmin.from('BusinessOrder').select(columns, options)
  .eq('business_user_id', businessUserId).in('fulfillment_mode', ['pickup', 'curbside']).not('placed_at', 'is', null);

/** What became of an order: picked up, still to be, nobody said, not picked up, or called off. */
function fateOf(order) {
  if (tender.wasPickedUp(order)) return 'picked_up';
  if (OPEN.includes(order.status)) return 'open';
  // Closed by the clock, or completed without anybody's word: no word on whether they came.
  if (order.status === 'completed' || (order.status === 'no_show' && order.pickup_proof === 'unconfirmed')) return 'nobody_said';
  return order.status === 'no_show' ? 'no_show' : 'called_off';
}

/** The day an order is picked up on, "2026-12-27", on the clock of its own location: as the shop's printed sheet puts it. */
async function daysOf(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, timezone, location, is_primary')
    .eq('business_user_id', businessUserId).limit(100);
  if (error) throw unavailable();
  const zones = new Map((data || []).map((place) => [place.id, locationZone(place)]));
  const main = zones.get((data || []).find((place) => place.is_primary)?.id) || DEFAULT_ZONE;
  const dayOf = (order) => DateTime.fromISO(order.scheduled_for_at || order.ready_by_at || order.placed_at, { zone: zones.get(order.location_id) || main }).toISODate();
  return { dayOf, today: DateTime.now().setZone(main).toISODate() };
}

/** The day to open on: the latest, today or before, with something picked up; else with an order that wasn't called off; else today. */
async function latestDay(businessUserId, dayOf, today) {
  const { data, error } = await ordersOf(businessUserId, COLUMNS).order('placed_at', { ascending: false }).limit(RECENT);
  if (error) throw unavailable();
  const latest = (keep) => (data || []).filter((order) => keep(fateOf(order))).map(dayOf).filter((day) => day <= today).sort().pop();
  return latest((fate) => fate === 'picked_up') || latest((fate) => fate !== 'called_off') || today;
}

/** Of these customers, who picked up an order on a day after `day`. */
async function cameBack(businessUserId, customers, day, since, dayOf) {
  const back = new Set();
  // A hundred people at a time, a longer list overruns the request; and every row each time, however many there are.
  for (let i = 0; i < customers.length; i += 100) {
    // eslint-disable-next-line no-await-in-loop -- one list after another, for the database's sake
    const later = await readAllRows((from, to) => ordersOf(businessUserId, COLUMNS, { count: 'exact' })
      .in('customer_user_id', customers.slice(i, i + 100)).eq('status', 'completed').gte('placed_at', since).order('id').range(from, to));
    for (const order of later) if (tender.wasPickedUp(order) && dayOf(order) > day) back.add(order.customer_user_id);
  }
  return back.size;
}

/**
 * GET …/pickup-day: { version, day, today, title, rows, note }. `rows` are drawn like a mail campaign's results, and are empty for
 * a day without orders. `asked` is the day, "2026-12-27", or nothing for the latest one with orders.
 */
async function read(businessUserId, asked = null) {
  if (asked !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(asked) && DateTime.fromISO(asked).isValid)) throw badDay();
  const { dayOf, today } = await daysOf(businessUserId);
  const day = asked || await latestDay(businessUserId, dayOf, today);
  const start = DateTime.fromISO(day, { zone: 'utc' });
  // A day is at most 14 hours off UTC's, so two days past its start covers it everywhere.
  const since = start.minus({ days: AHEAD_DAYS }).toISO();
  const placed = await readAllRows((from, to) => ordersOf(businessUserId, COLUMNS, { count: 'exact' })
    .gte('placed_at', since).lt('placed_at', start.plus({ days: 2 }).toISO()).order('id').range(from, to));
  const orders = placed.filter((order) => dayOf(order) === day);

  const count = { picked_up: 0, open: 0, nobody_said: 0, no_show: 0, called_off: 0 };
  for (const order of orders) count[fateOf(order)] += 1;
  const picked = orders.filter((order) => fateOf(order) === 'picked_up');
  const known = new Set(picked.map((order) => order.customer_user_id).filter(Boolean));
  const unknown = picked.filter((order) => !order.customer_user_id).length;
  const back = await cameBack(businessUserId, [...known], day, since, dayOf);

  const orderCount = (n) => plural(n, 'order');
  const some = (label, n, sub = null) => (n > 0 ? [line(label, orderCount(n), { sub })] : []);
  const rows = orders.length === 0 ? [] : [
    line('Picked up', orderCount(count.picked_up), { strong: true }),
    ...(known.size ? [line('Came back since', `${num(back)} of ${plural(known.size, 'customer')}`, { strong: true, sub: 'Picked up from you again on a later day' })] : []),
    ...some('Can’t tell if they came back', unknown, 'No account with the order, or it is gone'),
    ...some('Still to be picked up', count.open),
    ...some('Closed after a day', count.nobody_said, 'Nobody marked it as picked up'),
    ...some('Not picked up', count.no_show),
    ...some('Cancelled or turned down', count.called_off),
  ];
  let note = 'No pickup orders for that day.';
  if (rows.length) {
    note = `Only orders made on Pantopus are here.${known.size > back && day >= DateTime.fromISO(today).minus({ days: 28 }).toISODate() ? ' More people may still come back.' : ''}`;
  }
  return { version: 1, day, today, title: DateTime.fromISO(day, { locale: 'en-US' }).toFormat(`cccc, LLLL d${day.slice(0, 4) === today.slice(0, 4) ? '' : ', yyyy'}`), rows, note };
}

module.exports = { read };
