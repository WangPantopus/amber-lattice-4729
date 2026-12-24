'use strict';

/**
 * A request for a table as each side reads it (15-friends-and-plans-contract.md, sections 6.3, 6.4 and 12). The café sees a first
 * name, how many people, the day and the time: never the plan, who else comes, a photo, or an id of the person.
 */

const { DateTime } = require('luxon');
const { iso, dayWords, daysFrom, monthDay, fullClock, capital } = require('../ai/plainTimes');

const PROMISE = (name) => `This is a promise between you and ${name}. Nothing is charged.`;
const button = (kind, label, id, extra = {}) => ({ kind, label, style: 'plain', request_id: id, ...extra });

const inZone = (at, zone) => DateTime.fromISO(at, { zone });
const clock = (at) => (at.hour === 12 && at.minute === 0 ? 'noon' : at.hour === 0 && at.minute === 0 ? 'midnight' : fullClock(at));

/** The clock of the café: { when, day, until } say a moment as "Saturday at 9:00 AM" or "today at noon". */
function clockOf(zone, now) {
  const local = DateTime.fromMillis(now, { zone });
  const day = (at) => dayWords(inZone(at, zone), local);
  return {
    day, when: (at) => `${day(at)} at ${clock(inZone(at, zone))}`, When: (at) => capital(`${day(at)} at ${clock(inZone(at, zone))}`),
    // Beside a weekday the date is said too once it is a week or more away.
    onDay: (at) => (daysFrom(inZone(at, zone), local) <= 1 ? day(at) : `on ${day(at)}`), time: (at) => clock(inZone(at, zone)), date: (at) => monthDay(inZone(at, zone), local),
  };
}

/** What the person reads. `state` is how it stands now; `plan`: { id, starts_at, there, friends } of their plan while it goes on, or null. */
function forPerson(row, { state, name, place, plan = null, now }) {
  const { outcome, id } = row;
  const say = clockOf(outcome.zone, now);
  const { people } = outcome;
  // A café with several places: which one it was.
  const spot = place && place !== name ? `, ${place}` : '';
  const elsewhere = button('table_elsewhere', 'Ask somewhere else', id, { plan_id: outcome.plan_id, at: iso(outcome.at), people });
  const base = {
    id, state, business: { id: row.subject.id, name }, location: { id: outcome.location_id, name: place },
    at: iso(outcome.at), people, plan_id: outcome.plan_id || null, ends_at: ['asked', 'held', 'other_time'].includes(state) ? iso(state === 'asked' ? outcome.answer_by : outcome.hold_until) : null,
  };
  const out = (title, line, facts = [], actions = []) => ({ ...base, title, line, facts, actions });
  switch (state) {
    case 'asked':
      return out(`Waiting for ${name} until ${say.when(outcome.answer_by)}`, `A table for ${people}, ${say.when(outcome.at)}${spot}`, ["If they don't answer, the request ends."], [button('table_withdraw', 'Take it back', id)]);
    case 'held':
      return out(`${name} is holding a table for ${people}`, `${say.When(outcome.at)}${spot}`, [`Until ${say.when(outcome.hold_until)}. Do you want it?`, PROMISE(name)],
        [button('table_take', 'Take it', id, { style: 'filled' }), button('table_let_go', 'Let it go', id)]);
    case 'other_time':
      return { ...out(`${name} offers ${say.time(outcome.offered)} instead`, `${say.When(outcome.offered)}, for ${people}. You asked for ${say.time(outcome.at)}.`, [`Until ${say.when(outcome.hold_until)}.`, PROMISE(name)],
        [button('table_take', 'Take it', id, { style: 'filled' }), button('table_let_go', 'No, thanks', id)]), offered_at: iso(outcome.offered) };
    case 'taken': {
      // After another time the plan still says the old one, and so do the friends' pages.
      const move = plan && outcome.was_at && Date.parse(plan.starts_at) === Date.parse(outcome.was_at)
        ? [{ kind: 'plan_change', label: `Change the plan to ${say.time(outcome.at)}`, style: 'filled', plan_id: plan.id, starts_at: iso(outcome.at) }] : [];
      return out(`Your table is set: ${say.when(outcome.at)}`, `${name}, for ${people}${spot}`, [...(move.length ? [`Your plan still says ${say.time(outcome.was_at)}.`] : []), PROMISE(name)], [...move, button('table_let_go', "I don't need it any more", id)]);
    }
    case 'said_no': return out(`${name} can't this time`, `You asked for a table for ${people}, ${say.when(outcome.at)}.`, [], [elsewhere]);
    case 'no_answer': return out(`${name} didn't answer`, `You asked for a table for ${people}, ${say.when(outcome.at)}.`, [], [elsewhere]);
    case 'let_go': return out('You let the table go', `${name}, ${say.when(outcome.at)}`);
    case 'withdrawn': return out('Taken back', `${name}, ${say.when(outcome.at)}`);
    case 'fell_through':
      return out(`${name} can't hold your table`, plan?.there && plan.friends ? friendsLine(plan.friends, say, iso(plan.starts_at)) : `It was for ${people}, ${say.when(outcome.at)}.`,
        plan ? ['No one is told until you see the message.'] : [], plan ? lostActions(plan, id, elsewhere) : [elsewhere]);
    default: return out('The day of this table has passed', `${name}, ${say.when(outcome.at)}`);
  }
}

