'use strict';

/**
 * The dispute desk: what staff do when a cardholder disputes a payment with their bank.
 *
 *   note    What the bank last said is kept in one field of the disputed row, "Payment".dispute or "AdCampaign".dispute (a mail
 *           campaign's charge has no Payment row): its deadline, reason, amount and state, and what staff did. This file is the
 *           only writer (with settle_payment_dispute and settle_campaign_dispute in the database), and each write is for the version it
 *           read (`rev`).
 *   look    A message of Stripe only says "look at this dispute". `look` reads how it stands at Stripe now, and the database brings the
 *           row, its books and its payout in line with that in one step. So messages can come late, twice, at once and in any order.
 *   tell    The admins hear of a dispute once, and once more when its deadline is less than 48 hours away and nothing was sent.
 *           A notice that nobody got goes out with the next run of the payment check (routes/paymentOps.js).
 *   send    Pantopus sends nothing to the bank by itself. An admin reads what will be sent and presses; the press carries the version
 *           of what was read, and the same press again sends nothing twice. A bank takes one answer for a dispute. What people wrote in
 *           their own words stays out until the admin picks it, piece by piece; the picks are part of the version.
 *   owed    Won after it was lost: what the payee (or the business of a campaign) must get back stands in the note until an admin writes
 *           down how they got it (`givenBack`). That moves no money.
 *
 * What follows a dispute (notices, bills, a paused dispatch) stays with the webhooks (stripe/stripeWebhooks.js, campaignMoney/settlement.js).
 */

const crypto = require('crypto');
const { isDeepStrictEqual } = require('util');
const supabaseAdmin = require('../config/supabaseAdmin');
const { getStripeClient } = require('../stripe/getStripeClient');
const { runLimited } = require('../utils/runLimited');
const logger = require('../utils/logger');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SOON_MS = 48 * HOUR;
// A reminder right after the first notice would say the same thing twice.
const REMIND_AFTER_MS = 12 * HOUR;
// A notice or a press that began and never said how it ended counts as stopped after this.
const TELLING_MS = 10 * MINUTE;
const SENDING_MS = 5 * MINUTE;
const TABLES = ['Payment', 'AdCampaign'];
const NEEDS_ANSWER = ['warning_needs_response', 'needs_response'];
const CLOSED = ['won', 'lost', 'warning_closed', 'prevented'];
const CLOSED_LIST = `(${CLOSED.join(',')})`;
const MISSING_COLUMN = ['42703', 'PGRST204'];
const MISSING_FUNCTION = ['42883', 'PGRST202'];
// What our own functions in the database answer when the amounts on a payment don't fit together.
const BOOKS_REFUSE = ['PT409', 'P0001'];

const isClosed = (status) => CLOSED.includes(status);
const needsAnswer = (status) => NEEDS_ANSWER.includes(status);
/** A bank's question before a dispute ("warning_…"). It can become a dispute, under the same id, with a new deadline and a new answer. */
const isInquiry = (status) => String(status || '').startsWith('warning_');
const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

// A charge can be disputed more than once. The note is the dispute that staff look at now, and `earlier` has the others the same way, by their id.
// These fields are of the charge, whichever dispute is in front. What a look finds out anew each time (`on_way`, `stuck`) isn't among them.
const OF_CHARGE = ['rev', 'owed_cents', 'owed_at', 'paid_back', 'frozen_from', 'refunded_before', 'late_win', 'part_due', 'part_told'];
const entriesOf = (note) => {
  if (!note?.id) return [];
  const { earlier, on_way: onWay, stuck, ...own } = note;
  return [Object.fromEntries(Object.entries(own).filter(([key]) => !OF_CHARGE.includes(key))), ...Object.values(earlier || {})];
};
const entryOf = (note, id) => entriesOf(note).find((one) => one.id === id) || null;
/** The note seen from one of its disputes, for what follows that one. Pure. */
const focus = (note, id) => ({ ...Object.fromEntries(OF_CHARGE.filter((key) => key in note).map((key) => [key, note[key]])), ...(entryOf(note, id) || entriesOf(note)[0]) });
/** Whether we lost one of them that isn't lost anymore. */
const wonLate = (note) => entriesOf(note).some((one) => one.lost_cents && one.status !== 'lost');
const withEntry = (note, id, more) => (note.id === id ? { ...note, ...more } : { ...note, earlier: { ...note.earlier, [id]: { ...note.earlier[id], ...more } } });

const isLate = (entry, now = Date.now()) => Boolean(entry.due_by) && Date.parse(entry.due_by) <= now;
const waitsForUs = (entry) => needsAnswer(entry.status) && !entry.sent;
/** Which dispute is in front: one the bank still waits for us with, the nearest deadline first; then one that is open; then the newest. */
function inFront(entries, now = Date.now()) {
  const place = (one) => (waitsForUs(one) && !isLate(one, now) ? 0 : isClosed(one.status) ? 2 : 1);
  const due = (one) => (place(one) === 0 ? Date.parse(one.due_by) || Number.MAX_SAFE_INTEGER : 0);
  return [...entries].sort((a, b) => place(a) - place(b) || due(a) - due(b) || Date.parse(b.opened_at) - Date.parse(a.opened_at) || (a.id < b.id ? 1 : -1))[0];
}

