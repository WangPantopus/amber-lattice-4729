/**
 * How the crew's time on one date is used: each stop, its other jobs, and what nobody has booked. For the crew only. It is
 * worked out from the minutes the crew says a home takes, its way there included, so a home never reads any of it.
 *
 * Stops are laid one after the other in route order. One that is done takes the time it took, one under way takes at least
 * what was planned. A time the crew told a home wins over all of it: that home was promised it, and the rest follows.
 * Otherwise no stop lies over another job of the crew.
 */
const { DateTime } = require('luxon');
const rules = require('./rules');

const DAY = 24 * 60;
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clock = (minutes) => rules.formatTime(DateTime.utc(2000, 1, 1).plus({ minutes: Math.min(minutes, DAY - 1) }).toISO(), 'utc');
/** Extra work the household agreed to is part of what this home takes. */
const agreedMinutes = (b) => (b.extra?.status === 'approved' && Number.isInteger(b.extra.minutes) ? b.extra.minutes : 0);
/**
 * What this home takes: what its crew said with a private price, or what its own kind takes, where the crew said it for each kind; else the day's number, also when its kind isn't there any more. Only for what describes a home that
 * is there already: whatever gives out a place counts with the day's number, the longest (./places.js).
 */
const ownMinutes = (b, day) => require('./lengths').saidFor(b) || (day.price_options || []).find((option) => option.id === b.option_id)?.minutes || day.minutes_per_home;
/** What the shortest home takes that this day may still let in: the day's number, but where lengths are mixed (./lengths.js). */
const shortest = (day) => require('./lengths').kept(day)?.kinds[0].minutes || day.minutes_per_home;
const planned = (b, day) => ownMinutes(b, day) + agreedMinutes(b);
const said = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

/** When the crew said it comes, as an instant, while it is on its way there; else null. */
const toldAt = (b) => (b.status === 'on_the_way' && !b.started_at && b.eta_start ? b.eta_start : null);

/** Where each stop lies: [{ b, from, to, done, begun }], in minutes of the date. `now` is null on any date but today. */
function layout(rows, day, busy, now) {
  const at = (iso) => { const t = DateTime.fromISO(iso, { zone: day.timezone }); return t.hour * 60 + t.minute; };
  let cursor = 0;
  return rows.map((b) => {
    const needs = planned(b, day);
    const done = rules.workDone(b);
    const told = now !== null && !done && toldAt(b) ? at(toldAt(b)) : null;
    let from = Math.max(cursor, told ?? minutesOf(rules.hhmm(b.window_start)));
    let to;
    if (b.started_at) {
      from = at(b.started_at);
      to = done && b.done_at ? Math.max(from, at(b.done_at)) : Math.max(from + needs, now ?? 0);
    } else if (done && b.done_at && DateTime.fromISO(b.done_at, { zone: day.timezone }).toISODate() === b.service_date) {
      // Reported, and never started in the app: only that moment is known, and no length is made up for it.
      from = at(b.done_at);
      to = from;
    } else {
      if (!done && now !== null) from = Math.max(from, now);
      if (told === null) for (const job of busy) if (from < job.to && from + needs > job.from) from = job.to;
      to = from + needs;
    }
    cursor = Math.max(cursor, to);
    return { b, from, to, done, begun: Boolean(b.started_at) || done };
  });
}

/** The stretches of the window, one after the other and without a hole: they add up to it. */
function stretches(blocks, opens, closes) {
  const out = [];
  let at = opens;
  for (const block of [...blocks].sort((x, y) => x.from - y.from)) {
    const [from, to] = [Math.max(at, block.from), Math.min(closes, block.to)];
    if (to <= from) continue; // eslint-disable-line no-continue
    if (from > at) out.push({ kind: 'free', from: at, to: from });
    out.push({ ...block, from, to });
    at = to;
  }
  if (closes > at) out.push({ kind: 'free', from: at, to: closes });
  return out;
}

/** What booking really does for a home that comes now: by the places and the closing time, never by the minutes. */
function newHomes(day, { taking, none, places, longest, joining = null }) {
  if (joining !== null) return { new_homes_text: joining ? 'Can join today' : 'No visit fits any more', note: null };
  if (!taking) return { new_homes_text: 'Booking is closed', note: null };
  if (none) return { new_homes_text: 'Takes no new homes', note: null };
  if (!places) return { new_homes_text: 'Offered the waitlist', note: 'This day is full.' };
  const note = longest >= shortest(day) ? null
    : `No visit fits in ${longest ? said(longest) : 'the time left'}, but ${places} more ${places === 1 ? 'home' : 'homes'} can still book. Lower the number of homes to stop that.`;
  return { new_homes_text: `${places} more can book`, note };
}

/**
 * `rows`: the homes on the route that date, in its order. Answers { time, homes }: `time` for the route, `homes` a map of
 * { minutes, about_text } by booking. Both empty when the crew never said how long a home takes.
 */
