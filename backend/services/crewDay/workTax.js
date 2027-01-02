'use strict';

/**
 * The sales tax on a kind of work that is new here (docs/product/crew-day/README.md, D26, D34). This file knows no tax: it asks, and without an
 * answer nothing of that work is paid for.
 *
 *  - `source.ask` is where the lookup of Pantopus's money side is connected. Until then it is null, and so every answer is "not known".
 *  - It is advisory for the day. The exact tax of one home is visitTax.quoteVisit's word alone, with its amounts. Nothing here works out a home's tax.
 *  - The answer has to be the rate the crew entered. Nothing here corrects a price or picks a rate.
 *  - It gets the kind of work, the package, the date and the place. Never a name or an address.
 */

const logger = require('../../utils/logger');
const rules = require('./rules');

const { CrewDayError } = rules;
// ({ service, package, date, latitude, longitude, state, total_cents }) → { rate_bp, basis, as_of } or null.
const source = { ask: null };
const visitTax = () => require('../businessMoney/visitTax');
/** Whether a visit's own tax can be looked up: the one connection for that is the money side's. */
const canPrice = () => typeof visitTax().source.resolve === 'function';

/** What the lookup says, or null: no lookup, no answer, or one that can't be used. */
async function answer(question) {
  if (typeof source.ask !== 'function') return null;
  try {
    const said = await source.ask(question);
    const good = said && Number.isInteger(said.rate_bp) && said.rate_bp >= 0 && said.rate_bp <= 1500 && typeof said.basis === 'string' && said.basis.trim() && !Number.isNaN(Date.parse(said.as_of));
    return good ? { rate_bp: said.rate_bp, basis: said.basis.trim().slice(0, 200), as_of: new Date(said.as_of).toISOString() } : null;
  } catch {
    logger.warn('crewDay.work_tax_unread');
    return null;
  }
}
const percent = (bp) => `${bp / 100}%`;

/** What the lookup says for a day's street, or null. An estimate: no home's price stands on it. */
const forDay = (day) => answer({ service: day.service, package: null, date: day.service_date, latitude: day.center_latitude, longitude: day.center_longitude, state: day.state, total_cents: null });

const notKnownFor = (day) => new CrewDayError(409, 'TAX_NOT_KNOWN', `We can't confirm the sales tax on ${rules.SERVICES[day.service].label.toLowerCase()} on this street yet, so this day can't take homes. You can keep it as a draft.`);
/** For the crew, before anybody can see the day or the offer. */
async function mustKnowDay(day) {
  const said = await forDay(day);
  const work = rules.SERVICES[day.service].label.toLowerCase();
  if (!said) throw notKnownFor(day);
  // With prices before tax the day's rate is only an estimate, and nobody entered it.
  if (!require('./taxAdded').has(day.price_options) && said.rate_bp !== (day.tax_rate_bp || 0)) throw new CrewDayError(422, 'VALIDATION', said.rate_bp ? `The sales tax on ${work} is ${percent(said.rate_bp)} on this street. Enter that rate.` : `There is no sales tax on ${work} on this street. Take the rate out.`, { field: 'tax_rate_bp' });
  return said;
}
const CODES = ['NOT_SET_UP', 'SERVICE_UNDECIDED', 'ADDRESS_INEXACT', 'ADDRESS_CORRECTED', 'DATE_NOT_COVERED', 'COLLECTOR_UNDECIDED', 'SCOPE_UNSUPPORTED', 'CHANGED', 'UNAVAILABLE', 'PRICE_TOO_LOW'];
/**
 * The price of one home with its exact tax and every share of it, as visitTax.quoteVisit has it: { ok: true, terms, terms_ref, position, binding } or { ok: false, code }, with
 * ADDRESS_CORRECTED also `corrected_address` { line, city, state, zip } where the lookup says one, which is only for its home's page. `pretaxCents`: a new price before tax is being made.
 * Without it the price that was given is read from the visit itself; `next`: under the number of its next quote, for a booked visit whose total is another one by now. The binding holds no address, only its sign (./guests.js, placeMark). Never throws: what fails is no answer.
 */
