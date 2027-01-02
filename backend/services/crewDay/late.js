'use strict';

/**
 * A crew that is late on a pilot day (docs/product/crew-day/README.md). The hours a home agreed to never move without its yes.
 *
 *  - `told`: it still comes within them, and the home hears its new time.
 *  - `asked`: outside them, but the same day and wholly within the pilot's hours, with time enough to answer. Nothing moves; the
 *    home is asked, twice a day at most, and only its yes moves it.
 *  - `cannot`: everything else. The visit stays as it was, the home hears that the crew may not make it, and the crew offers another
 *    day or ends that visit free.
 *
 * Each waiting home hears something at once. Silence is never a yes, and an old yes sets nothing: every question has an id of its
 * own, and a newer one ends it. The question stands beside the visit as `proposal.late_ask`, that it can't be reached as
 * `proposal.cant_reach`, so that every app reads it where it reads the visit's own state.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const pilot = require('./pilot');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError, ON_ROUTE } = rules;
const CHOICES = [15, 30, 60, 90];
const ASKS_A_DAY = 2;
// It can answer until this long before the new time begins, and has this long at least.
const BEFORE_MINUTES = 30;
const LEAST_MINUTES = 10;
const WINDOW_MINUTES = 60;
const SAME_TAP_MS = 2 * 60 * 1000;
// Without an answer after this long, the server that told the homes has stopped: the same press goes on where it was.
const STOPPED_MS = 60 * 1000;
const RECORD = 'running_late';
/** A number that comes again after this long may be a new delay, from an app that kept it: it is answered in words, and never with the first answer. */
const OLD_PRESS_MS = 15 * 60 * 1000;

const bookings = () => require('./bookings');
const notices = () => require('./notices');
const nowIso = () => new Date().toISOString();
const askOf = (b) => b.proposal?.late_ask || null;
const waits = (b) => ON_ROUTE.includes(b.status) && !b.started_at && !b.missed_at;
/** Asked, and it can still answer. */
const live = (b, now = Date.now()) => askOf(b)?.state === 'offered' && waits(b) && Date.parse(askOf(b).due_at) > now;
const local = (at, day) => at.setZone(day.timezone);
/** The question can be about an earlier time too: said by the offer itself. */
const laterOr = (asked) => (asked.offer?.early ? 'earlier' : 'later');
const lateOr = (asked) => (asked.offer?.early ? 'They could come earlier.' : 'They\'re running late.');
const hoursOf = (offer) => rules.formatWindow(offer.window_start, offer.window_end);
const agreedText = (b) => rules.formatWindow(b.window_start, b.window_end);
const count = (n) => (n === 1 ? '1 home' : `${n} homes`);
/** What stands beside a visit, without the parts named. */
function without(proposal, ...keys) {
  const rest = Object.fromEntries(Object.entries(proposal || {}).filter(([key]) => !keys.includes(key)));
  return Object.keys(rest).length ? rest : null;
}

/** `proposal` once it comes in time after all: an open question is over, and how often it was asked today stays. */
function inTime(b) {
  const rest = without(b.proposal, 'cant_reach');
  return rest?.late_ask?.state === 'offered' ? { ...rest, late_ask: { ...rest.late_ask, state: 'ended' } } : rest;
}

// ── Which kind ─────────────────────────────────────────────────

/** Whether a home can be asked to take `start` to `end` instead, and until when it may answer. Null when it can't. */
function mayAsk(b, day, start, end, now) {
  const from = local(start, day);
  const to = local(end, day);
  if (from.toISODate() !== b.service_date || to.toISODate() !== b.service_date || !pilot.withinHours(from, to, day)) return null;
  if (require('./askDate').waiting(b) || rules.extraOpen(b) || rules.stopped(b)) return null;
  const due = from.minus({ minutes: BEFORE_MINUTES });
  if (due.toMillis() - now < LEAST_MINUTES * 60000) return null;
  const before = askOf(b);
  const n = before?.date === b.service_date ? before.n : 0;
  const offer = { date: b.service_date, window_start: from.toFormat('HH:mm'), window_end: to.toFormat('HH:mm') };
  // The same question again is no second one.
  const same = live(b, now) && before.offer.window_start === offer.window_start && before.offer.window_end === offer.window_end;
  return same || n < ASKS_A_DAY ? { offer, same, n: same ? n : n + 1, due_at: due.toUTC().toISO() } : null;
}

