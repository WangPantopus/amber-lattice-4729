'use strict';

/**
 * What each part of Crew Days still lacks before its switch could do anything, for staff's list of switches (./switches.js).
 *
 *  - Each answer asks what the part itself goes by, at that moment: the payment code's own yes, the calendar's own door, the database. Nothing is written down here
 *    a second time, so nothing here has to be changed when something gets ready.
 *  - `missing`: without it the part does nothing, however its switch is set. `partly`: the part works, and this of it doesn't yet.
 *  - Each part is asked as if its own switch were on, so that what is missing can be read before it is set.
 *  - It says names of settings, never a value. What can't be read counts as missing, and is said to be unread.
 *  - A part that isn't here lacks nothing but its switch.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const when = (is, text) => (is ? [text] : []);
const NO_TABLE = ['42P01', 'PGRST205'];
/** Whether the database has these tables. Throws when it doesn't answer. */
async function hasTables(...names) {
  const answers = await Promise.all(names.map((name) => supabaseAdmin.from(name).select('id').limit(1)));
  const unread = answers.find(({ error }) => error && !NO_TABLE.includes(error.code));
  if (unread) throw new Error(unread.error.message);
  return answers.every(({ error }) => !error);
}
const NO_CREDITS = 'Payments can\'t pay a credit yet.';
const tax = async () => {
  const { source } = require('./workTax');
  return { missing: when(typeof source.ask !== 'function' || typeof source.resolve !== 'function', 'The sales tax for this work can\'t be looked up yet, so no day of it can open.') };
};

const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);
/** The kinds of work that stay closed without the pilot's limits, and why: [text]. */
function closedWithoutLimits() {
  const closed = require('./packages').closedKinds();
  const named = closed.filter((key) => key !== 'other').map((key) => require('./rules').SERVICES[key].label);
  return [...when(named.length, `Closed: ${listed(named)}. Nobody can confirm here yet that a crew's insurance covers them.`), ...when(closed.includes('other'), 'Closed: "Something else", since it names no kind of work.')];
}

const LACKS = {
  // Its own reasons, gate by gate, and whatever else it says it lacks. While its switch is off it works out no gate, so that is done here from the same answers.
  paid_routes: async () => {
    const [paid, gates, lost, pilot] = [require('./paidRoutes'), require('./gates'), require('./lostHolds'), require('./pilot')];
    const now = await paid.standing();
    const three = now.config.on ? now.gates : gates.all({ config: now.config, stopped: now.stopped, alarm: await require('./alarms').readiness(), product: await gates.product(),
      full: !now.config.missing.length && now.outstanding_cents >= now.ceiling_cents ? 'There is no room for more at risk.' : null, untold: lost.reason(await lost.unsettled()) });
    const limits = !pilot.setting.ended() ? [...pilot.configured().missing, ...when(!require('./trials').allowed(), 'No trial is allowed yet (CREW_DAY_PILOT_STAGE).')] : [];
    return { missing: [...await paid.lacks?.() || [], ...three.flatMap((gate) => [...gate.reasons, ...when(gate.no_new_day, gate.no_new_day)]), ...limits] };
  },
  alarms: async () => { const why = require('./alarms').lacks(); return { missing: when(why, why) }; },
  pool: async () => {
    const { setting } = require('./pool');
    return { missing: [...when(!await hasTables('CrewDayAcceptance'), 'The database doesn\'t keep what works for a home yet.'), ...when(!setting.areas().size, 'No area is named (CREW_DAY_POOL_AREAS).')], partly: when(!setting.crews().size, 'No crew is named (CREW_DAY_POOL_CREWS), so homes can say what works for them and no crew can open such a day.') };
  },
  reserve_first: async () => ({ missing: when(!await hasTables('CrewDayReservation', 'CrewDayReservationOption'), 'The database doesn\'t keep such reservations yet.') }),
  match_watch: async () => {
    try { require('./watching').mustBeAllowed({ ...process.env, CREW_DAY_MATCH_WATCH: 'on' }); } catch (err) { return { missing: [err.message] }; }
    return {};
  },
  mixed_lengths: async () => ({ missing: when(!await require('./lengths').inDatabase(), 'The database doesn\'t count homes by their length yet.') }),
  tax_added: async () => { const { source } = require('./workTax'); return { missing: [...when(typeof source.ask !== 'function', 'The sales tax of a street isn\'t looked up yet, so such a day can\'t open.'), ...when(typeof source.price !== 'function', 'The sales tax of a home\'s address isn\'t looked up yet, so no home would get a total.')] }; },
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
    return { missing: ['This can\'t be read right now. Load the page again in a minute.'], partly: [] };
  }
}

/** What stays closed or as it was once the pilot's limits end, for staff beside that setting: { partly, open_days }. `open_days` is null while the database doesn't say. */
async function withoutLimits() {
  const kinds = require('./packages').askedKinds().map((key, i) => { const { label } = require('./rules').SERVICES[key]; return i ? label.toLowerCase() : label; });
  const open = () => supabaseAdmin.from('CrewDay').select('id', { count: 'exact', head: true }).in('status', ['open', 'in_progress']).eq('pilot->>payout_rules', '1');
  const [{ missing }, all, free] = await Promise.all([tax(), open(), open().eq('pilot->>no_limits', 'true')]);
  const unread = all.error || free.error;
  if (unread) logger.warn('crewDay.open_days_not_counted', { error: unread.message });
  return { partly: ['Only gutter cleaning opens on the crew\'s own word for its sales tax.', ...when(kinds.length, `Only with the packages, where the crew confirms its insurance: ${kinds.length ? listed(kinds) : ''}.${missing.length ? ' Not yet: their sales tax can\'t be looked up.' : ''}`), ...closedWithoutLimits()],
    open_days: unread ? null : { with_limits: all.count - free.count, without_limits: free.count } };
}

module.exports = { of, withoutLimits };