async function forHome(day, booking, { pretaxCents = null, next = false } = {}) {
  if (!canPrice()) return { ok: false, code: 'NOT_SET_UP' };
  const making = pretaxCents !== null;
  const visit = making || next ? { ...booking, quote_no: (booking.quote_no || 0) + 1 } : booking;
  const option = (day.price_options || []).find((one) => one.id === booking.option_id);
  const binding = Object.freeze({ package: option?.package || null, quote_no: visit.quote_no, location_revision: require('./guests').placeMark(booking),
    package_revision: making ? null : require('./packages').revision(visit, day) });
  try {
    const basis = await require('./money').agreedBasis(day, booking, { strict: true });
    const said = await visitTax().quoteVisit({ day, booking: visit, basis, binding, ...(making ? { pretaxCents, stage: 'price' } : {}) });
    if (said?.ok === true) return said;
    return { ok: false, code: CODES.includes(said?.code) ? said.code : 'UNAVAILABLE', ...(said?.code === 'ADDRESS_CORRECTED' ? { corrected_address: said.corrected_address || null } : {}) };
  } catch (err) {
    // Its message can hold the address.
    logger.warn('crewDay.home_tax_unread', { bookingId: booking.id, error: err?.name });
    return { ok: false, code: 'UNAVAILABLE' };
  }
}
/**
 * A lower price for a visit whose own tax was looked up, once its work is done or stopped and before it is paid: the same answer as forHome, from the decision it has. Nothing is looked up. With
 * prices before tax its total can be one cent below `totalCents`, so whoever offers it shows `terms.total_cents`.
 */
async function lowered(day, booking, totalCents) {
  const visit = { ...booking, quote_no: (booking.quote_no || 0) + 1 };
  const option = (day.price_options || []).find((one) => one.id === booking.option_id);
  const binding = Object.freeze({ package: option?.package || null, quote_no: visit.quote_no, location_revision: require('./guests').placeMark(booking), package_revision: require('./packages').revision(visit, day) });
  const basis = await require('./money').agreedBasis(day, booking, { strict: true });
  const said = await visitTax().lowerVisit({ day, booking: visit, basis, binding, totalCents });
  if (said?.ok) return said;
  if (said?.code === 'PRICE_TOO_LOW') throw new CrewDayError(422, 'VALIDATION', 'That is too little for a card. Take less off, or take the whole price off.', { field: 'total_cents' });
  throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
}
/** What it writes, all in one move: the sums, the next quote and its one line, with a whole new tax decision. No line of its own for what was taken off: a visit's terms take one line. `by`: 'crew' or 'support'. */
function loweredTo(day, booking, said, by) {
  const [{ again: _again, taken_off: before, ...item }] = booking.line_items;
  const { total_cents: total, tax_cents: tax, pretax_cents: pretax } = said.terms;
  const line = { ...item, price_cents: total, ...(item.price_convention === 'tax_added' ? { pretax_cents: pretax } : {}), ...(item.tax_ref ? { tax_ref: said.terms_ref } : {}) };
  const next = { ...booking, price_cents: total, tax_cents: tax, quote_no: said.binding.quote_no, line_items: [line] };
  return { price_cents: total, tax_cents: tax, quote_no: next.quote_no, line_items: [{ ...line, taken_off: { cents: (before?.cents || 0) + booking.price_cents - total, by },
    tax_basis: { ...basisOf(said), agreement: require('./packages').agreement(next, day) } }] };
}
/** The same at the yes, for a price with tax inside: what the lookup says has to be the tax in it. */
async function mustKnowHome(day, booking) {
  const said = await forHome(day, booking);
  if (said.ok && said.terms.tax_rate_bp === day.tax_rate_bp && said.terms.tax_cents === booking.tax_cents) return said;
  throw new CrewDayError(409, 'TAX_NOT_KNOWN', "We can't confirm the sales tax for this visit yet. Try again later, or write to the crew.", { reason: said.ok ? 'CHANGED' : said.code });
}
/** What is kept with a home's yes, and what its invoice's terms are made from (./money.js, invoiceTerms). */
const basisOf = ({ terms, terms_ref: ref, position, binding }) => ({ quote_no: binding.quote_no, package_revision: binding.package_revision, location_revision: binding.location_revision, terms_ref: ref,
  fees: { fee_basis: position.fee_basis, fee_pct: position.fee_pct, card_fee_by: position.card_fee_by }, tax: terms });