/** What becomes of one waiting home when the crew comes `minutes` later than it said or than now. */
function kindOf(b, day, minutes, now = Date.now()) {
  const ends = rules.localInstant(b.service_date, b.window_end, day.timezone);
  const from = DateTime.max(b.eta_start ? DateTime.fromISO(b.eta_start) : DateTime.fromMillis(now), rules.localInstant(b.service_date, b.window_start, day.timezone));
  const comes = from.plus({ minutes });
  if (comes < ends) return { kind: 'told', comes, eta: b.eta_start ? { start: comes, end: DateTime.min(DateTime.fromISO(b.eta_end).plus({ minutes }), ends) } : null };
  // To the next quarter of an hour, for an hour, and the work still has to fit before the pilot's day is over.
  const start = DateTime.fromMillis(Math.ceil(comes.toMillis() / 900000) * 900000);
  const last = pilot.dayEnds(b.service_date, day);
  const end = DateTime.min(start.plus({ minutes: WINDOW_MINUTES }), last);
  const fits = start.plus({ minutes: day.minutes_per_home || WINDOW_MINUTES }) <= last && end > start;
  const ask = fits ? mayAsk(b, day, start, end, now) : null;
  return ask ? { kind: 'asked', ...ask } : { kind: 'cannot' };
}

// ── What is written and said ───────────────────────────────────

const unchanged = (b) => (q) => q.eq('updated_at', b.updated_at).is('started_at', null);
/** `mark`: the id of the press (once). It is written on the visit together with what it changed there, so a press that goes on after its server stopped passes that home. */
const marked = (mark, kind, more = {}) => (mark ? { late_press: { id: mark, kind, ...more } } : {});
/** False when the same press wrote it before: then its home has heard it too. */
const event = (day, booking, userId, kind, data, mark = null) => store.addEvent({ id: mark && store.idOfPress(mark, booking.id), day, booking, actorUserId: userId, actorRole: 'crew', kind, data, visibleTo: 'both' });

/** Its home hears it. Called again for a home that was changed and may not have heard it yet. */
const SAY = {
  asked: async (b, day, userId, minutes, mark) => { const { offer, due_at: due, state } = askOf(b) || {}; if (state === 'offered' && await event(day, b, userId, 'late_asked', { offer, due_at: due }, mark)) await notices().lateAsked(day, b).catch(() => {}); },
  cannot: async (b, day, userId, minutes, mark) => { if (await event(day, b, userId, 'eta_changed', { outside: true }, mark)) await notices().lateCannot(day, b).catch(() => {}); },
  told: async (b, day, userId, minutes, mark) => {
    if (await event(day, b, userId, 'eta_changed', { minutes, window_start: b.window_start, window_end: b.window_end }, mark)) await (b.eta_start ? notices().etaChanged(day, b) : notices().runningLate(day, b, minutes)).catch(() => {});
  },
};

