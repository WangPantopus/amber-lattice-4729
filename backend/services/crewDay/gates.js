'use strict';

/**
 * The three gates of a new paid commitment (docs/product/crew-day/README.md). Each answers by itself, with its own reasons, and all three
 * have to be open. None of them touches what is there: homes that reserved, their holds, visits, charges, refunds and support go on.
 * Asking, questions, prices and "Works for me" go on too.
 *
 *   MONEY    the money that was set aside and checked, the losses, the disputes, room for one more (./commitment.js), and no difference in
 *            the books that nobody explained (./checks.js)
 *   PEOPLE   somebody can be woken (./alarms.js), and for each paid date a first person and a backup have accepted (./duty.js)
 *   PRODUCT  what had to be shown before anything is paid is written down, and the money was compared within a day and a half (./checks.js)
 *
 * The founder's own switch stands before all three: CREW_DAY_PAID_ROUTES=on.
 *
 *   CREW_DAY_PRODUCT=tax:2027-01-05,processor:2027-01-05,rehearsal:2027-01-06    the day the founder saw the proof of each. One that is
 *                                                                               missing, unreadable or in the future counts as not shown
 */

const { DateTime } = require('luxon');

const checks = require('./checks');

const RULES = { required: true, zone: 'America/Los_Angeles' };
const PROOFS = { tax: 'that sales tax is registered and can be filed', processor: 'that the card company\'s terms allow this', rehearsal: 'that every worked example was rehearsed and came out to the cent' };
const KEYS = ['money', 'people', 'product'];

/** What the founder has seen, by key: { tax: '2027-01-05' }. */
function shown(env = process.env, now = Date.now()) {
  const today = DateTime.fromMillis(now, { zone: RULES.zone }).toISODate();
  const said = String(env.CREW_DAY_PRODUCT || '').split(',').map((one) => /^\s*([a-z]+)\s*:\s*(\d{4}-\d{2}-\d{2})\s*$/.exec(one)).filter(Boolean);
  return Object.fromEntries(said.filter(([, key, date]) => Object.hasOwn(PROOFS, key) && DateTime.fromISO(date).isValid && date <= today).map(([, key, date]) => [key, date]));
}
/** { missing, reasons, shown, differences }. `missing`: proofs that aren't there, which keep paid days closed, not only paused. `differences` closes the money gate. */
async function product(now = Date.now()) {
  if (!RULES.required) return { missing: [], reasons: [], shown: {}, differences: [] };
  const proofs = shown(process.env, now);
  const missing = Object.keys(PROOFS).filter((key) => !proofs[key]);
  const compared = await checks.money();
  return { missing, shown: proofs, reasons: [...missing.map((key) => `Not shown yet: ${PROOFS[key]}.`), ...compared.product], differences: compared.money };
}
/**
 * All three, for staff: [{ key, open, reasons, no_new_day }]. `full`: the sentence that says there is no room, or null. `untold`: that nobody on staff could be told of a lost hold (./lostHolds.js), or null. `no_new_day`: homes
 * still reserve on days that are open, but no day opens and nobody joins at the truck, and why: nobody has heard a test alarm.
 */
function all({ config, stopped, alarm, product: shows, full, untold = null }) {
  const reasons = { money: [...config.missing.map((what) => `Missing: ${what}.`), ...stopped.map((one) => one.text), ...shows.differences, ...(full ? [full] : [])], people: [...(alarm.ok ? [] : [`Nobody can be woken. ${alarm.why || ''}`.trim()]), ...(untold ? [untold] : [])], product: shows.reasons };
  const untested = alarm.ok && alarm.tested === false ? `No new day can be opened. ${alarm.why || ''}`.trim() : null;
  return KEYS.map((key) => ({ key, open: !reasons[key].length, reasons: reasons[key], no_new_day: key === 'people' ? untested : null }));
}

module.exports = { RULES, PROOFS, shown, product, all };