/** The note once Stripe says `said` of a dispute, at `at`. The same again answers the note as it was. Pure, but for the clock that says which deadline passed. */
function merged(note, said, at = new Date().toISOString()) {
  const before = entryOf(note, said.id);
  // An open state after an end is a dispute that came back, and a dispute after the bank's question has a deadline and an answer of its own.
  const back = isClosed(before?.status) && !isClosed(said.status);
  const grown = back || (isInquiry(before?.status) && !isInquiry(said.status) && said.status !== 'prevented');
  const kept = before && !grown ? before : {};
  const answers = Number(said.evidence_details?.submission_count) || 0;
  const earlierAnswers = grown ? Math.max(answers, before.submission_count || 0) : kept.earlier_answers || 0;
  const next = {
    id: said.id,
    status: said.status,
    reason: said.reason || before?.reason || null,
    amount_cents: Number(said.amount) || before?.amount_cents || 0,
    currency: said.currency || before?.currency || 'usd',
    due_by: iso(said.evidence_details?.due_by) || kept.due_by || null,
    event_at: before?.event_at || at,
    opened_at: iso(said.created) || before?.opened_at || at,
    closed_at: isClosed(said.status) ? (before?.status === said.status && before.closed_at) || at : null,
    submission_count: answers,
    earlier_answers: earlierAnswers,
    grown_at: grown ? at : before?.grown_at || null,
    // How often it came back after an end.
    round: (before?.round || 0) + (back ? 1 : 0),
    telling_at: kept.telling_at || null,
    told_at: kept.told_at || null,
    reminded_at: kept.reminded_at || null,
    sending: kept.sending || null,
    sent: kept.sent || null,
    // What the bank took when we lost it, once it isn't lost anymore.
    ...(before?.status === 'lost' && said.status !== 'lost' ? { lost_cents: before.amount_cents } : before?.lost_cents ? { lost_cents: before.lost_cents } : {}),
  };
  // Somebody answered at Stripe itself, or our own press went through and its end was never written.
  if (!next.sent && answers > earlierAnswers) next.sent = { at: next.sending?.at || at, by: next.sending?.by || null, version: next.sending?.version || null };
  if (next.sent) next.sending = null;
  const now = before && isDeepStrictEqual(next, before) ? before : { ...next, event_at: at };
  const all = [...entriesOf(note).filter((one) => one.id !== said.id), now];
  const front = inFront(all);
  const others = all.filter((one) => one !== front);
  // What is owed is worked out by the database; here it only stays.
  const whole = {
    ...Object.fromEntries(OF_CHARGE.filter((key) => note && key in note).map((key) => [key, note[key]])),
    ...front,
    ...(others.length ? { earlier: Object.fromEntries(others.map((one) => [one.id, one])) } : {}),
  };
  return isDeepStrictEqual(whole, note) ? note : whole;
}

/**
 * One step of a note: `work` answers the next one, or null to leave it. Written only for the version it was worked out from, so two
 * writers never lose each other's. Answers { note, changed, before }; `missing` before the column is there.
 */
async function change(table, id, work) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- the next try starts from what the other writer left
    const { data: row, error } = await supabaseAdmin.from(table).select('id, dispute').eq('id', id).maybeSingle();
    if (error) {
      if (MISSING_COLUMN.includes(error.code)) return { note: null, changed: false, missing: true };
      throw new Error(`Dispute note read failed: ${error.message}`);
    }
    if (!row) return { note: null, changed: false };
    const before = row.dispute || null;
    const next = work(before);
    if (!next) return { note: before, changed: false, before };
    const note = { ...next, rev: (before?.rev || 0) + 1 };
    const write = supabaseAdmin.from(table).update({ dispute: note }).eq('id', id);
    // eslint-disable-next-line no-await-in-loop
    const { data: saved, error: writeError } = await (before ? write.eq('dispute->>rev', String(before.rev)) : write.is('dispute', null)).select('id');
    if (writeError) throw new Error(`Dispute note write failed: ${writeError.message}`);
    if (saved?.length) return { note, changed: true, before };
  }
  throw new Error('Dispute note write failed: it kept changing');
}

const live = (disputeId) => getStripeClient().disputes.retrieve(disputeId);
const SETTLE = { Payment: ['settle_payment_dispute', 'p_payment_id'], AdCampaign: ['settle_campaign_dispute', 'p_campaign_id'] };

/**
 * Looks at a dispute of this row: reads how it stands at Stripe now, and the database writes what that changes, all of it or nothing. The
 * row is read first, and is written only while its note is still that one: what Stripe says is never older than what is there then, and of two
 * looks at once the second starts again. `seconds`: when Stripe's message was made. Throws when Stripe or the database doesn't answer, so that
 * the message comes again. Answers { row, note, changed, held }, or null when the row is gone.
 */
async function look(table, id, disputeId, seconds = null) {
  const [name, key] = SETTLE[table];
  for (let attempt = 0; attempt < 8; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- each try starts from what the other writer left
    const row = (await rows(supabaseAdmin.from(table).select('*').eq('id', id).limit(1)))?.[0];
    if (!row) return null;
    if (!row.dispute && row.dispute_id && row.dispute_id !== disputeId) {
      // In another dispute since before notes were kept: that one first, so that both are known.
      // eslint-disable-next-line no-await-in-loop
      await look(table, id, row.dispute_id);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const said = await live(disputeId);
    // eslint-disable-next-line no-await-in-loop
    const onWay = table === 'AdCampaign' ? await require('./campaignMoney/settlement').refundOnWay(row) : null;
    const at = iso(seconds) || new Date().toISOString();
    const { on_way: wasOnWay, stuck, ...next } = merged(row.dispute || null, said, at);
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.rpc(name, { [key]: id, p_rev: row.dispute?.rev || 0, p_note: { ...next, ...(onWay ? { on_way: onWay } : {}) } });
    if (error) {
      // eslint-disable-next-line no-await-in-loop
      if (BOOKS_REFUSE.includes(error.code)) {
        // eslint-disable-next-line no-await-in-loop -- nothing stops its payout yet
        if (!row.dispute) await freezeWithoutNote(table, id, said);
        // eslint-disable-next-line no-await-in-loop
        await standStuck(table, id, said, at);
      }
      // eslint-disable-next-line no-await-in-loop
      if (MISSING_FUNCTION.includes(error.code)) await freezeWithoutNote(table, id, said);
      throw new Error(`A dispute could not be settled: ${error.message}`);
    }
    if (data?.row) return { row: data.row, note: data.row.dispute, changed: data.changed, held: data.held === true };
    if (data?.error === 'NOT_FOUND') return null;
    if (data?.error !== 'CHANGED') throw new Error('A dispute could not be settled: no answer');
  }
  throw new Error('A dispute could not be settled: its note kept changing');
}

/**
 * The bank said something that our books refuse, as the amounts on the row don't fit together. Nothing of it is written but that, so that it stands
 * on the page for a person; the payment check tries it again.
 */
async function standStuck(table, id, said, at) {
  await change(table, id, (note) => (note?.stuck?.id === said.id && note.stuck.status === said.status ? null
    : { ...(note || merged(null, said, at)), stuck: { id: said.id, status: said.status, at } }))
    .catch((err) => logger.error('disputeDesk.stuck_unwritten', { id, error: err.message }));
}

/** The database is missing its update: an open dispute still stops the payout, or the mail. The rest is done once Stripe sends its message again. */
async function freezeWithoutNote(table, id, said) {
  if (isClosed(said.status)) return;
  const [from, fields] = table === 'Payment'
    ? ['payment_status', { payment_status: 'disputed', dispute_id: said.id, dispute_status: said.status }] : ['status', { status: 'disputed' }];
  const states = table === 'Payment' ? ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'] : require('./campaignMoney/shared').HOLDING;
  const { error } = await supabaseAdmin.from(table).update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id).in(from, states);
  if (error) logger.error('disputeDesk.freeze_failed', { id, error: error.message });
}

