// ============================================================
// Calendarly — availability / free-busy engine (the one genuinely new subsystem).
//
// computeSlots({ ownerType, ownerId, eventType, from, to, viewerTimezone }) -> Slot[]
//
// Design (see reference/calendarly-design-doc.md §4):
//   - Personal availability (schedule + rules + overrides + blocks) is the source of truth.
//   - Home/Business compose members' personal availability:
//       collective  = intersect required members' free time
//       round_robin = union of members; per-slot we return the eligible host SET
//                     (the fair-rotation PICK happens at booking-create time, not here).
//   - A business's opening hours count too (Wave C, EventType.availability_source): its people are free while it is
//     open, so a business with hours is bookable before anyone sets up a schedule.
//   - Wall-clock rules ("9:00") are resolved to instants in the schedule's timezone via luxon,
//     so a 9:00 rule stays 9:00 across a DST boundary. Slots are returned as UTC instants plus
//     a viewer-timezone rendering.
//   - Busy = existing bookings ∪ availability blocks ∪ (home) shared-calendar events. Recurring
//     busy is RRULE-expanded across the window regardless of anchor date (a naive start_at-window
//     filter would silently drop a series anchored before `from` and cause double-booking).
//   - Buffers pad BUSY intervals (not candidate starts): a candidate [s, s+D] must fit in free
//     space where busy has been padded by [busy.start - buffer_after, busy.end + buffer_before].
//
// The pure core (interval math) takes already-fetched data and is unit-tested without a DB.
// The DB wrapper batches queries (one per source, ANY(member_ids)) to avoid N+1.
// ============================================================

const { DateTime, IANAZone } = require('luxon');
const { rrulestr } = require('rrule');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { userFacing } = require('../../utils/userFacingError');
const { isUuid } = require('../../utils/pagingValues');
const { readByIds } = require('../businessMoney/shared');
const { loadBusinessHours, openWindows } = require('./businessHours');
const { chosenOf } = require('./addOns');
const { crewDayBusyIntervals } = require('../crewDay/busy');

const MIN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// The most a clock change moves a wall time that doesn't exist that day.
const DST_SHIFT_MAX_MS = 3 * 60 * MIN_MS;
const MAX_RECURRENCE_INSTANCES = 1000; // safety bound on RRULE expansion per series

// ------------------------------------------------------------
// Interval math — intervals are { start, end } in epoch ms, half-open [start, end).
// ------------------------------------------------------------

/** Merge a list of intervals into a sorted, non-overlapping set. */
function mergeIntervals(intervals) {
  const valid = intervals.filter((i) => i && i.end > i.start).sort((a, b) => a.start - b.start);
  const out = [];
  for (const iv of valid) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) {
      last.end = Math.max(last.end, iv.end);
    } else {
      out.push({ start: iv.start, end: iv.end });
    }
  }
  return out;
}

/** base minus blockers (both lists of intervals). Returns the free remainder. */
function subtractIntervals(base, blockers) {
  const merged = mergeIntervals(blockers);
  let result = mergeIntervals(base);
  for (const block of merged) {
    const next = [];
    for (const iv of result) {
      if (block.end <= iv.start || block.start >= iv.end) {
        next.push(iv); // no overlap
        continue;
      }
      if (block.start > iv.start) next.push({ start: iv.start, end: block.start });
      if (block.end < iv.end) next.push({ start: block.end, end: iv.end });
    }
    result = next;
  }
  return result.filter((i) => i.end > i.start);
}

/** Intersection of two interval lists. */
function intersectTwo(a, b) {
  const A = mergeIntervals(a);
  const B = mergeIntervals(b);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    const start = Math.max(A[i].start, B[j].start);
    const end = Math.min(A[i].end, B[j].end);
    if (end > start) out.push({ start, end });
    if (A[i].end < B[j].end) i++;
    else j++;
  }
  return out;
}

/** Intersection across many interval lists. Empty input -> empty (no availability). */
function intersectAll(lists) {
  if (!lists.length) return [];
  let acc = mergeIntervals(lists[0]);
  for (let k = 1; k < lists.length; k++) {
    acc = intersectTwo(acc, lists[k]);
    if (!acc.length) break;
  }
  return acc;
}

/** True if some interval in `intervals` fully covers [s, e]. */
function intervalsCover(intervals, s, e) {
  return intervals.some((iv) => iv.start <= s && iv.end >= e);
}

// ------------------------------------------------------------
// Recurrence — expand a recurring busy series across [fromMs, toMs].
// ------------------------------------------------------------

// rrule accepts out-of-range filters such as BYMONTH=13. An empty result
// from one of those filters cannot certify that the worker is free.
function validBlockFilters(rule) {
  const seen = new Set();
  const ranges = {
    BYMONTH: [1, 12], BYMONTHDAY: [-31, 31], BYYEARDAY: [-366, 366],
    BYWEEKNO: [-53, 53], BYSETPOS: [-366, 366],
    BYHOUR: [0, 23], BYMINUTE: [0, 59], BYSECOND: [0, 59],
  };
  for (const part of rule.trim().toUpperCase().replace(/^RRULE:/, '').split(';')) {
    const [key, value, extra] = part.split('=');
    if (!value || extra != null || seen.has(key)) return false;
    seen.add(key);
    if (key === 'UNTIL') {
      if (!/^\d{8}(?:T\d{6}Z?)?$/.test(value) || !DateTime.fromISO(value, { zone: 'utc' }).isValid) return false;
    } else if (key === 'BYDAY') {
      if (!value.split(',').every((v) => /^(?:[+-]?(?:[1-9]|[1-4]\d|5[0-3]))?(?:MO|TU|WE|TH|FR|SA|SU)$/.test(v))) return false;
    } else if (Object.hasOwn(ranges, key)) {
      const [min, max] = ranges[key];
      if (!value.split(',').every((v) => /^[+-]?\d+$/.test(v) &&
          Number(v) >= min && Number(v) <= max && (min === 0 || Number(v) !== 0))) return false;
    } else if (!['FREQ', 'COUNT', 'INTERVAL', 'WKST'].includes(key)) {
      return false;
    }
  }
  return seen.has('FREQ') && !(seen.has('UNTIL') && seen.has('COUNT'));
}

// A block is one series anchored to the submitted start. Check both the
// repeat interval and the time zone before offering any openings.
function blockRule(rule, timezone, dtstart) {
  if (timezone && !IANAZone.isValidZone(timezone)) return null;
  if (!validBlockFilters(rule)) return null;
  try {
    const series = rrulestr(rule.trim(), { dtstart });
    const { interval, count } = series.options;
    if (!Number.isSafeInteger(interval) || interval < 1 ||
        (count != null && (!Number.isSafeInteger(count) || count < 1))) return null;
    return series;
  } catch {
    return null;
  }
}

function validBlockRepeat(rule, timezone, start) {
  return Boolean(blockRule(rule, timezone, new Date(start)));
}

/**
 * Expand a recurrence_rule into busy instances overlapping [fromMs, toMs].
 * `anchorMs`/`durationMs` describe the series' first occurrence. Falls back to the single
 * stored interval for a one-off or unreadable Home event. A provider block
 * must expand completely before we can offer that worker’s later times.
 *
 * `timezone` (optional, from the row's stored zone) makes the expansion WALL-CLOCK correct
 * across DST: rrule iterates naive (UTC-labeled) timestamps, so a series expanded on bare
 * UTC instants drifts by an hour after each DST change ("every Monday 09:00" became 08:00 or
 * 10:00 local). We hand rrule the anchor's wall clock as fake-UTC and map each occurrence's
 * wall clock back to a real instant in the zone. With zone=UTC (legacy rows: no stored
 * timezone) this degrades to exactly the previous behavior.
 */
