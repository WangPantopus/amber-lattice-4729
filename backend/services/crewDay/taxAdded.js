'use strict';

/**
 * Prices before tax: the crew says what its work costs, and the sales tax of each home's own address comes on top (docs/product/crew-day/README.md, V3.3). Prices with tax inside,
 * from before this, stay what they are for good: this file says nothing about them.
 *
 *  - An option of this kind carries `price_convention: 'tax_added'` and `pretax_cents`. Its `price_cents` is an estimate, with tax at the rate the day's street has: whatever adds up
 *    or compares totals goes on reading that one. Without an estimate it is null, and the day stays a draft.
 *  - All prices of a day are of one kind. There is no private price, no add-on and no package beside these yet.
 *  - Nobody reserves an estimate. A home's own total comes from the lookup for its address (./workTax.js), and its yes names exactly that price (`package_revision`).
 *  - Where the lookup knows a home's address written another way, its home is asked. That writing is only shown: it stands in no row, log or error until the home says that it is right.
 *  - The crew's form offers them behind a switch of their own. A day that has them already keeps them when the switch goes off.
 *  - An app from before this can't show them rightly. It is told to update, before any card and before it would save such a day with other prices.
 */

const logger = require('../../utils/logger');
const rules = require('./rules');
const visitTax = require('../businessMoney/visitTax');

const { CrewDayError } = rules;
const KIND = 'tax_added';
const isAdded = (option) => option?.price_convention === KIND;
const has = (list) => (list || []).some(isAdded);
const on = () => require('./switches').on('tax_added');
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const tooOld = (message) => new CrewDayError(409, 'UPDATE_APP', message);

/** The total of a price before tax at the street's rate, as an estimate (../businessMoney/visitTax.js). A home's own total never comes from here. */
const totalOf = (pretaxCents, rateBp) => visitTax.addTax(pretaxCents, rateBp)?.total_cents ?? null;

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
  if (hasNoTotal(booking)) throw noTotalYet();
  if (!['price_pending', 'price_offered'].includes(booking.status)) return;
  mustNameIt(day, booking, body);
  if (waits(booking)) throw notKnown(itemOf(booking).tax_state?.code);
}

// ── An address written another way ─────────────────────────────

const FOUND_MS = 2 * 60 * 1000;
const MOST_FOUND = 500;
// By visit, in this process alone and for minutes: what the lookup wrote, for the address it was asked about. And by the row that a page was read with, so that no other reader shows it.
const found = new Map();
const onPage = new WeakMap();
const placeMark = (booking) => require('./guests').placeMark(booking);

/** The lookup's writing as the visit would keep it, or null where it can't be offered or is the one it has. Its point, its home and who may see it stay. */
function fieldsFrom(booking, address) {
  const [line, city, state, zip] = [[address?.line, 160], [address?.city, 80], [address?.state, 40], [address?.zip, 20]].map(([value, most]) => (typeof value === 'string' && value.trim().length <= most ? value.trim() : ''));
  if (!/^\d/.test(line) || !city || !state || !zip) return null;
  if (line === booking.address_line && city === booking.address_city && state === booking.address_state && zip === booking.address_zip) return null;
  // An account's home is known by the key it was saved with (./reservations.js, hasVisit). A guest's goes by the new writing.
  return { address_line: line, address_city: city, address_state: state, address_zip: zip, address_key: booking.household_user_id ? booking.address_key : rules.addressKey({ line, city, state, zip }) };
}
function remember(booking, said) {
  const fields = said.code === 'ADDRESS_CORRECTED' ? fieldsFrom(booking, said.corrected_address) : null;
  const one = { mark: placeMark(booking), fields, version: fields ? placeMark({ ...booking, ...fields }) : null, other: said.code !== 'ADDRESS_CORRECTED', until: Date.now() + (fields ? FOUND_MS : AGAIN_MS) };
  found.delete(booking.id);
  if (found.size >= MOST_FOUND) found.delete(found.keys().next().value);
  found.set(booking.id, one);
  return one;
}
/** For a visit whose address the lookup writes another way: that writing, asked for again where this process doesn't have it. Not where there was none to show (`written`). Writes nothing. */
async function look(day, booking) {
  if (!waits(booking) || itemOf(booking).tax_state?.code !== 'ADDRESS_CORRECTED' || !itemOf(booking).tax_state.written) return null;
  const had = found.get(booking.id);
  const one = had && had.mark === placeMark(booking) && had.until > Date.now() ? had : remember(booking, await newPrice(day, asListed(day, booking)));
  onPage.set(booking, one);
  return one;
}

// ── A home's own price ─────────────────────────────────────────