const friendsLine = (count, say, at) => `Your ${count === 1 ? 'friend thinks' : `${count} friends think`} you're meeting there ${/^(today|tomorrow)$/.test(say.day(at)) ? say.day(at) : `on ${say.day(at)}`} at ${say.time(at)}.`;
const lostActions = (plan, requestId, elsewhere) => [
  { kind: 'plan_tell_open', label: 'Tell them', style: 'filled', plan_id: plan.id, about: 'table', request_id: requestId },
  // A plan that meets somewhere else stays there.
  plan.there ? { kind: 'plan_change', label: 'Find another place first', style: 'plain', plan_id: plan.id, place: true } : elsewhere,
];

/** What the café reads, or null when there is nothing left for it to see. `may.stop`: this person may turn requests off. */
function forCafe(row, { state, firstName, place, hold, may = {}, now }) {
  const { outcome, id } = row;
  const say = clockOf(outcome.zone, now);
  const { people } = outcome;
  const base = { id, state, title: `A table for ${people}`, line: say.When(outcome.at), from: `${firstName}, group of ${people}`, place, at: iso(outcome.at), time_zone: outcome.zone, note: null, actions: [] };
  const answer = (kind, label, value, extra = {}) => button(kind, label, id, { answer: value, ...extra });
  const takeBack = Date.parse(outcome.at) > now ? [answer('table_take_back', "We can't hold it any more", 'take_back')] : [];
  switch (state) {
    case 'asked':
      return {
        ...base, title: `A table for ${people}?`, answer_line: `Please answer by ${say.when(outcome.answer_by)}`, nothing_line: `If you do nothing, the request ends ${say.when(outcome.answer_by)}.`,
        hold_until: iso(hold), hold_until_line: say.When(hold), stop_line: may.stop ? null : 'Whoever manages your page can turn these off.',
        actions: [answer('table_hold', "Yes, we'll hold it", 'hold', { style: 'filled' }), answer('table_other_time', 'Offer another time', 'other_time'), answer('table_no', "We can't", 'no'),
          ...(may.stop ? [answer('table_stop', 'Stop getting requests like this', 'stop')] : [])],
      };
    case 'held': return { ...base, note: `Held for ${firstName} until ${say.when(outcome.hold_until)}`, actions: takeBack };
    case 'other_time': return { ...base, note: `You offered ${say.time(outcome.offered)}. ${firstName} can say yes until ${say.when(outcome.hold_until)}.`, actions: takeBack };
    case 'taken': return { ...base, note: `${firstName}, ${people} people, ${say.when(outcome.at)}`, actions: takeBack };
    case 'no_answer': return { ...base, note: 'This request has ended' };
    case 'let_go': return { ...base, note: `${firstName} doesn't need the table` };
    case 'fell_through': return { ...base, note: `You let ${firstName} know` };
    default: return null;
  }
}

module.exports = { forPerson, forCafe, clockOf, friendsLine, lostActions, inZone };