function expandRecurrence(rule, anchorMs, durationMs, fromMs, toMs, timezone, { personalBlock = false, requireComplete = false } = {}) {
  if (!rule || typeof rule !== 'string' || !rule.trim()) {
    if (requireComplete) throw scheduleUnavailable();
    return [{ start: anchorMs, end: anchorMs + durationMs }];
  }
  if (requireComplete && (!Number.isFinite(anchorMs) || !Number.isFinite(durationMs) || durationMs <= 0)) {
    throw scheduleUnavailable();
  }
  try {
    const zone = timezone && DateTime.fromMillis(anchorMs, { zone: timezone }).isValid ? timezone : 'UTC';
    const anchorWall = DateTime.fromMillis(anchorMs, { zone });
    // Older web clients stored All day as local 00:00–23:59. Recognize that exact pair
    // in the authored zone, not a duration: timed and overnight blocks keep elapsed time.
    const storedEnd = anchorMs + durationMs;
    const midnight = personalBlock && anchorMs === anchorWall.startOf('day').toMillis()
      ? anchorWall.plus({ days: 1 }).startOf('day').toMillis() : null;
    const allDay = midnight !== null && (storedEnd === midnight ||
      (timezone && anchorWall.hour === 0 && storedEnd === anchorWall.set({ hour: 23, minute: 59 }).toMillis()));
    const anchorEnd = allDay ? midnight : storedEnd;
    const dtstart = new Date(Date.UTC(
      anchorWall.year, anchorWall.month - 1, anchorWall.day,
      anchorWall.hour, anchorWall.minute, anchorWall.second
    ));
    const ruleObj = personalBlock ? blockRule(rule, timezone, dtstart) : rrulestr(rule.trim(), { dtstart });
    if (!ruleObj) throw scheduleUnavailable();
    // Search window padded back by one duration so an occurrence that STARTS before `from`
    // but ends inside the window is still captured. The DAY_MS pad also absorbs the fake-UTC
    // wall-clock offset (at most ±14h) since `after`/`before` compare fake-UTC stamps.
    const after = new Date(Math.max(0, fromMs - durationMs - DAY_MS));
    const before = new Date(toMs + DAY_MS);
    const occurrences = ruleObj.between(after, before, true, (_, count) => count < MAX_RECURRENCE_INSTANCES + 1);
    if (personalBlock && occurrences.length > MAX_RECURRENCE_INSTANCES) throw scheduleUnavailable();
    const out = [];
    for (const occ of occurrences.slice(0, MAX_RECURRENCE_INSTANCES)) {
      // Fake-UTC wall clock -> real instant in the series' zone (nonexistent spring-forward
      // times shift forward; ambiguous fall-back times take the earlier offset).
      const start = DateTime.fromObject(
        {
          year: occ.getUTCFullYear(), month: occ.getUTCMonth() + 1, day: occ.getUTCDate(),
          hour: occ.getUTCHours(), minute: occ.getUTCMinutes(), second: occ.getUTCSeconds(),
        },
        { zone }
      );
      if (!start.isValid) {
        if (requireComplete) throw scheduleUnavailable();
        continue;
      }
      const s = start.toMillis();
      const e = allDay ? start.plus({ days: 1 }).startOf('day').toMillis() : s + durationMs;
      if (e > fromMs && s < toMs) out.push({ start: s, end: e });
    }
    // Always include the anchor occurrence itself if it overlaps the window.
    if (anchorEnd > fromMs && anchorMs < toMs) {
      out.push({ start: anchorMs, end: anchorEnd });
    }
    return mergeIntervals(out);
  } catch {
    if (requireComplete) throw scheduleUnavailable();
    if (personalBlock) {
      // Uncertain time belongs only to this worker. Preserve other workers'
      // openings and times before this block ever started.
      return anchorMs < toMs ? [{ start: Math.max(anchorMs, fromMs), end: toMs }] : [];
    }
    logger.warn('[availabilityService] calendar recurrence unreadable');
    return [{ start: anchorMs, end: anchorMs + durationMs }];
  }
}

// ------------------------------------------------------------
// Schedule -> free working windows in [fromMs, toMs], DST-correct via luxon.
// weekday convention: 0=Sunday .. 6=Saturday (JS getDay()).
// ------------------------------------------------------------

function parseHm(timeStr) {
  // "HH:MM:SS" or "HH:MM"
  const [h, m] = String(timeStr).split(':');
  return { hour: parseInt(h, 10) || 0, minute: parseInt(m, 10) || 0 };
}

/**
 * @param {{timezone, rules:[{weekday,start_time,end_time}], overrides:[{date,is_unavailable,start_time,end_time}]}} schedule
 * @returns {Array<{start,end}>} working windows (ms) clipped to [fromMs, toMs]
 */
function buildWeeklyWindows(schedule, fromMs, toMs) {
  const tz = schedule.timezone || 'UTC';
  const rules = schedule.rules || [];
  // date -> override[] — a date may carry SEVERAL partial windows (split days, e.g. 9–11 +
  // 14–16 from the web multi-block composer). A Map<date, override> silently kept only the
  // last row, dropping every other window for that day.
  const overridesByDate = new Map();
  for (const ov of schedule.overrides || []) {
    const list = overridesByDate.get(ov.date);
    if (list) list.push(ov);
    else overridesByDate.set(ov.date, [ov]);
  }

  const windows = [];
  let day = DateTime.fromMillis(fromMs, { zone: tz }).startOf('day');
  const lastDay = DateTime.fromMillis(toMs, { zone: tz }).endOf('day');

  // Bound the loop (defensive — horizons are clamped upstream, but never loop unbounded).
  let guard = 0;
  while (day <= lastDay && guard < 800) {
    guard += 1;
    const dateKey = day.toFormat('yyyy-MM-dd');
    const jsWeekday = day.weekday % 7; // luxon Mon=1..Sun=7 -> Sun=0..Sat=6
    const dayOverrides = overridesByDate.get(dateKey);

    let dayWindows = [];
    if (dayOverrides && dayOverrides.length) {
      if (dayOverrides.some((ov) => ov.is_unavailable)) {
        dayWindows = []; // whole day off (an unavailable marker wins over any partial windows)
      } else {
        dayWindows = dayOverrides
          .filter((ov) => ov.start_time && ov.end_time)
          .map((ov) => ({ start_time: ov.start_time, end_time: ov.end_time }));
      }
    } else {
      dayWindows = rules
        .filter((r) => Number(r.weekday) === jsWeekday)
        .map((r) => ({ start_time: r.start_time, end_time: r.end_time }));
    }

    for (const w of dayWindows) {
      const s = parseHm(w.start_time);
      const e = parseHm(w.end_time);
      const winStart = day.set({ hour: s.hour, minute: s.minute, second: 0, millisecond: 0 });
      const winEnd = day.set({ hour: e.hour, minute: e.minute, second: 0, millisecond: 0 });
      if (!winStart.isValid || !winEnd.isValid) continue;
      const startMs = Math.max(winStart.toMillis(), fromMs);
      const endMs = Math.min(winEnd.toMillis(), toMs);
      if (endMs > startMs) windows.push({ start: startMs, end: endMs });
    }
    day = day.plus({ days: 1 });
  }
  return mergeIntervals(windows);
}

/** When a member works: their schedule, or (a business's) its opening hours, or the time that is in both. */
function memberWindows(schedule, fromMs, toMs) {
  if (!schedule.openHours) return buildWeeklyWindows(schedule, fromMs, toMs);
  const open = openWindows(schedule.openHours, fromMs, toMs);
  return schedule.rules ? intersectTwo(open, buildWeeklyWindows(schedule, fromMs, toMs)) : mergeIntervals(open);
}

// ------------------------------------------------------------
// Per-member free intervals = windows − padded busy.
// ------------------------------------------------------------

function memberFreeIntervals({ schedule, busy, eventType }, fromMs, toMs) {
  const windows = memberWindows(schedule, fromMs, toMs);
  const bufBefore = (eventType.buffer_before_min || 0) * MIN_MS;
  const bufAfter = (eventType.buffer_after_min || 0) * MIN_MS;
  const paddedBusy = (busy || []).map((b) => ({
    start: b.start - bufAfter, // gap required AFTER the new meeting, BEFORE existing busy
    end: b.end + bufBefore, // gap required BEFORE the new meeting, AFTER existing busy
  }));
  return subtractIntervals(windows, paddedBusy);
}

// ------------------------------------------------------------
// Gridding — candidate starts aligned to slot_interval within free space, in a reference tz.
// ------------------------------------------------------------

function gridStartsInInterval(iv, intervalMin, durationMin, refTz, out) {
  const durMs = durationMin * MIN_MS;
  // Align to slot_interval boundaries in WALL-CLOCK minutes (refTz) and step the cursor in
  // wall-clock units too. Elapsed-ms math breaks on DST-change days: after spring-forward,
  // 9:00 AM is 540 wall minutes but 480 elapsed minutes past midnight. (Luxon's plus({ minutes })
  // is elapsed time, so each start is set on the clock instead: adding 540 minutes to that day's
  // midnight lands on 10:00, and the day lost its first hour.)
  const startDt = DateTime.fromMillis(iv.start, { zone: refTz });
  const midnight = startDt.startOf('day');
  // A time the clock shows twice (the hour that repeats when the clocks go back) is two instants, the earlier first.
  const onTheClock = (minutes) => midnight.plus({ days: Math.floor(minutes / 1440) })
    .set({ hour: Math.floor((minutes % 1440) / 60), minute: minutes % 60 }).getPossibleOffsets().map((dt) => dt.toMillis());
  const minutesIn = startDt.hour * 60 + startDt.minute + (startDt.second > 0 || startDt.millisecond > 0 ? 1 : 0);
  let minutes = Math.ceil(minutesIn / intervalMin) * intervalMin;
  let instants = onTheClock(minutes);
  let guard = 0;
  // A nonexistent wall time (inside the spring-forward gap) shifts later, so the starts after it can be earlier than it:
  // 2:30 is 3:30 that day, and 3:00 follows it. A start that no longer fits ends the walk only once it is past the end
  // by more than any such shift.
  while (instants[0] + durMs <= iv.end + DST_SHIFT_MAX_MS && guard < 5000) {
    guard += 1;
    // Only real instants that sit inside the free interval are emitted.
    for (const cursor of instants) if (cursor >= iv.start && cursor + durMs <= iv.end) out.push(cursor);
    minutes += intervalMin;
    instants = onTheClock(minutes);
  }
}