/** What was given back since the payee last read that all of it is there (`all`: a line that left nothing owed). */
function lastRound(note) {
  const lines = note?.paid_back || [];
  const ends = lines.flatMap((line, i) => (line.all ? [i] : []));
  return lines.slice((ends.at(-2) ?? -1) + 1);
}
// ─── Telling the admins ────────────────────────────────────────────────────

/** The notice that is due, as { id, due }: 'told' (the first), 'reminded' (the deadline is near and nothing was sent), 'owed' (won after a loss), 'late_win' (what
 * a person should look at after that: noteLateWin), 'part' (the bank took a part of what an open refund is for: notePart). Null for none. */
function nextNotice(note, now = Date.now()) {
  const all = entriesOf(note);
  const part = note?.part_due ? { id: note.id, due: 'part' } : null;
  if (all.length && all.every((one) => isClosed(one.status))) return note.owed_cents && !note.owed_at ? { id: note.id, due: 'owed' } : note.late_win?.due ? { id: note.id, due: 'late_win' } : part;
  for (const one of all.filter((each) => !isClosed(each.status))) {
    if (!one.told_at) return { id: one.id, due: 'told' };
    const left = Date.parse(one.due_by) - now;
    if (waitsForUs(one) && !one.reminded_at && left > 0 && left <= SOON_MS && now - Date.parse(one.told_at) >= REMIND_AFTER_MS) return { id: one.id, due: 'reminded' };
  }
  return part;
}
const noticeDue = (note, now) => nextNotice(note, now)?.due || null;

/** The notice that is due, sent once. Never throws: one that reached nobody is tried again by `remind`. */
async function tell(table, id) {
  try {
    const began = new Date().toISOString();
    let next = null;
    const claim = await change(table, id, (note) => {
      next = nextNotice(note);
      const telling = next && entryOf(note, next.id).telling_at;
      if (!next || (telling && Date.now() - Date.parse(telling) < TELLING_MS)) return null;
      return withEntry(note, next.id, { telling_at: began });
    });
    if (!claim.changed) return false;
    const { kind } = await rowOf(table, id);
    const told = await send({ note: focus(claim.note, next.id), kind, id, again: next.due === 'reminded', owed: next.due === 'owed', lateWin: next.due === 'late_win' && claim.note.late_win.due, part: next.due === 'part' && claim.note.part_due }).catch((err) => {
      logger.error('disputeDesk.notice_failed', { id, error: err.message });
      return false;
    });
    await change(table, id, (now) => (entryOf(now, next.id)?.telling_at === began
      ? { ...withEntry(now, next.id, { telling_at: null, ...(told && ['told', 'reminded'].includes(next.due) ? { [`${next.due}_at`]: new Date().toISOString() } : {}) }),
        ...(told && next.due === 'owed' ? { owed_at: new Date().toISOString() } : {}),
        ...(told && next.due === 'late_win' && now.late_win?.key === claim.note.late_win.key ? { late_win: { key: now.late_win.key } } : {}),
        ...(told && next.due === 'part' && now.part_due === claim.note.part_due ? { part_due: null, part_told: [...(now.part_told || []), now.part_due] } : {}) } : null));
    return told;
  } catch (err) {
    logger.error('disputeDesk.tell_failed', { id, error: err.message });
    return false;
  }
}

/**
 * A dispute that we had lost was won, and `about` needs a look: { closed: what the loss closed, or null, refunds: paymentRefundService.missingAfterWin, owed: crewDay/money.js, owedAfterWin }.
 * Kept in the note until an admin was told, once for each win, however often Stripe's message comes. Null: nothing to look at.
 */
async function noteLateWin(id, about) {
  const { changed } = await change('Payment', id, (note) => {
    const key = entriesOf(note).filter((one) => one.lost_cents && one.status !== 'lost').map((one) => `${one.id}:${one.closed_at}`).sort().join(' ');
    if (!key || !about) return note?.late_win?.due ? { ...note, late_win: { key: note.late_win.key } } : null;
    return note.late_win?.key === key ? null : { ...note, late_win: { key, due: about } };
  });
  if (changed && about) await tell('Payment', id);
}

/**
 * The bank took a part of what an open refund is for (paymentRefundService.partOpen), and nothing more of it is sent by itself: kept in the note until an
 * admin was told, once for each refund, however often Stripe's message comes.
 */
async function notePart(id, requestId) {
  const { changed } = await change('Payment', id, (note) => (!note || note.part_due === requestId || note.part_told?.includes(requestId) ? null : { ...note, part_due: requestId }));
  if (changed) await tell('Payment', id);
}

