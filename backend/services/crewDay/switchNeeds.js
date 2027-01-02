'use strict';

/**
 * What each part of Crew Days still lacks before its switch could do anything, for staff's list of switches (./switches.js).
 *
 *  - Each answer asks what the part itself goes by, at that moment: the payment code's own yes, the calendar's own door, the database. Nothing is written down here
 *    a second time, so nothing here has to be changed when something gets ready.
 *  - `missing`: without it the part does nothing, however its switch is set. `partly`: the part works, and this of it doesn't yet.
 *  - It says names of settings, never a value. What can't be read counts as missing.
 *  - A part that isn't here lacks nothing but its switch.
 */

const logger = require('../../utils/logger');

const when = (is, text) => (is ? [text] : []);
const NO_CREDITS = 'Payments can\'t pay a credit yet.';
const tax = async () => {
  const { source } = require('./workTax');
  return { missing: when(typeof source.ask !== 'function' || typeof source.resolve !== 'function', 'The sales tax for this work can\'t be looked up yet, so no day of it can open.') };
};

const LACKS = {
  // Its own reasons, gate by gate, and whatever else it says it lacks.
  paid_routes: async () => {
    const paid = require('./paidRoutes');
    const { gates } = await paid.standing();
    return { missing: [...await paid.lacks?.() || [], ...gates.flatMap((gate) => [...gate.reasons, ...when(gate.no_new_day, gate.no_new_day)])] };
  },
  alarms: async () => { const why = require('./alarms').lacks(); return { missing: when(why, why) }; },
  pool: async () => {
    const { setting } = require('./pool');
    return { missing: when(!setting.areas().size, 'No area is named (CREW_DAY_POOL_AREAS).'), partly: when(!setting.crews().size, 'No crew is named (CREW_DAY_POOL_CREWS), so homes can say what works for them and no crew can open such a day.') };
  },
  match_watch: async () => {
    try { require('./watching').mustBeAllowed({ ...process.env, CREW_DAY_MATCH_WATCH: 'on' }); } catch (err) { return { missing: [err.message] }; }
    return {};
  },
  mixed_lengths: async () => ({ missing: when(!await require('./lengths').inDatabase(), 'The database doesn\'t count homes by their length yet.') }),
  package_driveways: tax,
  package_windows: tax,
  package_yards: tax,
  routes_at_once: async () => ({ missing: when(!await require('./busy').inDatabase(), 'The database doesn\'t know each worker\'s time yet (20261231130330).') }),
  calendar_sync: async () => require('./calendars').lacks(),
  season_plan: async () => {
    const plan = require('./seasonPlan');
    return { missing: when(typeof plan.RULES.source?.bill !== 'function', 'The plan\'s billing is missing.'),
      partly: [...when(!require('./funds').mayPromise(), `${NO_CREDITS} A plan would have no credits for homes.`), ...when(!plan.settings(), 'What a credit is isn\'t set (CREW_DAY_SEASON_CREDIT).')] };
  },
  sponsor: async () => ({ missing: [...when(!require('./funds').mayPromise(), NO_CREDITS), ...when(!require('./sponsors').settings(), 'A sponsor\'s terms aren\'t set, or its price doesn\'t cover them (CREW_DAY_SPONSOR_TERMS).')] }),
  pay_wallets: async () => ({ missing: when(!require('./wallets').proven().length, 'No wallet is listed as seen working on a real phone (CREW_DAY_WALLETS).') }),
  pay_bank: async () => ({ missing: [...when(!require('./debitBank').ready(), 'Payments can\'t take money from a bank account yet.'), ...when(require('./debits').most() === null, 'The most a bank account may pay for one visit isn\'t set (CREW_DAY_DEBIT_MOST).')] }),
};

/** { missing: [text], partly: [text] } for one part. */
async function of(key) {
  try {
    const { missing = [], partly = [] } = Object.hasOwn(LACKS, key) ? await LACKS[key]() : {};
    return { missing, partly };
  } catch (err) {
    logger.warn('crewDay.switch_not_checked', { part: key, error: err.message });
    return { missing: ['This couldn\'t be checked just now. Load the page again in a moment.'], partly: [] };
  }
}

module.exports = { of };