// ------------------------------------------------------------
// Pure core — given each member's free intervals, produce slots.
// ------------------------------------------------------------

/**
 * @param {Object} args
 * @param {Object<string, Array<{start,end}>>} args.membersFree  free intervals per member id
 * @param {string[]} args.memberIds            all participating member ids (ordered)
 * @param {string[]} args.requiredMemberIds    required members (collective); defaults to memberIds
 * @param {string}   args.mode                 one_on_one | collective | round_robin | group
 * @param {Object}   args.eventType            { default_duration, slot_interval_min, min_notice_min, max_horizon_days }
 * @param {string}   args.refTz                timezone used to align the candidate grid
 * @param {number}   args.fromMs
 * @param {number}   args.toMs
 * @param {number}   args.nowMs
 * @returns {Array<{startMs,endMs,eligibleHosts:string[]}>}
 */
function computeSlotsCore({ membersFree, memberIds, requiredMemberIds, mode, eventType, refTz, fromMs, toMs, nowMs, durationMin, groupSeatCounts, cappedDays, groupTimes }) {
  // Honour the invitee's chosen duration when the event type offers several
  // (`durations[]`); fall back to the default. Without this, booking any non-default
  // duration can never match a generated slot and always 409s SLOT_UNAVAILABLE.
  const D = minutesOf(eventType, durationMin);
  const I = eventType.slot_interval_min;
  const durMs = D * MIN_MS;
  const bufBeforeMs = (eventType.buffer_before_min || 0) * MIN_MS;
  const bufAfterMs = (eventType.buffer_after_min || 0) * MIN_MS;
  const minNoticeMs = (eventType.min_notice_min || 0) * MIN_MS;
  const maxHorizonMs = nowMs + (eventType.max_horizon_days || 60) * DAY_MS;
  const effectiveFrom = Math.max(fromMs, nowMs + minNoticeMs);
  const effectiveTo = Math.min(toMs, maxHorizonMs);
  if (!memberIds.length || effectiveFrom >= effectiveTo) return [];

  const required = (requiredMemberIds && requiredMemberIds.length ? requiredMemberIds : memberIds);

  let candidateSource;
  if (mode === 'collective') {
    candidateSource = intersectAll(required.map((id) => membersFree[id] || []));
  } else if (mode === 'round_robin') {
    candidateSource = mergeIntervals(memberIds.flatMap((id) => membersFree[id] || []));
  } else {
    // one_on_one / group — the owner is members[0]
    candidateSource = membersFree[memberIds[0]] || [];
  }

  const rawStarts = [];
  for (const iv of candidateSource) {
    gridStartsInInterval(iv, I, D, refTz, rawStarts);
  }

  const seen = new Set();
  const slots = [];
  for (const s of rawStarts.sort((a, b) => a - b)) {
    const e = s + durMs;
    if (s < effectiveFrom || s > effectiveTo || e > toMs) continue;
    if (seen.has(s)) continue;
    seen.add(s);

    // Group events: the host stays free across the slot until seat_cap is reached, so drop
    // only the slots that are actually full. The DB trigger (booking_enforce_group_cap) is
    // still the atomic authority — this just avoids offering a slot that will be rejected.
    if (mode === 'group' && groupSeatCounts) {
      const taken = groupSeatCounts.get(s) || 0;
      if (taken >= Math.max(1, eventType.seat_cap || 1)) continue;
    }
    // Only seats in the same class share time. A service may have changed
    // length since an earlier seat was booked, including on a personal page.
    if (groupTimes && groupTimes.some((t) => (t.shareable === false || t.startAt !== s || t.endAt !== e)
      && t.start < e + bufAfterMs && t.end > s - bufBeforeMs)) continue;

    // Days already at the event type's daily_cap never render bookable slots — booking one
    // would only 409 DAILY_CAP_REACHED (assertBookingLimits + booking_daily_cap_trg).
    // Day key = UTC date of the start instant, the same definition those guards use.
    if (cappedDays && cappedDays.size && cappedDays.has(Math.floor(s / DAY_MS))) continue;

    let eligibleHosts;
    if (mode === 'round_robin') {
      eligibleHosts = memberIds.filter((id) => intervalsCover(membersFree[id] || [], s, e));
      if (!eligibleHosts.length) continue;
    } else if (mode === 'collective') {
      // by construction every required member is free across this slot
      eligibleHosts = required.slice();
    } else {
      eligibleHosts = [memberIds[0]];
    }
    slots.push({ startMs: s, endMs: e, eligibleHosts });
  }
  return slots;
}

// ------------------------------------------------------------
// DB layer — resolve members, batch-fetch busy, then call the pure core.
// ------------------------------------------------------------

// A failed calendar read is not evidence that someone is free. Also refuse
// incomplete result sets if the database API capped a busy interval query.
function scheduleUnavailable() {
  return Object.assign(new Error('We couldn’t check this schedule. Please try again.'), {
    statusCode: 503, code: 'SCHEDULE_UNAVAILABLE',
  });
}

function checked({ data, error, count }) {
  if (error || (count != null && count !== data?.length)) throw scheduleUnavailable();
  return data;
}

// A whole team can have more active assignments or shift rules than one
// database response permits. Page by stable id, not offset. If a read fails
// or the remaining count changes, never offer a partial calendar.
async function calendarRows(query) {
  const rows = [];
  let total;
  do {
    let page = query().order('id');
    if (rows.length) page = page.gt('id', rows[rows.length - 1].id);
    const { data, count, error } = await page;
    if (total === undefined) total = count;
    if (error || !Array.isArray(data) || !Number.isSafeInteger(count)
      || count !== total - rows.length || data.length > count || (count > 0 && !data.length)) {
      throw scheduleUnavailable();
    }
    rows.push(...data);
  } while (rows.length < total);
  return rows;
}

// Match only calendar dates that could affect the requested window. Leave a
// day on each side because the members need not share a time zone.
function overrideDates(fromMs, toMs) {
  return {
    first: new Date(fromMs - DAY_MS).toISOString().slice(0, 10),
    last: new Date(toMs + DAY_MS).toISOString().slice(0, 10),
  };
}

async function loadScheduleForUser(userId, scheduleId, dates) {
  let schedule = null;
  if (scheduleId) {
    // Ownership-scoped: schedule_id on an event type is host-settable input. Without the
    // user_id predicate a foreign schedule id silently drove another user's hours into this
    // host's availability; scoping degrades a foreign pointer to the owner's default.
    const result = await supabaseAdmin
      .from('AvailabilitySchedule')
      .select('*')
      .eq('id', scheduleId)
      .eq('user_id', userId)
      .maybeSingle();
    schedule = checked(result) || null;
  }
  if (!schedule) {
    const result = await supabaseAdmin
      .from('AvailabilitySchedule')
      .select('*')
      .eq('user_id', userId)
      .eq('is_default', true)
      .maybeSingle();
    schedule = checked(result) || null;
  }
  if (!schedule) return null; // member has not set hours -> contributes nothing
  const [rules, overrides] = await Promise.all([
    supabaseAdmin.from('AvailabilityRule').select('weekday, start_time, end_time', { count: 'exact' }).eq('schedule_id', schedule.id),
    supabaseAdmin.from('AvailabilityOverride').select('date, is_unavailable, start_time, end_time', { count: 'exact' })
      .eq('schedule_id', schedule.id).gte('date', dates.first).lte('date', dates.last),
  ]);
  return { id: schedule.id, timezone: schedule.timezone, rules: checked(rules) || [], overrides: checked(overrides) || [] };
}

/**
 * The people who can host a business's event type, in the order they were assigned: its active assignees who are on
 * the business's team today (someone who left keeps an assignee row). A business is never its own host, so a row that
 * names the business stands for its first owner, who also hosts when nobody is assigned and the business is booked by
 * its opening hours (`byHours`). `hostUserId` is the host of the booking being moved: a one-to-one or group event type
 * is hosted by the first of these, so a teammate who was given a booking comes first for it. Throws when it can't be
 * read: an empty list would say "no one".
 * @returns {Promise<(byHours: boolean) => string[]>}
 */
