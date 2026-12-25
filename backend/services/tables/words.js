'use strict';

/**
 * A request for a table as each side reads it (15-friends-and-plans-contract.md, sections 6.3, 6.4 and 12). The café sees a first
 * name, how many people, the day and the time: never the plan, who else comes, a photo, or an id of the person.
 */

const { DateTime } = require('luxon');
const { iso, dayWords, daysFrom, monthDay, fullClock, capital } = require('../ai/plainTimes');

const PROMISE = (name) => `This is a promise between you and ${name}. Nothing is charged.`;
const button = (kind, label, id, extra = {}) => ({ kind, label, style: 'plain', request_id: id, ...extra });

const keepButton = (id, change) => button('table_keep', 'Keep it', id, { change });

const inZone = (at, zone) => DateTime.fromISO(at, { zone });
const clock = (at) => (at.hour === 12 && at.minute === 0 ? 'noon' : at.hour === 0 && at.minute === 0 ? 'midnight' : fullClock(at));

/**
 * The clock of the café: { when, day, until } say a moment as "Saturday at 9:00 AM" or "today at noon". `reader`: the time zone of
 * whoever reads it, when that isn't the café's own team. Where their clocks differ at that moment, today and tomorrow could be another
 * day for them: then it is "Friday, January 8 at 10:00 PM their time".
 */
function clockOf(zone, now, reader = null) {
  const local = DateTime.fromMillis(now, { zone });
  const theirs = (at) => { const here = inZone(at, zone); return Boolean(reader) && here.offset !== here.setZone(reader).offset; };
  const dated = (at) => `${inZone(at, zone).toFormat('cccc')}, ${monthDay(inZone(at, zone), local)}`;
  const day = (at) => (theirs(at) ? dated(at) : dayWords(inZone(at, zone), local));
  const time = (at) => clock(inZone(at, zone));
  const when = (at) => `${day(at)} at ${time(at)}${theirs(at) ? ' their time' : ''}`;
  return {
    day, time, when, When: (at) => capital(when(at)), theirs,
    // For what others read, maybe the next morning: never "today" or "tomorrow".
    onNamedDay: (at) => `on ${daysFrom(inZone(at, zone), local) > 6 ? dated(at) : inZone(at, zone).toFormat('cccc')}`,
    // Beside a weekday the date is said too once it is a week or more away.
    onDay: (at) => (!theirs(at) && daysFrom(inZone(at, zone), local) <= 1 ? day(at) : `on ${day(at)}`), date: (at) => monthDay(inZone(at, zone), local),
    // Two different Saturdays beside each other both have their dates.
    beside: (at, other) => (inZone(at, zone).weekday === inZone(other, zone).weekday && !inZone(at, zone).hasSame(inZone(other, zone), 'day') && Math.abs(daysFrom(inZone(at, zone), local)) > 1
      ? `${dated(at)} at ${time(at)}${theirs(at) ? ' their time' : ''}` : when(at)),
  };
}

/** Which of a café's places, beside its name: ", Camas" for "Alder Cup, Camas", ", Downtown" for "Downtown". Empty for its only one. */
function whichOf(name, place) {
  if (!place || place === name) return '';
  const named = place.toLowerCase().startsWith(name.toLowerCase()) && /^[\s,·–-]/.test(place.slice(name.length));
  return `, ${named ? place.slice(name.length).replace(/^[\s,·–-]+/, '') : place}`;
}

/**
 * What the table's page says first when its plan has moved (contract, 6.3): { line, note, at, ask, take }, the last two its buttons' words. `cant`: why the café can't be asked
 * for the new time, a sentence, or null with the switch off; `may`: whether it can.
 */
function movedOf({ state, table, plan, say, may, cant }) {
  const sameDay = say.day(plan) === say.day(table);
  const full = (at) => (sameDay ? say.time(at) : `${say.day(at)} at ${say.time(at)}`);
  const back = state === 'asked' ? `Your request for ${full(table)}` : `The table ${sameDay ? '' : `${say.onDay(table)} `}at ${say.time(table)}`;
  return {
    // The day is always there: it stands beside "Take it" on other screens too.
    line: `Your plan ${sameDay ? `${say.onDay(plan)} is` : `is ${say.onDay(plan)}`} at ${say.time(plan)} now${say.theirs(plan) ? ', their time' : ''}. ${state === 'asked' ? 'You asked' : 'This table is'} for ${full(table)}.`,
    note: may ? `${back} goes back when you ask.` : cant,
    at: iso(plan), ask: may ? `Ask for ${full(plan)} instead` : null, take: `Take it for ${full(table)}`,
  };
}

