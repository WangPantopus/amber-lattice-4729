'use strict';

/**
 * Every switch of Crew Days in one list (docs/product/crew-day/README.md). Each advanced part has one of its own, all of them off. The
 * founder sets them on the server; nothing here can.
 *
 * `pilot: false` is a part of the full product that has no place in the pilot. It stays off, whatever its setting says, until the founder allows
 * such parts at all, and staff read both. Two settings, both off, so that one never does the other's:
 *
 *   CREW_DAY_MORE_PARTS=on       the parts outside the pilot may be switched on, each by its own setting. The pilot's limits stay
 *   CREW_DAY_NO_PILOT_LIMITS=on  the pilot's limits end (./pilot.js says which). It switches on no part
 *
 * Code asks `on(key)` and never reads such a setting by itself.
 */

const pilot = require('./pilot');

const isOn = (name) => String(process.env[name] || '').trim() === 'on';
/** Whether the parts outside the pilot may be on. Before the founder sets it: read what stands at `routes_at_once`. */
const MORE = 'CREW_DAY_MORE_PARTS';
const morePartsMayBeOn = () => isOn(MORE);
/** The two settings above the parts, as staff read them. Neither does the other's. */
const FOUNDER = {
  more_parts: { setting: MORE, name: 'Parts outside the pilot may be on', text: 'Each still needs its own setting. The pilot\'s limits stay.' },
  no_pilot_limits: { setting: 'CREW_DAY_NO_PILOT_LIMITS', name: 'The pilot\'s limits end',
    text: 'Any crew, more kinds of work (which ones stand below), any weekday from 7 AM to 8 PM, up to 1,600 meters, and as many days a week as there are. The order of the trials, the founder\'s stage and the written "Every transaction was reconciled" are no longer asked. Still asked: the daily comparison of the money, the limit on what is outstanding, the stop at the loss limit and at a dispute, two people on duty, insurance, Washington, and the sales tax lookup for everything but gutter cleaning.' },
};
const PARTS = {
  paid_routes: { setting: 'CREW_DAY_PAID_ROUTES', name: 'Paid Crew Days', pilot: true, text: 'Anything new that is paid. The three gates come on top.' },
  alarms: { setting: 'CREW_DAY_ALARMS', name: 'Waking somebody', pilot: true, text: 'Calls to whoever is on duty. Without it no paid day opens.' },
  extras: { setting: 'CREW_DAY_PILOT_EXTRAS', name: 'Paid extra work', pilot: true, along: ['paid_routes'], text: 'Not on Trial A, whatever this says.' },
  tap_numbers: { setting: 'CREW_DAY_TAP_NUMBERS', name: 'A number for each payment tap', pilot: true, text: 'Only once no server from before it runs any more. Until then the apps go by the visit\'s own page after a lost answer.' },
  season: { setting: 'CREW_DAY_SEASON_REMINDERS', name: 'Reminders for the next season', pilot: true, text: 'Only to homes that asked for one.' },
  pool: { setting: 'CREW_DAY_POOL', name: 'A street\'s shared pool and "Works for me"', pilot: true, text: 'Free. Its areas and crews are settings of their own.' },
  offer_reasons: { setting: 'CREW_DAY_OFFER_REASONS', name: 'Why an offer fits, and orders to choose', pilot: true, text: 'Words and orders for a home that compares. It changes no offer.' },
  next_word: { setting: 'CREW_DAY_NEXT_WORD', name: 'Saying by when homes hear from us', pilot: true, text: 'Homes whose street has no offer yet read a time, and the clock keeps it when nobody here did. Off, only staff read one.' },
  match_watch: { setting: 'CREW_DAY_MATCH_WATCH', name: 'The matcher watching', pilot: true, text: 'Made-up or approved past examples only. It changes nothing, and never runs in production.' },
  another_day: { setting: 'CREW_DAY_ANOTHER_DAY', name: 'Another open day of the same crew', pilot: false, paid: true, text: 'Only with the home\'s own yes, and at the same total. Leave this off until it is decided how such a move counts: a home could count for two crews that each still need homes.' },
  reserve_first: { setting: 'CREW_DAY_RESERVE_FIRST', name: 'Reserving before the crew\'s yes', pilot: false, along: ['pool', 'paid_routes'] },
  match_me: { setting: 'CREW_DAY_MATCH_ME', name: '"Let Pantopus match me"', pilot: false, along: ['reserve_first'] },
  groups: { setting: 'CREW_DAY_GROUPS', name: 'Several days from one street', pilot: false, along: ['reserve_first'] },
  replacements: { setting: 'CREW_DAY_REPLACEMENTS', name: 'Another home in the place of one that left', pilot: false, along: ['reserve_first'] },
  mixed_lengths: { setting: 'CREW_DAY_MIXED_LENGTHS', name: 'Short and long homes on one day', pilot: false, paid: true, text: 'Takes effect once the database counts homes by their length.' },
  packages: { setting: 'CREW_DAY_PACKAGES', name: 'Packages, for gutters', pilot: false, paid: true, text: 'Each other kind of work has a switch of its own on top.' },
  package_driveways: { setting: 'CREW_DAY_PACKAGE_DRIVEWAYS', name: 'Packages for driveways', pilot: false, needs: ['packages'], text: 'Only once every app in use can say which photo shows what: one that can\'t is refused its report. No day opens before its sales tax is looked up.' },
  package_windows: { setting: 'CREW_DAY_PACKAGE_WINDOWS', name: 'Packages for windows', pilot: false, needs: ['packages'], text: 'Only once every app in use can say which photo shows what: one that can\'t is refused its report. No day opens before its sales tax is looked up.' },
  package_yards: { setting: 'CREW_DAY_PACKAGE_YARDS', name: 'Packages for yard work', pilot: false, needs: ['packages'], text: 'Only once every app in use can say which photo shows what: one that can\'t is refused its report. No day opens before its sales tax is looked up.' },
  least_proceeds: { setting: 'CREW_DAY_LEAST_PROCEEDS', name: 'A trip that needs a sum instead of a number of homes', pilot: false, built: false, held: true },
  accepts_itself: { setting: 'CREW_DAY_ACCEPTS_ITSELF', name: 'A crew\'s yes given beforehand', pilot: false, after_pilot: true, needs: ['calendar_sync'], along: ['groups'], text: 'To one offer, for what was on the screen. It opens the day as the crew\'s own tap does, from 8 AM to 6 PM. Switch it on only once every server runs the version that also has "Reserving without asking the crew again". Switched off, every such yes is over.' },
  calendar_sync: { setting: 'CREW_DAY_CALENDAR_SYNC', name: 'Calendars that keep themselves up to date', pilot: false, text: 'Switched off again, open days no longer look at anybody\'s calendar and may take more homes within a minute. Tell the crews first.', along: ['routes_at_once'] },
  instant: { setting: 'CREW_DAY_INSTANT', name: 'Reserving without asking the crew again', pilot: false, after_pilot: true, needs: ['calendar_sync'], along: ['groups'], text: 'Only on an offer whose crew allowed it, and that comes for one home too. Its calendar is read in that very tap. Not free, or unknown: the crew is asked. Switched off, every such yes is over.' },
  season_plan: { setting: 'CREW_DAY_SEASON_PLAN', name: 'A crew\'s plan for the season', pilot: false, text: 'Its months, statements and credits for homes. To end credits, stop their budget: with this off, promised ones wait too.' },
  sponsor: { setting: 'CREW_DAY_SPONSOR', name: 'A sponsor who pays credits', pilot: false, paid: true, text: 'To end one, stop its budget: with this off, promised credits wait too.' },
  pay_wallets: { setting: 'CREW_DAY_PAY_WALLETS', name: 'Apple Pay and Google Pay', pilot: false, paid: true, text: 'Only those that were seen working, by a setting of their own. Off, the card form is as it always was.' },
  pay_bank: { setting: 'CREW_DAY_PAY_BANK', name: 'Paying from a bank account', pilot: false, paid: true, text: 'Returning homes on trips that go ahead in any case, with a card held as cover. Off, what is under way still goes on.' },
  // 20261231130320 and 20261231130330 with their reader (./busy.js) are in the database before CREW_DAY_MORE_PARTS is set there or any day gets a team:
  // without 20261231130330 the database lets a team's route grow into an appointment that is there already.
  routes_at_once: { setting: 'CREW_DAY_ROUTES_AT_ONCE', name: 'More than one route at the same time', pilot: false, paid: true, text: 'Only once the database has 20261231130320 and 20261231130330, and the server reads them.' },
};

