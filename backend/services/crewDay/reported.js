'use strict';

/**
 * A home's report that waits for its crew's answer, as the crew reads it: under "Needs a reply" on the board and the day's page, and named at the top of that page. On the route and on
 * its own page such a home is finished work all the same.
 */

const rules = require('./rules');

/** What the crew has to do about it, or null: it is somebody else's turn, or there is nothing to answer. */
function turnOf(b, day) {
  const turn = require('./caseFile').facts(b, day, 'crew').next;
  return turn?.who === 'you' ? turn : null;
}
/** The home on the crew's list. `state` as in ./words.js, crewHome. */
function home(b, day, state, line) {
  const turn = turnOf(b, day);
  if (!turn) return state('reported', 'Problem reported', 'warn', line);
  return { ...state('needs_reply', 'Problem reported', 'warn', `${turn.by_text ? `Answer ${turn.by_text}.` : turn.text} ${line}`, b.problem_due_at), finished: true };
}
/** The same home where finished work and open stops are told apart. */
function asFinished(given) {
  const { finished, ...state } = given;
  return finished ? { ...state, group: 'reported' } : given;
}

/** Where the whole day stands (./words.js, crewDay), with what waits for an answer said first. */
function onDay(state, day, rows) {
  if (!['in_progress', 'wrapping_up', 'done'].includes(state.key)) return state;
  const theirs = rows.filter((b) => b.problem_status === 'open' && ['done', 'paid'].includes(b.status) && require('./words').crewHome(b, day).finished);
  if (!theirs.length) return state;
  const first = theirs.map((b) => b.problem_due_at).filter((at) => at && Date.parse(at) > Date.now()).sort()[0];
  return { ...state, reported: true, tone: 'warn', body: `${theirs.length === 1 ? '1 home' : `${theirs.length} homes`} reported a problem. ${first ? `Answer by ${rules.formatDeadline(first, day.timezone)}.` : 'The time to answer is over. You can still answer.'} ${state.body}` };
}

/** Whether a day on the crew's board waits for an answer to a report. A day that is over does so too, up to two weeks after the charge. */
const waits = (card) => card.state.reported === true;

module.exports = { home, asFinished, onDay, waits };