/** What a home picked, before its address was looked up: its total is missing, and nothing takes its place. */
const lineOf = (option) => ({ kind: 'option', id: option.id, label: option.label, price_cents: null, price_convention: KIND, pretax_cents: option.pretax_cents });
/** A visit that waits for its total, with the price before tax that its crew's list has now: that one is looked up. Once it was given one, that one stands. */
function asListed(day, booking) {
  const [item, ...others] = booking.line_items || [];
  const option = (day.price_options || []).find((one) => isAdded(one) && one.id === booking.option_id);
  return option && isAdded(item) && item.id === option.id && item.pretax_cents !== option.pretax_cents ? { ...booking, line_items: [{ ...item, pretax_cents: option.pretax_cents }, ...others] } : booking;
}
const itemOf = (booking) => (isAdded(booking?.line_items?.[0]) ? booking.line_items[0] : null);
/** Asked for, and still without its total. No crew is asked for a price meanwhile. */
const waits = (booking) => booking?.status === 'price_pending' && Boolean(itemOf(booking));

const NOT_NOW = { key: 'tax_not_known', title: 'We can\'t confirm your total yet', body: 'We don\'t know the sales tax for this visit yet, so you can\'t reserve it now. Nothing was charged.', action: 'message_crew' };
const CHECK = { key: 'address_unclear', title: 'Check your address', body: 'We can\'t tell which sales tax applies at this address. Check the street, unit and ZIP code.', action: 'edit_details' };
const LATER = { key: 'tax_try_later', title: 'We couldn\'t check your total', body: 'Something didn\'t answer on our side. Nothing was charged. Try again in a few minutes.', action: 'price_again' };
const STATES = { DATE_NOT_COVERED: { ...NOT_NOW, key: 'tax_date', body: 'We can\'t work out the sales tax for this day yet. Nothing was charged.' }, ADDRESS_INEXACT: CHECK, ADDRESS_CORRECTED: CHECK, UNAVAILABLE: LATER, CHANGED: LATER };
/** Why a home has no total, in words for it: { key, title, body, action }, or null. */
const stateFor = (code) => (code ? STATES[code] || NOT_NOW : LATER);
/** A total that changed after its home had reserved (./money.js, newTotal): { title, body }, or null. By when is `hold_fix_by`. */
function newTotalText(booking) {
  const was = booking.line_items?.[0]?.again?.was_cents;
  if (!rules.cardRefused(booking) || booking.hold_failure !== require('./again').TOTAL || was === undefined) return null;
  const [before, now] = [was, booking.price_cents].map((cents) => rules.formatReceipt(cents));
  const agree = ' Nothing is held or charged until you agree.';
  if (was === booking.price_cents) return { title: 'Your sales tax changed', body: `Your total is still ${now}, but its sales tax is made up differently now.${agree}` };
  return { title: was > booking.price_cents ? 'Your total went down' : 'Your total changed before your visit', body: `It was ${before} and is now ${now}.${agree}` };
}
/** A total that rose after its home had reserved, and can't be offered yet (./money.js, newTotal). No sum is said: the old one isn't owed any more, and the new one not yet. */
const NO_TOTAL = { title: 'We can\'t confirm your new total yet', body: 'The sales tax for your visit changed, and we can\'t confirm your new total yet. Nothing was charged. We\'re looking at it and will tell you. You can also cancel for free.' };
const hasNoTotal = (booking) => rules.cardRefused(booking) && booking.hold_failure === require('./again').ROOM;
const noTotalYet = () => new CrewDayError(409, 'TAX_NOT_KNOWN', NO_TOTAL.body, { reason: 'CHANGED' });
/** The same with what only its own page knows (`look`), and for a total that changed at the yes or after it. */
function stateOf(booking) {
  const item = itemOf(booking);
  if (hasNoTotal(booking)) return { key: 'total_waits', ...NO_TOTAL, action: null };
  const anew = newTotalText(booking);
  if (anew) return { key: 'total_changed', ...anew, action: 'fix_card', answer_by: booking.hold_fix_by };
  if (booking.status === 'price_offered' && item?.again) {
    const [was, now] = [item.again.was_cents, booking.price_cents].map((cents) => rules.formatReceipt(cents));
    return { key: 'agree_again', title: 'Your total changed', body: `${was === now ? `It is still ${now}, but its sales tax is made up differently now.` : `It was ${was} and is now ${now}.`} Nothing was charged. Please look at it and agree again.`, action: 'reserve' };
  }
  if (!waits(booking)) return null;
  const seen = item.tax_state?.code === 'ADDRESS_CORRECTED' ? onPage.get(booking) : null;
  if (seen?.fields) {
    const { address_line: line, address_city: city, address_state: state, address_zip: zip } = seen.fields;
    return { key: 'address_corrected', title: 'Is this your address?', body: `We found your address written like this: ${line}, ${city}, ${state} ${zip}. If it's right, use it and you'll see your exact total.`, action: 'use_address', version: seen.version };
  }
  return seen?.other ? LATER : stateFor(item.tax_state?.code);
}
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
// `tax_ref`: everything a home agrees to (visitTax, termsRef). When its tax was checked and how long that holds may move without asking anybody again.
const priced = (item, said) => ({ ...item, price_cents: said.terms.total_cents, tax_ref: said.terms_ref });
const newPrice = (day, booking) => require('./workTax').forHome(day, booking, { pretaxCents: itemOf(booking).pretax_cents });
/**
 * Looks up a waiting home's tax and offers its exact total, or writes down why there is none. Answers the visit as it is then. Somebody else who did it meanwhile is right too, and
 * what fails leaves it waiting: the clock asks again (./schedule.js). `mine.offered` is set where this very call offered the total: whoever did tells the home.
 */
