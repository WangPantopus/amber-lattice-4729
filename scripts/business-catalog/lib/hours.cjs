'use strict';
// Opening hours as AllThePlaces gives them (OpenStreetMap's opening_hours syntax, written by each brand's store
// finder) into the rows the catalog stores: [{ day_of_week 0-6 (0 = Sunday), open_time 'HH:MM', close_time 'HH:MM' }],
// several rows for a day with a break, none for a day it is closed. Only the plain week is read: days, day ranges,
// time ranges, "24/7" and "off"; a holiday rule ("PH off") is passed over. Anything else (months, sunrise, "+",
// comments, a day with no times) gives null rather than a
// guess, and so does a string that names no day open. Open all day is 00:00 to 23:59, which fits a `time` column.

const DAYS = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 };
const TIME = /^([01]?\d|2[0-4]):([0-5]\d)$/;

function time(text) {
  const match = TIME.exec(text);
  if (!match) return null;
  const hour = Number(match[1]);
  if (hour === 24 && match[2] !== '00') return null;
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

/** 'Mo-Fr,Su' → [1,2,3,4,5,0]; null when a part isn't a day. */
function days(text) {
  const out = [];
  for (const part of text.split(',')) {
    const range = part.trim().toLowerCase().split('-');
    if (range.length > 2 || range.some((d) => !(d in DAYS))) return null;
    const from = DAYS[range[0]];
    const to = DAYS[range[range.length - 1]];
    for (let d = from, n = 0; n < 7; d = (d + 1) % 7, n += 1) {
      out.push(d);
      if (d === to) break;
    }
  }
  return out;
}

/** '08:00-12:00,13:00-17:00' → [['08:00','12:00'],['13:00','17:00']]; null when a part isn't a time range. */
function spans(text) {
  const out = [];
  for (const part of text.split(',')) {
    const [from, to, extra] = part.trim().split('-');
    if (extra !== undefined) return null;
    const open = time(from || '');
    let close = time(to || '');
    if (!open || !close) return null;
    if (close === '24:00') close = '23:59';
    if (open === '24:00') return null;
    out.push([open, close]);
  }
  return out;
}

/**
 * @param {string} text an opening_hours value
 * @returns {Array<{day_of_week:number, open_time:string, close_time:string}>|null}
 */
function parseOpeningHours(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (!value || value.length > 300) return null;
  const week = new Map();
  const all = [0, 1, 2, 3, 4, 5, 6];
  if (value === '24/7') {
    return all.map((d) => ({ day_of_week: d, open_time: '00:00', close_time: '23:59' }));
  }
  for (const raw of value.split(';')) {
    const rule = raw.trim();
    // Holiday rules ("PH off") say nothing about an ordinary week.
    if (!rule || /^(?:PH|SH)\b/i.test(rule)) continue;
    // "Mo-Fr 08:00-17:00", "Sa off", "08:00-17:00", "Mo,We 09:00-12:00,13:00-17:00", "Su closed"
    const match = /^(?:([A-Za-z]{2}(?:\s*[-,]\s*[A-Za-z]{2})*)\s+)?(.+)$/.exec(rule);
    if (!match) return null;
    let ruleDays = all;
    let rest = match[2].trim();
    if (match[1]) {
      ruleDays = days(match[1].replace(/\s+/g, ''));
      if (!ruleDays) return null;
    } else if (/^[A-Za-z]{2}(?:\s*[-,]\s*[A-Za-z]{2})*$/.test(rest)) {
      // A day list with no times ("Mo-Fr") says nothing usable.
      return null;
    }
    rest = rest.toLowerCase();
    if (rest === 'off' || rest === 'closed') {
      for (const d of ruleDays) week.set(d, []);
      continue;
    }
    if (rest === '24/7' || rest === '00:00-24:00') {
      for (const d of ruleDays) week.set(d, [['00:00', '23:59']]);
      continue;
    }
    const ruleSpans = spans(rest);
    if (!ruleSpans) return null;
    for (const d of ruleDays) week.set(d, ruleSpans);
  }
  const rows = [];
  for (const d of all) {
    for (const [open, close] of week.get(d) || []) rows.push({ day_of_week: d, open_time: open, close_time: close });
  }
  return rows.length ? rows : null;
}

module.exports = { parseOpeningHours };