async function ask(b, day, userId, { offer, n, due_at: due }, mark = null) {
  const { state: _state, ...was } = askOf(b) || {};
  const asked = await bookings().transition(b, ON_ROUTE, { proposal: { ...without(b.proposal, 'late_ask', 'cant_reach'), ...marked(mark, 'asked'), late_ask: { id: crypto.randomUUID(), state: 'offered', offer, from: { window_start: rules.hhmm(b.window_start), window_end: rules.hhmm(b.window_end) }, date: b.service_date, n, asked_at: nowIso(), due_at: due, ...(was.id ? { before: was.id } : {}) } } }, unchanged(b));
  await SAY.asked(asked, day, userId, null, mark);
  return asked;
}
async function cannot(b, day, userId, mark = null) {
  const known = Boolean(b.proposal?.cant_reach);
  const { late_ask: open } = b.proposal || {};
  // A question that is still open can't be kept any more either.
  const proposal = { ...without(b.proposal, 'late_ask', 'cant_reach'), ...marked(mark, 'cannot', known ? { quiet: true } : {}), ...(open ? { late_ask: { ...open, state: open.state === 'offered' ? 'ended' : open.state } } : {}), cant_reach: b.proposal?.cant_reach || { at: nowIso() } };
  const said = await bookings().transition(b, ON_ROUTE, { proposal }, unchanged(b));
  if (known) return said;
  await SAY.cannot(said, day, userId, null, mark);
  return said;
}
async function told(b, day, userId, minutes, { eta }, mark = null) {
  const { walk_up: walk } = b.proposal || {};
  // What a home at the truck was told when it joined isn't true any more, nor that it can't be reached. A question is answered by this.
  const rest = { ...inTime(b), ...marked(mark, 'told'), ...(walk ? { walk_up: { ...walk, arrives_text: null, done_by_text: null } } : {}) };
  const updated = await bookings().transition(b, ON_ROUTE, { proposal: Object.keys(rest).length ? rest : null, ...(eta ? { eta_start: eta.start.toUTC().toISO(), eta_end: eta.end.toUTC().toISO(), eta_updated_at: nowIso() } : {}) }, unchanged(b));
  await SAY.told(updated, day, userId, minutes, mark);
  return updated;
}

