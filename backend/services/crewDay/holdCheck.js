'use strict';

/**
 * Whether what stands on homes' cards is what their visits say (docs/product/crew-day/README.md), before a visit is paid. Rules only, like ./reconcile.js: it is
 * handed the records and answers what doesn't agree. ./moneyCheck.js reads them.
 *
 *  - **Every payment of a visit stands in exactly one place:** held for it, held beside it, under way, taken, or not known. No cent is counted twice and none is left
 *    out, and `of` throws when that doesn't come out.
 *  - Where the bank was asked, its word counts: what can still be taken, not what was asked for first. A reader that doesn't say it leaves the hold `not_known`: then
 *    the check isn't whole, and nothing is guessed.
 *  - Money that was taken before the work was done is a difference at once, whether our own record knows of it or only the bank.
 *  - We never ask a card again by ourselves (the owner of payments, December 30): the home confirms.
 */

const { finder, at, real, m, sum, newest } = require('./reconcile');

const DAY = 24 * 60 * 60 * 1000;
/** Our own record says that the money was taken. 'refund_pending' is said of a hold that is being let go as well as of money that goes back: only the second has a `captured_at`. */
const TOOK = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full', 'disputed'];
const OVER = ['canceled', 'authorization_failed'];
/** From here on the work is done, and money may be taken for it. */
const WORKED = ['done', 'payment_failed', 'paid', 'refunded'];
const YES_AGAIN = 'The home has to confirm its card again before the crew comes.';

const took = (p) => Boolean(p.captured_at) || TOOK.includes(p.payment_status);
/** Money taken by this payment is no charge for the work: before the work is done, or, as long as our own record doesn't say it was taken, for a hold the visit remembers as lost or as its own no longer. */
function astray(booking, payment) {
  if (!WORKED.includes(booking.status)) return true;
  const lost = [...(booking.late_holds || []).map((one) => one.invoice_id), ...(booking.letting_go?.lost ? [booking.letting_go.invoice_id, ...(booking.letting_go.also || [])] : [])];
  return !took(payment) && lost.some((id) => String(id) === String(payment.metadata?.invoice_id || ''));
}
const whole = (cents) => Number.isInteger(cents) && cents >= 0;
/** What is left with the bank's charge after what went back of it. */
const netOf = (bank) => Math.max(0, (bank.captured || 0) - sum((bank.refunds || []).filter((r) => r.status === 'succeeded'), (r) => r.amount));
const inOrder = (rows, of) => [...rows].sort((a, b) => (of(a) < of(b) ? -1 : of(a) > of(b) ? 1 : 0));
/**
 * Where one payment stands, in cents: { held, moving, taken, not_known }. `bank`: what the bank says of it (undefined when nobody asked it, null when it said
 * nothing of this one): { intent_status, amount, captured, capturable, refunds }. `leaves`: it is one that only has to go (`late_holds`). Until the bank itself has said what became of
 * it, it stands with its whole sum, also where our own record is still asking or calls it canceled: a payment the bank says nothing of is no proof that it let anything go.
 */
function standOf(p, bank, leaves = false) {
  const nothing = { held: 0, moving: 0, taken: 0, not_known: 0 };
  const total = real(p.amount_total);
  if (took(p)) return { ...nothing, taken: Math.max(0, total - (p.refunded_amount || 0)) };
  const asked = leaves || ['authorized', 'capture_pending', 'refund_pending'].includes(p.payment_status);
  if (bank === undefined) return { ...nothing, [p.payment_status === 'capture_pending' ? 'moving' : 'held']: asked ? total : 0 };
  const state = bank?.intent_status || (bank?.captured > 0 ? 'succeeded' : null);
  if (!state) return { ...nothing, not_known: asked ? total : 0 };
  const taken = netOf(bank);
  if (state === 'processing') return { ...nothing, moving: whole(bank.amount) ? bank.amount : total };
  if (state !== 'requires_capture') return { ...nothing, taken };
  return whole(bank.capturable) ? { ...nothing, taken, held: bank.capturable } : { ...nothing, taken, not_known: Math.max(0, total - (bank.captured || 0)) };
}

