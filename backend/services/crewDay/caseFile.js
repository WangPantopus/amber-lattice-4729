'use strict';

/**
 * A case's number, whose turn it is, and who at Pantopus has it (docs/product/crew-day/README.md).
 *
 *  - The number belongs to the visit and is made from its id, so nothing is kept for it: a second report later has the same.
 *  - Who has a case, and that somebody decided an appeal of their own decision, is for staff only. A home and a crew read
 *    "Pantopus support" and never a name.
 *  - Taking a case or handing it over changes nothing for the home or the crew, and stops no deadline.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const nowIso = () => new Date().toISOString();
const caseOf = (booking) => booking.proposal?.case || {};
/** The case once its return visit is over: a new offer or a decision came after it. One that was made can still be read. */
function withoutReturn(booking) {
  const { return: visit, ...rest } = caseOf(booking);
  return { ...rest, ...(visit?.status === 'reported' ? { last_return: visit } : {}) };
}
const isOpen = (booking) => booking.problem_status === 'open';
const appealsSince = (booking, at) => Object.values(caseOf(booking).appeals || {}).some((one) => !at || Date.parse(one.at) > Date.parse(at));

/** "CD-1F2E-3D4C" */
const numberOf = (booking) => `CD-${String(booking.id).slice(0, 8).toUpperCase().replace(/^(.{4})/, '$1-')}`;
/** The visits a typed number can mean, also one nobody reported anything about: an alarm can name it. None for anything that isn't a number, and never a request whose sender hasn't proven who they are. */
async function find(typed) {
  const plain = String(typed || '').toLowerCase().replace(/[^0-9a-z]/g, '');
  const key = /^cd[0-9a-f]{8}$/.test(plain) ? plain.slice(2) : plain;
  if (!/^[0-9a-f]{8}$/.test(key)) return [];
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').gte('id', `${key}-0000-0000-0000-000000000000`).lte('id', `${key}-ffff-ffff-ffff-ffffffffffff`).neq('status', 'unverified').limit(20);
  if (error) throw store.unavailable('case_find', error);
  return data || [];
}

/** Pantopus answers this one: somebody asked, appealed, or it is one that only we clear up. */
function withPantopus(booking) {
  const now = caseOf(booking);
  return isOpen(booking) && Boolean(now.with_support_at || now.appeals || now.late || (now.after_report && !booking.problem_note) || require('./stops').urgent(booking));
}

/** Whose turn it is as one side reads it: { who, text, by_text }, or null once the case is closed. Silence never closes one. */
function next(booking, day, side) {
  if (!isOpen(booking)) return null;
  const { offer, return: visit } = caseOf(booking);
  const by = booking.problem_due_at ? `by ${rules.formatDeadline(booking.problem_due_at, day.timezone)}` : null;
  const over = rules.caseOverdue(booking);
  // A time that is over isn't named any more: what happens now is.
  const turn = (who, text, byText = by) => (over ? { who: who === side ? 'you' : who, text: `${rules.OVERDUE.theirs}${who === side ? ' You can still answer.' : ''}`, by_text: null } : who === side ? { who: 'you', text: 'Your answer', by_text: byText } : { who, text, by_text: byText });
  if (visit?.status === 'booked' && visit.date < rules.todayIn(day.timezone)) return side === 'crew' ? { who: 'you', text: `Your return visit was ${rules.formatDay(visit.date)}. Say how it went.`, by_text: null } : { who: 'crew', text: `The crew was due back ${rules.formatDay(visit.date)} and hasn't said how it went.`, by_text: null };
  if (visit?.status === 'booked') return side === 'crew' ? { who: 'you', text: 'Your return visit', by_text: rules.formatDay(visit.date) } : { who: 'crew', text: 'The crew comes back', by_text: rules.formatDay(visit.date) };
  if (offer?.status === 'checking' && side !== 'household') return { who: 'pantopus', text: 'Pantopus says whether somebody is on duty that day', by_text: null };
  if (visit?.status === 'reported' || offer?.status === 'open') return turn('household', 'The household\'s answer');
  if (withPantopus(booking)) return over ? { who: 'pantopus', text: rules.OVERDUE.ours, by_text: null } : { who: 'pantopus', text: 'An answer from Pantopus support', by_text: by };
  return turn('crew', 'The crew\'s answer');
}

/** What a case says beside everything else, for any side. */
const facts = (booking, day, side) => ({ case_no: numberOf(booking), next: next(booking, day, side), owner_text: withPantopus(booking) ? 'Pantopus support' : null });