/** How a refund that we send ourselves goes on (paymentRefundService.goesOn). `task`: it belongs to calling off a task. */
const goesOutWords = (how, task) => ({
  soon: `Pantopus sends it by itself, usually within minutes${task ? ', and the task ends with it' : ''}.`,
  daily: `it didn’t go through several times, so Pantopus tries it once a day by itself.${task ? ' The task ends with it.' : ''}`,
  unknown: 'Stripe didn’t say what became of an earlier try. Pantopus looks there before it sends anything, and you hear from us if a person has to finish it.',
}[how === true ? 'soon' : how]); // `true`: kept so by a server from before it said how
/** What is owed to the home of a street day visit (crewDay/money.js, owedAfterWin). `named`: one of its refunds ended with the loss, and its own line says what to do. */
function owedWords(owed, named = false) {
  const cents = require('./businessMoney/shared').money(owed.cents);
  const first = `${cents} that a home paid for ${owed.payment ? 'its visit' : 'extra work'} is with us again.`;
  if (owed.counts) return `${first} It counts toward its visit, which isn’t paid yet. If the home pays for the whole visit before that, you find it under Payments of the street days.`;
  const why = `${first} ${owed.paid ? 'The home has paid for the whole visit without it' : 'Its visit was called off'}, so the home must get this money back.`;
  if (owed.how) return `${why} Please don’t give it back at Stripe: ${goesOutWords(owed.how)}`;
  if (named && !owed.payment) return why;
  if (owed.person) return `${why} Its refund waits for a person: open it in the money cases and do what it says there.`;
  if (owed.payment) return `${why} Nothing goes out by itself: give ${cents} back once at Stripe, on payment ${owed.payment}, never as a new payment.`;
  return `${why} Nothing goes out by itself: give it back once at Stripe, on that payment.`;
}

/** By email and by the payment alerts. True when at least one of them was taken. No names and nothing of the sale: the page has that. */
async function send({ note, kind, id, again, owed, lateWin = null, part = null }) {
  const { sendAlert, SEVERITY } = require('./alertingService');
  const { money } = require('./businessMoney/shared');
  if (owed) {
    const amount = money(note.owed_cents);
    const [mail, alert] = await Promise.all([
      require('./adminAlerts').notifyBankDispute({ id, kind, amount, reason: reasonText(note.reason), owed }),
      sendAlert({
        severity: SEVERITY.CRITICAL, title: "A dispute was won after a loss: the payee's money needs a person",
        message: `${kind}. ${kind === CAMPAIGN ? 'The business' : 'The helper or shop'} must get ${amount} back. A person has to do that. Open it under Disputes in the admin pages.`,
        metadata: { id, disputeId: note.id }, dedup_key: `bank-dispute-owed:${note.id}:${note.event_at}`, report: true,
      }),
    ]);
    return heard(mail, alert);
  }
  if (part) {
    const about = await require('./paymentRefundService').partToTell(id, part);
    // Settled in the meantime, or that dispute was won since: the notice of the late win names the refund then.
    if (!about?.part?.tookCents) return true;
    const [mail, alert] = await Promise.all([
      require('./adminAlerts').notifyRefundNotThrough(about),
      sendAlert({ severity: SEVERITY.WARNING, title: 'The bank took a part of what an open refund is for: a person has to finish it',
        message: `${kind}. A refund of ${money(about.request.amount_cents)} is open, the bank took ${money(about.part.tookCents)}, and ${about.part.missingCents ? `${money(about.part.missingCents)} is still missing` : 'the rest was given back at Stripe'}. Nothing more is sent by itself. It is on the list of open money in the admin pages.`,
        metadata: { paymentId: id, disputeId: note.id, requestId: part }, dedup_key: `dispute-part:${part}`, report: true }),
    ]);
    return heard(mail, alert);
  }
  if (lateWin) {
    const words = [
      ...(lateWin.owed ? [owedWords(lateWin.owed, lateWin.refunds.length > 0)] : []),
      ...(lateWin.closed ? [`The ${lateWin.closed} was closed or changed when the bank took the money. The money is back now. Look if it has to be opened again.`] : []),
      ...lateWin.refunds.map((one) => `A refund of ${money(one.amountCents)} ${one.task ? 'that belongs to calling off a task is still open' : one.open ? 'is still open and isn’t sent by itself' : 'ended when the bank took the money'}. The bank gave that money back to us, so the customer ${one.hasCents ? `has only ${money(one.hasCents)} of this refund now` : 'has nothing of this refund now'}. ${one.goesOut ? `Please don’t give it back at Stripe: ${goesOutWords(one.goesOut, true)}` : one.task ? 'Please don’t give it back at Stripe: the task ends only with our own refund. Whoever looks after Pantopus’s code finishes it together with the task.' : one.open ? 'Give back what is missing at Stripe, and then close the refund on the list.' : 'If they must still get it, give it back at Stripe.'}`),
    ];
    const [mail, alert] = await Promise.all([
      require('./adminAlerts').notifyLateWin({ id, kind, words }),
      sendAlert({ severity: SEVERITY.WARNING, title: 'A dispute was won after a loss: look at what ended with the loss', message: `${kind}. ${words.join(' ')}`,
        metadata: { paymentId: id, disputeId: note.id }, dedup_key: `dispute-late-win:${id}:${note.late_win.key}`, report: true }),
    ]);
    return heard(mail, alert);
  }
  const due = note.due_by ? deadlineText(note.due_by) : null;
  const [emailed, alerted] = await Promise.all([
    require('./adminAlerts').notifyBankDispute({ id, kind, amount: money(note.amount_cents), reason: reasonText(note.reason), due, again, inquiry: isInquiry(note.status), answer: needsAnswer(note.status) && !note.sent }),
    sendAlert({
      severity: again ? SEVERITY.CRITICAL : SEVERITY.WARNING,
      title: again ? 'A bank dispute has no answer yet, and its deadline is near' : 'A customer disputed a payment with their bank',
      message: `${kind}, ${money(note.amount_cents)}. ${due ? `The bank waits for an answer until ${due}.` : 'The deadline is not known yet.'} Open it under Disputes in the admin pages.`,
      metadata: { id, disputeId: note.id }, dedup_key: `bank-dispute${again ? '-reminder' : ''}:${note.id}`, report: true,
    }),
  ]);
  return heard(emailed, alerted);
}
const heard = (emailed, alerted) => Boolean(emailed) || ['accepted', 'unknown'].some((outcome) => [alerted?.slack, alerted?.pagerDuty].includes(outcome));

/**
 * Run with the payment check (every 15 minutes): the first notice where nobody got it, and the reminder before a deadline. Stripe is asked again
 * where what we know can't be the last word: a dispute from before it was kept here, one whose deadline passed without an answer, a refund on
 * its way, and what our books refused. Answers how many notices went out.
 */