async function readBusinessHosts(businessId, eventType, hostUserId) {
  const [assignees, team] = await Promise.all([
    // A service not booked online yet has no event type, and nobody picked for it.
    eventType.id ? supabaseAdmin.from('EventTypeAssignee').select('subject_id', { count: 'exact' }).eq('event_type_id', eventType.id).eq('is_active', true)
      .order('priority', { ascending: true }).order('subject_id', { ascending: true }) : { data: [] },
    supabaseAdmin.from('BusinessTeam').select('user_id, role_base', { count: 'exact' }).eq('business_user_id', businessId).eq('is_active', true)
      .order('created_at', { ascending: true }),
  ]);
  checked(assignees);
  checked(team);
  const onTeam = new Set((team.data || []).filter((m) => m.role_base !== 'viewer').map((m) => m.user_id));
  const firstOwner = (team.data || []).find((m) => m.role_base === 'owner')?.user_id;
  const assigned = (assignees.data || []).map((a) => (a.subject_id === businessId ? firstOwner : a.subject_id)).filter((id) => onTeam.has(id));
  // Opening hours cannot replace a missing team. A business id and its
  // owner can refer to the same person.
  if (eventType.assignment_mode === 'collective') {
    const distinctHosts = new Set(assigned).size;
    if (distinctHosts < 2 || distinctHosts !== assignees.data?.length) return () => [];
  }
  // A customer who picked a person can only move to that person's openings. Even by opening hours,
  // never substitute the owner if that person is gone, no longer does the service or can only view.
  if (eventType.requireSelectedHost) {
    const eligible = eventType.assignment_mode === 'round_robin' && hostUserId && assigned.includes(hostUserId);
    if (!eligible) return () => [];
  }
  const hostFirst = ['one_on_one', 'group'].includes(eventType.assignment_mode || 'one_on_one') && onTeam.has(hostUserId);
  return (byHours) => {
    // Opening hours cover an unassigned service. They cannot replace a team
    // whose selected workers have all left or lost their booking role.
    const ids = !assignees.data?.length && byHours && firstOwner ? [firstOwner] : assigned;
    return [...new Set(hostFirst ? [hostUserId, ...ids] : ids)];
  };
}

/** The people who do a business's service, its first owner when nobody is picked. */
async function businessHosts(businessId, eventType) {
  return (await readBusinessHosts(businessId, eventType, null))(true);
}

// Opening the availability screen makes everyone a schedule: weekdays 9 to 5, where they are. One nobody has touched is not a
// schedule they chose, so a business is never booked by it. `starter` marks it; the rest catches a save that didn't clear the mark.
function isUntouchedSchedule(schedule) {
  const made = Date.parse(schedule.created_at);
  return schedule.starter === true && schedule.updated_at === schedule.created_at
    && schedule.overrides.length === 0 && schedule.rules.length === 5
    && schedule.rules.every((r) => r.weekday >= 1 && r.weekday <= 5 && r.start_time === '09:00:00' && r.end_time === '17:00:00'
      && Math.abs(Date.parse(r.created_at) - made) < 60 * 1000);
}

/** The schedules these people set up themselves, by person. Throws when it can't be read. */
async function schedulesSetBy(userIds, dates) {
  if (!userIds.length) return new Map();
  const schedules = checked(await supabaseAdmin.from('AvailabilitySchedule')
    // Even an override outside this search counts as having edited a starter schedule.
    .select('id, user_id, timezone, starter, created_at, updated_at, edits:AvailabilityOverride(id)', { count: 'exact' })
    .limit(1, { referencedTable: 'edits' })
    .in('user_id', userIds).eq('is_default', true));
  if (!schedules.length) return new Map();

  // An exact parent count says nothing about truncation of embedded rows.
  // A missed day off could otherwise be offered as a regular shift.
  const byId = new Map(schedules.map(schedule => [schedule.id, { ...schedule, rules: [], overrides: [] }]));
  const ids = [...byId.keys()];
  const [rules, overrides] = await Promise.all([
    calendarRows(() => supabaseAdmin.from('AvailabilityRule')
      .select('id, schedule_id, weekday, start_time, end_time, created_at', { count: 'exact' }).in('schedule_id', ids)),
    // Service setup only asks whether schedules exist, without querying a slot range.
    dates ? calendarRows(() => supabaseAdmin.from('AvailabilityOverride')
      .select('id, schedule_id, date, is_unavailable, start_time, end_time', { count: 'exact' })
      .in('schedule_id', ids).gte('date', dates.first).lte('date', dates.last)) : [],
  ]);
  for (const rule of rules) byId.get(rule.schedule_id).rules.push(rule);
  for (const day of overrides) byId.get(day.schedule_id).overrides.push(day);
  const set = [...byId.values()].filter(schedule => schedule.edits?.length || !isUntouchedSchedule(schedule));
  return new Map(set.map(schedule => [schedule.user_id, schedule]));
}

/**
 * Who can host a business's event type, and when each of them works (EventType.availability_source):
 *   staff_schedules  their own schedule
 *   business_hours   the business's opening hours
 *   hybrid           the opening hours, narrowed by their own schedule when they have set one; or just the one there is
 */
async function resolveBusinessMembers(businessId, eventType, hostUserId, dates) {
  const source = eventType.availability_source || 'hybrid';
  const [found, hostsWhen] = await Promise.all([
    source === 'staff_schedules' ? null : loadBusinessHours(businessId, eventType.location_id),
    readBusinessHosts(businessId, eventType, hostUserId),
  ]);
  const hours = found && found.timezone ? found : null; // hours with no time zone can't be turned into times
  const memberIds = hostsWhen(!!hours);
  const own = source === 'business_hours' ? new Map() : await schedulesSetBy(memberIds, dates);
  const schedules = {};
  for (const id of memberIds) {
    if (!hours) schedules[id] = own.get(id) || null;
    else schedules[id] = { timezone: hours.timezone, ...own.get(id), openHours: hours };
  }
  return { memberIds, schedules, requiredMemberIds: memberIds, openingHours: found };
}

/**
 * Why a business's booking has no time to move to on any day, when that is because nothing says when it could be: no
 * opening hours that can be used, and no schedule of whoever would do it. Null otherwise, also when nobody can do it
 * (they left the team), which hours wouldn't change. Throws when it can't be read.
 * @returns {Promise<'hours'|'location'|'staff'|null>} what to add: opening hours, where the ones there are count, or,
 *   for a service booked by its people's own schedules, theirs
 */
async function missingHours(businessId, eventType, hostUserId) {
  const { memberIds, schedules, openingHours } = await resolveBusinessMembers(businessId, eventType, hostUserId, null);
  // Whose times count, as computeSlots has it: whoever has a schedule, the picked person's alone, or everybody's together.
  const set = memberIds.filter((id) => schedules[id]);
  const counted = eventType.requireSelectedHost ? set.filter((id) => id === hostUserId) : set;
  const bookable = eventType.assignment_mode === 'collective' ? set.length === memberIds.length : counted.length > 0;
  if (!memberIds.length || bookable) return null;
  if (eventType.availability_source === 'staff_schedules') return 'staff';
  return openingHours ? 'location' : 'hours';
}

async function resolveMembers(ownerType, ownerId, eventType, memberOverride, hostUserId, dates) {
  if (ownerType === 'user') {
    const schedule = await loadScheduleForUser(ownerId, eventType.schedule_id, dates);
    return { memberIds: [ownerId], schedules: { [ownerId]: schedule }, requiredMemberIds: [ownerId] };
  }
  if (ownerType === 'business' && !(memberOverride && memberOverride.length)) {
    return resolveBusinessMembers(ownerId, eventType, hostUserId, dates);
  }
  // home — explicit members (ephemeral find-a-time) or active assignees of the event type.
  // Deterministic ordering matters: one_on_one picks memberIds[0] as the slot's host, so an
  // unordered SELECT made host assignment (and round-robin tie-breaks) vary run to run.
  let memberIds;
  if (memberOverride && memberOverride.length) {
    memberIds = [...new Set(memberOverride)].sort();
  } else {
    const assignees = await supabaseAdmin
      .from('EventTypeAssignee')
      .select('subject_id', { count: 'exact' })
      .eq('event_type_id', eventType.id)
      .eq('is_active', true)
      .order('priority', { ascending: true })
      .order('subject_id', { ascending: true });
    memberIds = [...new Set((checked(assignees) || []).map((a) => a.subject_id))];
  }
  const schedules = {};
  await Promise.all(
    memberIds.map(async (id) => {
      schedules[id] = await loadScheduleForUser(id, null, dates);
    })
  );
  return { memberIds, schedules, requiredMemberIds: memberIds };
}

// Commitments concern the worker across workplaces. Read no customer
// details. A window alone or a no-show deadline cannot establish a shift.
const TASK_TIME = 'scheduled_start, time_window_start, time_window_end, estimated_duration';
function taskTime(task, bid) {
  if (bid?.starts_at || bid?.ends_at) {
    const start = Date.parse(bid.starts_at);
    const end = Date.parse(bid.ends_at);
    return end > start ? { start, end } : null;
  }
  // An instant assignment may have no bid. A single agreed start and a
  // positive service length are required. Never substitute a default hour.
  const start = Date.parse(task.time_window_start || task.scheduled_start);
  const hours = Number(task.estimated_duration);
  if (!Number.isFinite(start) || !Number.isFinite(hours) || hours <= 0 || hours > 240
    || task.time_window_end != null
    || (task.scheduled_start && Date.parse(task.scheduled_start) !== start)) return null;
  return { start, end: start + hours * 60 * MIN_MS };
}