// ── For staff ──────────────────────────────────────────────────

/** Everybody who may open these pages: [{ id, name }]. */
async function staff() {
  const { data, error } = await supabaseAdmin.from('User').select('id, name, username').eq('role', 'admin').order('name').limit(200);
  if (error) throw store.unavailable('case_staff', error);
  return (data || []).map((u) => ({ id: u.id, name: u.name || u.username || 'Staff' }));
}

/** Who made the decision that stands. One from before this was kept is read from the record. */
async function deciderOf(booking) {
  const { decided, closed_by: by } = caseOf(booking);
  if (decided) return decided;
  if (by !== 'support' && !caseOf(booking).appeals) return null;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('actor_user_id, created_at').eq('booking_id', booking.id).eq('kind', 'problem_resolved').order('created_at', { ascending: false }).limit(1);
  if (error) throw store.unavailable('case_decider', error);
  return data?.[0] ? { by: data[0].actor_user_id, at: data[0].created_at } : null;
}
/** This person would decide an appeal of their own decision. */
async function ownAppeal(booking, userId) {
  if (!isOpen(booking) || !caseOf(booking).appeals) return false;
  const first = await deciderOf(booking);
  return Boolean(first?.by) && String(first.by) === String(userId) && appealsSince(booking, first.at);
}

/** What staff reads of a case: { owner, own_appeal_text, can }. */
async function forStaff(booking, day, userId, people) {
  const { owner } = caseOf(booking);
  const open = isOpen(booking);
  return {
    owner: owner ? { name: owner.name, since_text: rules.formatDeadline(owner.at, day.timezone), you: String(owner.user_id) === String(userId) } : null,
    own_appeal_text: await ownAppeal(booking, userId) ? 'You made the first decision here.' : null,
    can: { cover: open && caseOf(booking).offer?.status === 'checking', take: open && !owner, hand_over: open && Boolean(owner) && people.some((one) => String(one.id) !== String(owner.user_id)) },
  };
}

const taken = (owner) => new CrewDayError(409, 'CHANGED', `${owner.name} has this case. Hand it over if you want to go on with it.`);
async function give(booking, day, userId, to, kind) {
  if (!isOpen(booking)) throw new CrewDayError(409, 'NO_OPEN_PROBLEM', 'This case is closed.');
  const before = caseOf(booking).owner || null;
  if (before && String(before.user_id) === String(to.id)) return booking;
  const given = await require('./bookings').transition(booking, [booking.status], { proposal: { ...(booking.proposal || {}), case: { ...caseOf(booking), owner: { user_id: to.id, name: to.name, at: nowIso() } } } },
    (q) => q.eq('updated_at', booking.updated_at).eq('problem_status', 'open')).catch(async (err) => {
    // Somebody else was first: say who has it now. Anything else that changed is read again by the page.
    const now = err.code === 'CHANGED' ? await require('./bookings').loadBooking(booking.id) : null;
    const { owner } = now ? caseOf(now) : {};
    if (!owner || String(owner.user_id) === String(before?.user_id)) throw err;
    if (String(owner.user_id) === String(to.id)) return null;
    throw taken(owner);
  });
  if (!given) return require('./bookings').loadBooking(booking.id);
  await store.addEvent({ day, booking: given, actorUserId: userId, actorRole: 'operator', kind, data: { name: to.name, ...(before ? { from: before.name } : {}) }, visibleTo: 'operator' });
  return given;
}
/** { action: "take" }: a case nobody has. */
async function take(booking, day, userId) {
  const { owner } = caseOf(booking);
  if (owner && String(owner.user_id) !== String(userId)) throw taken(owner);
  const me = (await staff()).find((one) => String(one.id) === String(userId));
  return give(booking, day, userId, me || { id: userId, name: 'Staff' }, 'case_taken');
}
/** { action: "hand_over", to }: to anybody on staff, yourself included. */
async function handOver(booking, day, userId, body = {}) {
  const to = (await staff()).find((one) => String(one.id) === String(body.to || ''));
  if (!to) throw new CrewDayError(422, 'VALIDATION', 'Pick somebody on staff.', { field: 'to' });
  return give(booking, day, userId, to, 'case_handed');
}

module.exports = { withoutReturn, withPantopus, numberOf, find, facts, staff, ownAppeal, forStaff, take, handOver };
