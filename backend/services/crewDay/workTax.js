'use strict';

/**
 * The sales tax on a kind of work that is new here (docs/product/crew-day/README.md, D26, D34). This file knows no tax: it asks, and without an
 * answer nothing of that work is paid for.
 *
 *  - `source.ask` is where the lookup of Pantopus's money side is connected. Until then it is null, and so every answer is "not known".
 *  - It is advisory for the day. Only source.resolve and the exact visit lookup can verify an individual price.
 *  - The answer has to be the rate the crew entered. Nothing here corrects a price or picks a rate.
 *  - It gets the kind of work, the package, the date and the place. Never a name or an address.
 */

const logger = require('../../utils/logger');
const rules = require('./rules');

const { CrewDayError } = rules;
// ({ service, package, date, latitude, longitude, state, total_cents }) → { rate_bp, basis, as_of } or null.
const source = { ask: null, resolve: null };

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

/** For the crew, before anybody can see the day or the offer. */
async function mustKnowDay(day) {
  const said = await forDay(day);
  const work = rules.SERVICES[day.service].label.toLowerCase();
  if (!said) throw new CrewDayError(409, 'TAX_NOT_KNOWN', `We can't confirm the sales tax on ${work} on this street yet, so this day can't take homes. You can keep it as a draft.`);
  // With prices before tax the day's rate is only an estimate, and nobody entered it.
  if (!require('./taxAdded').has(day.price_options) && said.rate_bp !== (day.tax_rate_bp || 0)) throw new CrewDayError(422, 'VALIDATION', said.rate_bp ? `The sales tax on ${work} is ${percent(said.rate_bp)} on this street. Enter that rate.` : `There is no sales tax on ${work} on this street. Take the rate out.`, { field: 'tax_rate_bp' });
  return said;
}
// The day check is advisory. Only the exact destination resolver can authorize a
// visit. No connector is configured. Neither the point nor a raw answer is saved.
function unknown() {
  return new CrewDayError(409, 'TAX_NOT_KNOWN', "We can't confirm the sales tax for this visit yet. Try again later, or write to the crew.");
}

async function mustKnowHome(day, booking, binding) {
  if (typeof source.resolve !== 'function') throw unknown();
  let lookupVisitTax;
  try {
    ({ lookupVisitTax } = require('../businessMoney/visitTax'));
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') throw unknown();
    throw err;
  }
  const terms = await lookupVisitTax({ day, booking }, async request => {
    const decision = await source.resolve(Object.freeze({ ...request, ...binding }));
    return decision && Object.entries(binding).every(([key, value]) => decision[key] === value) ? decision : null;
  });
  if (!terms || terms.tax_rate_bp !== day.tax_rate_bp || terms.tax_cents !== booking.tax_cents) throw unknown();
  return terms;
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

module.exports = { NOTES, note, source, answer, forDay, mustKnowDay, mustKnowHome };