// A mutually agreed visit takes the helper's time even before it becomes a
// Task. Once materialized, the Task alone decides when (or whether) it blocks.
// Keeping only the visit number here also keeps private terms out of the grid.
async function plannedTaskIntervals(memberIds, fromMs, toMs) {
  const series = await calendarRows(() => supabaseAdmin.from('GigSeries')
    .select('id, helper_id, first_date, local_start, timezone, duration_minutes, cadence, max_occurrences, ' +
      'end_date, skipped_dates, visits:Gig!Gig_series_id_fkey(series_occurrence_index)', { count: 'exact' })
    .in('helper_id', memberIds).eq('state', 'active')
    .lte('first_date', new Date(toMs + DAY_MS).toISOString().slice(0, 10)));
  const intervals = [];
  for (const row of series) {
    const memberId = row.helper_id;
    const zone = row.timezone;
    const first = DateTime.fromISO(row.first_date, { zone: 'utc' });
    if (!first.isValid || !IANAZone.isValidZone(zone) || !Array.isArray(row.visits)
      || !Array.isArray(row.skipped_dates) || !Number.isSafeInteger(row.duration_minutes)
      || row.duration_minutes < 1 || row.duration_minutes > 240 * 60) throw scheduleUnavailable();
    const created = new Set(row.visits.map(visit => visit.series_occurrence_index));
    const duration = row.duration_minutes * MIN_MS;
    for (let i = 0; i < row.max_occurrences; i++) {
      const date = first.plus(row.cadence === 'monthly'
        ? { months: i } : { weeks: i * (row.cadence === 'biweekly' ? 2 : 1) }).toISODate();
      if (row.end_date && date > row.end_date) break;
      if (created.has(i + 1) || row.skipped_dates.includes(date)) continue;
      const local = DateTime.fromISO(date + 'T' + row.local_start, { zone });
      if (!local.isValid) throw scheduleUnavailable();
      const start = local.toMillis();
      if (start - DAY_MS >= toMs || start + duration + DAY_MS <= fromMs) continue;
      // An unresolved clock change cannot certify an opening.
      if (local.toFormat('yyyy-MM-dd HH:mm:ss') !== date + ' ' + row.local_start
        || local.getPossibleOffsets().length !== 1) throw scheduleUnavailable();
      if (start < toMs && start + duration > fromMs) intervals.push({ memberId, start, end: start + duration });
    }
  }
  return intervals;
}

async function taskIntervals(memberIds, fromMs, toMs, requireComplete = false) {
  // Read plans before Tasks so concurrent generation cannot lose both.
  const intervals = await plannedTaskIntervals(memberIds, fromMs, toMs);
  // Read unresolved payments first. If one becomes an assignment between
  // reads we can see it twice, but cannot lose it between those two states.
  // Expiry alone does not settle a payment, including while canceling.
  // A helper match must see missing or mismatched payment details too.
  // An inner join would silently drop those holds.
  const join = requireComplete ? '' : '!inner';
  const held = await calendarRows(() => supabaseAdmin.from('GigPaymentAcceptance')
    .select(`id, payee_id, gig_id, gig:Gig${join}(${TASK_TIME}), bid:GigBid${join}(gig_id, user_id, starts_at, ends_at)`, { count: 'exact' })
    .in('payee_id', memberIds).in('state', ['initializing', 'pending', 'canceling'])
    // A private visit is a draft while its money is being held; no other draft has a payment.
    .in('gig.status', ['open', 'draft']).eq('bid.status', 'pending_payment'));
  const assigned = await calendarRows(() => supabaseAdmin.from('Gig')
    .select(`id, accepted_by, ${TASK_TIME}, bids:GigBid(user_id, starts_at, ends_at)`, { count: 'exact' })
    .in('accepted_by', memberIds).in('status', ['assigned', 'in_progress'])
    .in('bids.user_id', memberIds).in('bids.status', ['accepted', 'assigned']));
  const remember = (memberId, task, bid) => {
    const time = taskTime(task, bid);
    if (!time && requireComplete) throw scheduleUnavailable();
    if (time && time.start < toMs && time.end > fromMs) intervals.push({ memberId, ...time });
  };
  for (const task of assigned) {
    const bids = task.bids.filter((bid) => bid.user_id === task.accepted_by);
    if (!bids.length) remember(task.accepted_by, task, null);
    for (const bid of bids) remember(task.accepted_by, task, bid);
  }
  for (const { payee_id: worker, gig_id: taskId, gig, bid } of held) {
    if (gig && bid?.user_id === worker && bid.gig_id === taskId) remember(worker, gig, bid);
    else if (requireComplete) throw scheduleUnavailable();
  }
  return intervals;
}

/**
 * @param {string|null} args.groupEventTypeId  When computing slots for a group event, seats
 *   already taken on THAT event type do not make the host busy — the point of a group event
 *   is that several invitees share one slot. Those rows are counted per start instant instead
 *   and returned as `groupSeatCounts` so the caller can drop slots that are already full.
 *   Bookings on any OTHER event type still occupy the host normally.
 * @returns {Promise<{ busy: Object<string, Array<{start,end}>>, groupSeatCounts: Map<number, number> }>}
 */
async function fetchBusyByMember({ memberIds, ownerType, ownerId, fromMs, toMs, excludeBookingId, groupEventTypeId = null, providerTeams = null }) {
  const busy = {};
  const groupSeatCounts = new Map();
  const groupTimes = groupEventTypeId ? [] : null;
  for (const id of memberIds) busy[id] = [];
  if (!memberIds.length) return { busy, groupSeatCounts, groupTimes };

  const fromIso = new Date(fromMs).toISOString();
  const toIso = new Date(toMs).toISOString();

  // 1. Bookings where these members are host (active statuses), overlapping the window.
  //    Expand each by the booking's OWN buffers so the engine's offered slots match the DB
  //    exclusion constraint (which guards each booking's buffer-padded occupied range).
  //    A business's older bookings are hosted by the business itself, not by one of its people: nobody can say whose
  //    time they take, so they take everyone's.
  const businessHostId = ownerType === 'business' ? ownerId : null;
  const requireComplete = providerTeams !== null;
  const hosts = businessHostId ? [...memberIds, businessHostId] : memberIds.concat(providerTeams || []);
  const bookingsQuery = () => {
    let query = supabaseAdmin
      .from('Booking')
      .select('id, owner_type, owner_id, host_user_id, event_type_id, enforce_exclusive, start_at, end_at, buffer_before_min, buffer_after_min', { count: 'exact' })
      .in('status', ['pending', 'confirmed'])
      .lt('start_at', toIso)
      .gt('end_at', fromIso);
    // A change of instructor does not vacate an existing seat. Include just this
    // event's bookings for other hosts, never their unrelated appointments.
    query = groupEventTypeId
      ? query.or(`host_user_id.in.(${hosts.join(',')}),event_type_id.eq.${groupEventTypeId}`)
      : query.in('host_user_id', hosts);
    // A move should ignore the original booking and all its co-host reservations on every page.
    if (excludeBookingId) {
      query = query.neq('id', excludeBookingId)
        .or(`cohost_of_booking_id.is.null,cohost_of_booking_id.neq.${excludeBookingId}`);
    }
    return query;
  };
  const [bookings, tasks, crewDays] = await Promise.all([
    calendarRows(bookingsQuery),
    taskIntervals(memberIds, fromMs, toMs, requireComplete),
    businessHostId ? crewDayBusyIntervals(businessHostId, fromMs, toMs).catch(() => {
      throw scheduleUnavailable();
    }) : [],
  ]);

  // A route without a named team occupies the whole business. Keep these
  // intervals anonymous, including when a moved visit stands on its own.
  for (const { startMs, endMs, userIds } of crewDays) {
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs
      || (userIds !== null && (!Array.isArray(userIds) || !userIds.length || !userIds.every(isUuid)))) throw scheduleUnavailable();
    for (const id of memberIds) {
      if (userIds === null || userIds.includes(id)) busy[id].push({ start: startMs, end: endMs });
    }
  }
  for (const { memberId, start, end } of tasks) busy[memberId].push({ start, end });
  for (const b of bookings) {
    // Seats on the group event we are computing for: count, don't block. Without this the
    // first attendee makes the host busy and every later seat disappears from the grid, so
    // a seat_cap of 10 could only ever sell 1.
    if (groupEventTypeId && b.event_type_id === groupEventTypeId) {
      const startMs = Date.parse(b.start_at);
      groupSeatCounts.set(startMs, (groupSeatCounts.get(startMs) || 0) + 1);
      const endMs = Date.parse(b.end_at);
      groupTimes.push({
        // Sharing requires the same active instructor and an explicitly shared seat.
        shareable: b.enforce_exclusive === false && b.host_user_id === memberIds[0],
        startAt: startMs, endAt: endMs,
        start: startMs - (b.buffer_before_min || 0) * MIN_MS,
        end: endMs + (b.buffer_after_min || 0) * MIN_MS,
      });
      continue;
    }
    const legacy = b.owner_type === 'business' && b.host_user_id === b.owner_id && providerTeams?.includes(b.owner_id);
    for (const id of legacy || b.host_user_id === businessHostId ? memberIds : [b.host_user_id]) {
      if (!busy[id]) continue;
      busy[id].push({
        start: Date.parse(b.start_at) - (b.buffer_before_min || 0) * MIN_MS,
        end: Date.parse(b.end_at) + (b.buffer_after_min || 0) * MIN_MS,
      });
    }
  }

  // 2. Availability blocks. Split into two queries (avoids a fragile nested .or() and the NULL
  //    three-valued-logic trap): non-recurring rows overlapping the window + all recurring rows.
  const blocksOnce = await calendarRows(() => supabaseAdmin
    .from('AvailabilityBlock')
    .select('id, user_id, start_at, end_at', { count: 'exact' })
    .in('user_id', memberIds)
    .is('recurrence_rule', null)
    .lt('start_at', toIso)
    .gt('end_at', fromIso));
  for (const blk of blocksOnce) {
    if (busy[blk.user_id]) busy[blk.user_id].push({ start: Date.parse(blk.start_at), end: Date.parse(blk.end_at) });
  }
  const blocksRec = await calendarRows(() => supabaseAdmin
    .from('AvailabilityBlock')
    .select('id, user_id, start_at, end_at, recurrence_rule, timezone', { count: 'exact' })
    .in('user_id', memberIds)
    .not('recurrence_rule', 'is', null));
  for (const blk of blocksRec) {
    if (!busy[blk.user_id]) continue;
    const startMs = Date.parse(blk.start_at);
    busy[blk.user_id].push(...expandRecurrence(
      blk.recurrence_rule, startMs, Date.parse(blk.end_at) - startMs, fromMs, toMs, blk.timezone, { personalBlock: true, requireComplete }
    ));
  }

  // 3. Home shared calendar — busy for whole-home (assigned_to null) or assigned members.
  //    Non-recurring query INCLUDES open-ended events (end_at IS NULL), which a single
  //    `end_at.gt` filter would silently drop via NULL three-valued logic.
  if (ownerType === 'home') {
    const eventsOnce = checked(await supabaseAdmin
      .from('HomeCalendarEvent')
      .select('start_at, end_at, assigned_to', { count: 'exact' })
      .eq('home_id', ownerId)
      .is('recurrence_rule', null)
      .lt('start_at', toIso)
      .or(`end_at.gt.${fromIso},end_at.is.null`));
    const eventsRec = checked(await supabaseAdmin
      .from('HomeCalendarEvent')
      .select('start_at, end_at, recurrence_rule, assigned_to, timezone', { count: 'exact' })
      .eq('home_id', ownerId)
      .not('recurrence_rule', 'is', null));
    for (const ev of [...(eventsOnce || []), ...(eventsRec || [])]) {
      const startMs = Date.parse(ev.start_at);
      const endMs = ev.end_at ? Date.parse(ev.end_at) : startMs + DAY_MS; // open-ended event -> all-day (24h) busy
      const duration = endMs - startMs;
      const instances = ev.recurrence_rule
        ? expandRecurrence(ev.recurrence_rule, startMs, duration, fromMs, toMs, ev.timezone)
        : [{ start: startMs, end: endMs }];
      const targets = ev.assigned_to && ev.assigned_to.length ? ev.assigned_to : memberIds; // null -> whole home
      for (const id of targets) {
        if (busy[id]) busy[id].push(...instances);
      }
    }
  }

  return { busy, groupSeatCounts, groupTimes };
}

