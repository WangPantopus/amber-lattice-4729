'use strict';

/**
 * Whether the plan is worth it, beside what a crew could do instead (docs/product/crew-day/credits-and-ways-to-pay.md): without the plan, nothing at all, one
 * visit by itself, another day of the week. Pure: it works on results that were read already (./results.js) and never on a guess.
 *
 *  - Only days whose money settled and whose costs the crew said count. What is missing is said, never filled in.
 *  - It says what happened, and not that the plan was the reason. With few days it recommends nothing at all.
 *  - Nothing here is about how a crew is found, asked or ranked: the plan sells none of that.
 */

const rules = require('./rules');

/** How much has to be there before anything is recommended. */
const RULES = { days: 3, cycles: 2, shortest: 28, free_days: 60, month: 30 };
const m = (cents) => `${cents < 0 ? '-' : ''}${rules.formatMoney(Math.abs(Math.round(cents)))}`;
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const NOT_PROOF = 'This is what happened. It doesn\'t show that the plan was the reason.';

/** What a month brought on average: { cents, days, enough }. */
const monthly = (days, length, plan) => ({ cents: length > 0 ? Math.round(((sum(days, (d) => d.left_cents) - plan) * RULES.month) / length) : null, days: days.length });

/**
 * `results`: days of ./results.js of the time looked at. `cycles`: paid months, each { starts_on, ends_on, price_cents, refunded_cents, over }.
 * `from`, `to`: dates of the time looked at. `planned`: Crew Days ahead in the next thirty days. `running`: there is a plan that can be paused.
 */
function compare({ results, cycles, from, to, planned = 0, running = false }) {
  const usable = results.filter((d) => d.settled && d.left_cents !== null);
  const without = results.length - usable.length;
  const lengthOf = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
  // A month that began before the time looked at is no month with the plan here: its first days' money isn't read. It isn't one without it either.
  const done = cycles.filter((c) => c.over && c.starts_on >= from && c.refunded_cents < c.price_cents);
  const inPlan = (date) => done.some((c) => date >= c.starts_on && date <= c.ends_on);
  const inAny = (date) => cycles.some((c) => date >= c.starts_on && date <= c.ends_on);
  // Two locations with a plan are two prices and one calendar: a day counts once.
  const covered = (list, a, b) => { let [days, next] = [0, a]; for (const c of [...list].sort((x, y) => x.starts_on.localeCompare(y.starts_on))) { const [s, e] = [c.starts_on > next ? c.starts_on : next, c.ends_on < b ? c.ends_on : b]; if (e >= s) { days += lengthOf(s, e); next = new Date(Date.parse(e) + 86400000).toISOString().slice(0, 10); } } return days; };
  const planDays = covered(done, from, to);
  const start = usable.length ? usable.map((d) => d.date).sort()[0] : from;
  // Without the plan: from the first day that counts, so that a crew's time before it began isn't in it.
  const freeDays = Math.max(0, lengthOf(start, to) - covered(cycles, start, to));
  const plan = monthly(usable.filter((d) => inPlan(d.date)), planDays, sum(done, (c) => c.price_cents - c.refunded_cents));
  const free = monthly(usable.filter((d) => !inAny(d.date)), freeDays, 0);
  const planEnough = Math.floor(planDays / RULES.shortest) >= RULES.cycles && plan.days >= RULES.days;
  const freeEnough = freeDays >= RULES.free_days && free.days >= RULES.days;
  // One home alone: what a home added, with the whole trip on it.
  const single = usable.filter((d) => d.own_costs?.trip_cents !== null && d.compare?.some((c) => c.key === 'one_stop'));
  const alone = single.length ? Math.round(sum(single, (d) => d.compare.find((c) => c.key === 'one_stop').cents - d.own_costs.trip_cents) / single.length) : null;
  const day = usable.length ? Math.round(sum(usable, (d) => d.left_cents) / usable.length) : null;
  const weekend = (d) => [0, 6].includes(new Date(`${d.date}T12:00:00Z`).getUTCDay());
  const [ends, week] = [usable.filter(weekend), usable.filter((d) => !weekend(d))];
  const each = (list) => (list.length ? Math.round(sum(list, (d) => d.left_cents) / list.length) : null);
  const datesEnough = ends.length >= RULES.days && week.length >= RULES.days;
  const dates = ends.length && week.length ? { weekend_cents: each(ends), weekday_cents: each(week) } : null;
  const option = (key, label, cents, days, enough, text) => ({ key, label, cents: cents === null ? null : Math.round(cents), days, enough, text });
  const options = [
    option('plan', 'With the plan', plan.cents, plan.days, planEnough, plan.days && plan.cents !== null ? `About ${m(plan.cents)} a month after your costs and the plan's price, over ${count(done.length, 'paid month')} and ${count(plan.days, 'Crew Day')}.` : 'No finished month with a settled Crew Day and your costs yet.'),
    option('free', 'Without the plan', free.cents, free.days, freeEnough, free.days && free.cents !== null ? `About ${m(free.cents)} a month after your costs, over ${count(free.days, 'Crew Day')}. Running Crew Days needs no plan.` : 'No settled Crew Day with your costs without the plan yet. Running Crew Days needs no plan.'),
    option('nothing', 'Doing nothing', 0, 0, true, 'No Crew Day and no plan: $0, and no costs.'),
    option('single_visit', 'One visit by itself', alone, single.length, single.length >= RULES.days, alone === null ? 'Add what the trip and the work cost you to see what one home alone would leave.' : `About ${m(alone)} for one home with the whole trip on it. A day of yours left about ${m(day)}.`),
    option('another_date', 'Another day of the week', dates ? Math.max(dates.weekend_cents, dates.weekday_cents) : null, usable.length, datesEnough, dates ? `Your weekend days left about ${m(dates.weekend_cents)} each, your weekdays about ${m(dates.weekday_cents)}.` : 'You have only had one kind of day so far, so there is nothing to compare.'),
  ];
  const strong = planEnough && freeEnough;
  const better = strong ? plan.cents - free.cents : null;
  const recommended = !strong || better === 0 ? null : better > 0 ? 'keep' : 'pause';
  const quiet = planned === 0;
  return {
    options, recommended, quiet,
    text: recommended === 'keep' ? `Your months with the plan left about ${m(better)} more than those without it, after its price. ${NOT_PROOF}` : recommended === 'pause' ? `Your months with the plan left about ${m(-better)} less than those without it.${running ? ' Pausing costs nothing.' : ''} ${NOT_PROOF}`
      : strong ? `There was no difference between months with the plan and without it. ${NOT_PROOF}` : `Too little to recommend anything yet. That takes ${RULES.cycles} finished months of the plan and ${RULES.days} settled Crew Days with your costs on each side.`,
    quiet_text: quiet ? `You have no Crew Day planned in the next 30 days.${running ? ' You can pause the plan until you need it.' : ''}` : null,
    left_out: without ? `${count(without, 'Crew Day')} ${without === 1 ? 'isn\'t' : 'aren\'t'} counted: the money hasn't settled or you didn't say what the day cost you.` : null,
  };
}

module.exports = { RULES, compare };
