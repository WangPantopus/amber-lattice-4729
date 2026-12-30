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

/** Those that aren't settled: [{ booking, taken_cents, since, told, overdue }]. `overdue`: staff should have been told by now, and weren't. */
async function unsettled(now = Date.now()) {
  const [waiting, records] = await Promise.all([
    clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*').not('proposal->letting_go', 'is', null), 'holds_lost'),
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
    const mark = booking.proposal?.letting_go || null;
    // Only what was written about this very hold.
    const about = records.filter((one) => String(one.booking_id) === String(booking.id) && (mark ? one.data.invoice_id === mark.invoice_id : names(booking, one)));
    const told = Boolean(mark?.told_at) || about.some((one) => one.data.told_at);
    const since = mark?.since || about.map((one) => one.created_at).sort()[0];
    // Nobody there is overdue at once. A server that stopped while it was telling has until the next run and some.
    const nobody = about.some((one) => one.data.nobody);
    const begun = about.length ? now - Math.min(...about.map((one) => Date.parse(one.created_at))) > TELLING_MS + LATE_MS : now - Date.parse(since) > SILENT_MS + LATE_MS;
    return { booking, taken_cents: mark?.taken_cents || Math.max(0, ...about.map((one) => one.data.taken_cents || 0)) || null, since, told, nobody, overdue: !told && (nobody || begun), known: told || about.length > 0 || begun };
  }).filter((one) => one.known);
}

/** For staff's list, in the shape its other waiting payments have. */
function line({ booking, taken_cents: taken, since, told, nobody }, day) {
  const untold = told ? '' : nobody ? ' Nobody on staff was told: somebody needs a staff account.' : ' Nobody on staff was told yet.';
  return { unanswered: true, since_text: `Since ${rules.formatDeadline(since, day?.timezone)}`,
    text: taken ? `The bank has taken ${rules.formatReceipt(taken)}, and our record says that this hold ended. Nothing goes back by itself. Look at the payment and decide.${untold}`
      : `The hold of ${rules.formatReceipt(booking.price_cents)} is lost or was let go, and the bank hasn't said whether anything of it stands. It is asked again every ten minutes.${untold}` };
}
/** The reason that closes the people's gate, or null. */
function reason(list) {
  const late = list.filter((one) => one.overdue);
  const n = late.length;
  return n ? `Nobody on staff could be told about ${n === 1 ? 'a card hold' : `${n} card holds`} that ${n === 1 ? 'needs' : 'need'} a decision. ${late.some((one) => one.nobody) ? 'Give somebody a staff account.' : 'It is tried again every ten minutes.'}` : null;
}

module.exports = { SILENT_MS, TELLING_MS, unsettled, line, reason };
