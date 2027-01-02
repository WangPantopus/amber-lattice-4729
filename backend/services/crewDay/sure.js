'use strict';

/**
 * Going ahead before the minimum: which homes a crew can count on (rules.sure), and what its page says about them. The step that confirms
 * counts them again (crew_day_confirm_early).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const { count } = require('./words');

/** What the crew reads of a home that reserved and isn't one of the stops that stand now (rules.offRoute). Why is the home's affair: no word, key or time here tells it. */
const NOT_YET = 'Isn\'t on the route yet';
/** What to do about it meanwhile. It goes by the day and the visit's date alone, so it is the same for every reason. Nothing once that date is over. */
function lookAgain(date, day, now = new Date()) {
  if (day.commitment === 'conditional' && !day.confirmed_at) return ' Look again before the day is decided.';
  if (date < rules.todayIn(day.timezone, now)) return '';
  return ` Look again ${now < require('./access').eveningBefore(date, day.timezone) ? 'the evening before' : 'before you go there'}.`;
}
/** `reach` false: whoever drives said that they can't come there today, so nobody is told to look again before they go. */
const keepsText = (b, day, { reach = true } = {}) => (reach ? `It keeps its spot for now.${lookAgain(b.service_date, day)}` : 'You can\'t reach it today. Offer another time. It keeps its spot for now.');
/** The same of several at once, by the first of their dates that is still to come. */
function offText(homes, day) {
  if (!homes.length) return null;
  const dates = homes.map((b) => b.service_date).sort();
  return `${count(homes.length, 'home isn\'t', 'homes aren\'t')} on the route yet. ${homes.length === 1 ? 'It keeps its spot' : 'They keep their spots'} for now.${lookAgain(dates.find((date) => date >= rules.todayIn(day.timezone)) || dates[0], day)}`;
}
/** The answer to a step at such a home: one for every reason. A home that its page shows on the route (rules.offRoute) never reads here that it isn't. */
const notOnRouteYet = (b) => new rules.CrewDayError(409, 'NOT_ON_ROUTE_YET', !rules.offRoute(b) ? 'This can\'t be sent right now. Please try again a little later.' : 'This home isn\'t on the route yet. Go on to the next home, or try again later.');