/**
 * A table that doesn't fit its plan any more (contract, 6.8): { title, subtitle, line, why }. `kind`: `time`, the plan is at another time
 * now; `still`, they took another time and the plan says the old one; `place`; `began`, changed and its time has come; `gone`, canceled. `why`: what became of the plan, a
 * sentence without its period. `where`: "at Crown Park", "online".
 */
function unfitOf({ kind, title, where, name, spot, people, table, plan, say }) {
  const theirs = plan && say.theirs(plan) ? ', their time' : '';
  const sameDay = Boolean(plan) && say.day(plan) === say.day(table);
  const at = plan && `${sameDay ? '' : `${say.onDay(plan)} `}at ${say.time(plan)}`;
  const why = `${title} ${{ time: `is ${at} now${theirs}`, still: `is still ${at}${theirs}`, place: `is ${where} now`, began: 'has started already', gone: 'was canceled' }[kind]}`;
  return ['time', 'still'].includes(kind)
    ? { title: `Your table is for ${sameDay ? '' : `${say.day(table)} at `}${say.time(table)}`, subtitle: why, line: `${name}${spot}, for ${people}, ${say.onDay(table)}`, why }
    : { title: 'Let the table go too?', subtitle: `${name}${spot}, ${say.when(table)}, for ${people}`, line: why, why };
}

/** The same on the table's page, in the place of `movedOf`, when the plan was canceled or meets somewhere else. */
const awayOf = ({ state, why, name, table, say }) => ({
  line: `${why}. ${{ asked: `You asked ${name} for a table`, taken: 'Your table is set' }[state] || 'This table is'} for ${say.when(table)}.`,
  note: null, at: null, ask: null, take: `Take it for ${say.time(table)}`,
});

/**
 * What the person reads. `state` is how it stands now; `plan`: { id, starts_at, there, friends } of their plan while it goes on, or null;
 * `unfit`: what `unfitOf` says, with `change`, `kept` and `keep`, or null; `moved`: what `movedOf` says when that plan is at another time now; `look`: whether another café can be found and asked; `reader`: their
 * time zone; `ranOut`: the hold ended without an answer.
 */
function forPerson(row, { state, name, place, plan = null, moved = null, unfit = null, look = true, reader = null, ranOut = false, now }) {
  const { outcome, id } = row;
  const say = clockOf(outcome.zone, now, reader);
  const { people } = outcome;
  // A café with several places: which one it was.
  const spot = whichOf(name, place);
  const elsewhere = look ? [button('table_elsewhere', 'Ask somewhere else', id, { plan_id: outcome.plan_id, at: iso(outcome.at), people })] : [];
  const base = {
    id, state, business: { id: row.subject.id, name }, location: { id: outcome.location_id, name: place },
    at: iso(outcome.at), people, plan_id: outcome.plan_id || null, moved: moved && { line: moved.line, note: moved.note }, ran_out: ranOut, ends_at: ['asked', 'held', 'other_time'].includes(state) ? iso(state === 'asked' ? outcome.answer_by : outcome.hold_until) : null,
  };
  const out = (title, line, facts = [], actions = []) => ({ ...base, title, line, facts, actions });
  const again = moved?.ask ? [button('table_ask_again', moved.ask, id, { style: 'filled', at: moved.at })] : [];
  // Beside a plan at another time, "Take it" says for when.
  const take = moved ? button('table_take', moved.take, id, unfit && !unfit.kept ? { change: unfit.change } : {}) : button('table_take', 'Take it', id, { style: 'filled' });
  // It stays although its plan has changed: said once for each change. While it is only held, "Take it for 10:00 AM" says so.
  const keep = unfit && !unfit.kept ? [unfit.keep] : [];
  const replaced = () => out('You asked for another time instead', `${name}. This was for ${say.when(outcome.at)}.`, [], [{ kind: 'open', label: 'See it', style: 'plain', link: `pantopus://tables/${outcome.replaced_by}` }]);
  switch (state) {
    case 'asked':
      return out(`Waiting for ${name} until ${say.when(outcome.answer_by)}`, `A table for ${people}, ${say.when(outcome.at)}${spot}`, ["If they don't answer, the request ends."], [...again, button('table_withdraw', 'Take it back', id)]);
    case 'held':
      return out(`${name} is holding a table for ${people}`, `${say.When(outcome.at)}${spot}`, [`Until ${say.when(outcome.hold_until)}. Do you want it?`, PROMISE(name)],
        [...again, take, button('table_let_go', 'Let it go', id)]);
    case 'other_time':
      return { ...out(`${name} offers ${say.time(outcome.offered)} instead`, `${say.When(outcome.offered)}, for ${people}. You asked for ${say.time(outcome.at)}.`, [`Until ${say.when(outcome.hold_until)}.`, PROMISE(name)],
        [...again, take, button('table_let_go', 'No, thanks', id)]), offered_at: iso(outcome.offered) };
    case 'taken': {
      // After another time the plan still says the old one, and so do the friends' pages.
      const move = plan && outcome.was_at && Date.parse(plan.starts_at) === Date.parse(outcome.was_at)
        ? [{ kind: 'plan_change', label: `Change the plan to ${say.time(outcome.at)}`, style: 'filled', plan_id: plan.id, starts_at: iso(outcome.at) }] : [];
      return out(`Your table is set: ${say.when(outcome.at)}`, `${name}, for ${people}${spot}`, [...(move.length ? [`Your plan still says ${say.time(outcome.was_at)}.`] : []), PROMISE(name)],
        // Once its time has come there is nothing left to give back.
        [...again, ...move, ...(Date.parse(outcome.at) > now ? [button('table_let_go', "I don't need it any more", id), ...keep] : [])]);
    }
    case 'said_no': return out(`${name} can't this time`, `You asked for a table for ${people}, ${say.when(outcome.at)}.`, [], elsewhere);
    case 'no_answer': return out(`${name} didn't answer`, `You asked for a table for ${people}, ${say.when(outcome.at)}.`, [], elsewhere);
    case 'let_go':
      if (outcome.replaced_by) return replaced();
      if (!ranOut) return out('You let the table go', `${name}, ${say.when(outcome.at)}`);
      return out(`The hold ended ${say.when(outcome.hold_until)}`, "The table isn't yours any more.", [`${name}, ${say.when(outcome.at)}`],
        [...elsewhere, ...(plan ? [{ kind: 'open', label: 'Open the plan', style: 'plain', link: `pantopus://plans/${plan.id}` }] : [])]);
    case 'withdrawn': if (outcome.replaced_by) return replaced(); return out('Taken back', `${name}, ${say.when(outcome.at)}`);
    case 'fell_through':
      return out(`${name} can't hold your table`, plan?.there && plan.friends ? friendsLine(plan.friends, say, iso(plan.starts_at)) : `It was for ${people}, ${say.when(outcome.at)}.`,
        plan ? ['No one is told until you see the message.'] : [], plan ? lostActions(plan, id, elsewhere) : elsewhere);
    default: return out('The day of this table has passed', `${name}, ${say.when(outcome.at)}`);
  }
}

