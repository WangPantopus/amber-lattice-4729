'use strict';

/**
 * The dispute desk: what staff do when a cardholder disputes a payment with their bank.
 *
 *   note    What the bank last said is kept in one field of the disputed row, "Payment".dispute or "AdCampaign".dispute (a mail
 *           campaign's charge has no Payment row): its deadline, reason, amount and state, and what staff did. This file is the
 *           only writer, and each write is for the version it read (`rev`). An event that is late, sent twice or out of order
 *           never takes it back (`merged`).
 *   tell    The admins hear of a dispute once, and once more when its deadline is less than 48 hours away and nothing was sent.
 *           A notice that nobody got goes out with the next run of the payment check (routes/paymentOps.js).
 *   send    Pantopus sends nothing to the bank by itself. An admin reads what will be sent and presses; the press carries the version
 *           of what was read, and the same press again sends nothing twice. A bank takes one answer for a dispute.
 *
 * It moves no money. What a dispute does to a payment stays with the webhooks (stripe/stripeWebhooks.js, campaignMoney/settlement.js).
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

const isClosed = (status) => CLOSED.includes(status);
const needsAnswer = (status) => NEEDS_ANSWER.includes(status);
const rank = (status) => (isClosed(status) ? 2 : needsAnswer(status) ? 0 : 1);
/** A bank's question before a dispute ("warning_…"). It can become a dispute, under the same id, with a new deadline and a new answer. */
const isInquiry = (status) => String(status || '').startsWith('warning_');
const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

/**
 * The note after what Stripe says at `seconds` (when its event was made), or null when that is nothing new: an older event,
 * the same one again, or an earlier dispute of the same charge. An open state after an end is a dispute that came back, and starts
 * again; `reopened` says so where the note can't (`record`). Pure.
 */
