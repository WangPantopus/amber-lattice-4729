'use strict';

/**
 * Prices before tax: the crew says what its work costs, and the sales tax of each home's own address comes on top (docs/product/crew-day/README.md, V3.3). Prices with tax inside,
 * from before this, stay what they are for good: this file says nothing about them.
 *
 *  - An option of this kind carries `price_convention: 'tax_added'` and `pretax_cents`. Its `price_cents` is an estimate, with tax at the rate the day's street has: whatever adds up
 *    or compares totals goes on reading that one. Without an estimate it is null, and the day stays a draft.
 *  - All prices of a day are of one kind. There is no private price, no add-on and no package beside these yet.
 *  - Nobody reserves an estimate. A home's own total comes from the lookup for its address (./workTax.js), and its yes names exactly that price (`package_revision`).
 *  - The crew's form offers them behind a switch of their own. A day that has them already keeps them when the switch goes off.
 *  - An app from before this can't show them rightly. It is told to update, before any card and before it would save such a day with other prices.
 */

const logger = require('../../utils/logger');
const rules = require('./rules');

const { CrewDayError } = rules;
const KIND = 'tax_added';
const isAdded = (option) => option?.price_convention === KIND;
const has = (list) => (list || []).some(isAdded);
const on = () => require('./switches').on('tax_added');
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const tooOld = (message) => new CrewDayError(409, 'UPDATE_APP', message);

/** The tax on a price before tax, rounded to the nearest cent, half a cent up, as the money side does. */
const taxOn = (pretaxCents, rateBp) => Math.floor((pretaxCents * rateBp + 5000) / 10000);
const totalOf = (pretaxCents, rateBp) => pretaxCents + taxOn(pretaxCents, rateBp);

/** Whether a form asks for prices of this kind, or says outright that it has the other one. */
const asks = (list) => Array.isArray(list) && list.some((raw) => isAdded(raw) || raw?.pretax_cents !== undefined);
const saysInside = (list) => Array.isArray(list) && list.every((raw) => raw?.price_convention === 'tax_inside');

/**
 * The options of a form as they are kept, or null where they are prices with tax inside. `existing`: what the day has. `of`: the form's own readers { label, money, idFor, takes }.
 * Their estimates are still missing: `estimated` puts them in.
 */
function parse(list, existing, of) {
  const wants = asks(list);
  if (!wants && (!has(existing) || saysInside(list))) return null;
  if (!wants) throw tooOld('This day has prices before tax. Update the app to change it, or open it on pantopus.com.');
  if (!has(existing) && !on()) throw new CrewDayError(409, 'TAX_ADDED_OFF', 'Prices before tax aren\'t open yet. Enter prices with the tax inside.');
  return list.map((raw, i) => {
    const field = `price_options.${i}`;
    if (raw?.package) throw invalid('Packages can\'t have prices before tax yet.', field);
    if (raw?.needs_look) throw invalid('With prices before tax every option needs a price. A private price isn\'t possible with them yet.', `${field}.needs_look`);
    if (!isAdded(raw) || raw.pretax_cents === undefined) throw invalid('Enter every price before tax, or every price with the tax inside. Not both.', `${field}.pretax_cents`);
    const label = of.label(raw, i);
    const id = of.idFor(raw);
    const takes = of.takes(raw, i, { id, label });
    return { id, label, price_convention: KIND, pretax_cents: of.money(raw.pretax_cents, `${field}.pretax_cents`, label), price_cents: null, needs_look: false, ...(takes ? { takes } : {}) };
  });
}

/** Nothing comes on top of such prices yet but the tax. */
function mustStandAlone(options, addOns) {
  if (has(options) && addOns?.length) throw invalid('With prices before tax a day can\'t have extras yet. Take them out, or enter prices with the tax inside.', 'add_ons');
}

/**
 * A form with its estimates, and the day's rate they go by: what the lookup says for the street, never what was sent. Where it says nothing there is no estimate, and the day can't open
 * (./packages.js, mayBeSeen). A form with tax inside comes back as it is.
 */
async function estimated(form) {
  if (!has(form.price_options)) return form;
  const said = await require('./workTax').forDay(form);
  return { ...form, tax_rate_bp: said?.rate_bp || 0, price_options: form.price_options.map((option) => ({ ...option, price_cents: said ? totalOf(option.pretax_cents, said.rate_bp) : null })) };
}

/** What an option says of itself to whoever reads it, beside its label and its price. Nothing for one with tax inside. */
const shown = (option) => (isAdded(option) ? { price_convention: KIND, pretax_cents: option.pretax_cents, estimate: true } : {});

/** Before a card: an app that names no exact price is from before this, whatever total it sends. */
function mustNameIt(day, booking, body) {
  if (body?.package_revision == null && (has(day.price_options) || itemOf(booking))) throw tooOld('Update the app to reserve this visit: its total has the sales tax of your address, and this version can\'t show it. Nothing was charged.');
}

/**
 * The same before the card form opens, so that nobody gives a card first and reads this after: a visit that isn't reserved yet needs its exact total, and an app that names it. One that is
 * reserved has agreed to its total, and may change its card with any app.
 */
function mayOpenCard(day, booking, body) {
  if (!['price_pending', 'price_offered'].includes(booking.status)) return;
  mustNameIt(day, booking, body);
  if (waits(booking)) throw notKnown(itemOf(booking).tax_state?.code);
}

// ── A home's own price ─────────────────────────────────────────