/** A visit whose own tax was looked up: that decision is for its date, its place and its price. */
const hasOwn = (booking) => Boolean(booking?.line_items?.[0]?.tax_basis?.tax);
// What its home agreed to, beside the date it picks itself.
const SAME = ['total_cents', 'pretax_cents', 'tax_cents', 'tax_rate_bp', 'treatment', 'tax_collected_by', 'jurisdiction_code'];
const noDate = (date, field) => new CrewDayError(409, 'TAX_DATE', `We can't confirm the sales tax for ${rules.formatDay(date)} yet, so the visit can't move there. Pick another date.`, field ? { field } : {});
/**
 * Such a visit on another date: its tax is asked for that date before anything moves. { same: true, fields } where nothing but the date is different: a home that picked the date with this total in
 * sight has agreed to it, and `fields` go into the very write that moves the visit. { same: false } where it is another tax: it moves as it is, and its home agrees to the new total before any card is
 * asked (./money.js, newTotal). Throws where the date can't be had. A visit without a tax of its own: { same: true, fields: {} }.
 */
async function onDate(day, booking, to, { field = null } = {}) {
  const date = to.date || to.service_date || booking.service_date;
  if (!hasOwn(booking) || date === booking.line_items[0].tax_basis.tax.service_date) return { same: true, fields: {} };
  const visit = { ...booking, service_date: date, window_start: to.window_start || booking.window_start, window_end: to.window_end || booking.window_end };
  const said = await forHome(day, visit, { next: true });
  if (!said.ok) {
    if (said.code === 'DATE_NOT_COVERED') throw noDate(date, field);
    if (['UNAVAILABLE', 'NOT_SET_UP'].includes(said.code)) throw new CrewDayError(503, 'UNAVAILABLE', 'We couldn\'t check the sales tax for that date just now, so nothing changed. Please try again in a few minutes.');
    throw new CrewDayError(409, 'TAX_NOT_KNOWN', 'We can\'t confirm the sales tax for that date right now, so the visit can\'t move there.', { reason: said.code });
  }
  const [{ again: _again, ...item }] = booking.line_items;
  if (!SAME.every((key) => said.terms[key] === item.tax_basis.tax[key])) return { same: false, fields: {} };
  const line = { ...item, ...(item.tax_ref ? { tax_ref: said.terms_ref } : {}) };
  const quote = said.binding.quote_no;
  return { same: true, fields: { quote_no: quote, line_items: [{ ...line, tax_basis: { ...basisOf(said), agreement: require('./packages').agreement({ ...visit, quote_no: quote, line_items: [line] }, day) } }] } };
}
/** Before such dates are asked for or offered: one that no rate is known for yet is none. A lookup that doesn't answer holds nobody up here: the date is asked once more when it is picked. */
async function mustKnowDates(day, bookings, dates, field = (i) => `dates.${i}.date`) {
  for (const booking of bookings.filter(hasOwn)) {
    for (const [i, to] of dates.entries()) await onDate(day, booking, to, { field: field(i) }).catch((err) => { if (err.code !== 'UNAVAILABLE') throw err; }); // eslint-disable-line no-await-in-loop -- eight homes and three dates at most
  }
}

/** Who collects the sales tax, for a crew: one sentence, `tax_note` in its list, its day's form and each result. Nobody says that Pantopus reports or pays it before that is set up and was checked. */
const NOTES = {
  open: 'Once a home has paid, you see with your payout who collects it.',
  crew: 'You report and pay it.',
  pantopus: 'Collected by Pantopus.',
  both: 'Pantopus collects it for some of these homes. For the others you report and pay it.',
};
/** `by`: who collects it for each home that paid, as its payment says ('crew' or 'pantopus'). Of nobody yet: what is true either way. */
const note = (by = []) => { const all = new Set(by.filter(Boolean)); return all.size > 1 ? NOTES.both : NOTES[[...all][0]] || NOTES.open; };

module.exports = { NOTES, note, source, canPrice, answer, forDay, forHome, lowered, loweredTo, basisOf, mustKnowDay, mustKnowHome, notKnownFor, hasOwn, onDate, mustKnowDates };
