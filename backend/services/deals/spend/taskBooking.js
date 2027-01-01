'use strict';

/**
 * Read-only part of the task booking receipt (21-hiring-hold-contract.md).
 * Receipts outlive the booking workers and their switches. The permission and
 * the answers come from that attempt, not from a later edit of the task.
 */
const supabaseAdmin = require('../../../config/supabaseAdmin');
const badges = require('../badge');
const words = require('../words');
const { shared } = require('./permission');

const did = (attempt, what) => attempt.events.find((one) => one.did === what);
const cardOf = ({ brand, last4 }) => `${shared.BRANDS[String(brand).toLowerCase()] || 'card'} ending in ${last4}`;

const isFlexible = (attempt) => attempt.terms_snapshot.policy === 'flexible';
/** Until when canceling the whole task is free (task_free_until): "Flexible" until the start, wherever that was moved to. */
const freeUntil = (attempt, hours) => (isFlexible(attempt) ? hours.start : Date.parse(did(attempt, 'booked').free_until));

const FEE = { late_cancel: 'a late cancellation', poster_no_show: 'nobody was there at the agreed time' };
const HAPPENED = {
  asked: () => 'Asked the bank for the hold', held: ({ cents }) => `The bank held ${words.dollars(cents)}`, booked: (_, name) => `Booked ${name}`, seen: () => 'You opened the booking', letting_go: () => 'It couldn’t stay, so nobody was booked', let_go: () => 'The hold was let go',
  nothing: ({ why }) => ({ declined: 'Your card was declined', needs_you: 'Your bank wanted you to approve it' }[why] || 'Nothing was held'), charged: ({ cents }) => `You paid ${words.dollars(cents)}`, fee: ({ cents, kind }) => `${words.dollars(cents)} was charged: ${FEE[kind] || 'a fee'}`,
  given_back: ({ cents }) => `${words.dollars(cents)} came back to you`, theirs: () => 'You held the amount again yourself', stopped: () => 'A second check found that you hadn’t allowed this', ended: ({ by }, name) => ({ poster: 'You canceled', helper: `${name} left` }[by] || 'It was canceled'),
};
/** How it stands now: the badge that the task's pages have, and until when canceling the whole task is free, as on the card, also after a new time. Once it has ended, that. */
async function standing(gigId, attempt, now = Date.now()) {
  const booked = did(attempt, 'booked');
  if (!booked) return { badge: badges.badge(attempt.dispatch_state === 'claiming' ? 'checking' : 'ended'), free_until: null };
  const [{ data: gig, error }, { data: bid, error: unread }] = await Promise.all([
    supabaseAdmin.from('Gig').select('status, accepted_by, payment_id, payment_status, started_at, owner_confirmed_at, scheduled_start, time_window_start')
      .eq('id', gigId).eq('user_id', attempt.user_id).maybeSingle(),
    supabaseAdmin.from('GigBid').select('status, bid_amount, starts_at, expires_at')
      .eq('id', attempt.provider_ref).eq('gig_id', gigId).eq('user_id', attempt.terms_snapshot.helper_id).maybeSingle(),
  ]);
  if (error || unread) throw new Error('Booking read failed');
  // A later, manual acceptance must never give this receipt a new cancellation window.
  if (!bid || !gig || !gig.payment_id || gig.payment_id !== attempt.payment_id || gig.accepted_by !== attempt.terms_snapshot.helper_id
      || !['assigned', 'in_progress', 'completed'].includes(gig.status)) {
    return { badge: badges.badge('canceled'), free_until: null };
  }
  const start = Date.parse(bid.starts_at || gig.scheduled_start || gig.time_window_start || attempt.occurrence_start_at);
  const free = gig.status === 'assigned' && !gig.started_at ? freeUntil(attempt, { start }) : 0;
  return { badge: badges.forBid(gig, bid, { reader: 'poster', now }), free_until: free > now ? new Date(free).toISOString() : null };
}
const HEADINGS = (name) => ({ price: 'Price', confirmed: `What ${name} had confirmed`, back: 'Back to your task' });
/** "See permission and receipt" for a task: what they allowed in the words they saw, what the helper had confirmed, and what happened. Only the poster's own. */
async function receipt(user, attempt, allowed) {
  const { gig_id: gigId, title, helper_name: name, card, why, task, offer } = attempt.terms_snapshot;
  const now = words.at(Date.now(), allowed.zone);
  const when = (value) => words.near(words.at(value, allowed.zone), now);
  const scope = require('../scope');
  const [gig, bid] = [{ category: task.category, requirements: task.requirements }, { scope: offer.scope }];
  const stands = await standing(gigId, attempt);
  return {
    offer_id: attempt.provider_ref, for: 'task', gig_id: gigId, headings: HEADINGS(name), title, price: words.dollars(attempt.reserved_cents), parts: null, badge: stands.badge, free_until: stands.free_until, card_until: attempt.provider_hold_expires_at,
    month: attempt.reservation_state === 'reserved' ? shared.monthView(await shared.monthOf(user.id, allowed.zone), allowed) : null,
    allowed: { text: allowed.text, text_version: allowed.text_version, given: when(allowed.given_at), verified: shared.BODY_VERIFIED[allowed.proof.by], card: words.capital(cardOf(card)) }, why: why || null,
    confirmed: [...scope.asked(gig).filter((item) => ['included', 'poster'].includes(scope.answerOf(bid, item.key))).map((item) => ({ key: item.key, label: item.label })), { key: 'hours', label: `${words.longDay(words.at(attempt.occurrence_start_at, allowed.zone), now)}, ${words.range(words.at(attempt.occurrence_start_at, allowed.zone), words.at(attempt.occurrence_end_at, allowed.zone))}` }],
    happened: attempt.events.filter((one) => Object.hasOwn(HAPPENED, one.did)).map((one) => ({ at: one.at, when: when(one.at), text: HAPPENED[one.did](one, name) })),
  };
}

module.exports = { receipt };