// `needs`: the part is off without these. `along`: it does nothing without these, and what is under way still goes on. Its own code asks for both.
// `paid`: it works on visits that somebody new books, so it has little to do while paid Crew Days are closed.
// `after_pilot`: it also waits until the pilot's limits have ended.
// `built: false`: nothing on the server asks for this switch yet. It stays off whatever its setting says, so whoever connects it takes this away. `held`: and nobody connects it before Pantopus has decided.
const HELD = 'On hold. Needs Pantopus\'s decision first.';
/** Whether the pilot keeps a part off, whatever its setting says. */
const keptOff = (part) => !part.pilot && !(morePartsMayBeOn() && (!part.after_pilot || pilot.setting.ended()));

/** Whether a part is on: set, allowed here, and with everything it needs. A key that isn't in the list is off. */
function on(key) {
  if (Object.hasOwn(PARTS, key) && PARTS[key].built === false) return false;
  const part = Object.hasOwn(PARTS, key) ? PARTS[key] : null;
  return Boolean(part) && isOn(part.setting) && !keptOff(part) && (part.needs || []).every(on);
}
/**
 * Whether each part could do anything once its switch is on, and what it lacks: key → { can_work, missing, partly, with_parts }. `missing` and `partly` come from the parts themselves
 * (./switchNeeds.js); `with_parts` are the other switches it has to be set together with.
 */
