'use strict';

/**
 * A time typed with the words of an item search: "quiche by 5 pm", "birthday cake by noon tomorrow", "bread by Friday".
 * Only what can't be read two ways is a time: "by 5" is searched as it was typed. And, for who asks for it (`days`), the day
 * something is wanted on: "bread on Saturday", "for Saturday morning", "this weekend". Kept apart from readyBy.js, which
 * looks at the shops, so that reading words needs nothing else.
 */

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const CLOCK = '(noon|midnight|\\d{1,2}(?::\\d{2})? ?(?:a\\.?m\\b\\.?|p\\.?m\\b\\.?)|(?:1[3-9]|2[0-3]):\\d{2})';
const DAY = `(?:on )?(today|tonight|tomorrow|${DAYS.join('|')})`;
const LEAD = '\\b(?:(?:and )?(?:be )?ready |(?:for )?pick ?up )?';
// "tomorrow by noon", "by noon tomorrow" and "by noon", then "by Friday".
const SAYS = [
  [new RegExp(`${LEAD}${DAY} (?:by|before) ${CLOCK}(?=$|\\s|[,.?!])`, 'i'), 2, 1],
  [new RegExp(`${LEAD}(?:by|before) ${CLOCK}(?: ${DAY}\\b)?(?=$|\\s|[,.?!])`, 'i'), 1, 2],
  [new RegExp(`${LEAD}by ${DAY}\\b`, 'i'), null, 1],
];

// The day itself, said last or before "near me": "Sunday roast" is a thing, "roast on Sunday" is a day. "Next Saturday" can be either of two.
const PARTS = { morning: [0, 12], afternoon: [12, 17], evening: [17, 24], night: [17, 24] };
const LAST = '(?=\\s*$|\\s*[,.?!]|\\s+(?:near|nearby|around|close|under|below|up to|less than|at most|for under|for up to)\\b)';
const PICKED_UP = '(?:(?:and )?(?:be )?(?:ready |available )|(?:to |for )?(?:pick(?:ing)? ?up) )?';
const ON = new RegExp(`(?<!\\bnext )\\b${PICKED_UP}(on |for |this |on this |for this )?(today|tonight|tomorrow|${DAYS.join('|')})( ${Object.keys(PARTS).join('| ')})?${LAST}`, 'i');
const WEEKEND = new RegExp(`(?<!\\bnext )\\b${PICKED_UP}(?:on |for |over )?(?:this |the )?weekend${LAST}`, 'i');
// Asked for no thing at all: "what can I still get near here on Saturday?"
const ANYTHING = /^(?:(?:show me |find )?(?:what|anything|something|things?)(?:'s| is| are)?(?: there| else)?(?: can i| i can| could i)?(?: still)?(?: (?:to )?(?:get|pick ?up|buy|order|have|available|left|open))*)?(?: (?:near|around|close to|close) ?(?:me|here|by)?| nearby)?$/i;

/** "5 pm" → { hour: 17, minute: 0 }; null for "25 pm". Midnight is the end of the day it is said of. */
function clockOf(said) {
  const text = said.toLowerCase();
  if (text === 'noon') return { hour: 12, minute: 0 };
  if (text === 'midnight') return { hour: 24, minute: 0 };
  const [, h, m = '0'] = /^(\d{1,2})(?::(\d{2}))?/.exec(text);
  const [hour, minute] = [Number(h), Number(m)];
  if (minute > 59) return null;
  if (!/[ap]/.test(text)) return { hour, minute };
  if (hour < 1 || hour > 12) return null;
  return { hour: (hour % 12) + (text.includes('p') ? 12 : 0), minute };
}

/** The day in these words, else null: { words, time: { on: true, day, from, to, loose } } (hours; `loose`: the day alone, "taco Tuesday"). */
function askedDay(typed) {
  const weekend = WEEKEND.exec(typed);
  const found = weekend || ON.exec(typed);
  if (!found) return null;
  const words = typed.replace(found[0], ' ').replace(/\s+/g, ' ').replace(/^[\s,.?!]+|[\s,.?!]+$/g, '').replace(/ (?:(?:near|around) (?:me|here)|close by|nearby|around)$/i, '');
  if (weekend) return { words, time: { on: true, day: 'weekend', from: 0, to: 48, loose: false } };
  const day = found[2].toLowerCase();
  const [from, to] = PARTS[(found[3] || '').trim().toLowerCase()] || (day === 'tonight' ? PARTS.night : [0, 24]);
  return { words, time: { on: true, day, from, to, loose: !found[1] && !found[3] } };
}

/**
 * @param {string} text
 * @param {{ days?: boolean }} [ask]  `days`: a day it is wanted on is a time too
 * @returns {{ words: string, time: { hour: number, minute: number, day: string|null }|{ on: true, day: string, from: number, to: number, loose: boolean }|null,
 *   anything?: true }}  the words without the time; `time` null without one, and where nothing but a time was typed. `anything`: a day, and no thing was named
 */
function askedTime(text, { days = false } = {}) {
  const typed = String(text || '');
  for (const [says, clockAt, dayAt] of SAYS) {
    const found = says.exec(typed);
    const clock = found && (clockAt ? clockOf(found[clockAt]) : { hour: 24, minute: 0 });
    if (clock) {
      const words = typed.replace(found[0], ' ').replace(/\s+/g, ' ').trim();
      return words.length < 2 ? { words: typed, time: null } : { words, time: { ...clock, day: found[dayAt]?.toLowerCase() || null } };
    }
  }
  const on = days ? askedDay(typed) : null;
  if (on && ANYTHING.test(on.words) && !(on.time.loose && !on.words)) return { ...on, words: '', anything: true };
  return on && on.words.length >= 2 ? on : { words: typed, time: null };
}

/** The moment that is, after `now` (a luxon DateTime where they look): "by 9 am" said in the afternoon is tomorrow's; null when it has passed. */
function momentOf({ hour, minute, day }, now) {
  const on = (days) => now.startOf('day').plus({ days: days + (hour === 24 ? 1 : 0) }).set({ hour: hour % 24, minute });
  const ahead = (days, again) => (on(days) > now ? on(days) : again === null ? null : on(days + again));
  if (day === 'today' || day === 'tonight') return ahead(0, null);
  if (day === 'tomorrow') return on(1);
  if (day) return ahead((DAYS.indexOf(day) + 1 - now.weekday + 7) % 7, 7);
  return ahead(0, 1);
}

/** From when until when that is, after `now` (as momentOf): { from: null for "by", by }; null when it has passed. */
function windowOf(time, now) {
  if (!time.on) {
    const by = momentOf(time, now);
    return by && { from: null, by };
  }
  const today = now.startOf('day');
  const ahead = { today: 0, tonight: 0, tomorrow: 1, weekend: now.weekday === 7 ? -1 : 6 - now.weekday }[time.day] ?? (DAYS.indexOf(time.day) + 1 - now.weekday + 7) % 7;
  const at = (days) => ({ from: today.plus({ days }).set({ hour: time.from }), by: today.plus({ days: days + Math.floor(time.to / 24) }).set({ hour: time.to % 24 }) });
  const window = at(ahead);
  if (window.by > now) return window;
  return DAYS.includes(time.day) ? at(ahead + 7) : null;
}

module.exports = { askedTime, momentOf, windowOf };