function routeTime(date, rows, day, { taking, none = false, places, joining = null, shortText = null, cardsOf = rows, nowMs = Date.now() }) {
  if (!day.minutes_per_home) return { time: null, homes: new Map() };
  const own = date === day.service_date;
  const windows = [...(own ? [day] : []), ...rows];
  const opens = Math.min(...windows.map((w) => minutesOf(rules.hhmm(w.window_start))));
  const closes = Math.max(...windows.map((w) => minutesOf(rules.hhmm(w.window_end))));
  const local = DateTime.fromMillis(nowMs, { zone: day.timezone });
  const now = date === local.toISODate() ? local.hour * 60 + local.minute : null;
  const busy = (own ? day.busy || [] : []).map((job) => ({ from: minutesOf(rules.hhmm(job.start)), to: minutesOf(rules.hhmm(job.end)) })).sort((a, b) => a.from - b.from);
  const stops = layout(rows, day, busy, now);
  // Somebody is busy outside Pantopus then. It takes from what is free, and moves no stop: whoever only works the route would read other times.
  const outside = (own ? day.outside || [] : []).map((job) => ({ kind: 'busy', label: 'Other job', from: minutesOf(rules.hhmm(job.start)), to: minutesOf(rules.hhmm(job.end)) }));
  const spans = stretches([...stops.map((s, i) => ({ kind: 'stop', home_id: s.b.id, label: `Stop ${i + 1}`, from: s.from, to: s.to })), ...busy.map((job) => ({ kind: 'busy', label: 'Other job', ...job }))], opens, closes)
    .flatMap((s) => (s.kind === 'free' && outside.length ? stretches(outside.filter((one) => one.from < s.to && one.to > s.from), s.from, s.to) : [s]));
  // Time that has passed is nobody's to book any more.
  const over = date < local.toISODate();
  const ahead = over ? [] : spans.filter((s) => s.kind === 'free').map((s) => s.to - Math.max(s.from, now ?? 0)).filter((n) => n > 0);
  const late = Math.max(0, ...stops.filter((s) => !s.done).map((s) => s.to - closes));
  const short = over ? null : shortText || (late && now === null ? `About ${Math.ceil(late / 5) * 5} minutes short for this day's homes.` : null);
  const free = short ? 0 : ahead.reduce((sum, n) => sum + n, 0);
  return {
    time: {
      from_text: clock(opens), to_text: clock(closes), total_minutes: closes - opens,
      spans: spans.map((s) => ({ kind: s.kind, home_id: s.home_id || null, label: s.label || null, minutes: s.to - s.from, from_text: clock(s.from) })),
      free_minutes: free, free_text: said(free), short_text: short,
      // Also of a home that is off the route until its card is repaired: it has its place, and its card doesn't hold.
      cards_text: cardsOf && `${cardsOf.filter((b) => (b.hold_state === 'placed' && !rules.changingCard(b)) || rules.workDone(b)).length} of ${cardsOf.length}`,
      ...(own ? newHomes(day, { joining: over ? null : joining, taking: taking && !over, none, places, longest: short ? 0 : Math.max(0, ...ahead) }) : { new_homes_text: null, note: null }),
    },
    // The longest stretch in one piece, for ./grow.js: a home has to fit into it whole.
    longest: short ? 0 : Math.max(0, ...ahead),
    homes: new Map(stops.map((s) => [s.b.id, { minutes: planned(s.b, day), about_text: s.done || s.begun || s.b.status === 'on_the_way' || over ? null : `About ${clock(Math.round(s.from / 5) * 5)}` }])),
  };
}

/**
 * What is left of a day once everything on `rows` is done: [{ from, minutes }] after the last stop and between the crew's other
 * jobs, `from` as an instant. A stop that runs over takes its time from here, as it will on the road.
 */
function stretchesAfter(date, rows, day, nowMs = Date.now()) {
  const local = DateTime.fromMillis(nowMs, { zone: day.timezone });
  const now = local.hour * 60 + local.minute;
  const closes = minutesOf(rules.hhmm(day.window_end));
  const busy = (day.busy || []).map((job) => ({ from: minutesOf(rules.hhmm(job.start)), to: minutesOf(rules.hhmm(job.end)) })).sort((a, b) => a.from - b.from);
  const stops = layout(rows.slice().sort((a, b) => (a.route_position ?? 1e6) - (b.route_position ?? 1e6) || String(a.created_at).localeCompare(String(b.created_at))), day, busy, now);
  let at = Math.max(now, minutesOf(rules.hhmm(day.window_start)), ...stops.filter((s) => !s.done).map((s) => s.to));
  const out = [];
  for (const job of [...busy, { from: closes, to: closes }]) {
    if (job.from > at) out.push({ at, minutes: Math.min(job.from, closes) - at });
    at = Math.max(at, job.to);
    if (at >= closes) break;
  }
  const midnight = DateTime.fromISO(date, { zone: day.timezone });
  return out.filter((one) => one.minutes > 0).map((one) => ({ from: midnight.set({ hour: Math.floor(one.at / 60), minute: one.at % 60 }).toMillis(), minutes: one.minutes }));
}

module.exports = { stretchesAfter, routeTime, ownMinutes, shortest, agreedMinutes, toldAt };