/**
 * One visit before it is paid. `one`: { booking, date_text, holds: what it says is placed [{ ref, invoice_id, cents, expires_at, closed }], payments: every one of ours for it
 * [{ payment, bank }], charges: what the bank has for this visit and no payment of ours, claimed: its card is being asked or charged this moment, now }. Answers { found, sums, matched: those of `charges`
 * that are named here, unmatched: the others, [{ charge, bills: those it could be of, cents: what is left of it }] }. In whatever order the rows come, the answer is the same.
 */
function of({ booking, date_text: date, holds, payments: rowsOfOurs, charges: rowsOfTheBank = [], claimed = false, now }) {
  const payments = inOrder(rowsOfOurs, ({ payment }) => `${payment.created_at || ''}|${payment.id}`);
  const charges = inOrder(rowsOfTheBank, (one) => String(one.intent_id || one.id));
  const lates = inOrder(booking.late_holds || [], (one) => String(one.invoice_id));
  const find = finder({ payment_id: null, booking_id: booking.id, day_id: booking.crew_day_id || null, business_user_id: booking.business_user_id || null }, now);
  const early = !WORKED.includes(booking.status);
  const mark = booking.letting_go || null;
  const billOf = (payment) => String(payment.metadata?.invoice_id || '');
  // Those that only have to go, by their bill. A card the bank refused never held anything, and of several payments for one bill an ended one says nothing about the one that isn't.
  const toGo = new Set([...lates, ...(mark?.cents && !holds.some((h) => String(h.invoice_id) === String(mark.invoice_id)) ? [mark] : [])].map((one) => String(one.invoice_id)));
  const ended = (payment) => OVER.includes(payment.payment_status);
  const leaves = (payment) => toGo.has(billOf(payment)) && payment.payment_status !== 'authorization_failed' && (!ended(payment) || !payments.some((one) => one.payment !== payment && billOf(one.payment) === billOf(payment) && !ended(one.payment)));
  // What the bank said that it took, of each hold the visit still asks it about (./lostHolds.js). It stands until an answer shows that money itself, also where it was given back since: no answer, or one that
  // speaks only of another payment, takes nothing of it away. Each bill once: by the bank's own charge, else on the payment nobody has an answer of, else on a line of its own, because our record of it is missing.
  const words = new Map(require('./lostHolds').remembered({ letting_go: early || mark?.lost ? mark : null, late_holds: lates }).filter((one) => one.taken_cents).map((one) => [String(one.invoice_id), one]));
  const asking = [...words.keys()].filter((id) => !payments.some((one) => billOf(one.payment) === id && (took(one.payment) || one.bank?.captured > 0))).sort();
  const found = new Map(); // The bank's own charges of each of these bills.
  // First every charge that names its bill, whichever row it stands in. Only then those that name none, by their sum, and only where nothing hangs on which is whose.
  for (const id of asking) { const own = charges.filter((one) => one.captured > 0 && one.invoice_id && String(one.invoice_id) === id); if (own.length) found.set(id, own); }
  const left = asking.filter((id) => !found.has(id));
  const nameless = charges.filter((one) => one.captured > 0 && !one.invoice_id);
  const bySum = new Set();
  const maybe = new Map();
  for (const cents of new Set(left.map((id) => words.get(id).taken_cents))) {
    const bills = left.filter((id) => words.get(id).taken_cents === cents);
    const same = nameless.filter((one) => one.captured === cents);
    if (bills.length === same.length && new Set(same.map((one) => JSON.stringify([one.intent_status, one.capturable, netOf(one)]))).size === 1) bills.forEach((id, k) => { found.set(id, [same[k]]); bySum.add(id); });
    else same.forEach((one) => maybe.set(one, bills));
  }
  const matched = new Set([...found.values()].flat());
  const unmatched = charges.filter((one) => one.captured > 0 && !matched.has(one)).map((charge) => ({ charge, bills: maybe.get(charge) || [], cents: netOf(charge) }));
  const told = new Map();
  const missing = [];
  for (const id of asking) {
    const line = () => ({ id: null, amount_total: words.get(id).taken_cents, refunded_amount: 0, payment_status: null, metadata: { invoice_id: id } });
    const silent = payments.filter((one) => billOf(one.payment) === id && !one.bank?.intent_status);
    if (found.has(id)) missing.push(...found.get(id).map((bank, _k, rows) => ({ payment: line(), bank, ref: rows.length > 1 ? `${id}:${bank.intent_id || bank.id}` : id })));
    else if (silent.length) told.set((silent.find((one) => !ended(one.payment)) || silent[0]).payment, words.get(id).taken_cents);
    else { const payment = line(); told.set(payment, words.get(id).taken_cents); missing.push({ payment, ref: id }); }
  }
  const all = [...payments, ...missing].map(({ payment, bank, ref }) => ({ payment, ref: payment.id || ref, invoice: billOf(payment), captured: bank?.captured || 0, asked: bank !== undefined, said: bank?.intent_status || (bank?.captured > 0 ? 'succeeded' : null),
    ...(told.has(payment) ? { held: 0, moving: 0, not_known: 0, taken: told.get(payment) } : standOf(payment, bank, leaves(payment))) }));
  // `bills`: which holds a line speaks of. What is said of one says nothing about another (./moneyCheck.js, onceEach).
  const more = (ref, bills, extra = {}) => ({ ref, date: booking.service_date, bills: bills.filter(Boolean).map(String), ...extra });
  const guessed = 'The bank\'s charge names no hold, and was matched by its sum. ';

  // What was taken after the work is a charge like any other, and compared there, but for a hold that was lost.
  const taken = all.filter((one) => one.taken > 0 && astray(booking, one.payment));
  for (const one of taken) {
    const which = toGo.has(one.invoice) || (mark?.also || []).some((id) => String(id) === one.invoice) ? ', of a hold that belongs to it no longer' : mark?.lost && String(mark.invoice_id) === one.invoice ? ', after its hold counted as lost' : '';
    const word = words.get(one.invoice);
    find.unexplained('taken_early', one.taken, one.payment.captured_at || word?.told_at || word?.since, `${m(one.taken)} was taken for the visit on ${date}${early ? ' before the work was done' : ''}${which}. ${one.payment.id ? '' : 'We have no payment for it. '}${!one.payment.id && bySum.has(one.invoice) ? guessed : ''}Nothing goes back by itself.`,
      more(one.ref, [one.invoice], { payment_id: one.payment.id }));
  }
  const gone = new Set(taken.map((one) => one.invoice));

  const letting = mark && !gone.has(String(mark.invoice_id)) ? mark : null;
  // Holds that belong to the visit no longer, above all those the bank gave when it couldn't take them any more (./money.js, late_holds): each with a sum of its own. The first of them can be the mark itself.
  const late = lates.filter((one) => !gone.has(String(one.invoice_id)));
  const said = holds.filter((h) => !gone.has(String(h.invoice_id)));
  const own = new Set([...said.map((h) => String(h.invoice_id)), ...(letting && !letting.cents ? [String(letting.invoice_id)] : [])]);
  const names = new Set([...own, ...(letting ? [String(letting.invoice_id)] : []), ...late.map((one) => String(one.invoice_id))]);
  // Those that only have to go, by their bill: whatever the bank says of one stands in its own line, and nowhere else.
  const going = new Set([...toGo].filter((id) => !gone.has(id)));
  const standing = all.filter((one) => one.held > 0);
  const beside = standing.filter((one) => !names.has(one.invoice));
  const sums = { said: sum(holds, (h) => h.cents), held: sum(standing.filter((one) => own.has(one.invoice)), (one) => one.held), beside: sum(standing.filter((one) => !own.has(one.invoice)), (one) => one.held), under_way: sum(all, (one) => one.moving), not_known: sum(all, (one) => one.not_known),
    not_known_count: all.filter((one) => one.not_known > 0).length, taken_early: sum(taken, (one) => one.taken), taken_unrecorded: sum(taken.filter((one) => !took(one.payment)), (one) => one.taken),
    // The bank's charges for this visit that nobody can say the hold of. Beside the rest and in none of it: what a hold is remembered to have been taken for stands without them.
    unmatched: sum(unmatched, (one) => one.cents) };
  // Everything that is on this home's cards and in no charge of ours: each payment once.
  sums.open = sums.held + sums.beside + sums.under_way + sums.not_known + sums.taken_unrecorded;
  if (sums.open !== sum(all, (one) => one.held + one.moving + one.not_known + (!took(one.payment) && astray(booking, one.payment) ? one.taken : 0))) throw new Error('the holds of a visit do not add up');
  if (claimed) return { found: find.found, sums, matched, unmatched };

  // Two authorizations for one hold: both can be taken, also where together they come to the right sum. Said once, with everything of theirs in it.
  const across = beside.length > 0 && standing.length > 1;
  const doubled = across ? [] : [...names].map((invoice) => all.filter((one) => one.invoice === invoice && one.held + one.moving > 0)).filter((rows) => rows.length > 1);
  for (const one of all.filter((x) => x.moving > 0 && !going.has(x.invoice) && !doubled.flat().includes(x))) find.missing('hold_processing', one.moving, one.payment.updated_at, `${m(one.moving)} for the visit on ${date} is under way at the bank, neither held nor taken yet.`, more(one.payment.id, [one.invoice]));
  const says = (h) => `The visit on ${date} says that ${m(h.cents)} ${h.ref ? 'for extra work ' : ''}is held`;
  const saying = said.length ? `says that ${m(sum(said, (h) => h.cents))} is held` : 'names no hold';
  let handled = new Set();
  if (across) {
    // Its own is in this sum too, so nothing more is said of it.
    const total = sum(standing, (one) => one.held);
    find.unexplained('two_holds', total, newest(beside.map((one) => one.payment.created_at)), `The visit on ${date} ${saying}, and ${standing.length} holds stand at the same time: ${standing.map((one) => m(one.held)).join(' and ')}, ${m(total)} together.`, more(null, standing.map((one) => one.invoice), { payments: standing.map((one) => ({ payment_id: one.payment.id, cents: one.held })) }));
    handled = new Set(standing.map((one) => one.invoice));
  } else if (beside.length) {
    const [one] = beside;
    const own = said.find((h) => !h.ref && !all.some((x) => x.invoice === String(h.invoice_id) && x.held + x.moving + x.not_known > 0));
    if (own) {
      find.unexplained('hold_elsewhere', one.held, newest(one.payment.updated_at, one.payment.created_at), `${says(own)}, and the payment that holds ${m(one.held)} isn't the one it names. ${YES_AGAIN}`, more(null, [own.invoice_id, one.invoice]));
      handled.add(String(own.invoice_id));
    } else find.missing('hold_unsaid', one.held, newest(one.payment.updated_at, one.payment.created_at), `${m(one.held)} is held for the visit on ${date}, and the visit doesn't say so.`, more(one.payment.id, [one.invoice]));
  }
  for (const rows of doubled) {
    const own = said.find((h) => String(h.invoice_id) === rows[0].invoice);
    const cents = (one) => one.held + one.moving;
    const total = sum(rows, cents);
    find.unexplained('two_holds', total, newest(rows.map((one) => one.payment.created_at)), `${own ? `${says(own)}, and for this one hold` : `For one hold of the visit on ${date}`} ${rows.length} authorizations stand at the same time: ${rows.map((one) => `${m(cents(one))}${one.moving ? ' under way' : ''}`).join(' and ')}, ${m(total)} together.`, more(own?.ref || null, [rows[0].invoice], { payments: rows.map((one) => ({ payment_id: one.payment.id, cents: cents(one) })) }));
    handled.add(rows[0].invoice);
  }
  const goes = (one) => {
    const cents = one.cents ?? booking.price_cents;
    const rows = all.filter((x) => x.invoice === String(one.invoice_id));
    const [held, moving, unclear] = ['held', 'moving', 'not_known'].map((key) => sum(rows, (x) => x[key]));
    // What the bank said in this look, if it was asked. Gone is only what it called gone itself.
    const words = rows.filter((x) => x.payment.payment_status !== 'authorization_failed').map((x) => x.said);
    const over = words.length > 0 && words.every((word) => ['canceled', 'succeeded'].includes(word));
    const went = sum(rows, (x) => x.captured);
    const back = went && went !== cents ? `The bank took ${m(went)} of it and gave all of that back.` : 'The bank took all of it and gave all of it back.';
    const says = !rows.some((x) => x.asked) ? 'The bank is asked to let it go, and hasn\'t said yet that it is gone.'
      : held ? `The bank still holds ${held === cents ? 'all' : m(held)} of it, and is asked to let it go.`
        : moving ? `At the bank ${moving === cents ? 'it' : `${m(moving)} of it`} is under way, neither held nor taken yet.`
          : unclear || !words.every(Boolean) || !words.length ? 'The bank hasn\'t said yet what became of it.'
            : over && words.includes('succeeded') ? (rows.some((x) => x.taken) ? 'The bank has taken it, and that stands among the charges.' : `${back} ${bySum.has(String(one.invoice_id)) ? guessed : ''}Nothing of it is left there, and only our own record still has to be put right.`) : over ? 'The bank has let it go, and only our own record still has to be put right.' : 'The bank holds nothing of it now, but hasn\'t ended it yet.';
    find.unexplained('hold_late', cents, one.since, `A hold of ${m(cents)} belongs to the visit on ${date} no longer. ${says} No other card is asked before that.`, more(one.invoice_id, [one.invoice_id], { late: find.old(one.since, DAY) }));
    handled.add(String(one.invoice_id));
  };
  for (const one of late.filter((x) => !handled.has(String(x.invoice_id)))) goes(one);
  if (letting && going.has(String(letting.invoice_id)) && !handled.has(String(letting.invoice_id))) goes(letting);
  if (letting && !handled.has(String(letting.invoice_id))) {
    const cents = said.find((h) => String(h.invoice_id) === String(letting.invoice_id))?.cents ?? booking.price_cents;
    if (letting.lost) find.unexplained('hold_lost', cents, letting.since, `The visit on ${date} lost its hold of ${m(cents)}. The bank is asked, and hasn't said yet that nothing stands or was taken. No card is asked again before that.`, more(null, [letting.invoice_id], { late: find.old(letting.since, DAY) }));
    else find.missing('hold_letting_go', cents, letting.since, `The visit on ${date} says that ${m(cents)} is held. It is being let go, and the bank hasn't said that it is gone.`, more(null, [letting.invoice_id]));
    handled.add(String(letting.invoice_id));
  }
  for (const h of said.filter((x) => !handled.has(String(x.invoice_id)))) {
    const rows = all.filter((one) => h.invoice_id && one.invoice === String(h.invoice_id));
    const held = sum(rows, (one) => one.held);
    const ended = at(h.expires_at) !== null && at(h.expires_at) <= now;
    const last = rows.map((one) => one.payment).sort((a, b) => (at(b.created_at) || 0) - (at(a.created_at) || 0))[0];
    const since = last ? newest(last.updated_at, last.created_at) : null;
    const stands = held > 0 || rows.some((one) => one.not_known > 0);
    if (h.closed && stands && !ended) {
      find.unexplained('hold_missing', h.cents, since, `${says(h)}, and its invoice was closed, so nothing can be charged by it. ${YES_AGAIN}`, more(h.ref, [h.invoice_id]));
      continue; // eslint-disable-line no-continue
    }
    // Under way or not known: said above, or in the sums. Work that began goes on without its hold, and its home is asked after it (./again.js).
    if (rows.some((one) => one.moving > 0 || one.not_known > 0 || one.taken > 0) || (ended && (booking.started_at || !early))) continue; // eslint-disable-line no-continue
    if (ended) find.missing('hold_ended', h.cents, h.expires_at, `${says(h)}, and that hold ran out.`, more(h.ref, [h.invoice_id]));
    else if (!held) {
      const why = !last ? 'no payment for it was ever written down' : OVER.includes(last.payment_status) ? 'its payment was canceled' : rows[0].asked ? 'the bank holds nothing for it' : 'its payment holds nothing';
      find.unexplained('hold_missing', h.cents, since, `${says(h)}, and nothing is: ${why}. ${YES_AGAIN}`, more(h.ref, [h.invoice_id]));
    } else if (rows.some((one) => one.held > 0 && OVER.includes(one.payment.payment_status))) find.unexplained('hold_missing', held, since, `${says(h)}. Our payment was canceled, and the bank still holds ${m(held)}.`, more(h.ref, [h.invoice_id]));
    else if (held !== h.cents) find.unexplained('hold_amount', held - h.cents, since, `${says(h)}, and ${rows.some((one) => one.asked) ? `${m(held)} can be taken at the bank` : `its payment holds ${m(held)}`}. ${YES_AGAIN}`, more(h.ref, [h.invoice_id]));
  }
  return { found: find.found, sums, matched, unmatched };
}