/** For Pantopus's staff alone. Of homes whose bank hasn't answered about a change of cards, and of those whose hold somebody at Pantopus looks into: what the crew may know, and until when their places wait. */
function waitingText(waiting, day) {
  if (!waiting.length) return null;
  const { bankTook } = require('./again');
  const silent = waiting.filter((b) => !bankTook(b));
  const looked = waiting.length - silent.length;
  const last = silent.map((b) => rules.bankUntil(b, day)).sort().pop();
  return [silent.length ? `${silent.length === 1 ? 'One home waits for its bank. It joins if its card holds' : `${silent.length} homes wait for their banks. Each joins if its card holds`} by ${rules.formatDeadline(last, day.timezone)}.` : null,
    looked ? `Pantopus is looking into the card ${looked === 1 ? 'of one home' : `of ${looked} homes`}.` : null].filter(Boolean).join(' ');
}
/** For staff too: homes whose hold is lost while their bank says nothing. No time runs out for them: once it has answered, each confirms its card again (./money.js, finishLost). */
function lostText(lost) {
  const looked = lost.filter(require('./again').lookedInto).length;
  const silent = lost.length - looked;
  return [silent ? `${silent === 1 ? 'The hold of one home is lost, and its bank hasn\'t said yet whether anything of it stands. Then the home confirms its card again' : `The holds of ${silent} homes are lost, and their banks haven't said yet whether anything of them stands. Then each home confirms its card again`}.` : null,
    looked ? `Pantopus is looking into the lost hold ${looked === 1 ? 'of one home' : `of ${looked} homes`}.` : null].filter(Boolean).join(' ');
}
/** The homes a crew can count on, and those that aren't on the route yet: { homes, fixing, fixing_text, text }. `text`: for a crew that was about to confirm with another number. `staff`: with the reasons. */
function sureHomes(day, rows, { noCount = false, staff = false } = {}) {
  const homes = rows.filter((b) => !rules.asking(b) && rules.sure(b)).length;
  const off = rows.filter(rules.notHeld);
  const fixing = staff ? reasonsOf(rows, homes, day) : offText(off, day);
  const next = noCount && fixing ? 'You can\'t confirm early here until every home is on the route.' : homes ? "Look again, then confirm if it's still right for you." : null;
  const text = [homes ? `${count(homes, 'home is', 'homes are')} sure now.` : 'No home is sure right now.', fixing, next].filter(Boolean).join(' ');
  return { homes, fixing: off.length, fixing_text: fixing, text };
}
function reasonsOf(rows, homes, day) {
  // Those whose bank owes an answer can do nothing themselves, and no time of their own runs (rules.bankUntil).
  const waiting = rows.filter(rules.waitsForBank);
  const lost = rows.filter((b) => rules.holdLost(b) && !rules.waitsForBank(b));
  const refused = rows.filter((b) => rules.notHeld(b) && !rules.waitsForBank(b) && !rules.holdLost(b));
  const times = [...new Set(refused.map((b) => b.hold_fix_by).filter(Boolean))].sort();
  // Each has its own time once a day goes ahead; before that there is one for everybody.
  const last = times.length ? rules.formatDeadline(times[times.length - 1], day.timezone) : null;
  const one = refused.length === 1;
  const mends = !refused.length ? null : `${one ? `${homes ? 'One more home' : 'One home'} is fixing its card. It joins if its card works` : `${refused.length} ${homes ? 'more ' : ''}homes are fixing their cards. Each joins if its card works`}${last ? `${times.length > 1 ? ', the last' : ''} by ${last}` : ''}.`;
  return [mends, waitingText(waiting, day), lostText(lost)].filter(Boolean).join(' ') || null;
}
/** What the crew's button to go ahead early says, its sheet, and what goes back with the tap (`homes`). Null when no home is sure. */
function confirmWith(day, rows) {
  const { homes, fixing, fixing_text: text } = sureHomes(day, rows);
  return homes ? { homes, button: `Confirm with ${count(homes, 'home')}`, title: `Go ahead with ${count(homes, 'home')}?`, fixing, fixing_text: text } : null;
}

const { CrewDayError } = rules;
const NO_FUNCTION = ['PGRST202', '42883'];
const rowsOf = async (day) => (await store.bookingsByDay([day.id])).get(String(day.id));

/** Confirms the day for the homes its crew was shown (`homes`, null from an app that doesn't say), and answers with it as it stands then. */
async function confirm(day, homes) {
  if (homes !== null && !(Number.isInteger(homes) && homes >= 0 && homes <= rules.CAPACITY.max)) throw new CrewDayError(400, 'INVALID', 'Refresh this page and try again.', { field: 'homes' });
  let answer = null;
  // A home that is being changed this very moment, for example by its bank: asked again shortly, a few times.
  for (const pause of [0, 150, 400]) {
    if (pause) await new Promise((next) => { setTimeout(next, pause); }); // eslint-disable-line no-await-in-loop
    const { data, error } = await supabaseAdmin.rpc('crew_day_confirm_early', { p_day_id: day.id, p_homes: homes }); // eslint-disable-line no-await-in-loop
    if (error && error.code !== '55P03') {
      // A lost reply may hide a successful confirmation. Only the function can safely make a new one.
      const latest = await store.getDay(day.id); // eslint-disable-line no-await-in-loop
      if (latest?.confirmed_at) return latest;
      if (NO_FUNCTION.includes(error.code)) throw new CrewDayError(503, 'UNAVAILABLE', "We can't confirm this Crew Day early right now. Please try again later.");
      throw store.unavailable('confirm', error);
    }
    answer = data;
    if (answer) break;
  }
  if (answer === 'closed') throw new CrewDayError(409, 'DAY_NOT_OPEN', "This day can't be confirmed now.");
  if (answer === 'fewer') {
    const now = sureHomes(day, await rowsOf(day), { noCount: homes === null });
    throw new CrewDayError(409, 'HOMES_CHANGED', now.text, { homes: now.homes, fixing: now.fixing });
  }
  if (!answer) throw new CrewDayError(409, 'CHANGED', 'This Crew Day just changed. Refresh and try again.');
  return store.getDay(day.id);
}

module.exports = { sureHomes, confirmWith, confirm, NOT_YET, keepsText, notOnRouteYet };
