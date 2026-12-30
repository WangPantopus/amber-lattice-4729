'use strict';

/**
 * A time typed with the words of an item search: "quiche by 5 pm", "birthday cake by noon tomorrow", "bread by Friday".
 * Only what can't be read two ways is a time: "by 5" is searched as it was typed. Kept apart from readyBy.js, which looks at
 * the shops, so that reading words needs nothing else.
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

/**
 * @param {string} text
 * @returns {{ words: string, time: { hour: number, minute: number, day: string|null }|null }}  the words without the time;
 *   `time` null without one, and where nothing but a time was typed
 */
function askedTime(text) {
  const typed = String(text || '');
  for (const [says, clockAt, dayAt] of SAYS) {
    const found = says.exec(typed);
    const clock = found && (clockAt ? clockOf(found[clockAt]) : { hour: 24, minute: 0 });
    if (clock) {
      const words = typed.replace(found[0], ' ').replace(/\s+/g, ' ').trim();
      return words.length < 2 ? { words: typed, time: null } : { words, time: { ...clock, day: found[dayAt]?.toLowerCase() || null } };
    }
  }
  return { words: typed, time: null };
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

module.exports = { askedTime, momentOf };
