/**
 * Washington's sales tax for one visit, for visitTax.source.resolve. Nothing connects it: that needs written decisions on the work and on who collects,
 * the rates of the quarter as approved, and the founder's yes to sending a visit's address to the state's own lookup.
 *
 *   resolver({ decisions, rates, ask })
 *   decisions: [{ version, service, package, from, through, treatment, tax_collected_by }], what was decided in writing. Anything not in it is undecided.
 *   rates: [{ version, from, through, places: { '0602': { name, rate_bp } } }], the state's published rates of a quarter.
 *   ask(place): the state's answer as text. `askTheState` asks it.
 *
 * What the work is and who collects is settled first, so an address leaves only when a tax can come of it. The state says where the address lies. Its
 * answer is for today, so the visit has to be in the same quarter, and its rate has to be the approved one. It says nothing of a corrected address in
 * this form, so the home checks it itself. Nothing is kept or logged here: no address, no question, no answer.
 */

const { DateTime } = require('luxon');

const URL_OF_THE_STATE = 'https://webgis.dor.wa.gov/webapi/AddressRates.aspx';
const WAIT_MS = 4000;
const ANSWER = /^LocationCode=(-?\d{1,4})\s+Rate=(-?\d?\.?\d{1,6})\s+ResultCode=(\d)$/;
const failed = (code) => ({ failed: code });
const covers = (one, day) => one.from <= day && day <= one.through;
// Two approved rows for one day contradict each other: then none counts.
const only = (rows) => (rows.length === 1 ? rows[0] : null);

/** The state's lookup, as text. https://dor.wa.gov/wa-sales-tax-rate-lookup-url-interface */
async function askTheState({ line, city, zip }, get = fetch) {
  const response = await get(`${URL_OF_THE_STATE}?${new URLSearchParams({ output: 'text', addr: line, city, zip })}`, { redirect: 'error', signal: AbortSignal.timeout(WAIT_MS) });
  if (response.status !== 200) throw new Error('The lookup didn\'t answer');
  return response.text();
}

/** { code, rate_bp } or { failed }. Only an address found as it was written counts. */
function readAnswer(said) {
  const [, code, rate, result] = ANSWER.exec(typeof said === 'string' ? said.trim() : '') || [];
  if (['2', '4'].includes(result)) return failed('ADDRESS_CORRECTED');
  if (['1', '3', '5', '6', '7'].includes(result)) return failed('ADDRESS_INEXACT');
  if (result !== '0' || !/^\d{4}$/.test(code)) return failed('UNAVAILABLE');
  const bp = Number(rate) * 10000;
  return Math.abs(bp - Math.round(bp)) < 1e-6 && bp > 0 ? { code, rate_bp: Math.round(bp) } : failed('UNAVAILABLE');
}

function resolver({ decisions, rates, ask }) {
  return async (request, place) => {
    const day = request.service_date;
    const decided = only(decisions.filter((one) => one.service === request.service && one.package === request.package && covers(one, day)));
    // Work outside retail sales tax needs words of its own on a receipt and a return: terms v 2.
    if (!decided || !['taxable', 'exempt'].includes(decided.treatment)) return failed('SERVICE_UNDECIDED');
    if (!['crew', 'pantopus'].includes(decided.tax_collected_by)) return failed('COLLECTOR_UNDECIDED');
    if (place.state !== 'WA') return failed('SCOPE_UNSUPPORTED');
    if (![place.line, place.city].every((one) => typeof one === 'string' && one.trim()) || !/^\d{5}(?:-?\d{4})?$/.test(place.zip || '')) return failed('ADDRESS_INEXACT');
    const today = DateTime.now().setZone('America/Los_Angeles').toISODate();
    const quarter = only(rates.filter((one) => covers(one, day)));
    if (!quarter || !covers(quarter, today)) return failed('DATE_NOT_COVERED');
    const found = readAnswer(await ask(place));
    if (found.failed) return found;
    const where = Object.hasOwn(quarter.places, found.code) ? quarter.places[found.code] : null;
    if (!where) return failed('DATE_NOT_COVERED');
    if (where.rate_bp !== found.rate_bp) return failed('UNAVAILABLE');
    return {
      ...request, state: 'WA', exact: true, version: `${decided.version} ${quarter.version}`, checked_at: new Date().toISOString(),
      jurisdiction_code: found.code, jurisdiction_name: where.name, treatment: decided.treatment, tax_collected_by: decided.tax_collected_by,
      tax_rate_bp: decided.treatment === 'exempt' ? 0 : where.rate_bp,
      effective_from: [decided.from, quarter.from].sort().at(-1), effective_through: [decided.through, quarter.through].sort()[0],
    };
  };
}

module.exports = { resolver, readAnswer, askTheState };