// Read a helper's own commitments and the time reserved across workplaces.
// The only information passed to matching is merged, half-open milliseconds.
async function providerBusyIntervals(userId, fromMs, toMs) {
  if (!isUuid(userId) || !Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || fromMs >= toMs) {
    throw scheduleUnavailable();
  }
  try {
    const memberships = await calendarRows(() => supabaseAdmin.from('BusinessTeam')
      .select('id, business_user_id', { count: 'exact' }).eq('user_id', userId)
      .eq('is_active', true).neq('role_base', 'viewer'));
    const providerTeams = [...new Set(memberships.map((row) => row.business_user_id))];
    if (!providerTeams.every(isUuid)) throw scheduleUnavailable();
    // Read through the largest permitted buffer before filtering to actual overlaps.
    const padding = 720 * MIN_MS;
    const [{ busy }, routes] = await Promise.all([
      fetchBusyByMember({ memberIds: [userId], ownerType: 'user', ownerId: userId,
        fromMs: fromMs - padding, toMs: toMs + padding, providerTeams }),
      Promise.all(providerTeams.map((id) => crewDayBusyIntervals(id, fromMs, toMs))),
    ]);
    for (const { startMs, endMs, userIds } of routes.flat()) {
      if (userIds !== null && (!Array.isArray(userIds) || !userIds.length || !userIds.every(isUuid))) {
        throw scheduleUnavailable();
      }
      if (userIds === null || userIds.includes(userId)) busy[userId].push({ start: startMs, end: endMs });
    }
    if (busy[userId].some(({ start, end }) => !Number.isFinite(start) || !Number.isFinite(end) || end <= start)) {
      throw scheduleUnavailable();
    }
    return mergeIntervals(busy[userId])
      .filter(({ start, end }) => start < toMs && fromMs < end)
      .map(({ start, end }) => ({ from: start, to: end }));
  } catch {
    throw scheduleUnavailable();
  }
}

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Project an already authorized worker's day. Keep only times, even when the
// selected visit also has a destination. An incomplete day is not a free day.
function dayBrief(day, nowMs) {
  const { date, timezone, visits, busy } = day || {};
  if (typeof date !== 'string' || !BARE_DATE.test(date) || typeof timezone !== 'string' || !IANAZone.isValidZone(timezone)
    || !Array.isArray(visits) || !Array.isArray(busy) || !Number.isSafeInteger(nowMs) || !Number.isFinite(new Date(nowMs).getTime())) return null;
  const start = DateTime.fromISO(date, { zone: timezone }).startOf('day');
  if (!start.isValid || start.year < 1 || start.toISODate() !== date) return null;
  const from = start.toMillis();
  const to = start.plus({ days: 1 }).startOf('day').toMillis();

  // myDay emits UTC instants with milliseconds. Reject ambiguous or normalized dates.
  const instant = (value) => {
    const ms = typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
  };
  let next = null;
  let nextStart = Infinity;
  for (const visit of visits) {
    const { start_at, end_at } = visit || {};
    const begin = instant(start_at);
    const end = instant(end_at);
    // Overnight visits count on both days. Only a future start on the selected day is next.
    if (!(begin < end && begin < to && end > from)) return null;
    if (begin >= from && begin > nowMs && begin < nextStart) {
      next = { start_at, end_at };
      nextStart = begin;
    }
  }
  const blocks = [];
  for (const block of busy) {
    const { start_at, end_at } = block || {};
    const begin = instant(start_at);
    const end = instant(end_at);
    if (!(from <= begin && begin < end && end <= to)) return null;
    blocks.push({ start_at, end_at });
  }
  return { date, timezone, confirmed_visits: visits.length, next, busy: blocks };
}

/**
 * When a range that was asked for begins, or ends (`end`). A date with no time ("2026-12-31") is that whole day in `zone`,
 * the time zone of whoever asked (UTC when they name none); anything else is the instant it says.
 */
function rangeEdgeMs(value, zone, { end = false } = {}) {
  if (!BARE_DATE.test(String(value))) return new Date(value).getTime();
  const day = DateTime.fromISO(value, { zone: IANAZone.isValidZone(zone) ? zone : 'utc' }).startOf('day');
  return (end ? day.plus({ days: 1 }) : day).toMillis();
}

/** The length asked for, where the event type offers it; otherwise its own. */
function minutesOf(eventType, durationMin) {
  const allowed = Array.isArray(eventType.durations) && eventType.durations.length ? eventType.durations : [eventType.default_duration];
  return durationMin && allowed.includes(durationMin) ? durationMin : eventType.default_duration;
}

// Moving a visit moves the reservations already on it. A change to the
// service cannot substitute a different team or drop a co-host.
// Changing the team requires a new agreement.
async function keepsReservedTeam(businessId, bookingId, eventType, memberIds) {
  const rows = await calendarRows(() => supabaseAdmin.from('Booking')
    .select('id, cohost_of_booking_id, host_user_id, event_type_id, status, start_at, end_at', { count: 'exact' })
    .eq('owner_type', 'business').eq('owner_id', businessId)
    .or(`id.eq.${bookingId},cohost_of_booking_id.eq.${bookingId}`));
  const primary = rows.find((b) => b.id === bookingId && !b.cohost_of_booking_id);
  if (!primary) return false;
  if (eventType.assignment_mode !== 'collective') return rows.length === 1;
  const team = new Set(rows.map((r) => r.host_user_id));
  return team.size === rows.length && team.size === memberIds.length &&
    memberIds.every((id) => team.has(id)) &&
    rows.every((b) => b.event_type_id === eventType.id && b.status === primary.status &&
      b.start_at === primary.start_at && b.end_at === primary.end_at);
}