async function remind() {
  const { rows: open, missing } = await openRows();
  if (missing) return 0;
  let sent = 0;
  const seen = new Set();
  for (const { table, row } of [...open, ...await needRows()]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    let note = noteOf(row);
    // No note yet, or the row was changed by a server that keeps none.
    const unknown = !note?.event_at || (row.dispute_status && isClosed(row.dispute_status) !== isClosed(note.status));
    const again = unknown || note.on_way ? [null] : entriesOf(note).filter((one) => (waitsForUs(one) && isLate(one)) || note.stuck?.id === one.id).map((one) => one.id);
    for (const disputeId of again) {
      // eslint-disable-next-line no-await-in-loop -- a handful of rows, one after the other
      note = await refresh(table, row, disputeId).catch((err) => { logger.warn('disputeDesk.deadline_unread', { id: row.id, error: err.message }); return unknown ? null : note; });
    }
    // eslint-disable-next-line no-await-in-loop
    while (noticeDue(note) && await tell(table, row.id)) {
      sent += 1;
      // eslint-disable-next-line no-await-in-loop -- two disputes of one charge each have their own
      note = noteOf((await rowOf(table, row.id)).row || {});
    }
  }
  return sent;
}

/** What Stripe says right now, kept on the row. Throws when Stripe or the database doesn't answer. */
async function refresh(table, row, id = null) {
  let disputeId = id || row.dispute?.id || row.dispute_id;
  if (!disputeId && table === 'AdCampaign') {
    // Frozen before the note was there: its ledger has the dispute's id.
    const holds = await require('./campaignMoney/shared').ledgerRows(row.id, ['dispute_hold']);
    disputeId = holds[holds.length - 1]?.stripe_ref;
  }
  if (!disputeId) throw new Error('No dispute id');
  return (await look(table, row.id, disputeId))?.note;
}

// ─── Reading ───────────────────────────────────────────────────────────────

/** The note of a row, when it is about the dispute that the row is in. */
const noteOf = (row) => (row.dispute && (!row.dispute_id || row.dispute.id === row.dispute_id) ? row.dispute : null);
/** Whether our books refused what the bank said of the dispute in front (`standStuck`). */
const isStuck = (note) => Boolean(note?.stuck) && note.stuck.id === note.id;
const statusOf = (row) => {
  const note = noteOf(row);
  return (isStuck(note) && note.stuck.status) || note?.status || row.dispute_status || 'needs_response';
};

async function rows(query) {
  const { data, error } = await query;
  if (error && MISSING_COLUMN.includes(error.code)) return null;
  if (error) throw new Error(`Disputes read failed: ${error.message}`);
  return data || [];
}

/** Every dispute that is still open, as { table, row }; also one whose payment stands as decided while the bank looks at it again. */
async function openRows() {
  const [payments, campaigns] = await Promise.all([
    rows(supabaseAdmin.from('Payment').select('*').not('dispute_id', 'is', null).or(`dispute_status.is.null,dispute_status.not.in.${CLOSED_LIST},dispute->>status.not.in.${CLOSED_LIST}`).order('updated_at', { ascending: false }).limit(300)),
    rows(supabaseAdmin.from('AdCampaign').select('*').or(`dispute->>status.not.in.${CLOSED_LIST},and(dispute.is.null,status.eq.disputed)`).limit(100)),
  ]);
  if (!campaigns || !payments) return { rows: [], missing: true };
  return { rows: [...payments.map((row) => ({ table: 'Payment', row })), ...campaigns.map((row) => ({ table: 'AdCampaign', row }))].filter(({ row }) => !isClosed(statusOf(row))) };
}

/** What needs a person, or Stripe's word, once the bank is done: money owed after a late win, a refund on its way, and what our books refused. */
const needRows = async () => (await Promise.all(TABLES.map(async (table) => (await rows(supabaseAdmin.from(table).select('*')
  .or('dispute->>owed_cents.not.is.null,dispute->>on_way.not.is.null,dispute->>stuck.not.is.null,dispute->late_win->>due.not.is.null,dispute->>part_due.not.is.null')
  .order('updated_at', { ascending: false }).limit(100)) || []).map((row) => ({ table, row }))))).flat();

async function closedRows(limit = 20) {
  const [payments, campaigns] = await Promise.all([
    rows(supabaseAdmin.from('Payment').select('*').not('dispute_id', 'is', null).or(`dispute_status.in.${CLOSED_LIST},dispute->>status.in.${CLOSED_LIST}`).order('updated_at', { ascending: false }).limit(limit)),
    rows(supabaseAdmin.from('AdCampaign').select('*').in('dispute->>status', CLOSED).order('updated_at', { ascending: false }).limit(limit)),
  ]);
  return [...(payments || []).map((row) => ({ table: 'Payment', row })), ...(campaigns || []).map((row) => ({ table: 'AdCampaign', row }))];
}

const CAMPAIGN = 'Mail campaign';
const kindOf = (table, row) => (table === 'AdCampaign' ? CAMPAIGN : require('../stripe/disputeSales').kindOf(row));
async function rowOf(table, id) {
  const row = (await rows(supabaseAdmin.from(table).select('*').eq('id', id).limit(1)))?.[0] || null;
  return { table, row, kind: row && kindOf(table, row) };
}
async function find(id) {
  for (const table of TABLES) {
    // eslint-disable-next-line no-await-in-loop -- the second only when the first hasn't it
    const found = await rowOf(table, id);
    if (found.row && (found.row.dispute_id || found.row.dispute || (table === 'AdCampaign' && found.row.status === 'disputed'))) return found;
  }
  throw fail(404, 'NOT_FOUND', 'This dispute could not be found.');
}