async function standing() {
  const own = new Map(await Promise.all(Object.keys(PARTS).map(async (key) => [key, await require('./switchNeeds').of(key)])));
  const others = (key) => [...(PARTS[key].needs || []), ...(PARTS[key].along || [])];
  const lacks = (key) => (PARTS[key].held ? [HELD] : [...(PARTS[key].built === false ? ['Nothing on the server asks for this switch yet.'] : []),
    ...(keptOff(PARTS[key]) ? [morePartsMayBeOn() ? 'It is never used in the pilot, and the pilot\'s limits still stand (CREW_DAY_NO_PILOT_LIMITS).' : `It is outside the pilot, and parts outside the pilot may not be on yet (${MORE}).`] : []), ...own.get(key).missing,
    ...others(key).filter((one) => lacks(one).length).map((one) => `It works only together with "${PARTS[one].name.replaceAll('"', '')}", and that can't work yet.`)]);
  // What another part can't do yet, this one can't either.
  const partly = (key) => (PARTS[key].held ? [] : [...new Set([...own.get(key).partly, ...others(key).flatMap(partly), ...(PARTS[key].paid && (lacks('paid_routes').length || !on('paid_routes')) ? ['Nobody new can book while "Paid Crew Days" is closed.'] : [])])]);
  return new Map(Object.keys(PARTS).map((key) => [key, { can_work: !lacks(key).length, missing: lacks(key), partly: partly(key), with_parts: others(key).map((one) => ({ key: one, name: PARTS[one].name, on: on(one) })) }]));
}

/** GET /api/admin/street-days/switches: { parts, pilot, founder }. Names of settings and whether they are on, never a value. */
async function page() {
  const [stands, ended] = await Promise.all([standing(), require('./switchNeeds').withoutLimits()]);
  const parts = Object.entries(PARTS).map(([key, part]) => {
    const [set, works] = [isOn(part.setting), on(key)];
    const without = [...(part.needs || []).filter((one) => !on(one)).map((one) => PARTS[one].name), ...(part.built === false ? ['its own code on the server'] : [])];
    const why = works || !set ? null : part.held ? `It is set, and stays off. ${HELD}` : keptOff(part) ? 'It is set, but the pilot doesn\'t have it.' : `It is set, but needs: ${without.join(', ')}.`;
    return { key, name: part.name, setting: part.setting, set, on: works, in_pilot: part.pilot, text: part.text || null, why, ...stands.get(key) };
  });
  const founder = Object.entries(FOUNDER).map(([key, one]) => ({ key, ...one, set: isOn(one.setting), partly: [], ...(key === 'no_pilot_limits' ? ended : {}) }));
  return { parts, pilot: pilot.configured(), founder };
}

module.exports = { PARTS, on, page };
