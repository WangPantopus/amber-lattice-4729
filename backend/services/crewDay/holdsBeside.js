'use strict';

/**
 * Every hold counts to what is at risk, also a second one for the same visit (docs/product/crew-day/README.md; the owner of payments, December 30).
 *
 *  - What a visit owes is there once: its own part, and each extra held apart (./paidRoutes.js, promised). The payment that holds it is that same obligation.
 *  - **Each of them takes in one payment.** Every further one stands for itself, whether it is held, being taken, or its bank hasn't said yet. Nothing is netted off.
 *  - A payment that holds more than its visit owes by now counts with what it holds.
 *  - One whose visit owes nothing any more counts until the bank has let it go.
 * Money that was taken is a charge, and counted there.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const clock = require('./clock');
const store = require('./store');
const rules = require('./rules');

// Asked, held, or being taken: whatever isn't known to be over.
const OPEN = ['authorize_pending', 'authorized', 'capture_pending'];
const WHY = { authorize_pending: 'Its card is being asked, beside what it owes', authorized: 'One more hold on this home\'s card', capture_pending: 'One more payment of this home, being taken' };

/**
 * `owed`: what one visit owes [{ key, cents, invoices, ... }], its own part first; `payments`: its open ones [{ id, invoice_id, cents, status }].
 * Answers { owed, more }: the first with what they hold where that is more, and the payments no obligation took in.
 */
function match(owed, payments) {
  const left = [...payments].sort((a, b) => b.cents - a.cents);
  const mine = new Map();
  const give = (one, find) => { const at = mine.has(one.key) ? -1 : left.findIndex(find); if (at >= 0) mine.set(one.key, left.splice(at, 1)[0]); };
  // By its invoice first. Then one whose visit doesn't name it yet, or not any more: for the same sum, and at last whatever there is.
  for (const one of owed) give(one, (p) => one.invoices.includes(p.invoice_id));
  for (const one of owed) give(one, (p) => p.cents === one.cents);
  for (const one of owed.slice(0, 1)) give(one, () => true);
  return { owed: owed.map((one) => ({ ...one, cents: Math.max(one.cents, mine.get(one.key)?.cents || 0) })), more: left };
}

/** Our open payments for visits. Read before the charges: one that is taken meanwhile is then in both, never in neither. */
async function open() {
  const rows = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, payee_id, amount_total, payment_status, metadata').in('payment_status', OPEN).is('captured_at', null)
    .not('metadata->>crew_day_booking_id', 'is', null), 'exposure_holds');
  return rows.map((p) => ({ id: p.id, invoice_id: String(p.metadata.invoice_id || ''), booking_id: String(p.metadata.crew_day_booking_id), business_user_id: p.payee_id, cents: p.amount_total, status: p.payment_status }));
}

/** `waiting` (./paidRoutes.js, promised) with every open payment in it, each once. */
async function withHolds(waiting, payments) {
  const of = (list) => list.reduce((map, one) => { const id = String(one.booking_id); map.set(id, [...(map.get(id) || []), one]); return map; }, new Map());
  const [owed, held] = [of(waiting), of(payments)];
  const alone = [...held.keys()].filter((id) => !owed.has(id));
  const { data, error } = await store.inParts(alone, 100, (some) => supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id').in('id', some));
  if (error) throw store.unavailable('exposure_holds_homes', error);
  const dayOf = new Map([...waiting.map((one) => [String(one.booking_id), one.day_id]), ...data.map((b) => [String(b.id), b.crew_day_id])]);
  const out = [];
  for (const id of new Set([...owed.keys(), ...held.keys()])) {
    const { owed: own, more } = match(owed.get(id) || [], held.get(id) || []);
    out.push(...own.map(({ invoices: _invoices, ...one }) => one), ...more.map((p) => ({ key: `hold:${p.id}`, kind: 'visit', booking_id: id, day_id: dayOf.get(id) || null, business_user_id: p.business_user_id, cents: p.cents,
      why: owed.has(id) ? WHY[p.status] : 'Held on a home\'s card, and its visit owes nothing any more' })));
  }
  return out;
}

/** The invoices each obligation of a visit is held by. The mark of a hold that is being let go names one too (./money.js, letting_go). */
const invoicesOf = (b) => [b.invoice_id, b.hold_state === 'placed' && b.invoice_id ? null : b.proposal?.letting_go?.invoice_id].filter(Boolean).map(String);
/** A lost hold beside one that stands, or whose money the bank has taken while its visit still owes: nobody knows yet what becomes of it. { key, cents } or null. */
function lostBeside(b, committed) {
  const mark = b.proposal?.letting_go;
  if (!mark?.lost || !committed) return null;
  const other = b.hold_state === 'placed' && String(mark.invoice_id) !== String(b.invoice_id);
  return other || mark.taken_cents ? { key: `lost:${mark.invoice_id}`, cents: mark.taken_cents || rules.basePart(b).price_cents } : null;
}

module.exports = { match, open, withHolds, invoicesOf, lostBeside };