async function price(day, booking, mine = {}) {
  const until = Date.parse(booking.quote_expires_at);
  if (!waits(booking) || !(until > Date.now())) return booking;
  const bookings = require('./bookings');
  const asked = asListed(day, booking);
  const { tax_state: _before, again: _again, ...item } = itemOf(asked);
  try {
    const said = await newPrice(day, asked);
    const written = said.code === 'ADDRESS_CORRECTED' && Boolean(remember(booking, said).fields);
    const fields = said.ok ? { status: 'price_offered', price_cents: said.terms.total_cents, tax_cents: said.terms.tax_cents, quote_no: said.binding.quote_no, line_items: [priced(item, said)] }
      : { line_items: [{ ...item, tax_state: { code: said.code, at: new Date().toISOString(), ...(written ? { written } : {}) } }] };
    const now = await bookings.transition(booking, ['price_pending'], fields, (q) => q.eq('updated_at', booking.updated_at));
    Object.assign(mine, { offered: Boolean(said.ok) });
    return now;
  } catch (err) {
    if (err.code !== 'CHANGED') logger.warn('crewDay.home_price_later', { bookingId: booking.id, error: err.message });
    return await bookings.loadBooking(booking.id) || booking;
  }
}
/** Whether it may be asked again now: not at every tap. */
const mayAsk = (booking) => waits(booking) && !(Date.now() - Date.parse(itemOf(booking).tax_state?.at) < AGAIN_MS);

/**
 * At the yes, before any card: what was agreed has to be what the lookup says now. The price before tax stays the one this home was given, whatever the crew's list says meanwhile. With
 * another rate, place, treatment or collector the visit gets its new total, which its home reads and agrees to anew. Answers what is kept with the yes (./workTax.js, basisOf).
 */
async function mustStillBe(day, booking) {
  const item = itemOf(booking);
  const said = await require('./workTax').forHome(day, booking);
  const changed = (more) => new CrewDayError(409, 'QUOTE_CHANGED', 'Your total changed. Nothing was charged. Please look at it and agree again.', { reason: 'CHANGED', ...more });
  if (!said.ok) throw said.code === 'CHANGED' ? new CrewDayError(409, 'CHANGED', 'This visit just changed. Nothing was charged. Refresh and try again.') : notKnown(said.code);
  if (said.terms_ref === item.tax_ref) return said;
  const { total_cents: total, tax_cents: tax } = said.terms;
  const { tax_basis: _old, ...kept } = item;
  const now = await require('./bookings').transition(booking, ['price_offered'], { price_cents: total, tax_cents: tax, quote_no: booking.quote_no + 1,
    line_items: [{ ...priced(kept, said), again: { was_cents: booking.price_cents } }] }, (q) => q.eq('updated_at', booking.updated_at)).catch((err) => { if (err.code !== 'CHANGED') throw err; return null; });
  if (now) await require('./store').addEvent({ day, booking: now, actorRole: 'system', kind: 'quote_sent', visibleTo: 'both', data: { quote_no: now.quote_no, total_cents: now.price_cents, tax_cents: now.tax_cents, items: require('./lengths').forHome(now.line_items), scope: null, expires_at: now.quote_expires_at, listed: true } })
    .catch((err) => logger.warn('crewDay.new_total_unkept', { bookingId: booking.id, error: err.message }));
  throw changed({ was_cents: booking.price_cents, total_cents: total });
}

module.exports = { NO_TOTAL, hasNoTotal, noTotalYet, newTotalText, look, mayOpenCard, rateOf, lineOf, itemOf, waits, stateOf, notKnown, partsOf, price, mayAsk, mustStillBe, KIND, isAdded, has, on, totalOf, parse, mustStandAlone, estimated, shown, mustNameIt };