const friendsLine = (count, say, at) => `Your ${count === 1 ? 'friend thinks' : `${count} friends think`} you're meeting there ${/^(today|tomorrow)$/.test(say.day(at)) ? say.day(at) : `on ${say.day(at)}`} at ${say.time(at)}.`;
const lostActions = (plan, requestId, elsewhere) => [
  { kind: 'plan_tell_open', label: 'Tell them', style: 'filled', plan_id: plan.id, about: 'table', request_id: requestId },
  // A plan that meets somewhere else stays there.
  ...(plan.there ? [{ kind: 'plan_change', label: 'Find another place first', style: 'plain', plan_id: plan.id, place: true }] : elsewhere),
];

/** "Instead of the table at 10:00 AM, which is free again.", with the day when it was another. */
function insteadLine({ at, instead }, say) {
  const before = `${say.day(instead.at) === say.day(at) ? '' : `${say.onDay(instead.at)} `}at ${say.time(instead.at)}`;
  return instead.held ? `Instead of the table ${before}, which is free again.` : `Instead of the request for a table ${before}.`;
}

/** What the café reads, or null when there is nothing left for it to see. `may.stop`: this person may turn requests off. */
function forCafe(row, { state, firstName, place, hold, may = {}, ranOut = false, now }) {
  const { outcome, id } = row;
  const say = clockOf(outcome.zone, now);
  const { people } = outcome;
  const base = { id, state, title: `A table for ${people}`, line: say.When(outcome.at), from: `${firstName}, group of ${people}`, place, at: iso(outcome.at), time_zone: outcome.zone, ran_out: ranOut, note: null, actions: [] };
  const answer = (kind, label, value, extra = {}) => button(kind, label, id, { answer: value, ...extra });
  const takeBack = Date.parse(outcome.at) > now ? [answer('table_take_back', "We can't hold it any more", 'take_back')] : [];
  switch (state) {
    case 'asked':
      return {
        ...base, title: `A table for ${people}?`, answer_line: `Please answer by ${say.beside(outcome.answer_by, outcome.at)}`, nothing_line: 'If you do nothing, the request ends then.',
        note: outcome.instead ? insteadLine(outcome, say) : null,
        hold_until: iso(hold), hold_until_line: say.when(hold), stop_line: may.stop ? null : 'Whoever manages your page can turn these off.',
        actions: [answer('table_hold', "Yes, we'll hold it", 'hold', { style: 'filled' }), answer('table_other_time', 'Offer another time', 'other_time'), answer('table_no', "We can't", 'no'),
          ...(may.stop ? [answer('table_stop', 'Stop getting requests like this', 'stop')] : [])],
      };
    case 'held': return { ...base, note: `Held for ${firstName} until ${say.when(outcome.hold_until)}`, actions: takeBack };
    case 'other_time': return { ...base, note: `You offered ${say.time(outcome.offered)}. ${firstName} can say yes until ${say.when(outcome.hold_until)}.`, actions: takeBack };
    case 'taken': return { ...base, note: `${firstName}, ${people} people, ${say.when(outcome.at)}`, actions: takeBack };
    case 'no_answer': return { ...base, note: 'This request has ended' };
    case 'let_go': return { ...base, note: outcome.replaced_by ? `${firstName} asks for another time instead` : ranOut ? `${firstName} didn't answer in time` : `${firstName} doesn't need the table` };
    case 'fell_through': return { ...base, note: `You let ${firstName} know` };
    default: return null;
  }
}

