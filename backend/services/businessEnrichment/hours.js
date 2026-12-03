/**
 * Opening hours from a website, as BusinessHours rows the hours routes take (PUT
 * /:businessId/locations/:locationId/hours and the create wizard): day_of_week 0–6 with 0 = Sunday (Postgres DOW),
 * open_time/close_time "HH:MM" (24-hour), is_closed. A day with a break is two rows (each with its own open_time);
 * an overnight interval keeps close_time earlier than open_time (as business_location_open_now reads it); all day
 * is 00:00–23:59. A week is returned whole: once any day has hours, a day without any is closed.
 */

const DAY_NAMES = [
  ['su', 'sun', 'sunday'], ['mo', 'mon', 'monday'], ['tu', 'tue', 'tues', 'tuesday'],
  ['we', 'wed', 'weds', 'wednesday'], ['th', 'thu', 'thur', 'thurs', 'thursday'], ['fr', 'fri', 'friday'],
  ['sa', 'sat', 'saturday'],
];
const DAY_INDEX = new Map(DAY_NAMES.flatMap((names, index) => names.map((name) => [name, index])));
const DAY_WORD = '(?:mo(?:n(?:day)?)?|tu(?:e(?:s(?:day)?)?)?|we(?:d(?:s|nesday)?)?|th(?:u(?:r(?:s(?:day)?)?)?)?|fr(?:i(?:day)?)?|sa(?:t(?:urday)?)?|su(?:n(?:day)?)?)';
const MERIDIEM = '(?:a\\.?m\\.?|p\\.?m\\.?)';
const TIME = `(\\d{1,2})(?:[:.](\\d{2}))?\\s*(${MERIDIEM})?`;
const RANGE = new RegExp(`${TIME}\\s*(?:-|–|—|to|until)\\s*${TIME}`, 'gi');

const pad = (n) => String(n).padStart(2, '0');