/** What a home picked, before its address was looked up: its total is missing, and nothing takes its place. */
const lineOf = (option) => ({ kind: 'option', id: option.id, label: option.label, price_cents: null, price_convention: KIND, pretax_cents: option.pretax_cents });
const itemOf = (booking) => (isAdded(booking?.line_items?.[0]) ? booking.line_items[0] : null);
/** Asked for, and still without its total. No crew is asked for a price meanwhile. */
const waits = (booking) => booking?.status === 'price_pending' && Boolean(itemOf(booking));

const NOT_NOW = { key: 'tax_not_known', title: 'We can\'t confirm your total yet', body: 'We don\'t know the sales tax for this visit yet, so you can\'t reserve it now. Nothing was charged.', action: 'message_crew' };
const CHECK = { key: 'address_unclear', title: 'Check your address', body: 'We can\'t tell which sales tax applies at this address. Check the street, unit and ZIP code.', action: 'edit_details' };
const LATER = { key: 'tax_try_later', title: 'We couldn\'t check your total', body: 'Something didn\'t answer on our side. Nothing was charged. Try again in a few minutes.', action: 'price_again' };
const STATES = { DATE_NOT_COVERED: { ...NOT_NOW, key: 'tax_date', body: 'The sales tax for this date isn\'t known yet. Nothing was charged.' }, ADDRESS_INEXACT: CHECK, ADDRESS_CORRECTED: CHECK, UNAVAILABLE: LATER, CHANGED: LATER };
/** Why a home has no total, in words for it: { key, title, body, action }, or null. */
const stateFor = (code) => (code ? STATES[code] || NOT_NOW : LATER);
const stateOf = (booking) => (waits(booking) ? stateFor(itemOf(booking).tax_state?.code) : null);
/** The same as a refusal. An app that doesn't know the reason shows the sentence. */
const notKnown = (code) => new CrewDayError(409, 'TAX_NOT_KNOWN', stateFor(code).body, { reason: code || 'UNAVAILABLE' });

/** What a total is made of, for every kind of price. Null where there is no total. */
function partsOf(booking) {
  const total = booking.price_cents ?? null;
  return { price_convention: itemOf(booking) ? KIND : 'tax_inside', price_before_tax_cents: total === null ? null : total - (booking.tax_cents || 0), tax_cents: total === null ? null : booking.tax_cents || 0, total_cents: total };
}

/** The rate inside this home's total: its own address's, where its price is before tax, else the one its crew entered. */
const rateOf = (day, booking) => itemOf(booking)?.tax_basis?.tax?.tax_rate_bp ?? day.tax_rate_bp;

const AGAIN_MS = 20 * 1000;
/**
 * Looks up a waiting home's tax and offers its exact total, or writes down why there is none. Answers the visit as it is then. Somebody else who did it meanwhile is right too, and
 * what fails leaves it waiting: the clock asks again (./schedule.js).
 */
async function price(day, booking) {
  const until = Date.parse(booking.quote_expires_at);
  if (!waits(booking) || !(until > Date.now())) return booking;
  const bookings = require('./bookings');
  const { tax_state: _before, ...item } = itemOf(booking);
  try {
    const said = await require('./workTax').forHome(day, booking);
    const fields = said.ok ? { status: 'price_offered', price_cents: said.total_cents, tax_cents: said.tax_cents, quote_no: (booking.quote_no || 0) + 1, line_items: [{ ...item, price_cents: said.total_cents, tax_ref: said.terms_ref }] }
      : { line_items: [{ ...item, tax_state: { code: said.code, at: new Date().toISOString() } }] };
    return await bookings.transition(booking, ['price_pending'], fields, (q) => q.eq('updated_at', booking.updated_at));
  } catch (err) {
    if (err.code !== 'CHANGED') logger.warn('crewDay.home_price_later', { bookingId: booking.id, error: err.message });
    return await bookings.loadBooking(booking.id) || booking;
  }
}
/** Whether it may be asked again now: not at every tap. */
const mayAsk = (booking) => waits(booking) && !(Date.now() - Date.parse(itemOf(booking).tax_state?.at) < AGAIN_MS);

/**
 * At the yes, before any card: the tax as it is now has to be the one in the total that was agreed. Anything else gives the visit its new total, which its home reads and agrees to
 * anew. Answers what is kept with the yes.
 */
async function mustStillBe(day, booking) {
  const item = itemOf(booking);
  const said = await require('./workTax').forHome(day, booking);
  if (!said.ok && said.code !== 'CHANGED') throw notKnown(said.code);
  const changed = (more = {}) => new CrewDayError(409, 'QUOTE_CHANGED', 'Your total changed. Nothing was charged. Please look at it and agree again.', { reason: 'CHANGED', ...more });
  if (!said.ok) throw changed();
  if (said.total_cents !== booking.price_cents || said.tax_cents !== booking.tax_cents || said.terms_ref !== item.tax_ref) {
    const { tax_basis: _old, ...kept } = item;
    await require('./bookings').transition(booking, ['price_offered'], { price_cents: said.total_cents, tax_cents: said.tax_cents, quote_no: booking.quote_no + 1,
      line_items: [{ ...kept, price_cents: said.total_cents, tax_ref: said.terms_ref }] }, (q) => q.eq('updated_at', booking.updated_at)).catch((err) => { if (err.code !== 'CHANGED') throw err; });
    throw changed({ was_cents: booking.price_cents, total_cents: said.total_cents });
  }
  return { quote_no: booking.quote_no, location_revision: said.location_revision, terms_ref: said.terms_ref, tax: said.terms };
}

module.exports = { mayOpenCard, rateOf, lineOf, itemOf, waits, stateOf, notKnown, partsOf, price, mayAsk, mustStillBe, KIND, isAdded, has, on, taxOn, totalOf, parse, mustStandAlone, estimated, shown, mustNameIt };
