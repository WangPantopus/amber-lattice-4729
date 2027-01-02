'use strict';

/**
 * GET /:id/crew for somebody of the business who opens none of the day's homes: neither on its route nor allowed to edit it (./days.js, requireRoute).
 *
 * The homes stand by letter alone, as in the statement without homes (./statement.js, sumsOnly), and in the same order: when they joined, never the
 * route's. What is named here may be in the answer. A field that is added to the day stays out until it is named too. A field left out is missing, not
 * null: the phones read a missing one as empty. Three are never left out: without `can_edit` and `on_route` the phones show the page of somebody on the route,
 * and `homes_open: false` says that a home's id opens nothing. Everybody else's answer has no such field.
 */

const moved = require('./moved');
const rules = require('./rules');

const DAY = [
  'id', 'business_user_id', 'code', 'share_url', 'title', 'service', 'service_label', 'street_label', 'city', 'region', 'timezone', 'service_date', 'date_text', 'window_start', 'window_end', 'window_text',
  'status', 'state', 'capacity', 'committed', 'needs_reply', 'min_homes', 'commitment', 'confirmed', 'decide_by', 'decide_by_text', 'decided_by_cards', 'booking_closes_at', 'booking_closes_text', 'included', 'excluded',
  'outside_only', 'prep_note', 'reply_hours', 'tax_included', 'not_taxed', 'tax_rate_bp', 'tax_text', 'price_from', 'price_options', 'add_ons', 'rain_date', 'hold_text', 'crew', 'team', 'assigned_user_ids', 'public_standing',
  'discoverable', 'invitations_opened', 'paid_routes', 'pilot', 'can', 'rain', 'credits',
];
const MONEY = ['price_cents', 'pays_now_cents', 'fee'];
const only = (keys, from) => Object.fromEntries(keys.filter((key) => from[key] !== undefined).map((key) => [key, from[key]]));

/** `whole`: the day as its crew reads it. `homes` and `rows`: its homes and their rows, in the order they joined. */
function of(whole, { day, rows, homes, seesMoney }) {
  // The ones that `committed` counts.
  const counted = (b) => (rules.COMMITTED.includes(b.status) || rules.doneFree(b)) && !moved.gone(b, day);
  const theirs = homes.filter((_, i) => counted(rows[i]))
    .map((home) => ({ id: home.label.toLowerCase().replace(' ', '-'), label: home.label, state: { label: 'On this day', tone: 'neutral' }, actions: [], ...(seesMoney ? only(MONEY, home) : { price_cents: null }) }));
  return {
    ...only(DAY, whole), can_edit: false, on_route: false, homes_open: false, editable_fields: [],
    // Work that isn't charged yet, whether the household is still looking or wrote to Pantopus: that is the home's affair.
    // And of money that waits it says how much, never what for.
    money: whole.money && { ...whole.money, in_review_cents: whole.money.in_review_cents + whole.money.paused_cents, paused_cents: 0, waiting: whole.money.waiting && { ...whole.money.waiting, text: require('./statement').waitsOnly(whole.money.waiting) } },
    groups: theirs.length ? [{ key: 'ready', label: 'Homes', homes: theirs }] : [],
    routes: theirs.length || !whole.rain ? [{ date: day.service_date, date_text: whole.date_text, stops: theirs, off_route: [], done: rows.filter((b) => counted(b) && rules.workDone(b)).length, total: theirs.length }] : [],
    could_go: null, cancel_text: null, rain_check: null, address_note_text: null, running_late: null,
  };
}

module.exports = { of };