/** "HH:MM" from schema.org's opens/closes ("09:00", "09:00:00", "9:00 AM", "21:00:00-07:00"), or null. */
function clockTime(value) {
  const match = /^\s*(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*(a\.?m\.?|p\.?m\.?)?/i.exec(String(value || ''));
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = (match[3] || '').toLowerCase().replace(/\./g, '');
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  if (hour > 24 || minute > 59 || (hour === 24 && minute > 0)) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

/** The day index for "Monday", "https://schema.org/Monday", "Mo", "mon"; null for holidays and the rest. */
function dayIndex(value) {
  const word = String(value || '').trim().replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '')
    .toLowerCase().replace(/\.$/, '');
  return DAY_INDEX.has(word) ? DAY_INDEX.get(word) : null;
}

function daysBetween(from, to) {
  const days = [];
  for (let day = from; ; day = (day + 1) % 7) {
    days.push(day);
    if (day === to || days.length >= 7) break;
  }
  return days;
}

/** A week being collected: day → [{ open, close }] plus days said to be closed. */
function week() {
  const intervals = new Map();
  const closed = new Set();
  return {
    add(day, open, close) {
      if (day === null || !open || !close) return;
      let o = open;
      let c = close;
      if (o === '24:00') o = '00:00';
      if (c === '24:00') c = '23:59';
      if (o === c) {
        // 00:00–00:00 is how Google's guide says "closed all day".
        if (o === '00:00') closed.add(day);
        return;
      }
      if (o === '00:00' && c === '00:00') { closed.add(day); return; }
      const list = intervals.get(day) || [];
      if (!list.some((i) => i.open === o)) list.push({ open: o, close: c });
      intervals.set(day, list);
    },
    close(day) { if (day !== null) closed.add(day); },
    empty: () => intervals.size === 0,
    rows() {
      if (intervals.size === 0) return [];
      const rows = [];
      for (let day = 0; day < 7; day += 1) {
        const list = (intervals.get(day) || []).sort((a, b) => a.open.localeCompare(b.open));
        if (!list.length) rows.push({ day_of_week: day, open_time: null, close_time: null, is_closed: true });
        for (const { open, close } of list) rows.push({ day_of_week: day, open_time: open, close_time: close, is_closed: false });
      }
      return rows;
    },
  };
}

const asArray = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

/** Rows from schema.org openingHoursSpecification (one object or a list). `today` is "YYYY-MM-DD". */
function fromSpecification(specs, today) {
  const w = week();
  for (const spec of asArray(specs)) {
    if (!spec || typeof spec !== 'object') continue;
    const from = typeof spec.validFrom === 'string' ? spec.validFrom.slice(0, 10) : null;
    const through = typeof spec.validThrough === 'string' ? spec.validThrough.slice(0, 10) : null;
    // One day (a holiday) or a season that is over is not the weekly schedule.
    if (from && through && from === through) continue;
    if (through && today && through < today) continue;
    if (from && today && from > today) continue;
    const open = clockTime(spec.opens);
    const close = clockTime(spec.closes);
    for (const day of asArray(spec.dayOfWeek).map(dayIndex)) {
      if (day === null) continue;
      if (!open && !close) w.close(day);
      else w.add(day, open, close);
    }
  }
  return w.rows();
}

function to24(hour, minute, meridiem) {
  let h = Number(hour);
  const m = Number(minute || 0);
  const mer = (meridiem || '').toLowerCase().replace(/\./g, '');
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  if (h > 24 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

/** The intervals in a times part ("09:00-17:00", "11am - 2pm, 5-9pm", "9-5"). */
function rangesIn(part) {
  const out = [];
  RANGE.lastIndex = 0;
  for (const m of part.matchAll(RANGE)) {
    const [, h1, m1, mer1Raw, h2, m2, mer2Raw] = m;
    let mer1 = mer1Raw;
    let mer2 = mer2Raw;
    // "9-5pm": the open time takes the close's meridiem when that keeps it before the close.
    if (!mer1 && mer2) {
      const close12 = Number(h2) % 12;
      mer1 = Number(h1) % 12 <= close12 ? mer2 : (/^p/i.test(mer2) ? 'am' : 'pm');
    }
    if (mer1 && !mer2) mer2 = mer1;
    let open = to24(h1, m1, mer1);
    let close = to24(h2, m2, mer2);
    if (!open || !close) continue;
    // "9-5" with no meridiem and single-digit hours: a working day, not an overnight shift.
    if (!mer1Raw && !mer2Raw && !m1 && !m2 && Number(h2) < Number(h1) && Number(h2) <= 7 && h2.length === 1) {
      close = `${pad(Number(h2) + 12)}:00`;
    }
    if (open === '24:00') open = '00:00';
    out.push({ open, close });
  }
  return out;
}

/** The days in a days part ("Mo-Fr", "Mo,We,Fr", "Monday - Friday", "Tu-Th, Sa"). */
function daysIn(part) {
  const days = new Set();
  const re = new RegExp(`(${DAY_WORD})\\b(?:\\s*(?:-|–|—|to|through|thru)\\s*(${DAY_WORD})\\b)?`, 'gi');
  for (const m of part.matchAll(re)) {
    const from = dayIndex(m[1]);
    const to = m[2] ? dayIndex(m[2]) : from;
    if (from === null || to === null) continue;
    for (const day of daysBetween(from, to)) days.add(day);
  }
  return [...days];
}

/**
 * Rows from openingHours strings (schema.org's "Mo-Fr 09:00-17:00", a list of them, or the looser forms sites
 * write: "Monday–Friday 9am–5pm; Sat 10–2; Sun closed").
 */
function fromStrings(values) {
  const w = week();
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  for (const value of asArray(values)) {
    if (typeof value !== 'string') continue;
    const segments = value
      .replace(/\b(?:daily|every day|7 days a week)\b/gi, 'Mo-Su')
      .replace(/\b24\s*\/\s*7\b/gi, 'Mo-Su 00:00-23:59')
      // A new day list after a time starts a new segment: "Mo-Fr 09:00-17:00 Sa 10:00-14:00".
      .replace(new RegExp(`(\\d|[ap]\\.?m\\.?|closed)\\s*,?\\s+(?=${DAY_WORD}\\b)`, 'gi'), '$1;')
      .split(/[;\n|]+/);
    for (const segment of segments) {
      const firstDigit = segment.search(/\d|closed|open 24/i);
      const daysPart = firstDigit >= 0 ? segment.slice(0, firstDigit) : segment;
      const timesPart = firstDigit >= 0 ? segment.slice(firstDigit) : '';
      let days = daysIn(daysPart);
      if (!days.length && /^\s*\d/.test(segment)) days = everyDay; // "09:00-17:00" alone means every day
      if (!days.length) continue;
      if (/open 24 hours|24 hours/i.test(timesPart)) {
        for (const day of days) w.add(day, '00:00', '23:59');
        continue;
      }
      const ranges = rangesIn(timesPart);
      if (!ranges.length && /closed|off/i.test(timesPart)) {
        for (const day of days) w.close(day);
        continue;
      }
      for (const day of days) for (const { open, close } of ranges) w.add(day, open, close);
    }
  }
  return w.rows();
}

/**
 * Rows from a page's visible text, read strictly: only short lines made of nothing but days and times ("Mon–Fri
 * 6:30am–2pm", "Sat & Sun: 7am - 1pm", "Hours: Daily 7-3", "Sunday closed"). A line with any other word ("Tuesday
 * trivia 7–9pm", "Brunch Sat 9–1") is not opening hours and is skipped.
 */
function fromTextLines(text) {
  const kept = [];
  const dayWords = new RegExp(`\\b${DAY_WORD}\\b\\.?`, 'gi');
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.length > 80) continue;
    const normalized = line.replace(/\b(?:daily|every day|7 days a week)\b/gi, 'Mo-Su');
    dayWords.lastIndex = 0;
    if (!dayWords.test(normalized)) continue;
    RANGE.lastIndex = 0;
    const hasTimes = RANGE.test(normalized);
    if (!hasTimes && !/\bclosed\b/i.test(normalized)) continue;
    const leftover = normalized
      .replace(RANGE, ' ')
      .replace(dayWords, ' ')
      .replace(/\b(?:hours|open|closed|to|through|thru|and|until|noon|midnight)\b/gi, ' ')
      .replace(/[\s:;,.&+\-–—/|()]+/g, '');
    if (leftover) continue;
    kept.push(normalized);
  }
  return kept.some((line) => { RANGE.lastIndex = 0; return RANGE.test(line); }) ? fromStrings(kept.join(';')) : [];
}

/** Rows a model wrote (already shaped like ours): kept only when well formed. */
function fromRows(rows) {
  const w = week();
  for (const row of asArray(rows)) {
    if (!row || typeof row !== 'object') continue;
    const day = Number.isInteger(row.day_of_week) && row.day_of_week >= 0 && row.day_of_week <= 6 ? row.day_of_week : null;
    if (day === null) continue;
    if (row.is_closed === true) { w.close(day); continue; }
    const open = /^\d{2}:\d{2}$/.test(String(row.open_time || '')) ? clockTime(row.open_time) : null;
    const close = /^\d{2}:\d{2}$/.test(String(row.close_time || '')) ? clockTime(row.close_time) : null;
    w.add(day, open, close);
  }
  return w.rows();
}

module.exports = { fromSpecification, fromStrings, fromTextLines, fromRows, clockTime, dayIndex };
