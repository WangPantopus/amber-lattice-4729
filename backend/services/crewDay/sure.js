'use strict';

/**
 * Going ahead before the minimum: which homes a crew can count on (rules.sure), and what its page says about them. The step that confirms
 * counts them again (crew_day_confirm_early).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const { count } = require('./words');

/** The homes a crew can count on, and those whose card was refused: { homes, fixing, fixing_text, text }. `text`: for a crew that was about to confirm with another number. */
function sureHomes(day, rows) {
  const homes = rows.filter((b) => !rules.asking(b) && rules.sure(b)).length;
  const refused = rows.filter(rules.cardRefused);
  const times = [...new Set(refused.map((b) => b.hold_fix_by).filter(Boolean))].sort();
  // Each has its own time once a day goes ahead; before that there is one for everybody.
  const last = times.length ? rules.formatDeadline(times[times.length - 1], day.timezone) : null;
  const one = refused.length === 1;
  const fixing = !refused.length ? null : `${one ? `${homes ? 'One more home' : 'One home'} is fixing its card. It joins if its card works` : `${refused.length} ${homes ? 'more ' : ''}homes are fixing their cards. Each joins if its card works`}${last ? `${times.length > 1 ? ', the last' : ''} by ${last}` : ''}.`;
  const text = `${homes ? `${count(homes, 'home is', 'homes are')} sure now.` : 'No home is sure right now.'}${fixing ? ` ${fixing}` : ''}${homes ? ' Look again, then confirm if it\'s still right for you.' : ''}`;
  return { homes, fixing: refused.length, fixing_text: fixing, text };
}
/** What the crew's button to go ahead early says, its sheet, and what goes back with the tap (`homes`). Null when no home is sure. */
function confirmWith(day, rows) {
  const { homes, fixing, fixing_text: text } = sureHomes(day, rows);
  return homes ? { homes, button: `Confirm with ${count(homes, 'home')}`, title: `Go ahead with ${count(homes, 'home')}?`, fixing, fixing_text: text } : null;
}

const { CrewDayError } = rules;
const NO_FUNCTION = ['PGRST202', '42883'];
const rowsOf = async (day) => (await store.bookingsByDay([day.id])).get(String(day.id));

/**
 * The same answers as crew_day_confirm_early, for a database that doesn't have it yet (20261231123935): the homes are counted right before the day is
 * confirmed. A card that is refused in the moment between the two is still counted. Only that file closes this moment; with it nothing comes here.
 */
async function confirmWithout(day, homes) {
  const now = await store.getDay(day.id);
  if (now.confirmed_at) return 'already';
  if (now.status !== 'open' || !now.decide_by || Date.parse(now.decide_by) <= Date.now()) return 'closed';
  const { homes: sure, fixing } = sureHomes(now, await rowsOf(now));
  if (!sure || (homes === null ? fixing > 0 : sure < homes)) return 'fewer';
  const at = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ confirmed_at: at, confirmed_by: 'crew', updated_at: at }).eq('id', day.id).eq('status', 'open').is('confirmed_at', null).gt('decide_by', at).select('id').maybeSingle();
  if (error) throw store.unavailable('confirm', error);
  if (data) return 'confirmed';
  return (await store.getDay(day.id)).confirmed_at ? 'already' : 'closed';
}

/** Confirms the day for the homes its crew was shown (`homes`, null from an app that doesn't say), and answers with it as it stands then. */
async function confirm(day, homes) {
  if (homes !== null && !(Number.isInteger(homes) && homes >= 0 && homes <= rules.CAPACITY.max)) throw new CrewDayError(400, 'INVALID', 'Refresh this page and try again.', { field: 'homes' });
  let answer = null;
  // A home that is being changed this very moment, for example by its bank: asked again shortly, a few times.
  for (const pause of [0, 150, 400]) {
    if (pause) await new Promise((next) => { setTimeout(next, pause); }); // eslint-disable-line no-await-in-loop
    const { data, error } = await supabaseAdmin.rpc('crew_day_confirm_early', { p_day_id: day.id, p_homes: homes }); // eslint-disable-line no-await-in-loop
    if (error && ![...NO_FUNCTION, '55P03'].includes(error.code)) throw store.unavailable('confirm', error);
    answer = NO_FUNCTION.includes(error?.code) ? await confirmWithout(day, homes) : data; // eslint-disable-line no-await-in-loop
    if (answer) break;
  }
  if (answer === 'closed') throw new CrewDayError(409, 'DAY_NOT_OPEN', "This day can't be confirmed now.");
  if (answer === 'fewer') {
    const now = sureHomes(day, await rowsOf(day));
    throw new CrewDayError(409, 'HOMES_CHANGED', now.text, { homes: now.homes, fixing: now.fixing });
  }
  if (!answer) throw new CrewDayError(409, 'CHANGED', 'This Crew Day just changed. Refresh and try again.');
  return store.getDay(day.id);
}

module.exports = { sureHomes, confirmWith, confirm };