/** A hold that stands for a visit which needs none any more: { found, open }. The clock lets it go (./money.js, releaseStrays); it is named when that takes long. */
function stray({ payment, bank, booking_id: booking, business_user_id: crew, now }) {
  const one = standOf(payment, bank);
  const find = finder({ payment_id: payment.id, booking_id: booking || null, day_id: null, business_user_id: crew || null }, now);
  const open = one.held + one.moving + one.not_known;
  if (one.held + one.moving) find.missing('hold_stray', one.held + one.moving, newest(payment.updated_at, payment.created_at), `${m(one.held + one.moving)} is held on a home's card, and its visit needs no hold any more.`, { bills: [String(payment.metadata?.invoice_id || payment.id)] });
  return { found: find.found, open, not_known: one.not_known };
}

const EMPTY = { visits: 0, said: 0, held: 0, beside: 0, under_way: 0, not_known: 0, not_known_count: 0, stray: 0, taken_early: 0, taken_unrecorded: 0, unmatched: 0, open: 0 };
/** All of them: { found, sums }. `sums.open` is what is on cards and in no charge of ours; `taken_early` that our record knows of is in the charges as well, and not in `open`. */
function together(visits, strays) {
  const sums = { ...EMPTY, visits: visits.length };
  for (const one of visits) for (const key of Object.keys(one.sums)) sums[key] += one.sums[key];
  for (const one of strays) {
    sums.stray += one.open - one.not_known;
    sums.not_known += one.not_known;
    sums.not_known_count += one.not_known ? 1 : 0;
    sums.open += one.open;
  }
  return { found: [...visits, ...strays].flatMap((one) => one.found), sums };
}

// What this file names. For one visit the bank's word says more than ours, so only one of the two counts (./moneyCheck.js, onceEach).
const KINDS = ['taken_early', 'two_holds', 'hold_elsewhere', 'hold_unsaid', 'hold_lost', 'hold_late', 'hold_letting_go', 'hold_ended', 'hold_missing', 'hold_amount', 'hold_processing', 'hold_stray'];
/** `seen` with the bank and `ours` without it: what only the bank showed is called so, and stands until a later look with the bank finds it gone. */
function markBank(seen, ours) {
  const known = new Set(ours.map((one) => `${one.key}|${one.cents}`));
  return seen.map((one) => (known.has(`${one.key}|${one.cents}`) ? one : { ...one, what: `bank_${one.what}`, key: one.key.replace(`:${one.what}`, `:bank_${one.what}`) }));
}

module.exports = { WORKED, KINDS, astray, standOf, of, stray, together, markBank };
