'use strict';

/**
 * Holds that were lost and that somebody has to look at (./money.js, askAbout and tellStaff): the bank has taken the money, or doesn't say whether anything
 * stands. For staff's list of payments, and for the people's gate: where nobody on staff could be told, nothing new that is paid begins.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');

const MINUTE = 60 * 1000;
// After half an hour of silence staff are told; a run that tells them takes two minutes at most, and the next one comes ten later.
const [SILENT_MS, TELLING_MS, LATE_MS] = [30 * MINUTE, 2 * MINUTE, 15 * MINUTE];

/** The holds a visit still asks its bank about, the mark's own first: [{ invoice_id, since, cents, told_at, taken_cents, told_cents }]. Each has its own word: what its bank
 * said, whether staff were told of it (`told_at`), and of which sum (`told_cents`): that they heard of its silence says nothing about money that was taken since. */
function remembered(proposal) {
  const { letting_go: mark, late_holds: late = [] } = proposal || {};
  if (!mark) return [...late];
  const { also = [], said = {}, ...own } = mark;
  return [own, ...also.map((id) => ({ invoice_id: id, since: mark.since, ...said[id] })), ...late];
}
const wordOf = (proposal, id) => remembered(proposal).find((one) => one.invoice_id === id) || { since: proposal.letting_go.since };
/** The same `proposal`, with `word` { told_at, taken_cents, told_cents } kept beside this very hold. */
function withWord(proposal, id, word) {
  const { letting_go: mark, late_holds: late = [] } = proposal;
  if (mark.invoice_id === id) return { ...proposal, letting_go: { ...mark, ...word } };
  if (late.some((one) => one.invoice_id === id)) return { ...proposal, late_holds: late.map((one) => (one.invoice_id === id ? { ...one, ...word } : one)) };
  return { ...proposal, letting_go: { ...mark, said: { ...mark.said, [id]: { ...mark.said?.[id], ...word } } } };
}
/** What stays on the visit of a hold that is over: its bank had taken the money of one of `over`, and nothing of it is left there, so all of it went back. What `proposal` says of extra work that went back stays (./money.js, toldBack). */
const backOf = (over, proposal) => (over.some((one) => one.taken_cents) ? { gave_back: { at: new Date().toISOString(), ...(proposal?.gave_back?.extras ? { extras: proposal.gave_back.extras, early: true } : {}) } } : {});
/** The same `proposal` without those of `ended`, and itself where that changes nothing. `first`: the mark's own may go too, and the next one takes its place. */
function without(proposal, ended, { first = false } = {}) {
  const { late_holds: late = [], ...rest } = proposal;
  const left = late.filter((one) => !ended.has(one.invoice_id));
  const next = first && ended.has(rest.letting_go.invoice_id) && !rest.letting_go.also?.length && left.length ? left.shift() : null;
  if (!next && left.length === late.length) return proposal;
  return { ...rest, ...backOf(remembered(proposal).filter((one) => ended.has(one.invoice_id)), proposal), ...(next ? { letting_go: { ...next, lost: true } } : {}), ...(left.length ? { late_holds: left } : {}) };
}

/** What the bank has said it took, by the newest of these records; null when it never said so. It is on record before anybody is told of it and before the visit has it, so it holds from then on. */
const takenBy = (records) => [...records].sort((x, y) => (x.created_at < y.created_at ? 1 : -1)).find((one) => one.data.taken_cents)?.data.taken_cents || null;
/** The bills of which the bank has said that it took money, by their visit: Map(booking id => Set(invoice id)). */
async function takenBills() {
  const records = await clock.everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data').eq('kind', 'hold_unknown').not('data->>taken_cents', 'is', null), 'holds_taken');
  const bills = new Map();
  for (const one of records) bills.set(String(one.booking_id), (bills.get(String(one.booking_id)) || new Set()).add(one.data.invoice_id));
  return bills;
}