function merged(note, dispute, seconds, reopened = false) {
  const event = iso(seconds || dispute.created) || new Date().toISOString();
  const opened = iso(dispute.created) || event;
  let before = note;
  if (before && before.id !== dispute.id) {
    if (Date.parse(opened) <= Date.parse(before.opened_at)) return null;
    before = null;
  }
  const since = before ? Date.parse(event) - Date.parse(before.event_at) : 0;
  if (since < 0) return null;
  const grown = (Boolean(before) && isInquiry(before.status) && !isInquiry(dispute.status) && dispute.status !== 'prevented')
    || (!isClosed(dispute.status) && (reopened || (isClosed(before?.status) && since > 0)));
  // Two events of one second: the one that is further along is the later one.
  if (before && since === 0 && rank(dispute.status) < rank(before.status) && !grown) return null;
  const kept = before && !grown ? before : {};
  const answers = Number(dispute.evidence_details?.submission_count) || 0;
  const earlier = grown ? Math.max(answers, before?.submission_count || 0) : kept.earlier_answers || 0;
  const next = {
    ...(before ? { rev: before.rev } : {}),
    id: dispute.id,
    status: dispute.status,
    reason: dispute.reason || before?.reason || null,
    amount_cents: Number(dispute.amount) || before?.amount_cents || 0,
    currency: dispute.currency || before?.currency || 'usd',
    due_by: iso(dispute.evidence_details?.due_by) || kept.due_by || null,
    event_at: event,
    opened_at: opened,
    closed_at: isClosed(dispute.status) ? before?.closed_at || event : null,
    submission_count: answers,
    earlier_answers: earlier,
    grown_at: grown ? event : before?.grown_at || null,
    telling_at: kept.telling_at || null,
    told_at: kept.told_at || null,
    reminded_at: kept.reminded_at || null,
    sending: kept.sending || null,
    sent: kept.sent || null,
    // What the bank took when we lost it, once it isn't lost anymore; and what a person has to give back for it (`owe`).
    ...(before?.status === 'lost' && dispute.status !== 'lost' ? { lost_cents: before.amount_cents } : before?.lost_cents ? { lost_cents: before.lost_cents } : {}),
    ...(dispute.status === 'won' && kept.owed_cents ? { owed_cents: kept.owed_cents, owed_at: kept.owed_at || null } : {}),
    ...(before?.frozen_from ? { frozen_from: before.frozen_from } : {}),
  };
  // Somebody answered at Stripe itself, or our own press went through and its end was never written.
  if (!next.sent && answers > earlier) next.sent = { at: next.sending?.at || event, by: next.sending?.by || null, version: next.sending?.version || null };
  if (next.sent) next.sending = null;
  if (before && Object.keys(next).every((key) => JSON.stringify(next[key]) === JSON.stringify(before[key]))) return null;
  return next;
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

/** What a note says of a dispute, to be true still when its money is written: that it is open, or how it ended. */
const says = (note, said) => note?.id === said.id && (isClosed(said.status) ? note.status === said.status : !isClosed(note.status));
/**
 * The same as a condition of that write, in one statement: two events handled at the same moment can't undo each other then. `said` is null
 * before the column is there.
 */
const onlyWhile = (said) => (query) => {
  if (!said) return query;
  const same = query.eq('dispute->>id', said.id);
  return isClosed(said.status) ? same.eq('dispute->>status', said.status) : same.not('dispute->>status', 'in', CLOSED_LIST);
};

/** A dispute that had ended and came back: its payment still stands as decided, and its payout has to be stopped again. Pure. */
const isBack = (note, payment) => isClosed(payment.dispute_status) && note?.id === payment.dispute_id && Boolean(note?.grown_at) && !isClosed(note.status);

/**
 * What Stripe says about a dispute, kept on its `row` (a whole one, just read). `seconds`: when the event was made. Throws when it
 * can't be kept, so that Stripe sends the event again. Answers { note, changed, before, late, reopened }: `late` when it is older than
 * what is known of the same dispute already, `reopened` when the row stood as decided and no note says since when.
 */
async function record(table, row, dispute, seconds) {
  const { id } = row;
  const open = !isClosed(dispute.status);
  const known = row.dispute?.id === dispute.id ? row.dispute : null;
  const stands = table === 'Payment' && row.dispute_id === dispute.id ? row.dispute_status : null;
  // An inquiry that has become a dispute never ends as an inquiry: that end is the older event.
  const now = known?.status || stands;
  if (dispute.status === 'warning_closed' && now && !isInquiry(now) && !isClosed(now)) return { note: known, changed: false, late: true };

  // Open, and the payment stands as decided by a server that kept no note, or the end is of the same second: Stripe knows which came
  // last. Without its answer the dispute counts as open, which only stops a payout.
  const unsure = open && (isClosed(known?.status) ? seconds * 1000 === Date.parse(known.event_at) : isClosed(stands) && !isBack(known, row));
  if (unsure) {
    const said = await live(dispute.id).catch((err) => { logger.warn('disputeDesk.reopened_unchecked', { id, error: err.message }); return null; });
    if (isClosed(said?.status)) return { note: known, changed: false, late: true };
  }

  // A campaign goes back to where it was when it was last frozen: the business may have paused it since the bank's first question.
  const from = table === 'AdCampaign' && open && row.status !== 'disputed' ? row.status : null;
  const out = await change(table, id, (note) => {
    let next = merged(note, dispute, seconds, unsure);
    // Lost under a server that kept no note.
    if (next && stands === 'lost' && dispute.status !== 'lost' && !next.lost_cents) next = { ...next, lost_cents: next.amount_cents };
    const kept = next || (note?.id === dispute.id ? note : null);
    return from && kept && kept.frozen_from !== from ? { ...kept, frozen_from: from } : next;
  });
  // Its end was written since the row was read, and is of the same second: Stripe is asked after all.
  if (!out.changed && !unsure && open && out.note?.id === dispute.id && isClosed(out.note.status) && seconds * 1000 === Date.parse(out.note.event_at)) {
    return record(table, { ...row, dispute: out.note }, dispute, seconds);
  }
  if (out.changed && table === 'Payment' && out.note.grown_at && out.note.grown_at !== out.before?.grown_at) {
    // The answer to the inquiry isn't one to the dispute.
    const { error } = await supabaseAdmin.from('Payment').update({ dispute_evidence_submitted_at: null }).eq('id', id);
    if (error) throw new Error(`Dispute answer reset failed: ${error.message}`);
  }
  const late = Boolean(seconds) && out.note?.id === dispute.id && seconds * 1000 < Date.parse(out.note.event_at);
  return { ...out, late, reopened: unsure };
}

const live = (disputeId) => getStripeClient().disputes.retrieve(disputeId);
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Whether an end that was just recorded (`told`) still ends the dispute. One that is older than what we know doesn't, when the dispute
 * went on after it. Our own look at Stripe (`refresh`) is dated by our clock, so Stripe is asked. Throws when it doesn't answer.
 */
async function stillEnds(table, row, dispute, told) {
  if (!told.late || told.note?.status === dispute.status) return true;
  if (dispute.status === 'warning_closed' && !isInquiry(told.note?.status)) return false;
  const said = await live(dispute.id);
  if (said.status !== dispute.status) return false;
  await record(table, row, said, nowSeconds());
  return true;
}

/**
 * Won after it was lost: the bank gave `cents` back to Pantopus, and no step gives the payee their part of it. Kept until a person does;
 * the desk shows it and the admins hear of it. Answers the note.
 */
const owe = async (id, disputeId, cents) => (await change('Payment', id, (note) => (note?.id === disputeId && note.status === 'won' && note.owed_cents !== cents
  ? { ...note, owed_cents: cents, owed_at: null } : null))).note;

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
        message: `${kind}, ${amount}. The bank gave it back to Pantopus. The helper or shop has not got their share of it back. Open it under Disputes in the admin pages.`,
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
    if (!note?.event_at) {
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
  return (await record(table, row, await live(disputeId), nowSeconds())).note;
}

// ─── Reading ───────────────────────────────────────────────────────────────

/** The note of a row, when it is about the dispute that the row is in. */
const noteOf = (row) => (row.dispute && (!row.dispute_id || row.dispute.id === row.dispute_id) ? row.dispute : null);
const statusOf = (row) => (isClosed(row.dispute_status) && !isBack(noteOf(row), row) ? row.dispute_status : noteOf(row)?.status || row.dispute_status || 'needs_response');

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

/** Won after a loss: a person has to give the payee their share back. */
const owedRows = async () => (await rows(supabaseAdmin.from('Payment').select('*').not('dispute->>owed_cents', 'is', null).eq('dispute->>status', 'won')
  .order('updated_at', { ascending: false }).limit(100)) || []).map((row) => ({ table: 'Payment', row }));

async function closedRows(limit = 20) {
  const [payments, campaigns] = await Promise.all([
    rows(supabaseAdmin.from('Payment').select('*').not('dispute_id', 'is', null).or(`dispute_status.in.${CLOSED_LIST},dispute->>status.in.${CLOSED_LIST}`).order('updated_at', { ascending: false }).limit(limit)),
    rows(supabaseAdmin.from('AdCampaign').select('*').in('dispute->>status', CLOSED).order('updated_at', { ascending: false }).limit(limit)),
  ]);
  return [...(payments || []).map((row) => ({ table: 'Payment', row })), ...(campaigns || []).map((row) => ({ table: 'AdCampaign', row }))];
}

const kindOf = (table, row) => (table === 'AdCampaign' ? 'Mail campaign' : require('../stripe/disputeSales').kindOf(row));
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
  if (!['answer', 'sending'].includes(state)) return { dispute: view(found), preview: null };
  const built = await evidenceOf(found);
  return { dispute: view(found, built), preview: { version: versionOf(found.row, built.evidence), evidence: built.evidence } };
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

  // From here on it is sent. If this can't be written, the next look at Stripe writes it (`merged`).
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

module.exports = { merged, isBack, says, onlyWhile, record, stillEnds, owe, tell, remind, list, one, submit, noticeDue, isClosed, needsAnswer, isInquiry };