// ─── When somebody was faster ──────────────────────────────────────────────

/**
 * Why the person's tap didn't count, as it is: { message, confirm? }. `confirm` when they wanted the request gone and the café has just
 * said yes: then it is still theirs to let go.
 */
function personMovedOn(row, { state, what, name, ranOut, now, reader }) {
  const say = clockOf(row.outcome.zone, now, reader);
  const yes = (message, title, line) => ({ message, confirm: { title, line, yes: 'Let it go', no: 'Keep it' } });
  if (what === 'withdraw' && state === 'held') return yes(`${name} just said yes and is holding the table. Let it go?`, `${name} just said yes`, 'It is holding the table. Let it go?');
  if (what === 'withdraw' && state === 'other_time') { const offer = `${name} just offered ${say.time(row.outcome.offered)} instead`; return yes(`${offer}. Let it go?`, offer, 'Let it go?'); }
  if (what === 'keep' && ['asked', 'held', 'other_time', 'taken'].includes(state)) return { message: 'Your plan has changed once more. This is how it stands now.' };
  if (state === 'taken') return { message: Date.parse(row.outcome.at) <= now ? 'The time of this table has come, so it can\'t be given back.' : 'The table is yours already.' };
  if (state === 'fell_through') return { message: `${name} can't hold the table any more.` };
  if (state === 'said_no') return { message: `${name} said no already.` };
  if (state === 'no_answer') return { message: `${name} didn't answer, so the request has ended.` };
  if (state === 'let_go') return { message: row.outcome.replaced_by ? 'You asked for another time instead.' : ranOut ? `The hold ended ${say.when(row.outcome.hold_until)}.` : 'You let this table go already.' };
  if (state === 'withdrawn') return { message: 'You took this request back already.' };
  return { message: 'The day of this table has passed.' };
}

/** The same for the café: `who` answered first ("Robin", "Somebody on your team", "You"), or null when it wasn't the café. */
function cafeMovedOn(row, { state, firstName, who, ranOut = false, now }) {
  const say = clockOf(row.outcome.zone, now);
  if (state === 'taken' && Date.parse(row.outcome.at) <= now) return 'The time of this table has come.';
  if (who && ['held', 'taken'].includes(state)) return `${who} already answered: you're holding it.`;
  if (who && state === 'other_time') return `${who} already answered: you offered ${say.time(row.outcome.offered)}.`;
  if (who && state === 'said_no') return `${who} already answered: we can't.`;
  if (who && state === 'fell_through') return `${who} already let ${firstName} know that you can't hold it.`;
  if (state === 'withdrawn') return `${firstName} took the request back.`;
  if (state === 'no_answer') return 'The time to answer is over, so the request has ended.';
  if (state === 'let_go') return `${firstName} ${row.outcome.replaced_by ? 'asks for another time instead' : ranOut ? "didn't answer in time" : "doesn't need the table any more"}.`;
  return state === 'over' ? 'The day of this table has passed.' : 'This has moved on. It has been brought up to date.';
}

/** What the café reads after its no, when the card has nothing more to do. Told, not known: the notice may wait until the evening. */
const afterNo = (firstName) => `${firstName} was told that you can't`;

module.exports = { afterNo, forPerson, forCafe, clockOf, whichOf, movedOf, unfitOf, awayOf, keepButton, personMovedOn, cafeMovedOn, friendsLine, lostActions, inZone };
