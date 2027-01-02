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
function mustNameIt(day, body) {
  if (has(day.price_options) && body?.package_revision == null) throw tooOld('Update the app to reserve this visit: its total has the sales tax of your address, and this version can\'t show it. Nothing was charged.');
}

module.exports = { KIND, isAdded, has, on, taxOn, totalOf, parse, mustStandAlone, estimated, shown, mustNameIt };
