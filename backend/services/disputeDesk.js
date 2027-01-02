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
 *           of what was read, and the same press again sends nothing twice. A bank takes one answer for a dispute.
 *   owed    Won after it was lost: what the payee (or the business of a campaign) must get back stands in the note until an admin writes
 *           down how they got it (`givenBack`). That moves no money.
 *
 * What follows a dispute (notices, bills, a paused dispatch) stays with the webhooks (stripe/stripeWebhooks.js, campaignMoney/settlement.js).
 */

const crypto = require('crypto');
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

const isClosed = (status) => CLOSED.includes(status);
const needsAnswer = (status) => NEEDS_ANSWER.includes(status);
/** A bank's question before a dispute ("warning_…"). It can become a dispute, under the same id, with a new deadline and a new answer. */
const isInquiry = (status) => String(status || '').startsWith('warning_');
const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

/**
 * The note once Stripe says `said` of a dispute, at `at`. The same again answers the note as it was. A charge can be disputed more than
 * once: the newest one is the note, and those before it stay in `earlier` with how they stand. Pure.
 */
function merged(note, said, at = new Date().toISOString()) {
  const opened = iso(said.created) || at;
  const amount = Number(said.amount) || 0;
  const older = (a, b) => Date.parse(a.opened_at) - Date.parse(b.opened_at) || (a.id < b.id ? -1 : 1);
  if (note && note.id !== said.id && older({ id: said.id, opened_at: opened }, note) < 0) {
    const was = note.earlier?.[said.id];
    if (was?.status === said.status && was.amount_cents === amount) return note;
    return { ...note, earlier: { ...note.earlier, [said.id]: { status: said.status, amount_cents: amount, opened_at: opened } } };
  }
  const before = note?.id === said.id ? note : null;
  // An open state after an end is a dispute that came back, and a dispute after the bank's question has a deadline and an answer of its own.
  const back = isClosed(before?.status) && !isClosed(said.status);
  const grown = back || (isInquiry(before?.status) && !isInquiry(said.status) && said.status !== 'prevented');
  const kept = before && !grown ? before : {};
  const answers = Number(said.evidence_details?.submission_count) || 0;
  const earlierAnswers = grown ? Math.max(answers, before.submission_count || 0) : kept.earlier_answers || 0;
  const next = {
    ...(note?.rev ? { rev: note.rev } : {}),
    id: said.id,
    status: said.status,
    reason: said.reason || before?.reason || null,
    amount_cents: amount || before?.amount_cents || 0,
    currency: said.currency || before?.currency || 'usd',
    due_by: iso(said.evidence_details?.due_by) || kept.due_by || null,
    event_at: before?.event_at || at,
    opened_at: opened,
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
    // The database works out what is owed; here it only stays. Of the charge, whichever dispute it is in: what was given back, and how it
    // stood before its first one.
    ...Object.fromEntries(['owed_cents', 'owed_at'].filter((key) => key in kept).map((key) => [key, kept[key]])),
    ...Object.fromEntries(['paid_back', 'frozen_from', 'refunded_before', 'earlier'].filter((key) => note && key in note).map((key) => [key, note[key]])),
    ...(note && !before ? { earlier: { ...note.earlier, [note.id]: { status: note.status, amount_cents: note.amount_cents, opened_at: note.opened_at } } } : {}),
  };
  // Somebody answered at Stripe itself, or our own press went through and its end was never written.
  if (!next.sent && answers > earlierAnswers) next.sent = { at: next.sending?.at || at, by: next.sending?.by || null, version: next.sending?.version || null };
  if (next.sent) next.sending = null;
  const keys = new Set([...Object.keys(next), ...Object.keys(before || {})]);
  if (before && [...keys].every((key) => JSON.stringify(next[key]) === JSON.stringify(before[key]))) return note;
  return { ...next, event_at: at };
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
    const { data, error } = await supabaseAdmin.rpc(name, { [key]: id, p_rev: row.dispute?.rev || 0, p_note: merged(row.dispute || null, said, iso(seconds) || undefined) });
    if (error) {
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

/** The database is missing its update: an open dispute still stops the payout, or the mail. The rest is done once Stripe sends its message again. */
async function freezeWithoutNote(table, id, said) {
  if (isClosed(said.status)) return;
  const [from, fields] = table === 'Payment'
    ? ['payment_status', { payment_status: 'disputed', dispute_id: said.id, dispute_status: said.status }] : ['status', { status: 'disputed' }];
  const states = table === 'Payment' ? ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'] : require('./campaignMoney/shared').HOLDING;
  const { error } = await supabaseAdmin.from(table).update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id).in(from, states);
  if (error) logger.error('disputeDesk.freeze_failed', { id, error: error.message });
}

const givenIn = (note) => (note?.paid_back || []).reduce((sum, one) => sum + one.cents, 0);
// ─── Telling the admins ────────────────────────────────────────────────────

/** Which notice is due for this note: 'told' (the first), 'reminded' (the deadline is near and nothing was sent), 'owed' (won after a loss), or null. Pure. */
function noticeDue(note, now = Date.now()) {
  if (!note) return null;
  if (isClosed(note.status)) return note.owed_cents && !note.owed_at ? 'owed' : null;
  if (!note.told_at) return 'told';
  const left = Date.parse(note.due_by) - now;
  return needsAnswer(note.status) && !note.sent && !note.reminded_at && left > 0 && left <= SOON_MS && now - Date.parse(note.told_at) >= REMIND_AFTER_MS ? 'reminded' : null;
}

/** The notice that is due, sent once. Never throws: one that reached nobody is tried again by `remind`. */
async function tell(table, id) {
  try {
    const began = new Date().toISOString();
    let due = null;
    const claim = await change(table, id, (note) => {
      due = noticeDue(note);
      if (!due || (note.telling_at && Date.now() - Date.parse(note.telling_at) < TELLING_MS)) return null;
      return { ...note, telling_at: began };
    });
    if (!claim.changed) return false;
    const { note } = claim;
    const { kind } = await rowOf(table, id);
    const told = await send({ note, kind, id, again: due === 'reminded', owed: due === 'owed' }).catch((err) => {
      logger.error('disputeDesk.notice_failed', { id, error: err.message });
      return false;
    });
    await change(table, id, (now) => (now?.telling_at === began ? { ...now, telling_at: null, ...(told ? { [`${due}_at`]: new Date().toISOString() } : {}) } : null));
    return told;
  } catch (err) {
    logger.error('disputeDesk.tell_failed', { id, error: err.message });
    return false;
  }
}

/** By email and by the payment alerts. True when at least one of them was taken. No names and nothing of the sale: the page has that. */
async function send({ note, kind, id, again, owed }) {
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
 * Run with the payment check (every 15 minutes): the first notice where nobody got it, the reminder before a deadline, and the
 * deadline of a dispute from before it was kept here, asked of Stripe. Answers how many notices went out.
 */
async function remind() {
  const { rows: open, missing } = await openRows();
  if (missing) return 0;
  let sent = 0;
  for (const { table, row } of [...open, ...await owedRows()]) {
    let note = noteOf(row);
    // No note yet, or the row was changed by a server that keeps none.
    if (!note?.event_at || (row.dispute_status && isClosed(row.dispute_status) !== isClosed(note.status))) {
      // eslint-disable-next-line no-await-in-loop -- a handful of rows, one after the other
      note = await refresh(table, row).catch((err) => { logger.warn('disputeDesk.deadline_unread', { id: row.id, error: err.message }); return null; });
    }
    // eslint-disable-next-line no-await-in-loop
    if (noticeDue(note) && await tell(table, row.id)) sent += 1;
  }
  return sent;
}

/** What Stripe says right now, kept on the row. Throws when Stripe or the database doesn't answer. */
async function refresh(table, row) {
  let disputeId = row.dispute_id || row.dispute?.id;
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
const statusOf = (row) => noteOf(row)?.status || row.dispute_status || 'needs_response';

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

/** Won after a loss: a person has to give the payee their share back, or the business its budget. */
const owedRows = async () => (await Promise.all(TABLES.map(async (table) => (await rows(supabaseAdmin.from(table).select('*').not('dispute->>owed_cents', 'is', null)
  .eq('dispute->>status', 'won').order('updated_at', { ascending: false }).limit(100)) || []).map((row) => ({ table, row }))))).flat();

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
  if (note?.sending) return 'sending';
  return note?.due_by && Date.parse(note.due_by) <= now ? 'late' : 'answer';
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

function view({ table, row, kind }, built, now = Date.now()) {
  const note = noteOf(row);
  const status = statusOf(row);
  const state = stateOf(status, note, now);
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
    owed_cents: (state === 'won' && note?.owed_cents) || null,
    given_back: (note?.paid_back || []).map(({ cents, how, reference, at }) => ({ cents, how, reference, at, by: null })),
    sent_at: note?.sent?.at || (table === 'Payment' ? row.dispute_evidence_submitted_at : null) || null,
    stop: stopOf(state, note),
    missing: built ? built.missing : null,
  };
}

const evidenceOf = ({ table, row }) => {
  const service = require('../stripe/disputeService');
  return table === 'AdCampaign' ? service.campaignEvidence(row) : service.paymentEvidence(row);
};
/** Those where a person owes a payee money first; then open ones, the nearest deadline first; then those that wait for the bank, then what was decided lately. */
async function list() {
  const [open, owed, closed] = await Promise.all([openRows(), owedRows(), closedRows()]);
  // Never an empty list instead: it would read as if no dispute were open.
  if (open.missing) throw fail(503, 'NOT_READY', "We can't show the disputes yet: the database is missing an update. Until then, look at Stripe.");
  const seen = new Set();
  const all = [...open.rows, ...owed, ...closed].filter(({ row }) => !seen.has(row.id) && seen.add(row.id)).map((one) => ({ ...one, kind: kindOf(one.table, one.row) }));
  const views = await runLimited(all, 4, async (one) => {
    const plain = view(one);
    if (!['answer', 'sending'].includes(plain.state)) return plain;
    // One sale that can't be read must not hide the others.
    return view(one, await evidenceOf(one).catch((err) => { logger.warn('disputeDesk.evidence_unread', { id: one.row.id, error: err.message }); return null; }));
  });
  const group = { answer: 0, sending: 0, late: 1, sent: 2, won: 3, lost: 3, closed: 3 };
  // A deadline nobody knows comes after those we know; what was decided last comes first.
  const order = (row) => (group[row.state] === 3 ? -(Date.parse(row.closed_at) || 0) : Date.parse(row.deadline) || Number.MAX_SAFE_INTEGER);
  const place = (row) => (row.owed_cents ? -1 : group[row.state]);
  return views.sort((a, b) => place(a) - place(b) || order(a) - order(b));
}

/** What was read, in one word: another sale, another wording or another stage of the dispute makes another one. */
const versionOf = (row, evidence) => crypto.createHash('sha256')
  .update(JSON.stringify([noteOf(row)?.id || row.dispute_id, isInquiry(statusOf(row)), noteOf(row)?.grown_at || null, evidence])).digest('hex').slice(0, 32);

/** One dispute, with what would be sent to the bank while something can be sent. */
async function one(id) {
  let found = await find(id);
  if (!isClosed(statusOf(found.row)) && (!noteOf(found.row)?.event_at || !noteOf(found.row).due_by)) {
    // From before the deadline was kept here. Without Stripe's answer the page still shows the rest.
    await refresh(found.table, found.row).catch((err) => logger.warn('disputeDesk.deadline_unread', { id, error: err.message }));
    found = await find(id);
  }
  const state = stateOf(statusOf(found.row), noteOf(found.row));
  if (!['answer', 'sending'].includes(state)) return { dispute: await withNames(view(found), noteOf(found.row)), preview: null, credits: await creditsFor(found) };
  const built = await evidenceOf(found);
  return { dispute: view(found, built), preview: { version: versionOf(found.row, built.evidence), evidence: built.evidence } };
}

/** The same, with who wrote each line down. */
async function withNames(shown, note) {
  const ids = [...new Set((note?.paid_back || []).map((one) => one.by))];
  const people = ids.length ? await rows(supabaseAdmin.from('User').select('id, name').in('id', ids)) : [];
  return { ...shown, given_back: shown.given_back.map((line, i) => ({ ...line, by: people.find((one) => one.id === note.paid_back[i].by)?.name || 'An admin' })) };
}

// ─── Won after a loss ──────────────────────────────────────────────────────

const payeeOf = ({ table, row }) => (table === 'AdCampaign' ? row.business_user_id : row.payee_id);
/** What was put into the payee's wallet by hand since the win: one of these may be the money. Nothing that a sale paid. */
const BY_HAND = ['adjustment', 'transfer_in', 'deposit', 'refund'];
const creditsQuery = (found) => supabaseAdmin.from('WalletTransaction').select('id, amount, type, description, created_at').eq('user_id', payeeOf(found))
  .eq('direction', 'credit').eq('status', 'completed').in('type', BY_HAND).gte('created_at', noteOf(found.row).closed_at);

/** Those that no dispute has yet, for the page; null when nothing is owed. */
async function creditsFor(found) {
  const note = noteOf(found.row);
  if (!note?.owed_cents || note.status !== 'won' || !payeeOf(found)) return null;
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
 * more than is owed. Moves no money. Answers { already, left }.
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
    if (note?.status !== 'won' || !note.owed_cents) throw fail(409, 'NOTHING_OWED', 'Nothing is owed here anymore.');
    if (note.owed_cents !== left) throw fail(409, 'OWED_CHANGED', `What is owed has changed: it is ${money(note.owed_cents)} now. Look at it again.`);
    if (amount > note.owed_cents) throw fail(409, 'TOO_MUCH', `That is more than is owed. ${money(note.owed_cents)} is owed.`);
    const { owed_cents: owed, owed_at: toldAt, ...rest } = note;
    const line = { how, reference, cents: amount, by: adminId, at: new Date().toISOString() };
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
    await require('./notificationService').notifyDisputePaidBack({ paymentId: id, cents: givenIn(out.note), inWallet: out.note.paid_back.every((one) => one.how === 'wallet'), key: `${out.note.id}:${out.note.paid_back.length}` });
  }
  return { already: !out.changed, left: rest };
}

// ─── The press ─────────────────────────────────────────────────────────────

/** Whether Stripe refused for good: it got the request and did nothing. Anything else may have gone through. */
const isRefusal = (err) => err?.type === 'StripeInvalidRequestError' || (err?.statusCode >= 400 && err.statusCode < 500 && ![408, 409, 429].includes(err.statusCode));

/**
 * An admin sends the answer they read. `version` is the one of that preview. Stripe is asked first how the dispute stands, so that
 * nothing goes out after its deadline or a decision we haven't heard of. Answers { sent, already, dispute }.
 */
async function submit({ id, version, adminId }) {
  const first = await find(id);
  const before = noteOf(first.row);
  // The same press again: it is already there.
  if (before?.sent && before.sent.version === version) return { sent: false, already: true, dispute: view(first) };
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
  if (note.sent && note.sent.version === version) return { sent: false, already: true, dispute: view(found) };
  const state = stateOf(statusOf(found.row), note);
  const stop = stopOf(state, note);
  if (stop) throw fail(409, { late: 'DEADLINE_PASSED', sent: 'ALREADY_SENT' }[state] || (state === 'answer' ? 'NO_ANSWER_TAKEN' : 'DISPUTE_CLOSED'), stop);

  const { evidence } = await evidenceOf(found);
  if (versionOf(found.row, evidence) !== version) throw fail(409, 'CHANGED', 'Something changed since you read it. Nothing was sent. Read it again, then send it.');

  // One press at a time. The same one may go again: Stripe knows it by its key and sends nothing twice.
  const began = new Date().toISOString();
  const claim = await change(found.table, id, (now) => {
    if (!now || now.id !== note.id || now.sent || !needsAnswer(now.status)) return null;
    const busy = now.sending && Date.now() - Date.parse(now.sending.at) < SENDING_MS;
    if (busy && !(now.sending.unsure && now.sending.version === version)) return null;
    return { ...now, sending: { at: began, by: adminId, version } };
  });
  if (!claim.changed) {
    if (claim.note?.sent?.version === version) return { sent: false, already: true, dispute: view(await find(id)) };
    throw fail(409, 'SENDING', 'It is being sent right now. Look again in a few minutes.');
  }

  const mine = (now) => now?.sending?.at === began && now.sending.by === adminId;
  let answer;
  try {
    answer = await getStripeClient().disputes.update(note.id, { evidence, submit: true }, { idempotencyKey: `dispute-evidence:${note.id}:${version}` });
  } catch (err) {
    logger.error('disputeDesk.send_failed', { id, disputeId: note.id, type: err.type, code: err.code, error: err.message });
    if (isRefusal(err)) {
      await change(found.table, id, (now) => (mine(now) ? { ...now, sending: null } : null));
      throw fail(409, 'STRIPE_REFUSED', 'Stripe did not take this answer. Nothing was sent. Open the dispute at Stripe to see why.');
    }
    await change(found.table, id, (now) => (mine(now) ? { ...now, sending: { ...now.sending, unsure: true } } : null));
    throw fail(503, 'UNSURE', "We don't know if it arrived. Press the button again: nothing is sent twice.");
  }

  // From here on it is sent. If this can't be written, the next look at Stripe writes it.
  const at = new Date().toISOString();
  await change(found.table, id, (now) => (now?.id === note.id && !now.sent ? {
    ...now, sending: null, sent: { at, by: adminId, version }, submission_count: Number(answer.evidence_details?.submission_count) || (now.submission_count || 0) + 1,
    // A webhook that came in between knows better.
    ...(needsAnswer(now.status) && answer.status && !isClosed(answer.status) ? { status: answer.status } : {}),
  } : null));
  if (found.table === 'Payment') {
    const { error } = await supabaseAdmin.from('Payment').update({ dispute_evidence_submitted_at: at }).eq('id', id).eq('dispute_id', note.id);
    if (error) logger.error('disputeDesk.sent_mark_failed', { id, error: error.message });
  }
  return { sent: true, already: false, dispute: view(await find(id)), disputeId: note.id };
}

module.exports = { merged, look, givenBack, tell, remind, list, one, submit, noticeDue, isClosed, needsAnswer, isInquiry };