const REASONS = {
  fraudulent: 'The cardholder says that they did not make this payment',
  product_not_received: 'The customer says that it never came, or was not done',
  product_unacceptable: 'The customer says that it was not as described, or was damaged',
  duplicate: 'The customer says that they paid twice',
  subscription_canceled: 'The customer says that they had canceled',
  credit_not_processed: 'The customer says that they are still waiting for a refund',
  unrecognized: 'The customer does not know this charge',
  general: 'The bank gave no special reason',
  incorrect_account_details: 'The account details were wrong',
  insufficient_funds: 'There was not enough money in the account',
  bank_cannot_process: 'The bank could not process the payment',
  debit_not_authorized: 'The customer says that they did not allow this payment',
  customer_initiated: 'The customer asked their bank for the money back',
};
const reasonText = (reason) => REASONS[reason] || (reason ? String(reason).replace(/_/g, ' ') : 'The bank gave no reason');
const deadlineText = (at) => new Date(at).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

/** Where it stands: 'answer' (the bank waits for us), 'late' (the deadline passed), 'sending', 'sent' (the bank decides), 'won', 'lost' or 'closed' (an inquiry that ended, no money taken). */
function stateOf(status, note, now = Date.now()) {
  if (status === 'lost') return 'lost';
  if (note?.status === 'warning_closed' || ['warning_closed', 'prevented'].includes(status)) return 'closed';
  if (status === 'won') return 'won';
  if (note?.sent || !needsAnswer(status)) return 'sent';
  // Before 'sending': whether a press got there is asked of Stripe, and after the deadline none can follow it.
  if (note && isLate(note, now)) return 'late';
  return note?.sending ? 'sending' : 'answer';
}

/** Why nothing can be sent now, in words an admin reads; null when it can. */
function stopOf(state, note) {
  return {
    won: 'This dispute is closed. We won it, so there is nothing to send.',
    lost: 'This dispute is closed. We lost it, so nothing can be sent anymore.',
    closed: 'The bank closed this without taking any money. There is nothing to send.',
    sent: note?.sent ? 'We sent our answer. The bank takes only one, and decides now.' : 'The bank is deciding now. Nothing can be sent.',
    late: "The bank's deadline has passed. Nothing can be sent anymore.",
  }[state] || (state === 'answer' && note?.event_at && !note.due_by ? 'The bank takes no answer to this dispute.' : null);
}

const STUCK = 'Our books did not take what the bank said, because the amounts of this payment do not fit together. Nothing was changed. A person has to look at it.';
/** One row for the page. `entry`: of the disputes of its charge, another one than the one in front. */
function view({ table, row, kind }, built, { now = Date.now(), entry = null } = {}) {
  const whole = noteOf(row);
  const note = entry || whole;
  const status = entry ? entry.status : statusOf(row);
  const state = stateOf(status, note, now);
  const others = entriesOf(whole).filter((one) => one.id !== note.id);
  return {
    id: row.id,
    dispute_id: note?.id || row.dispute_id,
    kind,
    campaign: table === 'AdCampaign',
    inquiry: isInquiry(note?.status || status),
    amount_cents: note?.amount_cents ?? null,
    paid_cents: table === 'Payment' ? require('../stripe/disputeSales').chargedCents(row) : null,
    reason: note?.reason || null,
    reason_text: note ? reasonText(note.reason) : null,
    opened_at: note?.opened_at || null,
    deadline: note?.due_by || null,
    closed_at: note?.closed_at || null,
    state,
    owed_cents: whole?.owed_cents || null,
    on_way_cents: whole?.on_way?.cents || null,
    stuck: Boolean(whole?.stuck),
    others: others.map((one) => ({ dispute_id: one.id, amount_cents: one.amount_cents, state: stateOf(one.status, one, now), deadline: one.due_by || null })),
    given_back: (whole?.paid_back || []).map(({ cents, how, reference, at }) => ({ cents, how, reference, at, by: null })),
    sent_at: note?.sent?.at || (table === 'Payment' ? row.dispute_evidence_submitted_at : null) || null,
    stop: isStuck(whole) && !entry ? STUCK : stopOf(state, note),
    missing: built ? built.missing : null,
  };
}

const evidenceOf = ({ table, row }, include = []) => {
  const service = require('../stripe/disputeService');
  return table === 'AdCampaign' ? service.campaignEvidence(row, include) : service.paymentEvidence(row, include);
};
/** Those that need a person first; then open ones, the nearest deadline first; then those that wait for the bank, then what was decided lately. */
async function list() {
  const [open, needs, closed] = await Promise.all([openRows(), needRows(), closedRows()]);
  // Never an empty list instead: it would read as if no dispute were open.
  if (open.missing) throw fail(503, 'NOT_READY', "We can't show the disputes yet: the database is missing an update. Until then, look at Stripe.");
  const seen = new Set();
  const all = [...open.rows, ...needs, ...closed].filter(({ row }) => !seen.has(row.id) && seen.add(row.id)).map((one) => ({ ...one, kind: kindOf(one.table, one.row) }));
  const views = await runLimited(all, 4, async (one) => {
    const plain = view(one);
    if (!['answer', 'sending'].includes(plain.state)) return plain;
    // One sale that can't be read must not hide the others.
    return view(one, await evidenceOf(one).catch((err) => { logger.warn('disputeDesk.evidence_unread', { id: one.row.id, error: err.message }); return null; }));
  });
  const group = { answer: 0, sending: 0, late: 1, sent: 2, won: 3, lost: 3, closed: 3 };
  // A deadline nobody knows comes after those we know; what was decided last comes first.
  const order = (row) => (group[row.state] === 3 ? -(Date.parse(row.closed_at) || 0) : Date.parse(row.deadline) || Number.MAX_SAFE_INTEGER);
  const place = (row) => (row.owed_cents || row.stuck ? -1 : group[row.state]);
  return views.sort((a, b) => place(a) - place(b) || order(a) - order(b));
}

/** What was read, in one word: another sale, another wording, another pick or another stage of the dispute makes another one. */
const versionOf = (row, built) => crypto.createHash('sha256')
  .update(JSON.stringify([noteOf(row)?.id || row.dispute_id, isInquiry(statusOf(row)), noteOf(row)?.grown_at || null, built.picked, built.evidence])).digest('hex').slice(0, 32);
const previewOf = (row, built) => ({ version: versionOf(row, built), evidence: built.evidence, picked: built.picked, extra: built.extra });