/** When each of a business's rooms, chairs and equipment is taken between two moments, by unit. */
async function takenUnits(businessId, first, last, excludeBookingId) {
  const claims = await calendarRows(() => {
    const query = supabaseAdmin.from('BusinessResourceClaim')
      .select('id, unit_id, booking_id, guard_start, guard_end', { count: 'exact' })
      .eq('business_id', businessId).is('released_at', null)
      .lt('guard_start', new Date(last).toISOString()).gt('guard_end', new Date(first).toISOString());
    // A route has no booking id. Keep its holds on every page when moving an appointment.
    return excludeBookingId ? query.or(`booking_id.is.null,booking_id.neq.${excludeBookingId}`) : query;
  });
  const busy = new Map();
  for (const row of claims) {
    const start = Date.parse(row.guard_start);
    const end = Date.parse(row.guard_end);
    if (!row.unit_id || !(end > start)) throw scheduleUnavailable();
    if (!busy.has(row.unit_id)) busy.set(row.unit_id, []);
    busy.get(row.unit_id).push({ start, end, booking: row.booking_id });
  }
  return busy;
}

/** Which of these holds are the class's own, and of which start: booking id -> start in ms. One seat holds them for its class. */
async function classHolds(eventType, busy) {
  const ids = [...new Set([...busy.values()].flat().map((hold) => hold.booking).filter(Boolean))];
  const seats = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const rows = checked(await supabaseAdmin.from('Booking').select('id, start_at').in('id', ids.slice(i, i + 100)).eq('event_type_id', eventType.id));
    for (const row of rows) seats.set(row.id, Date.parse(row.start_at));
  }
  return seats;
}

/**
 * The times with enough free of everything the service needs (businessResources.js): one of three chairs, whoever does
 * it. A visit being moved keeps its own length and gaps, so neither is compared with the service's here. `seats`: how many
 * others are in the class at each start; they have its room already, and it only has to be free for this service's breaks.
 */
async function withFreeUnits(businessId, eventType, slots, excludeBookingId, { needs, team }, seats) {
  if (!Array.isArray(needs) || !needs.length || needs.some((need) => !(need.count > 0) || !Array.isArray(need.units))) throw scheduleUnavailable();
  const collective = eventType.assignment_mode === 'collective';
  if (collective !== Array.isArray(team)) return []; // changed between the two reads
  const before = (eventType.buffer_before_min || 0) * MIN_MS;
  const after = (eventType.buffer_after_min || 0) * MIN_MS;
  const first = slots.reduce((min, slot) => Math.min(min, slot.startMs), Infinity) - before;
  const last = slots.reduce((max, slot) => Math.max(max, slot.endMs), -Infinity) + after;
  const isClass = eventType.assignment_mode === 'group';
  // What a class holds stays with it when the seat that holds it moves away, so such a seat's own hold is read too.
  const busy = await takenUnits(businessId, first, last, isClass ? null : excludeBookingId);
  const own = isClass ? await classHolds(eventType, busy) : new Map();
  return slots.filter((slot) => {
    if (collective && (slot.eligibleHosts.length !== team.length || !team.every((host) => slot.eligibleHosts.includes(host)))) return false;
    const inTheWay = ({ start, end, booking }) => start < slot.endMs + after && end > slot.startMs - before
      && !(own.has(booking) && (own.get(booking) === slot.startMs || (booking === excludeBookingId && !seats?.get(own.get(booking)))));
    const free = (unit) => !busy.get(unit)?.some(inTheWay);
    const held = seats?.get(slot.startMs) ? [...busy].filter(([, holds]) => holds.some(({ booking }) => own.get(booking) === slot.startMs)).map(([unit]) => unit) : [];
    if (held.length) return held.every(free);
    return needs.every((need) => need.units.filter(free).length >= need.count);
  });
}

// Staff time alone is insufficient for a linked service. The private rules
// return whole alternatives for each qualified host. Never mix two bundles
// or expose unit identifiers to the booking page.
async function withAvailableResources(businessId, eventType, slots, excludeBookingId, seats) {
  if (!eventType.id || !slots.length) return slots;
  const options = checked(await supabaseAdmin.rpc('business_booking_options', {
    p_business_id: businessId,
    p_event_type_id: eventType.id,
  }));
  if (options === null) return slots; // No resource link for this service.
  if (options?.needs) return withFreeUnits(businessId, eventType, slots, excludeBookingId, options, seats);
  if (!options?.bundles?.length || !Array.isArray(options.durations)
    || options.before !== (eventType.buffer_before_min || 0)
    || options.after !== (eventType.buffer_after_min || 0)) return [];

  const alternatives = new Map();
  for (const { host, units } of options.bundles) {
    if (!host || !Array.isArray(units) || !units.length) throw scheduleUnavailable();
    if (!alternatives.has(host)) alternatives.set(host, []);
    alternatives.get(host).push(units);
  }

  const before = options.before * MIN_MS;
  const after = options.after * MIN_MS;
  const first = slots.reduce((min, slot) => Math.min(min, slot.startMs), Infinity) - before;
  const last = slots.reduce((max, slot) => Math.max(max, slot.endMs), -Infinity) + after;
  const busy = await takenUnits(businessId, first, last, excludeBookingId);

  const feasible = [];
  for (const slot of slots) {
    if (!options.durations.includes((slot.endMs - slot.startMs) / MIN_MS)) continue;
    const free = (unit) => !busy.get(unit)?.some(({ start, end }) =>
      start < slot.endMs + after && end > slot.startMs - before);
    const eligibleHosts = slot.eligibleHosts.filter((host) =>
      alternatives.get(host)?.some((units) => units.every(free)));
    // Staff or service mode can change between the schedule and bundle reads.
    // Never offer part of a collective team, even if one worker still fits.
    if (eventType.assignment_mode === 'collective' || options.team) {
      if (!Array.isArray(options.team) || eventType.assignment_mode !== 'collective'
        || eligibleHosts.length !== slot.eligibleHosts.length || eligibleHosts.length !== options.team.length
        || !options.team.every((host) => eligibleHosts.includes(host))) continue;
    }
    if (eligibleHosts.length) feasible.push({ ...slot, eligibleHosts });
  }
  return feasible;
}

/**
 * Main entry. Returns slots in the viewer's timezone plus UTC instants. `hostUserId`: the host of the booking being
 * moved, or the teammate asked about (a business's only).
 * @returns {Promise<Array<{ start: string, end: string, startLocal: string, eligibleHosts: string[] }>>}
 */