/** The visits that aren't settled, each once: [{ booking, holds, since, told, overdue }]. `holds`: each that needs a word, { taken_cents, cents, told }. `overdue`: staff should have been told by now, and weren't. */
async function unsettled(now = Date.now()) {
  const [waiting, records] = await Promise.all([
    clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*').or('proposal->letting_go.not.is.null,proposal->late_holds.not.is.null'), 'holds_lost'),
    clock.everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data, created_at').eq('kind', 'hold_unknown'), 'holds_unknown'),
  ]);
  const visits = new Map(waiting.map((b) => [String(b.id), b]));
  // After the work there is no mark: the charge waits (mustBeGone), and only the record says why.
  const { data: worked, error } = await store.inParts([...new Set(records.map((one) => String(one.booking_id)).filter((id) => !visits.has(id)))], 100, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('id', some).in('status', ['done', 'payment_failed']));
  if (error) throw store.unavailable('holds_unknown_visits', error);
  // Only while the visit still names that very payment: once the bank has answered, nobody waits for a decision any more.
  const names = (b, one) => [b.invoice_id, ...rules.extraHolds(b).map((hold) => hold.invoice_id)].includes(one.data.invoice_id);
  for (const b of worked) if (records.some((one) => String(one.booking_id) === String(b.id) && names(b, one))) visits.set(String(b.id), b);
  return [...visits.values()].map((booking) => {
    const mine = records.filter((one) => String(one.booking_id) === String(booking.id));
    const asked = remembered(booking.proposal);
    // Only what was written about this very hold. After the work: those that the visit names.
    const each = asked.length ? asked.map((hold) => [hold, mine.filter((one) => one.data.invoice_id === hold.invoice_id)]) : [[{}, mine.filter((one) => names(booking, one))]];
    const holds = each.map(([hold, all]) => {
      const taken = takenBy(all) || hold.taken_cents || null;
      // Once money was taken, only what was said of that sum counts as told.
      const about = taken ? all.filter((one) => one.data.taken_cents === taken) : all;
      const told = (taken ? hold.told_cents === taken : Boolean(hold.told_at)) || about.some((one) => one.data.told_at);
      const since = hold.since || all.map((one) => one.created_at).sort()[0];
      // Nobody there is overdue at once. A server that stopped while it was telling has until the next run and some.
      const nobody = about.some((one) => one.data.nobody);
      const begun = about.length ? now - Math.min(...about.map((one) => Date.parse(one.created_at))) > TELLING_MS + LATE_MS : now - Date.parse(since) > SILENT_MS + LATE_MS;
      return { cents: hold.cents ?? booking.price_cents, taken_cents: taken, since, told, nobody, overdue: !told && (nobody || begun), known: told || Boolean(taken) || about.length > 0 || begun };
    }).filter((one) => one.known);
    return { booking, holds, since: holds.map((one) => one.since).sort()[0], told: holds.every((one) => one.told), nobody: holds.some((one) => one.nobody), overdue: holds.some((one) => one.overdue) };
  }).filter((one) => one.holds.length);
}

/** Beside money that was taken for a visit that ended or moved: staff read what its home was promised. */
const GIVES_BACK = 'The visit was cancelled, missed or moved, and its home reads that we give back what it doesn\'t owe.';
/** Beside all money that was taken and that nobody has decided about: its home waits for a word (./again.js, tookText). */
const PROMISED = 'The home was told that we\'ll write.';
/** For staff's list, in the shape its other waiting payments have. */
function line({ booking, holds, since }, day) {
  const untold = ({ told, nobody }) => (told ? '' : nobody ? ' Nobody on staff was told: somebody needs a staff account.' : ' Nobody on staff was told yet.');
  return { unanswered: true, since_text: `Since ${rules.formatDeadline(since, day?.timezone)}`,
    text: holds.map((one) => (one.taken_cents ? `The bank has taken ${rules.formatReceipt(one.taken_cents)}, and our record says that this hold ended. Nothing goes back by itself. Look at the payment and decide. ${PROMISED}${require('./again').offItsDay(booking) ? ` ${GIVES_BACK}` : ''}${untold(one)}`
      : `The hold of ${rules.formatReceipt(one.cents ?? booking.price_cents)} is lost or was let go, and the bank hasn't said whether anything of it stands. It is asked again every ten minutes.${untold(one)}`)).join(' ') };
}
/** The reason that closes the people's gate, or null. */
function reason(list) {
  const late = list.flatMap((one) => one.holds).filter((one) => one.overdue);
  const n = late.length;
  return n ? `Nobody on staff could be told about ${n === 1 ? 'a card hold' : `${n} card holds`} that ${n === 1 ? 'needs' : 'need'} a decision. ${late.some((one) => one.nobody) ? 'Give somebody a staff account.' : 'It is tried again every ten minutes.'}` : null;
}

module.exports = { PROMISED, GIVES_BACK, SILENT_MS, TELLING_MS, remembered, backOf, wordOf, withWord, without, takenBy, takenBills, unsettled, line, reason };