/**
 * One dispute, with what would be sent to the bank while something can be sent. `include`: which of the texts that stay out otherwise (`extra`) the
 * admin picked. Without it, none, or those of a press whose end isn't known: the same press can go again.
 */
async function one(id, include = null) {
  let found = await find(id);
  if (!isClosed(statusOf(found.row)) && (!noteOf(found.row)?.event_at || !noteOf(found.row).due_by)) {
    // From before the deadline was kept here. Without Stripe's answer the page still shows the rest.
    await refresh(found.table, found.row).catch((err) => logger.warn('disputeDesk.deadline_unread', { id, error: err.message }));
    found = await find(id);
  }
  const note = noteOf(found.row);
  const state = stateOf(statusOf(found.row), note);
  if (isStuck(note) || !['answer', 'sending'].includes(state)) return { dispute: await withNames(view(found), note), preview: null, credits: await creditsFor(found) };
  const built = await evidenceOf(found, include || note?.sending?.include || []);
  return { dispute: await withNames(view(found, built), note), preview: previewOf(found.row, built) };
}

/** The same, with who wrote each line down. */
async function withNames(shown, note) {
  const ids = [...new Set((note?.paid_back || []).map((one) => one.by))];
  const people = ids.length ? await rows(supabaseAdmin.from('User').select('id, name').in('id', ids)) : [];
  return { ...shown, given_back: shown.given_back.map((line, i) => ({ ...line, by: people.find((one) => one.id === note.paid_back[i].by)?.name || 'An admin' })) };
}

// ─── Won after a loss ──────────────────────────────────────────────────────

const payeeOf = ({ table, row }) => (table === 'AdCampaign' ? row.business_user_id : row.payee_id);
/** What was put into the payee's wallet by hand since the win: one of these may be the money. Nothing that a sale paid, and no corrected fee (businessMoney/feeCorrection.js). */
const BY_HAND = ['adjustment', 'transfer_in', 'deposit', 'refund'];
const creditsQuery = (found) => supabaseAdmin.from('WalletTransaction').select('id, amount, type, description, created_at').eq('user_id', payeeOf(found))
  .eq('direction', 'credit').eq('status', 'completed').in('type', BY_HAND).is('metadata->fee_correction', null).gte('created_at', returnedAt(noteOf(found.row)));
/** When the first of what we had lost came back. */
const returnedAt = (note) => entriesOf(note).filter((one) => one.lost_cents && one.status !== 'lost' && one.closed_at).map((one) => one.closed_at).sort()[0] || note.closed_at;

/** Those that no dispute has yet, for the page; null when nothing is owed. */
async function creditsFor(found) {
  const note = noteOf(found.row);
  if (!note?.owed_cents || !payeeOf(found)) return null;
  const lines = await rows(creditsQuery(found).order('created_at', { ascending: false }).limit(20)) || [];
  const free = await Promise.all(lines.map((line) => isCounted(line.id).then((counted) => !counted)));
  return lines.filter((_, i) => free[i]).map((line) => ({ id: line.id, cents: Number(line.amount), about: line.description || null, at: line.created_at }));
}

/** Whether a line of a wallet was written down for a dispute already; `but`: of another row than this one. */
async function isCounted(lineId, but = null) {
  const found = await Promise.all(TABLES.map((table) => rows(supabaseAdmin.from(table).select('id').filter('dispute->paid_back', 'cs', JSON.stringify([{ how: 'wallet', reference: lineId }])).limit(2))));
  return found.flat().some((one) => one && one.id !== but);
}

const counted = () => fail(409, 'COUNTED', 'This line was written down for another dispute already.');
/**
 * An admin writes down how the payee got their money back: a line that is in their wallet already (`how` 'wallet', its id), or another way
 * ('outside', with its number or a few words, and how much). `left`: what the page showed as owed. The same line again counts once, and never
 * more than is owed. Moves no money. Answers { already, left, cents }.
 */
async function givenBack({ id, how, reference, cents, left, adminId }) {
  const found = await find(id);
  const same = (one) => one.how === how && one.reference.toLowerCase() === reference.toLowerCase();
  const had = noteOf(found.row)?.paid_back?.find(same);
  let amount = cents;
  if (how === 'wallet' && !had) {
    const line = noteOf(found.row)?.closed_at && payeeOf(found) ? (await rows(creditsQuery(found).eq('id', reference)))?.[0] : null;
    if (!line) throw fail(409, 'NOT_IN_WALLET', "This line isn't in their wallet. Look at it again.");
    if (await isCounted(line.id, id)) throw counted();
    amount = Number(line.amount);
  }
  const { money } = require('./businessMoney/shared');
  const out = await change(found.table, id, (note) => {
    const before = note?.paid_back?.find(same);
    if (before && (how === 'wallet' || before.cents === amount)) return null;
    if (before) throw fail(409, 'NOTED', `This was written down already, with ${money(before.cents)}. Use another number for another payment.`);
    if (!note?.owed_cents) throw fail(409, 'NOTHING_OWED', 'Nothing is owed here anymore.');
    if (note.owed_cents !== left) throw fail(409, 'OWED_CHANGED', `What is owed has changed: it is ${money(note.owed_cents)} now. Look at it again.`);
    if (amount > note.owed_cents) throw fail(409, 'TOO_MUCH', `That is more than is owed. ${money(note.owed_cents)} is owed.`);
    const { owed_cents: owed, owed_at: toldAt, ...rest } = note;
    const line = { how, reference, cents: amount, by: adminId, at: new Date().toISOString(), ...(owed > amount ? {} : { all: true }) };
    return { ...rest, ...(owed > amount ? { owed_cents: owed - amount, owed_at: toldAt } : {}), paid_back: [...(note.paid_back || []), line] };
  });
  // Written down for another dispute at the same moment: it can't be both.
  if (how === 'wallet' && out.changed && await isCounted(reference, id)) {
    await change(found.table, id, (note) => (note?.paid_back?.some(same)
      ? { ...note, owed_cents: (note.owed_cents || 0) + amount, owed_at: note.owed_at || new Date().toISOString(), paid_back: note.paid_back.filter((one) => !same(one)) } : null));
    throw counted();
  }
  if (!out.note) throw fail(503, 'UNAVAILABLE', "That wasn't saved. Please try again.");
  const rest = out.note.owed_cents || 0;
  // The payee reads it once all of it is there. The same press again makes up for a notice that failed.
  if (!rest && found.table === 'Payment') {
    await require('./notificationService').notifyDisputePaidBack({ paymentId: id, cents: lastRound(out.note).reduce((sum, one) => sum + one.cents, 0), inWallet: lastRound(out.note).every((one) => one.how === 'wallet'), key: `${out.note.id}:${out.note.paid_back.length}` });
  }
  return { already: !out.changed, left: rest, cents: out.note.paid_back.find(same)?.cents };
}