/** One sentence for the crew. */
function sentence(homes) {
  const of = (kind) => homes.filter((one) => one.kind === kind);
  const [heard, asked, none] = [of('told'), of('asked'), of('cannot')];
  const names = none.map((one) => one.label);
  return [heard.length ? `${count(heard.length)} heard it.` : null, asked.length ? `We asked ${asked.length === homes.length ? count(asked.length) : asked.length} whether later is fine.` : null,
    none.length ? `Offer ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`} another day.` : null].filter(Boolean).join(' ') || 'No home on your route is waiting.';
}
const KIND_TEXT = { told: 'Heard it', asked: 'Asked whether later is fine', cannot: 'Can\'t be reached today. Offer another day.' };

/**
 * The same tap by somebody within two minutes, with no other in between: written once, and whoever comes second reads its answer. `press`, the app's own number, says so at any time later too.
 * `near: false`: only the number counts. `run(mark, since)` passes the homes that this press changed already: a press whose server stopped halfway is finished by its repeat, each home once.
 * `since`: when an old press that never finished was first made; only homes that were there by then belong to it.
 */
async function once(day, date, minutes, userId, run, { press = null, near = true } = {}) {
  const said = { date, minutes, ...(press ? { press } : {}) };
  const { data: pressed = [], error: unread } = press ? await supabaseAdmin.from('CrewDayEvent').select('id, data, created_at').eq('crew_day_id', day.id).eq('kind', RECORD).contains('data', { press }).limit(10) : {};
  if (unread) throw store.unavailable('late_press', unread);
  let same = pressed.find(({ data }) => data.date === date && data.minutes === minutes) || null;
  // Somebody else had said the same a moment before: this number stands for that one (joined).
  if (same?.data.of) {
    const { data: first, error: gone } = await supabaseAdmin.from('CrewDayEvent').select('id, data, created_at').eq('id', same.data.of).maybeSingle();
    if (gone || !first) throw store.unavailable('late_press', gone || new Error('the first press is missing'));
    same = first;
  }
  // A number is for one press: with another length, or for another date, it isn't that press again, and nobody is moved without knowing it.
  if (!same && pressed.length) throw new CrewDayError(409, 'PRESS_CHANGED', `This was sent before for ${pressed[0].data.minutes} minutes, so nothing was done now. Look at the homes' times, then choose again how late you are.`);
  // From the first press on (`created_at`): `at` moves with each try.
  const old = same && Date.now() - Date.parse(same.created_at) > OLD_PRESS_MS ? rules.formatTime(same.created_at, day.timezone) : null;
  const answer = (result) => {
    if (old) throw new CrewDayError(409, 'PRESS_OLD', `You already said this at ${old}, and the homes were told. If you're running late again, press once more.`);
    return result;
  };
  if (same && !same.data.result) {
    // It stopped halfway, and another delay was said since: that one's mark stands on the homes now, so nobody can tell any more whom this one moved.
    const { data: after, error: unseen } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', day.id).eq('kind', RECORD).eq('data->>date', date).is('data->>of', null).gt('created_at', same.created_at).limit(1);
    if (unseen) throw store.unavailable('late_after', unseen);
    if (after.length) throw new CrewDayError(409, 'PRESS_OLD', `You said this at ${rules.formatTime(same.created_at, day.timezone)}, and maybe not every home heard it. Nothing was done now. Look at the homes' times. If you're running late again, press once more.`);
  }
  const { data: newest, error } = await supabaseAdmin.from('CrewDayEvent').select('id, data').eq('crew_day_id', day.id).eq('kind', RECORD).eq('data->>date', date).is('data->>of', null).gte('created_at', new Date(Date.now() - SAME_TAP_MS).toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('late_before', error);
  // 60, then 90, then 60 again is a new 60: what the first one asked is over.
  const last = same || (near && newest?.data?.minutes === minutes ? newest : null);
  const id = last?.id || store.idOfPress(RECORD, day.id, date, minutes, near ? newest?.id || Math.floor(Date.now() / SAME_TAP_MS) : press);
  const about = last?.data || said;
  const began = nowIso();
  const go = async () => {
    // It fails only before it comes to the homes, and what was told stays marked: the same press may go on at once.
    const result = await run(id, old ? Date.parse(same.created_at) : null).catch(async (err) => {
      await supabaseAdmin.from('CrewDayEvent').update({ data: { ...about, at: null } }).eq('id', id);
      throw err;
    });
    const { error: lost } = await supabaseAdmin.from('CrewDayEvent').update({ data: { ...about, at: began, result } }).eq('id', id);
    if (lost) logger.warn('crewDay.late_answer_unsaved', { crewDayId: day.id, error: lost.message });
    return answer(result);
  };
  // A second person's number, for a tap that counts as the first one's: written down too, so it is still the same press when it's sent again later.
  const joined = async (to) => {
    if (!press || same || to?.press === press) return;
    const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert({ id: store.idOfPress(RECORD, 'joined', id, press), crew_day_id: day.id, actor_user_id: userId, actor_role: 'crew', kind: RECORD, visible_to: 'operator', data: { ...said, of: id } }, { onConflict: 'id', ignoreDuplicates: true });
    if (unsaved) throw store.unavailable('late_joined', unsaved);
  };
  if (last) await joined(last.data);
  if (last && !last.data.result && !(Date.parse(last.data.at) > Date.now() - STOPPED_MS)) {
    const { data: mine, error: taken } = await (last.data.at ? (q) => q.eq('data->>at', last.data.at) : (q) => q.is('data->>at', null))(supabaseAdmin.from('CrewDayEvent').update({ data: { ...about, at: began } }).eq('id', id).is('data->result', null)).select('id');
    if (taken) throw store.unavailable('late_go_on', taken);
    if (mine.length) return go();
  }
  if (!last) {
    const { data: mine, error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert({ id, crew_day_id: day.id, actor_user_id: userId, actor_role: 'crew', kind: RECORD, visible_to: 'operator', data: { ...said, at: began } }, { onConflict: 'id', ignoreDuplicates: true }).select('id');
    if (unsaved) throw store.unavailable('late_once', unsaved);
    if (mine.length) return go();
    const { data: first, error: unseen } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('id', id).maybeSingle();
    if (unseen) throw store.unavailable('late_joined', unseen);
    await joined(first?.data);
  }
  for (let i = 0; i < 20; i += 1) {
    /* eslint-disable no-await-in-loop -- the first tap is still telling the homes */
    const { data: now } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('id', id).maybeSingle();
    if (now?.data?.result) return answer(now.data.result);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    /* eslint-enable no-await-in-loop */
  }
  throw new CrewDayError(409, 'CHANGED', 'The homes are being told right now. Refresh in a moment.');
}

/** Some homes couldn't be written: nobody reads that all of them know, and the same press goes on with the rest. */
const NOT_ALL = () => new CrewDayError(503, 'UNAVAILABLE', 'We couldn\'t reach every home just now. Please try again. Homes that were told don\'t hear it twice.');
/** What a press did, counted from its homes. */
function resultOf(date, homes) {
  const n = (kind) => homes.filter((one) => one.kind === kind).length;
  return { date, moved: n('told'), told: n('told'), asked: n('asked'), cannot: n('cannot'), text: sentence(homes), homes };
}
/** POST /:id/running-late { minutes } on a pilot day: { date, moved, told, asked, cannot, text, homes: [{ id, label, kind, text, window_text }] }. `planner`: who doesn't plan the day reads nothing of a home that isn't on the route now; it hears of the delay all the same. */
async function runningLate(day, rows, { userId, minutes, date, press = null, planner = true }) {
  const off = new Set(planner ? [] : rows.filter(rules.offRoute).map((b) => String(b.id)));
  const readable = (result) => (off.size ? resultOf(result.date, result.homes.filter((one) => !off.has(String(one.id)))) : result);
  return readable(await once(day, date, minutes, userId, async (mark, since) => {
    const labels = await require('./reads').labelsOf(day);
    const homes = [];
    let missed = 0;
    for (const row of rows.filter((b) => !since || Date.parse(b.created_at) <= since)) {
      for (let left = 4; left > 0; left -= 1) {
        /* eslint-disable no-await-in-loop -- a few homes; again only when a home changed in between */
        const b = left === 4 ? row : await bookings().loadBooking(row.id);
        if (!waits(b) || b.service_date !== date) break;
        const { late_press: before } = b.proposal || {};
        if (before?.id === mark) {
          if (!before.quiet) await SAY[before.kind](b, day, userId, minutes, mark);
          homes.push({ id: b.id, label: labels.get(String(b.id)) || 'Home', kind: before.kind, window_text: agreedText(b), text: before.kind === 'asked' && askOf(b) ? `Asked about ${hoursOf(askOf(b).offer)}` : KIND_TEXT[before.kind] });
          break;
        }
        const found = kindOf(b, day, minutes);
        try {
          const after = found.kind === 'told' ? await told(b, day, userId, minutes, found, mark) : found.kind === 'cannot' ? await cannot(b, day, userId, mark) : found.same ? b : await ask(b, day, userId, found, mark);
          homes.push({ id: b.id, label: labels.get(String(b.id)) || 'Home', kind: found.kind, window_text: agreedText(after), text: found.kind === 'asked' ? `Asked about ${hoursOf(found.offer)}` : KIND_TEXT[found.kind] });
          break;
        } catch (err) {
          if (err.code !== 'CHANGED' || left === 1) { logger.warn('crewDay.late_home', { bookingId: b.id, error: err.message }); if (err.code === 'CHANGED' || !(err.status < 500)) missed += 1; break; }
        }
        /* eslint-enable no-await-in-loop */
      }
    }
    if (press && missed) throw NOT_ALL();
    const result = resultOf(date, homes);
    // An app made before this shows no list: whoever said it hears it as well.
    const said = readable(result);
    if (said.asked || said.cannot) await notices().lateForCrew(day, userId, said.text).catch(() => {});
    return result;
  }, { press }));
}

/** Before the tap: what each choice would do, for whoever is on the route. Null when there is nothing to say. */
function preview(day, rows, { planner = true, now = Date.now() } = {}) {
  if (!pilot.binds(day) || !['open', 'in_progress'].includes(day.status)) return null;
  const homes = rows.filter((b) => waits(b) && b.service_date === rules.todayIn(day.timezone) && !rules.asking(b) && (planner || !rules.offRoute(b)));
  if (!homes.length) return null;
  return { choices: CHOICES.map((minutes) => {
    const kinds = homes.map((b) => kindOf(b, day, minutes, now).kind);
    const [t, a, c] = ['told', 'asked', 'cannot'].map((kind) => kinds.filter((one) => one === kind).length);
    return { minutes, told: t, asked: a, cannot: c, text: [t ? `${count(t)} ${t === 1 ? 'hears' : 'hear'} it.` : null, a ? `${t ? a : count(a)} ${a === 1 ? 'is' : 'are'} asked first.` : null, c ? `${t || a ? c : count(c)} can't be reached today.` : null].filter(Boolean).join(' ') };
  }) };
}

/** Why a home can't be asked about an earlier time now, for the crew. */
function whyNotEarlier(b, day, start, end, now) {
  if (!pilot.withinHours(local(start, day), local(end, day), day)) return `For now, visits are ${pilot.hoursText(b.service_date, day)}.`;
  if (require('./askDate').waiting(b) || rules.extraOpen(b) || rules.stopped(b)) return 'It has something else to answer first.';
  if (local(start, day).minus({ minutes: BEFORE_MINUTES }).toMillis() - now < LEAST_MINUTES * 60000) return 'There isn\'t enough time left to ask it about coming earlier.';
  return 'It was asked about other times today already.';
}

/** "On our way" with an arrival outside the hours a home agreed to: it is asked or told, and the crew reads which (409). */
async function earlyOnTheWay(b, day, userId, start, end) {
  const asked = mayAsk(b, day, start, end, Date.now());
  const from = rules.formatTime(rules.localInstant(b.service_date, b.window_start, day.timezone).toISO(), day.timezone);
  if (!asked) throw new CrewDayError(409, 'OUTSIDE_WINDOW', `This home agreed to ${agreedText(b)}, so it expects you from ${from}. ${whyNotEarlier(b, day, start, end, Date.now())}`, { field: 'eta_start', kind: 'early', asked_until_text: null, next: null });
  if (!asked.same) await ask(b, day, userId, { ...asked, offer: { ...asked.offer, early: true } });
  throw new CrewDayError(409, 'HOME_ASKED', `This home agreed to ${agreedText(b)}. We asked whether ${hoursOf(asked.offer)} is fine. Until it says yes, it expects you from ${from}.`, { field: 'eta_start', kind: 'asked', asked_until_text: rules.formatTime(asked.due_at, day.timezone), next: null });
}
async function outsideOnTheWay(b, day, userId, start, end) {
  const now = Date.now();
  const asked = mayAsk(b, day, start, end, now);
  if (asked) {
    if (!asked.same) await ask(b, day, userId, asked);
    throw new CrewDayError(409, 'HOME_ASKED', `This home agreed to ${agreedText(b)}. We asked whether ${hoursOf(asked.offer)} is fine. You'll hear from it.`, { field: 'eta_start', kind: 'asked', asked_until_text: rules.formatTime(asked.due_at, day.timezone), next: null });
  }
  await cannot(b, day, userId);
  throw new CrewDayError(409, 'OUTSIDE_WINDOW', `This home agreed to ${agreedText(b)}. Offer it another day. It moves when it says yes.`, { field: 'eta_start', kind: 'cannot', asked_until_text: null, next: 'new_time' });
}

// ── The home's answer ──────────────────────────────────────────

const over = () => new CrewDayError(409, 'ASK_CLOSED', 'This is over. Your visit stays as you agreed.');
/** Who of the crew asked last. Null when it can't be read: then only whoever plans the day hears more. */
async function askerOf(booking) {
  const { data } = await supabaseAdmin.from('CrewDayEvent').select('actor_user_id').eq('booking_id', booking.id).eq('kind', 'late_asked').order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data?.actor_user_id || null;
}
/** POST /visits/:id/ask-answer { id, answer: "yes" | "no" } for this question. The date stays, so the card isn't asked again. */
async function answerHome(booking, day, who, body = {}) {
  const asked = askOf(booking);
  if (body.answer === 'yes' && asked.state === 'answered') return booking;
  if (body.answer === 'no' && asked.state === 'refused') return booking;
  if (!['yes', 'no'].includes(body.answer)) throw new CrewDayError(422, 'VALIDATION', 'Pick an answer.', { field: 'answer' });
  if (!live(booking)) throw over();
  const yes = body.answer === 'yes';
  const { offer } = asked;
  const at = (time) => rules.localInstant(offer.date, time, day.timezone).toUTC().toISO();
  // Only this question, and only while it stands: a newer one has another id.
  const mine = (q) => q.eq('proposal->late_ask->>id', asked.id).eq('proposal->late_ask->>state', 'offered').is('started_at', null).eq('updated_at', booking.updated_at);
  const saved = await bookings().transition(booking, ON_ROUTE, { proposal: { ...booking.proposal, late_ask: { ...asked, state: yes ? 'answered' : 'refused', closed_at: nowIso() } },
    ...(yes ? { window_start: offer.window_start, window_end: offer.window_end, ...(booking.eta_start ? { eta_start: at(offer.window_start), eta_end: at(offer.window_end), eta_updated_at: nowIso() } : {}) } : {}) }, mine);
  await store.addEvent({ day, booking: saved, actorUserId: who.userId || null, actorRole: 'household', kind: yes ? 'late_accepted' : 'late_kept', data: { offer }, visibleTo: 'both' });
  await notices().lateAnswered(day, saved, yes, await askerOf(booking)).catch(() => {});
  return saved;
}
/** Nobody answered: the visit stands as agreed. By the clock. */
async function endUnanswered(booking, day) {
  const asked = askOf(booking);
  const ended = await bookings().transition(booking, ON_ROUTE, { proposal: { ...booking.proposal, late_ask: { ...asked, state: 'ended', closed_at: nowIso() } } }, (q) => q.eq('proposal->late_ask->>id', asked.id).eq('proposal->late_ask->>state', 'offered').eq('updated_at', booking.updated_at));
  await store.addEvent({ day, booking: ended, actorRole: 'system', kind: 'late_unanswered', data: { offer: asked.offer }, visibleTo: 'both' });
  await notices().lateAnswered(day, ended, null, await askerOf(booking)).catch(() => {});
  return true;
}

/** As an entry of `asks`, in the shape of a question about another day (./askDate.js). */
function view(b, day, side, { crewName = 'The crew' } = {}) {
  const asked = askOf(b);
  if (!asked || asked.date !== b.service_date || !rules.COMMITTED.includes(b.status) || asked.date < rules.todayIn(day.timezone)) return null;
  const home = side === 'household';
  const state = live(b) ? 'offered' : asked.state === 'offered' ? 'ended' : asked.state;
  const [later, first] = [hoursOf(asked.offer), hoursOf(asked.from)];
  const base = { id: asked.id, kind: 'date', by: 'crew', state, note: null, crew_note: null, dates: [], offer: state === 'offered' ? { ...asked.offer, text: `Today, ${later}` } : null, card: null, answer_text: null, ends_text: null, text: null, actions: [] };
  if (state === 'offered') {
    const until = rules.formatTime(asked.due_at, day.timezone);
    return home ? { ...base, title: `Can ${crewName} come ${later} today?`, text: `${lateOr(asked)} Nothing changes unless you say yes: without an answer your visit stays ${first}.`, ends_text: `Answer by ${until}.`,
      actions: [{ key: 'yes', label: `Come ${later}`, style: 'primary' }, { key: 'no', label: `Keep ${first}`, style: 'secondary' }] }
      : { ...base, title: `Asked whether ${later} is fine`, text: `Until it says yes, its visit stays ${first}.`, ends_text: `It answers by ${until}.` };
  }
  const answers = { answered: home ? `The crew comes ${later}.` : `It said yes: ${later}.`, refused: home ? `You kept ${first}.` : `It keeps ${first}. If you can't make it, offer another day.`, ended: home ? `Your visit stays ${first}.` : `No answer. Its visit stays ${first}. If you can't make it, offer another day.` };
  return { ...base, title: home ? `Your crew asked to come ${laterOr(asked)}` : `You asked to come ${laterOr(asked)}`, answer_text: answers[state] };
}

module.exports = { OLD_PRESS_MS, NOT_ALL, once, earlyOnTheWay, laterOr, lateOr, CHOICES, askOf, live, kindOf, runningLate, preview, outsideOnTheWay, answerHome, endUnanswered, view, inTime };