async function computeSlots({ ownerType, ownerId, eventType, from, to, viewerTimezone, now, memberOverride, excludeBookingId, durationMin, hostUserId }) {
  if (excludeBookingId && !isUuid(excludeBookingId)) throw scheduleUnavailable();
  const nowMs = now ? new Date(now).getTime() : Date.now();
  // Clamp `from` to now: slots can't start in the past, and a deeply back-dated `from`
  // otherwise exhausts buildWeeklyWindows' fixed expansion guard before reaching the
  // present, returning [] for a fully-available host. (Math.max propagates NaN into the
  // finite check below.)
  const fromMs = Math.max(rangeEdgeMs(from, viewerTimezone), nowMs);
  // Hard server-side clamp on the horizon so an unauthenticated caller can't request years.
  const horizonMs = nowMs + (eventType.max_horizon_days || 60) * DAY_MS;
  // Times end within the range. Up to a whole day, they begin on it, and the last can end after midnight.
  const pastMidnight = BARE_DATE.test(String(to)) ? minutesOf(eventType, durationMin) * MIN_MS - 1 : 0;
  const toMs = Math.min(rangeEdgeMs(to, viewerTimezone, { end: true }) + pastMidnight, horizonMs);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) return [];

  const { memberIds, schedules, requiredMemberIds } = await resolveMembers(
    ownerType, ownerId, eventType, memberOverride, hostUserId, overrideDates(fromMs, toMs),
  );
  // Keep the service's grid clock even when the selected member has a schedule in another time zone.
  const scheduled = memberIds.filter((id) => schedules[id]);
  const activeMemberIds = eventType.requireSelectedHost ? scheduled.filter((id) => id === hostUserId) : scheduled;
  if (!activeMemberIds.length) return [];
  if (ownerType === 'business' && excludeBookingId &&
      !(await keepsReservedTeam(ownerId, excludeBookingId, eventType, memberIds))) return [];

  const mode = eventType.assignment_mode || 'one_on_one';
  if (mode === 'collective' && requiredMemberIds.some((id) => !schedules[id])) return [];
  // What is busy is read a day wider than the range on each side: a booking that ends before the range, or starts
  // after it, still blocks times inside it through its own buffer and this event type's (12 hours each at most).
  // Without that, a range of one time (isSlotAvailable, a link that names a time) never saw the bookings beside it.
  const { busy, groupSeatCounts, groupTimes } = await fetchBusyByMember({
    memberIds: activeMemberIds,
    ownerType,
    ownerId,
    fromMs: fromMs - DAY_MS,
    toMs: toMs + DAY_MS,
    excludeBookingId,
    groupEventTypeId: mode === 'group' ? eventType.id : null,
  });

  // daily_cap: pre-compute which UTC days in the window are already full for this event
  // type so the grid never offers a slot the cap guards would reject.
  let cappedDays = null;
  if ((eventType.daily_cap || 0) > 0) {
    const dayRows = await calendarRows(() => {
      const query = supabaseAdmin
        .from('Booking')
        .select('id, start_at', { count: 'exact' })
        .eq('event_type_id', eventType.id)
        .in('status', ['pending', 'confirmed'])
        .is('cohost_of_booking_id', null) // Count each meeting once.
        // Include whole UTC days even when the requested window starts or ends mid-day.
        .gte('start_at', new Date(Math.floor(fromMs / DAY_MS) * DAY_MS).toISOString())
        .lt('start_at', new Date(Math.ceil(toMs / DAY_MS) * DAY_MS).toISOString());
      return excludeBookingId ? query.neq('id', excludeBookingId) : query;
    });
    const counts = new Map();
    for (const r of dayRows) {
      const d = Math.floor(Date.parse(r.start_at) / DAY_MS);
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    cappedDays = new Set([...counts].filter(([, c]) => c >= eventType.daily_cap).map(([d]) => d));
  }

  const membersFree = {};
  for (const id of activeMemberIds) {
    membersFree[id] = memberFreeIntervals({ schedule: schedules[id], busy: busy[id] || [], eventType }, fromMs, toMs);
  }

  // Reference tz for the candidate grid: single-owner -> their schedule tz; multi -> first member's tz.
  // A business's opening hours set its grid, wherever its people keep their own schedules.
  const firstSchedule = schedules[scheduled[0]];
  const refTz = firstSchedule?.openHours?.timezone || firstSchedule?.timezone || viewerTimezone || 'UTC';

  const slots = computeSlotsCore({
    membersFree,
    memberIds: activeMemberIds,
    requiredMemberIds: requiredMemberIds.filter((id) => schedules[id]),
    mode,
    eventType,
    refTz,
    fromMs,
    toMs,
    nowMs,
    durationMin,
    groupSeatCounts,
    cappedDays,
    groupTimes,
  });

  const available = ownerType === 'business'
    ? await withAvailableResources(ownerId, eventType, slots, excludeBookingId, groupSeatCounts)
    : slots;
  const vtz = viewerTimezone || refTz;
  return available.map((s) => ({
    start: new Date(s.startMs).toISOString(),
    end: new Date(s.endMs).toISOString(),
    startLocal: DateTime.fromMillis(s.startMs, { zone: vtz }).toISO(),
    eligibleHosts: s.eligibleHosts,
  }));
}

/**
 * Is a specific [startIso, endIso] still bookable for this event type/host? Used as a
 * cheap pre-check by bookingService before relying on the DB exclusion constraint.
 */
async function isSlotAvailable({ ownerType, ownerId, eventType, startIso, endIso, hostUserId, viewerTimezone, excludeBookingId }) {
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  const slots = await computeSlots({
    ownerType,
    ownerId,
    eventType,
    from: new Date(startMs - 1).toISOString(),
    to: new Date(endMs + 1).toISOString(),
    viewerTimezone,
    excludeBookingId,
    hostUserId,
    // The caller already resolved the booking's real length; generate the grid at that
    // duration so an off-default booking can match a slot instead of always 409ing.
    durationMin: Math.round((endMs - startMs) / MIN_MS),
  });
  const match = slots.find((s) => new Date(s.start).getTime() === startMs && new Date(s.end).getTime() === endMs);
  if (!match) return { available: false, eligibleHosts: [] };
  if (hostUserId && !match.eligibleHosts.includes(hostUserId)) {
    return { available: false, eligibleHosts: match.eligibleHosts };
  }
  return { available: true, eligibleHosts: match.eligibleHosts };
}

/**
 * What was added to these visits, by name: the business's own catalog words, for whoever does them. Of a booking's snapshot
 * only that list is read, and nothing but the names leaves here. One that can't be read has none.
 */
async function addedNames(ids) {
  const rows = await readByIds(ids, (some) => supabaseAdmin.from('Booking').select('id, add_ons:policy_snapshot->add_ons').in('id', some)).catch(() => []);
  return new Map(rows.map((row) => [row.id, chosenOf({ policy_snapshot: { add_ons: row.add_ons } }).map((one) => one.name)]).filter(([, names]) => names.length));
}

// Only confirmed visits assigned to this worker here can be named. A collective
// reservation is evidence of busy time even if its primary has moved or closed.
async function dayVisits(businessId, workerId, fromMs, toMs) {
  const confirmed = () => supabaseAdmin.from('Booking')
    .select('id, cohost_of_booking_id, event_type_id, start_at, end_at', { count: 'exact' })
    .eq('owner_type', 'business').eq('owner_id', businessId).eq('status', 'confirmed')
    .lt('start_at', new Date(toMs).toISOString()).gt('end_at', new Date(fromMs).toISOString());
  const mine = await calendarRows(() => confirmed().eq('host_user_id', workerId));
  const [primaries, services] = await Promise.all([
    readByIds(mine.map((b) => b.cohost_of_booking_id), (ids) => confirmed().is('cohost_of_booking_id', null).in('id', ids)),
    // Never use a quote title, private event name, intake answer or booking snapshot.
    readByIds(mine.map((b) => b.event_type_id), (ids) => supabaseAdmin.from('EventType').select('id, name')
      .eq('owner_type', 'business').eq('owner_id', businessId).eq('is_active', true)
      .eq('visibility', 'public').in('id', ids)),
  ]);
  const added = await addedNames(mine.map((b) => b.cohost_of_booking_id || b.id));
  const primary = new Map(primaries.map((b) => [b.id, b]));
  const labels = new Map(services.map((s) => [s.id, s.name]));
  const visits = new Map();
  for (const row of mine) {
    const visit = row.cohost_of_booking_id ? primary.get(row.cohost_of_booking_id) : row;
    if (!visit || visit.event_type_id !== row.event_type_id || visit.start_at !== row.start_at || visit.end_at !== row.end_at) continue;
    visits.set(visit.id, {
      id: visit.id,
      // Only with a service they may see by name.
      service_name: [labels.get(visit.event_type_id) || 'Visit', ...(labels.has(visit.event_type_id) ? added.get(visit.id) || [] : [])].join(' + '),
      start_at: new Date(visit.start_at).toISOString(),
      end_at: new Date(visit.end_at).toISOString(),
    });
  }
  return [...visits.values()].sort((a, b) => a.start_at.localeCompare(b.start_at) || a.id.localeCompare(b.id));
}

async function myDay({ businessId, workerId, date, tz }) {
  if (!BARE_DATE.test(date) || !IANAZone.isValidZone(tz)) return null;
  const day = DateTime.fromISO(date, { zone: tz }).startOf('day');
  if (!day.isValid || day.toISODate() !== date || day.year < 1) return null;
  const fromMs = day.toMillis();
  const toMs = day.plus({ days: 1 }).startOf('day').toMillis();
  try {
    // Read the same conflicts as the booking grid, including buffers that
    // reach into this local date from the previous or following date.
    const [{ busy }, visits] = await Promise.all([
      fetchBusyByMember({ memberIds: [workerId], ownerType: 'business', ownerId: businessId,
        fromMs: fromMs - DAY_MS, toMs: toMs + DAY_MS }),
      dayVisits(businessId, workerId, fromMs, toMs),
    ]);
    const occupied = busy[workerId].map(({ start, end }) => ({
      start: Math.max(start, fromMs), end: Math.min(end, toMs),
    }));
    const shown = visits.map((v) => ({ start: Date.parse(v.start_at), end: Date.parse(v.end_at) }));
    return {
      date, timezone: tz, visits,
      busy: subtractIntervals(occupied, shown).map(({ start, end }) => ({
        start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString(),
      })),
    };
  } catch {
    throw userFacing(scheduleUnavailable());
  }
}

module.exports = {
  providerBusyIntervals,
  myDay,
  validBlockRepeat,
  computeSlots,
  isSlotAvailable,
  businessHosts,
  missingHours,
  schedulesSetBy,
  isUntouchedSchedule,
  dayBrief,
  // exported for unit tests:
  _internal: {
    mergeIntervals,
    subtractIntervals,
    intersectTwo,
    intersectAll,
    intervalsCover,
    expandRecurrence,
    buildWeeklyWindows,
    memberFreeIntervals,
    gridStartsInInterval,
    computeSlotsCore,
    rangeEdgeMs,
  },
};
