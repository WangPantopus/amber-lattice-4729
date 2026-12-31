'use strict';

/**
 * Going ahead before the minimum: which homes a crew can count on (rules.sure), and what its page says about them. The step that confirms
 * counts them again (crew_day_confirm_early).
 */

const rules = require('./rules');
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

module.exports = { sureHomes, confirmWith };