// ─── The press ─────────────────────────────────────────────────────────────

/** Whether Stripe refused for good: it got the request and did nothing. Anything else may have gone through. */
const isRefusal = (err) => err?.type === 'StripeInvalidRequestError' || (err?.statusCode >= 400 && err.statusCode < 500 && ![408, 409, 429].includes(err.statusCode));

/**
 * An admin sends the answer they read: `version` is the one of that preview, and `include` what they picked for it. Stripe is asked first how the
 * dispute stands, so that nothing goes out after its deadline or a decision we haven't heard of. Answers { sent, already, dispute }.
 */
async function submit({ id, version, include = [], adminId }) {
  // The same press again: it is already there. The next dispute of the same charge can be in front by now.
  const done = (found) => {
    const entry = entriesOf(noteOf(found.row)).find((one) => one.sent?.version === version);
    return entry ? { sent: false, already: true, dispute: view(found, null, { entry }) } : null;
  };
  const first = await find(id);
  const before = noteOf(first.row);
  if (done(first)) return done(first);
  if (isClosed(statusOf(first.row))) throw fail(409, 'DISPUTE_CLOSED', stopOf(stateOf(statusOf(first.row), before), before));
  try {
    await refresh(first.table, first.row);
  } catch (err) {
    logger.warn('disputeDesk.unread_before_sending', { id, error: err.message });
    throw fail(503, 'STRIPE_UNREAD', "We couldn't ask Stripe how this dispute stands. Nothing was sent. Please try again.");
  }
  const found = await find(id);
  const note = noteOf(found.row);
  if (!note) throw fail(503, 'UNAVAILABLE', "We couldn't read this dispute. Nothing was sent. Please try again.");
  if (done(found)) return done(found);
  const state = stateOf(statusOf(found.row), note);
  const stop = stopOf(state, note);
  if (stop) throw fail(409, { late: 'DEADLINE_PASSED', sent: 'ALREADY_SENT' }[state] || (state === 'answer' ? 'NO_ANSWER_TAKEN' : 'DISPUTE_CLOSED'), stop);

  const built = await evidenceOf(found, include);
  if (versionOf(found.row, built) !== version) throw fail(409, 'CHANGED', 'Something changed since you read it. Nothing was sent. Read it again, then send it.');
  const { evidence, picked } = built;

  // One press at a time. The same one may go again: Stripe knows it by its key and sends nothing twice.
  const began = new Date().toISOString();
  const claim = await change(found.table, id, (whole) => {
    const now = entryOf(whole, note.id);
    if (!now || now.sent || !needsAnswer(now.status)) return null;
    const busy = now.sending && Date.now() - Date.parse(now.sending.at) < SENDING_MS;
    if (busy && !(now.sending.unsure && now.sending.version === version)) return null;
    return withEntry(whole, note.id, { sending: { at: began, by: adminId, version, include: picked } });
  });
  if (!claim.changed) {
    const again = await find(id);
    if (done(again)) return done(again);
    throw fail(409, 'SENDING', 'It is being sent right now. Look again in a few minutes.');
  }

  const end = (more) => change(found.table, id, (whole) => {
    const sending = entryOf(whole, note.id)?.sending;
    return sending?.at === began && sending.by === adminId ? withEntry(whole, note.id, { sending: more && { ...sending, ...more } }) : null;
  });
  let answer;
  try {
    answer = await getStripeClient().disputes.update(note.id, { evidence, submit: true }, { idempotencyKey: `dispute-evidence:${note.id}:${version}` });
  } catch (err) {
    logger.error('disputeDesk.send_failed', { id, disputeId: note.id, type: err.type, code: err.code, param: err.param });
    if (isRefusal(err)) {
      await end(null);
      throw fail(409, 'STRIPE_REFUSED', 'Stripe did not take this answer. Nothing was sent. Open the dispute at Stripe to see why.');
    }
    await end({ unsure: true });
    throw fail(503, 'UNSURE', "We don't know if it arrived. Press the button again: nothing is sent twice.");
  }

  // From here on it is sent. If this can't be written, the next look at Stripe writes it.
  const at = new Date().toISOString();
  await change(found.table, id, (whole) => {
    const now = entryOf(whole, note.id);
    return now && !now.sent ? withEntry(whole, note.id, {
      sending: null, sent: { at, by: adminId, version, include: picked }, submission_count: Number(answer.evidence_details?.submission_count) || (now.submission_count || 0) + 1,
      // A webhook that came in between knows better.
      ...(needsAnswer(now.status) && answer.status && !isClosed(answer.status) ? { status: answer.status } : {}),
    }) : null;
  });
  if (found.table === 'Payment') {
    const { error } = await supabaseAdmin.from('Payment').update({ dispute_evidence_submitted_at: at }).eq('id', id).eq('dispute_id', note.id);
    if (error) logger.error('disputeDesk.sent_mark_failed', { id, error: error.message });
  }
  const after = await find(id);
  const shown = view(after, null, { entry: entryOf(noteOf(after.row), note.id) });
  // Another dispute of the same charge that waits for its own answer comes to the front.
  if (entriesOf(noteOf(after.row)).length > 1) await refresh(after.table, after.row, note.id).catch((err) => logger.warn('disputeDesk.deadline_unread', { id, error: err.message }));
  return { sent: true, already: false, dispute: shown, disputeId: note.id };
}

module.exports = { owedWords, merged, look, entriesOf, focus, wonLate, noteLateWin, notePart, givenBack, tell, remind, list, one, submit, noticeDue, isClosed, needsAnswer, isInquiry };
