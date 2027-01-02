'use strict';

/**
 * Where a dispatch meets Wave C (Real-World Dispatch, Stage 2, Sub-Wave 2A). A business answers a private invite with a
 * real Wave C quote (`DispatchInvite.quote_id` → `BusinessQuote`): the same table, fee math, deposit rule and accept
 * function. Nothing of the money is rebuilt here. This file keeps the two in step.
 *
 * The terms a requester approves are bound by `terms_digest` (D2-INV-5): a SHA-256 over the quote's row id, its total,
 * deposit, time and scope notes. A Wave C quote never changes once sent; changing one sends another that replaces it,
 * the invite follows that newest row and its digest changes, so an approval of the old terms is refused
 * (409 TERMS_CHANGED).
 *
 * Approving is three steps, in this order, each safe to repeat:
 *   1. `approve_dispatch_quote` (the database, under the dispatch's lock): binds the digest, accepts that invite and
 *      closes the others. Two approvals can never both win, so no deposit is ever paid for a quote that lost.
 *   2. Wave C's accept of that quote: at once, or (a deposit) once its invoice is paid by card.
 *   3. `offers_ready → scheduled`, once the quote is accepted. Only then are the other businesses told and their
 *      Wave C quotes closed, so a requester who backs out before paying has closed nobody's quote.
 *
 * Wave C calls in here from four places (services/quotes/quotes.js), each a no-op for a quote no live dispatch points
 * at: before an accept (`beforeAccept`), after one (`quoteAccepted`), after a close (`quoteClosed`) and after a replace
 * (`quoteReplaced`). Whatever one of them misses (a crash between two steps, a failed write) is put right by
 * `reconcile`, which every read of a dispatch runs first: it reads what Wave C says and moves the dispatch to match.
 *
 * A quote whose dispatch is over (cancelled, unfilled) or whose invite was let go is an ordinary Wave C quote again:
 * nothing here touches it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const store = require('./store');
const homes = require('./homes');
const notices = require('./notices');
const { fail, unavailable, same, isUuid } = require('./errors');

const NOT_CHOSEN = 'They went with another quote for this job. Thank you for yours.';
const LIVE = ['routing', 'offers_ready', 'scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
// The database has no such table until the dispatch migration is applied: then no quote is a dispatch's.
const NO_TABLE = new Set(['42P01', 'PGRST205', 'PGRST204']);

const iso = (value) => (value ? new Date(value).toISOString() : null);

// ── The digest ───────────────────────────────────────────────

/** A window ({ start_at, end_at, label }) from a quote's time, or null when it names none. */
function windowOfQuote(quote) {
  if (!quote?.start_at) return null;
  const start = Date.parse(quote.start_at);
  const end = start + (Number(quote.duration_min) || 60) * 60 * 1000;
  return { start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString(), label: null };
}

/**
 * The digest of the exact terms shown: lower-case hex SHA-256 of the canonical JSON, keys in this order.
 * Clients never compute it: they send back the string they were shown.
 */
function termsDigest({ dispatchId, inviteId, quote }) {
  const window = windowOfQuote(quote);
  const canonical = JSON.stringify({
    v: 1,
    dispatch_id: String(dispatchId).toLowerCase(),
    invite_id: String(inviteId).toLowerCase(),
    quote_id: String(quote.id).toLowerCase(),
    total_cents: Number(quote.total_cents),
    deposit_cents: Number(quote.deposit_cents || 0),
    start_at: window?.start_at || null,
    end_at: window?.end_at || null,
    scope_notes: quote.note || null,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/** What an invite keeps of its quote (the `invite` key of `transition_dispatch`). */
function inviteTerms(dispatchId, invite, quote) {
  return {
    id: invite.id,
    quote_id: quote.id,
    quote_cents: quote.total_cents,
    deposit_cents: quote.deposit_cents || 0,
    quote_scope_notes: quote.note ? String(quote.note).slice(0, 1000) : null,
    proposed_window: windowOfQuote(quote),
    terms_digest: termsDigest({ dispatchId, inviteId: invite.id, quote }),
    // From here the invite is good for as long as its quote is (Wave C's "good until"), not the three days to answer.
    expires_at: iso(quote.expires_at),
  };
}

/**
 * The request id of the Wave C quote that answers an invite: always derived from the invite (and, for a changed answer,
 * the quote it replaces), never a caller's. So a quote that went out and was never linked (the link's write failed, the
 * process stopped between the two) can be found again by it.
 */
const quoteRequestId = (inviteId, replacesQuoteId = null) => require('../businessMoney/invoicePayments')
  .uuidFrom(`dispatch-quote:${inviteId}:${replacesQuoteId || 'first'}`);

/**
 * The request id an unanswered invite's quote goes out under now, and the open quote already sent under it, if any.
 * It is the invite's own id until a quote sent under it was taken back (its link failed and it was withdrawn): then
 * the next id, derived from the invite and that closed quote, and so on. So one failed link never costs a business its
 * answer: the same answer again is a new quote, and a quote left unlinked is still found by walking the same chain.
 * @returns {Promise<{ id: string, quote: object|null }>}
 */
async function openRequestId(invite) {
  let id = quoteRequestId(invite.id);
  for (let i = 0; i < 30; i += 1) {
    const { data, error } = await supabaseAdmin.from('BusinessQuote').select('*').eq('business_user_id', invite.candidate_id).eq('client_request_id', id).maybeSingle();
    if (error) throw unavailable();
    if (!data) return { id, quote: null };
    // The quote sent under this id, or the newest row of what it was changed into in the conversation since.
    const newest = data.replaced_by_quote_id ? ((await newestOf([data.id])).get(String(data.id).toLowerCase()) || data) : data;
    // Open means sent and not run out: one that ran out still reads `sent`, and is as closed as one taken back.
    if (isOpen(newest)) return { id, quote: newest };
    id = quoteRequestId(invite.id, data.id);
  }
  // Thirty closed answers to one invite: nothing more is sent for it under an id that was never read.
  throw unavailable("Couldn't send this right now. Please try again.");
}

/** A quote the customer can still accept: sent, and not past its time. */
const isOpen = (quote) => Boolean(quote) && quote.status === 'sent' && Date.parse(quote.expires_at) > Date.now();

/** A quote and the quotes it replaced, newest first (its own row, then what it was before, and so on; bounded). */
async function lineageOf(quote) {
  const out = [quote];
  let row = quote;
  for (let i = 0; row?.replaces_quote_id && i < 20; i += 1) {
    row = (await readQuotes([row.replaces_quote_id])).get(String(row.replaces_quote_id).toLowerCase());
    if (row) out.push(row);
  }
  return out;
}

// ── Reading the link ─────────────────────────────────────────

async function readQuotes(quoteIds) {
  const ids = [...new Set((quoteIds || []).filter(isUuid))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('*').in('id', ids);
  if (error) throw unavailable();
  return new Map((data || []).map((row) => [String(row.id).toLowerCase(), row]));
}

/**
 * The invite a quote answers and its dispatch, while that link is live: the dispatch is under way and the invite is
 * still in play (quoted, or accepted). Null for any other quote. `strict`: throw when it can't be read (a gate must
 * not guess); otherwise unread is "no link" and is logged.
 */
async function linkOf(quoteId, { strict = false, quote = null } = {}) {
  if (!isUuid(quoteId)) return null;
  const read = async (ids) => {
    const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*').in('quote_id', ids).limit(10);
    if (error) {
      if (NO_TABLE.has(error.code)) return [];
      logger.warn('dispatch.quote_link_unread', { quoteId, error: error.message });
      if (strict) throw unavailable("Couldn't check this right now. Please try again.");
      return [];
    }
    return data || [];
  };
  let data = await read([quoteId]);
  // With `quote` (its row): an invite that still points at a quote this one replaced holds it too. The step that
  // moves an invite to its quote's newest row does not run for an invite that was let go, and can be missed for one
  // that wasn't: the newer quote is still the dispatch's, never a job outside it.
  if (!data.length && quote?.replaces_quote_id) {
    const before = (strict ? await lineageOf(quote) : await lineageOf(quote).catch(() => [quote])).slice(1).map((row) => row.id);
    if (before.length) data = await read(before);
  }
  const invite = data.find((row) => ['quoted', 'accepted'].includes(row.status)) || data[0] || null;
  if (!invite) return null;
  const via = same(invite.quote_id, quoteId) ? null : invite.quote_id;
  const dispatch = await store.readDispatch(invite.dispatch_id).catch((err) => {
    if (strict) throw err;
    return null;
  });
  if (!dispatch) return null;
  return { invite, dispatch, via, live: LIVE.includes(dispatch.status) && ['quoted', 'accepted'].includes(invite.status) };
}

// ── The access window ────────────────────────────────────────

const HOUR = 60 * 60 * 1000;
const ACCESS_LEAD_MS = 24 * HOUR;       // the note opens this long before the work's start
const ACCESS_TAIL_MS = 24 * HOUR;       // and the address locks this long after its end
const ACCESS_UNTIMED_MS = 30 * 24 * HOUR;

/**
 * When the accepted business may read the address and the note (D2-INV-2): from a day before the scheduled start to a
 * day after its end; for a job with no time, for 30 days from now.
 */
function accessWindow(dispatch, now = Date.now()) {
  const start = dispatch.scheduled_start_at ? Date.parse(dispatch.scheduled_start_at) : null;
  const end = dispatch.scheduled_end_at ? Date.parse(dispatch.scheduled_end_at) : start;
  if (!start) return { access_valid_from: new Date(now).toISOString(), access_expires_at: new Date(now + ACCESS_UNTIMED_MS).toISOString() };
  return { access_valid_from: new Date(start - ACCESS_LEAD_MS).toISOString(), access_expires_at: new Date(end + ACCESS_TAIL_MS).toISOString() };
}

/**
 * A quote that was sent for an invite and never linked to it is linked now: the invite takes its terms (the same move
 * a first quote makes). `invite` is still `sent`, on a dispatch still open for quotes. Never throws.
 * @returns {Promise<boolean>} whether the invite now points at the quote
 */
async function adopt(dispatch, invite, quote) {
  try {
    if (invite.status !== 'sent' || quote.status !== 'sent' || Date.parse(quote.expires_at) <= Date.now()) return false;
    if (!['routing', 'offers_ready'].includes(dispatch.status) || dispatch.accepted_fulfiller_id) return false;
    await store.transition(dispatch.id, ['routing', 'offers_ready'], 'offers_ready', {
      actor: 'candidate', actor_id: invite.candidate_id, invite: inviteTerms(dispatch.id, invite, quote),
    });
    return true;
  } catch (err) {
    logger.warn('dispatch.quote_not_adopted', { dispatchId: dispatch.id, quoteId: quote.id, error: err.message, code: err.code });
    return false;
  }
}

/** The open quotes that were sent for these still-unanswered invites and never linked: [{ invite, quote }]. */
async function unlinkedQuotes(invites) {
  const waiting = invites.filter((invite) => invite.status === 'sent' && invite.candidate_type === 'business' && !invite.quote_id);
  if (!waiting.length) return [];
  // One read for all of them under their own ids; only an invite whose first quote was taken back is walked further.
  const byRequest = new Map(waiting.map((invite) => [quoteRequestId(invite.id), invite]));
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('*').in('client_request_id', [...byRequest.keys()]);
  if (error) throw unavailable();
  const out = [];
  for (const first of data || []) {
    const invite = byRequest.get(String(first.client_request_id).toLowerCase());
    if (!invite || !same(invite.candidate_id, first.business_user_id)) continue;
    const quote = isOpen(first) ? first : (await openRequestId(invite)).quote;
    if (quote) out.push({ invite, quote });
  }
  return out;
}

/**
 * Closes the Wave C quote a dispatch was approved for, as its customer's "no", before the dispatch is cancelled for
 * free or because that quote ran out. Wave C does it under the quote's own lock: a payment in flight is settled first
 * and the deposit invoice is voided, so nothing can be paid for it afterwards. Answers true only when the quote is
 * closed (now, or already). False when Wave C says it is accepted (a deposit went through: it is caught up, so the
 * dispatch can be scheduled), a payment is going through, or it couldn't check: the dispatch then stays as it is.
 * Never throws.
 */
async function closeChosenQuote(dispatch, quote, { customerId }) {
  const quotes = require('../quotes/quotes');
  const read = async () => (await readQuotes([quote.id])).get(String(quote.id).toLowerCase()) || null;
  try {
    const now = await read();
    if (!now || ['declined', 'withdrawn', 'replaced'].includes(now.status)) return true;
    if (['accepted', 'done'].includes(now.status)) return false;
    await quotes.decline({ quoteId: quote.id, customerId, reason: null, fromDispatch: true });
    return true;
  } catch (err) {
    if (err.code === 'QUOTE_ALREADY_ACCEPTED') {
      // Its deposit was paid (the write that says so may not have landed yet): Wave C's accept catches the quote up.
      await quotes.accept({ quoteId: quote.id, customerId, expectedTotalCents: quote.total_cents, fromDispatch: true })
        .catch((failed) => logger.warn('dispatch.paid_quote_not_caught_up', { quoteId: quote.id, error: failed.message }));
      return false;
    }
    const now = await read().catch(() => null);
    if (now && ['declined', 'withdrawn', 'replaced'].includes(now.status)) return true;
    logger.warn('dispatch.chosen_quote_not_closed', { dispatchId: dispatch.id, quoteId: quote.id, error: err.message, code: err.code });
    return false;
  }
}

// ── The moves that follow Wave C ─────────────────────────────

/** `approve_dispatch_quote`, answered as the function answers it; throws the mapped refusal. */
async function approveInDatabase(dispatch, invite, termsDigestValue) {
  const { data, error } = await supabaseAdmin.rpc('approve_dispatch_quote', {
    p_dispatch_id: dispatch.id, p_invite_id: invite.id, p_origin_user_id: dispatch.origin_user_id, p_expected_terms_digest: termsDigestValue,
  });
  if (error) {
    logger.error('dispatch.approve_failed', { dispatchId: dispatch.id, error: error.message, code: error.code });
    throw unavailable("We couldn't approve this quote. Please try again.");
  }
  if (!data?.ok) throw store.refusalOf(data, dispatch.id);
  return data;
}

/**
 * Step 3: an approved dispatch whose quote Wave C now holds as accepted becomes `scheduled`, and only then do the
 * other businesses hear and their quotes close. Safe to run again at any time; never throws.
 * @returns {Promise<object|null>} the dispatch row as it is after, or null when it couldn't be read
 */
async function finishApproval(dispatchId) {
  try {
    let dispatch = await store.readDispatch(dispatchId);
    if (!dispatch || !dispatch.accepted_fulfiller_id || !dispatch.linked_quote_id) return dispatch;
    if (dispatch.status === 'offers_ready') {
      const quote = (await readQuotes([dispatch.linked_quote_id])).get(String(dispatch.linked_quote_id).toLowerCase());
      if (!quote || !['accepted', 'done'].includes(quote.status)) return dispatch;
      // An approval made from the conversation saved no window: without one the address would never open.
      const moved = await store.transition(dispatch.id, ['offers_ready'], 'scheduled', {
        actor: 'system', ...(dispatch.access_expires_at ? {} : accessWindow(dispatch)),
      });
      dispatch = moved.dispatch;
    }
    if (dispatch.status === 'scheduled') await afterScheduled(dispatch);
    return dispatch;
  } catch (err) {
    logger.warn('dispatch.approval_not_finished', { dispatchId, error: err.message, code: err.code });
    return null;
  }
}

/**
 * Once scheduled: the accepted business hears, the businesses let go are told kindly (one that quoted, through Wave
 * C's own "declined" with a kind line; one that had not answered, a short notice), each once. Never throws.
 */
async function afterScheduled(dispatch) {
  await require('../crewDay/orBusiness').jobTaken(dispatch);
  try {
    const invites = await store.invitesOf([dispatch.id]);
    const quotes = require('../quotes/quotes');
    await Promise.all(invites.map(async (invite) => {
      if (invite.status === 'accepted') {
        return notices.toTeam(invite.candidate_id, {
          type: 'dispatch_scheduled',
          title: 'You got the job',
          body: `${notices.what(dispatch)}${notices.where(dispatch)}. The address is on the request.`,
          link: notices.businessLink(invite.candidate_id, dispatch.id),
          metadata: { dispatch_id: dispatch.id, business_id: invite.candidate_id },
          idempotencyKeyPrefix: `dispatch-scheduled:${dispatch.id}`,
          // Wave C's own "accepted your quote" already rings.
          sendPush: false,
        });
      }
      if (invite.status !== 'released') return null;
      if (!invite.quote_id) return notices.released(dispatch, invite);
      // Its Wave C quote, if still open, is closed as the customer's "no", with the kind line. Already closed: nothing.
      // The quote as it stands now: one changed in the conversation while its invite was let go is the newest row.
      const newest = (await newestOf([invite.quote_id])).get(String(invite.quote_id).toLowerCase());
      return quotes.decline({ quoteId: newest?.id || invite.quote_id, customerId: dispatch.origin_user_id, reason: NOT_CHOSEN, fromDispatch: true }).catch((err) => {
        if (!(err.statusCode < 500)) logger.warn('dispatch.sibling_quote_not_closed', { dispatchId: dispatch.id, error: err.message });
      });
    }));
  } catch (err) {
    logger.warn('dispatch.after_scheduled_skipped', { dispatchId: dispatch.id, error: err.message });
  }
}

/** The invite follows its quote's newest row (a replace): the same move a first quote makes, with the new digest. */
async function follow(dispatch, invite, fresh) {
  let booked = null;
  const moved = await store.transition(dispatch.id, ['routing', 'offers_ready'], 'offers_ready', {
    actor: 'candidate', actor_id: invite.candidate_id, invite: inviteTerms(dispatch.id, invite, fresh),
  }).catch(async (err) => {
    // The database won't undo an approval whose quote Wave C holds as accepted: the job is booked instead, and the
    // dispatch is answered as it is then (a reader gets the booked dispatch, not the one from before).
    if (err.refusal?.error !== 'QUOTE_ACCEPTED') throw err;
    booked = await finishApproval(dispatch.id);
    if (!booked) throw err;
    return null;
  });
  if (!moved) return booked;
  if (moved.unapproved) {
    await notices.toRequester(moved.dispatch, {
      type: 'dispatch_status', title: 'The quote you chose changed', body: 'Look at the new terms and approve them if they work for you.',
      metadata: { dispatch_id: dispatch.id, status: 'offers_ready' }, idempotencyKey: `dispatch-terms-changed:${fresh.id}`,
    });
  }
  return moved.dispatch;
}

/** A plain close of an invite that is still open (the database allows sent|quoted → declined|expired). */
async function closeInvite(invite, status, { expiredAt = null } = {}) {
  let query = supabaseAdmin.from('DispatchInvite').update({ status, responded_at: new Date().toISOString() })
    .eq('id', invite.id).in('status', ['sent', 'quoted']);
  if (expiredAt) query = query.lte('expires_at', expiredAt);
  const { error } = await query;
  if (error) throw unavailable();
}

/** With no quote left standing and nobody approved, a dispatch waiting on offers is waiting for quotes again. */
async function backToRouting(dispatchId) {
  const invites = await store.invitesOf([dispatchId]);
  if (invites.some((invite) => ['quoted', 'accepted'].includes(invite.status))) return;
  await store.transition(dispatchId, ['offers_ready'], 'routing', { actor: 'system' }).catch((err) => {
    if (err.code !== 'INVALID_STATE') throw err;
  });
}

/**
 * The quote a requester chose is closed in Wave C and the job was never booked: the approval is undone in the
 * database (the chosen invite closes, the dispatch's business, terms, price and quote link are emptied, and the
 * invites released at the approval are open again). The dispatch is then `offers_ready` when a quote is left to
 * choose, or `routing` when none is (the routing window ends it as unfilled in its own time). Asked only once Wave C
 * has really closed the quote. The requester hears once.
 * @returns {Promise<boolean>} whether the dispatch moved
 */
async function undoApproval(dispatch, quote, expired, depth = 0) {
  let moved;
  try {
    moved = await store.transition(dispatch.id, ['offers_ready'], 'offers_ready', {
      actor: 'system', unapprove: quote.status === 'withdrawn' ? 'declined' : 'expired',
      // Which approval is meant: one made again in the meantime (other terms) is never undone by this.
      ...(dispatch.terms_digest ? { expected_terms_digest: dispatch.terms_digest } : {}),
    });
  } catch (err) {
    const code = err.refusal?.error;
    // Wave C holds the quote as accepted after all (a deposit went through): the job is booked, never undone.
    if (code === 'QUOTE_ACCEPTED') {
      await finishApproval(dispatch.id);
      return true;
    }
    // Wave C still holds the quote as open (its close has not landed): nothing is undone; the next read asks again.
    if (code === 'QUOTE_STILL_OPEN') return false;
    // Somebody undid it first, another approval stands by now, or the dispatch has moved on: it is read again as it stands.
    if (code === 'NOT_APPROVED' || code === 'TERMS_CHANGED' || err.code === 'INVALID_STATE') return true;
    throw err;
  }
  // The invites that came back may point at quotes that were taken back, ran out or were changed while they were let
  // go, and the time to answer may be over: the dispatch is brought into step once more before the requester is told
  // anything, whether this was asked by a read or by Wave C's own hook. What they read then is what is true: other
  // quotes really open, the request really open, or closed in the same breath (the "No quotes came in" notice says so).
  const after = depth < 1 ? await reconcile(moved.dispatch, { depth: depth + 1 }) : moved.dispatch;
  const left = after.status === 'offers_ready';
  const over = ['unfilled', 'cancelled'].includes(after.status)
    || (!left && Boolean(after.routing_expires_at) && Date.parse(after.routing_expires_at) <= Date.now());
  const why = quote.status === 'declined' ? 'You passed on the quote you chose.'
    : expired ? 'The quote you chose ran out before it was booked.'
      : 'The business took its quote back before it was booked.';
  await notices.toRequester(moved.dispatch, {
    type: 'dispatch_status', title: 'The quote you chose is no longer open',
    body: `${why} You weren't charged.${left ? ' Your other quotes are open again.' : over ? '' : ' Your request is open for quotes again.'}`,
    metadata: { dispatch_id: dispatch.id, status: after.status },
    idempotencyKey: `dispatch-quote-gone:${dispatch.id}:${quote.id}`,
  });
  return true;
}

/**
 * A scheduled dispatch whose job was called off in Wave C itself (the business cancelled it from the quote or the
 * visit, its deposit went back by the deadline, the customer called an unscheduled job off) is cancelled with it.
 * Wave C has already told both sides about the job; the dispatch adds no second notice.
 */
async function cancelWithJob(dispatch) {
  // Also once the work was reported done or a problem was reported: a job Wave C called off (and refunded) is never
  // left for the requester to confirm.
  const from = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
  if (!from.includes(dispatch.status)) return dispatch;
  return (await store.transition(dispatch.id, from, 'cancelled', { actor: 'system' })).dispatch;
}

/** Who hears that a dispatch that had a business was cancelled: the side that did not do it. */
async function cancelledNotices(dispatch, { by }) {
  const businessId = dispatch.accepted_fulfiller_id;
  if (by !== 'requester') {
    await notices.toRequester(dispatch, {
      type: 'dispatch_cancelled', title: 'Request cancelled',
      body: by === 'business' ? 'The business cancelled this job. Anything you paid for it is refunded.' : 'This request was cancelled.',
      idempotencyKey: `dispatch-cancelled:${dispatch.id}`,
    });
  }
  if (by !== 'business' && businessId) {
    await notices.toTeam(businessId, {
      type: 'dispatch_cancelled', title: 'Request cancelled', body: `${notices.what(dispatch)}${notices.where(dispatch)} was cancelled by the customer.`,
      link: notices.businessLink(businessId, dispatch.id), metadata: { dispatch_id: dispatch.id, business_id: businessId },
      idempotencyKeyPrefix: `dispatch-cancelled:${dispatch.id}`,
    });
  }
}

/**
 * Brings one invite into step with what Wave C says of its quote. Answers true when something moved.
 * `quote`: the invite's BusinessQuote row; `newer`: the row that replaced it, when one did.
 */
async function settleInvite(dispatch, invite, quote, newer, depth = 0) {
  const approved = invite.status === 'accepted';
  const working = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'].includes(dispatch.status);
  if (!quote) return false;
  // Followed only while the newer quote can still be accepted: one that ran out still reads `sent`, and the database
  // refuses to link it (which would stop every later read of this dispatch from being brought up to date).
  if (quote.status === 'replaced' && isOpen(newer) && !working) {
    await follow(dispatch, invite, newer);
    return true;
  }
  if (['accepted', 'done'].includes(quote.status)) {
    if (approved && dispatch.status === 'offers_ready') {
      await finishApproval(dispatch.id);
      return true;
    }
    return false;
  }
  const expired = quote.status === 'sent' && Date.parse(quote.expires_at) <= Date.now();
  const gone = ['withdrawn', 'declined', 'replaced'].includes(quote.status) || expired;
  if (!gone) return false;
  if (working) {
    // The job itself was called off in Wave C (the business cancelled it, or its deposit went back).
    if (approved && quote.status === 'withdrawn') {
      await cancelWithJob(dispatch);
      return true;
    }
    return false;
  }
  if (approved) {
    // A replacement quote already accepted in Wave C must never undo the dispatch's approval.
    if (quote.status === 'replaced' && ['accepted', 'done'].includes(newer?.status)) {
      logger.error('dispatch.replaced_quote_accepted_unlinked', { dispatchId: dispatch.id, quoteId: quote.id, newerQuoteId: newer.id });
      return false;
    }
    // Chosen, not yet scheduled, and the quote is gone with no new one: the approval is undone, and the businesses
    // let go at the approval are asked again. Never decided from the clock alone: a quote that ran out can still take
    // its deposit for a while in Wave C, so it is closed there first (a payment in flight is settled, the invoice
    // voided). When Wave C says it is accepted or a payment is going through, the dispatch is scheduled or left to wait.
    // The same for a quote that was changed into one that then ran out: that newer one is closed first.
    const ranOut = expired ? quote : (quote.status === 'replaced' && newer?.status === 'sent' ? newer : null);
    if (ranOut && !(await closeChosenQuote(dispatch, ranOut, { customerId: dispatch.origin_user_id }))) {
      if (same(ranOut.id, dispatch.linked_quote_id)) await finishApproval(dispatch.id);
      return true;
    }
    return undoApproval(dispatch, quote, Boolean(ranOut), depth);
  }
  // A quote taken back, passed on, or run out before anyone was chosen simply leaves the list.
  await closeInvite(invite, quote.status === 'withdrawn' ? 'declined' : 'expired');
  await backToRouting(dispatch.id);
  return true;
}

/**
 * A Crew Day home's price is on its invite (no Wave C quote to follow), so nothing else ends it: once every invite
 * that still stands has run out with nothing booked, an approval that was never paid for is undone (its card hold let
 * go), the invites are closed, and the dispatch waits for a price again; its routing window, long over, then ends it
 * as unfilled (reconcile's last step). Answers whether anything moved.
 */
async function endUnbookedCrewHome(dispatch, invites) {
  if (dispatch.route_mode !== 'crew_day' || dispatch.status !== 'offers_ready') return false;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const standing = invites.filter((invite) => ['sent', 'quoted', 'accepted'].includes(invite.status));
  if (standing.some((invite) => !invite.expires_at || Date.parse(invite.expires_at) > now)) return false;
  if (dispatch.accepted_fulfiller_id) {
    const payments = require('./payments');
    // Paid for at this very moment: the booking is finishing (crewDays.finish), not lapsing.
    if (await payments.holdCovers(dispatch)) return false;
    let undone;
    try {
      undone = await store.transition(dispatch.id, ['offers_ready'], 'offers_ready', {
        actor: 'system', unapprove: 'expired',
        ...(dispatch.terms_digest ? { expected_terms_digest: dispatch.terms_digest } : {}),
      });
    } catch (err) {
      if (err.code === 'TERMS_CHANGED' || err.code === 'INVALID_STATE') return false;
      throw err;
    }
    for (const paymentId of Object.values(undone.payments_detached || {}).filter(Boolean)) {
      await payments.release(paymentId).catch((err) => logger.warn('dispatch.crew_hold_not_released', { dispatchId: dispatch.id, paymentId, error: err.message }));
    }
  }
  for (const invite of standing.filter((one) => ['sent', 'quoted'].includes(one.status))) {
    await closeInvite(invite, 'expired', { expiredAt: nowIso });
  }
  await backToRouting(dispatch.id);
  return true;
}

/**
 * Puts a dispatch in step with Wave C and the clock before it is read: quotes replaced, taken back, accepted or run
 * out; an approval whose last step never ran; a routing window that ended with no quote. Never throws: a dispatch that
 * can't be brought up to date is answered as it is (and tried again on the next read).
 * @returns {Promise<object>} the Dispatch row as it is now
 */
async function reconcile(dispatch, { depth = 0 } = {}) {
  try {
    if (!LIVE.includes(dispatch.status)) return dispatch;
    let moved = false;
    const invites = await store.invitesOf([dispatch.id]);
    // A quote that went out for an invite and was never linked to it is linked now.
    if (['routing', 'offers_ready'].includes(dispatch.status) && !dispatch.accepted_fulfiller_id) {
      for (const pair of await unlinkedQuotes(invites)) if (await adopt(dispatch, pair.invite, pair.quote)) moved = true;
      if (moved) return reconcile(await store.readDispatch(dispatch.id), { depth });
    }
    const linked = invites.filter((invite) => invite.quote_id && ['quoted', 'accepted'].includes(invite.status));
    if (linked.length) {
      const quotes = await readQuotes(linked.map((invite) => invite.quote_id));
      const replacedBy = [...quotes.values()].map((quote) => quote.replaced_by_quote_id).filter(Boolean);
      const newest = replacedBy.length ? await newestOf(replacedBy) : new Map();
      for (const invite of linked) {
        const quote = quotes.get(String(invite.quote_id).toLowerCase());
        const newer = quote?.replaced_by_quote_id ? newest.get(String(quote.replaced_by_quote_id).toLowerCase()) : null;
        if (await settleInvite(dispatch, invite, quote, newer, depth)) moved = true;
      }
    }
    // Scheduled, and a business that was let go still holds an open quote: the step that tells them never ran.
    if (dispatch.status === 'scheduled') {
      const letGo = invites.filter((invite) => invite.status === 'released' && invite.quote_id);
      // Each as it stands now (the newest row of a quote that was changed while its invite was let go).
      const open = letGo.length ? [...(await newestOf(letGo.map((invite) => invite.quote_id))).values()] : [];
      if (open.some(isOpen)) await afterScheduled(dispatch);
    }
    const crewEnded = await endUnbookedCrewHome(dispatch, invites);
    if (crewEnded) moved = true;
    let now = moved ? await store.readDispatch(dispatch.id) : dispatch;
    // The window to answer ended with nobody having quoted: nobody could take it. (With a quote in hand it stays open.)
    // A Crew Day home whose invites all ran out closes here too, even when its older routing_expires_at is still ahead.
    const routingExpired = now?.routing_expires_at && Date.parse(now.routing_expires_at) <= Date.now();
    if (now?.status === 'routing' && (routingExpired || crewEnded)) {
      const done = await store.transition(now.id, ['routing'], 'unfilled', { actor: 'system' });
      if (!done.replayed) await notices.unfilled(done.dispatch);
      now = done.dispatch;
      // A card hold made before anyone was asked (paid help) is let go in full.
      await require('./lifecycle').releaseHolds(now);
    }
    return now || dispatch;
  } catch (err) {
    logger.warn('dispatch.reconcile_skipped', { dispatchId: dispatch.id, error: err.message, code: err.code });
    return dispatch;
  }
}

/** The last row of each replace chain starting at these ids: Map first id → newest BusinessQuote row. */
async function newestOf(ids) {
  const out = new Map();
  for (const first of ids) {
    let row = (await readQuotes([first])).get(String(first).toLowerCase());
    for (let i = 0; row?.replaced_by_quote_id && i < 20; i += 1) {
      row = (await readQuotes([row.replaced_by_quote_id])).get(String(row.replaced_by_quote_id).toLowerCase());
    }
    if (row) out.set(String(first).toLowerCase(), row);
  }
  return out;
}

// ── What Wave C asks and tells (services/quotes/quotes.js) ───

/**
 * Before Wave C accepts a quote: when a live dispatch's invite points at it, the dispatch approves it first, under its
 * own lock, with the invite's digest (accepting the card in the conversation is the same approval). Refused there
 * (another quote was already chosen; the terms moved), the quote is not accepted. A quote of no live dispatch passes.
 */
async function beforeAccept(quote, { precheck } = {}) {
  // Its own invite, or the invite of a quote it replaced (a quote changed in the conversation is still its dispatch's).
  let link = await linkOf(quote.id, { strict: true, quote });
  if (!link) {
    // A quote that was sent for an invite and never linked (the link's write failed): it is linked now, so accepting
    // it from the conversation is still the dispatch's approval and never a job outside it.
    link = await adoptByRequestId(quote);
    if (!link) return;
  }
  let { invite, dispatch } = link;
  if (!link.live) {
    // Let go while its dispatch is still under way: because the requester chose another business (that choice
    // stands), or because their choice was undone by a changed quote (they choose again on the request itself).
    if (invite.status === 'released' && LIVE.includes(dispatch.status)) {
      if (dispatch.accepted_fulfiller_id && !same(dispatch.accepted_fulfiller_id, invite.candidate_id)) {
        throw fail(409, 'ALREADY_APPROVED', 'You already chose another quote for this request.', { quoteId: quote.id });
      }
      throw fail(409, 'INVITE_CLOSED', "This quote isn't open for your request any more. Look at the request to see what is.", { quoteId: quote.id });
    }
    return;
  }
  // A customer can still read an old quote after losing access to the
  // named home. Accepting it here makes the same commitment as in Dispatch.
  const checkHome = async (job) => {
    if (!same(job.origin_user_id, quote.customer_user_id)) {
      throw fail(404, 'QUOTE_NOT_FOUND', "That quote isn't here any more.");
    }
    await homes.requireResident(job.home_id, quote.customer_user_id);
  };
  // Wave C's own pre-accept checks (stale total, expired, deposit visit taken) run here — only once a live dispatch
  // invite is confirmed — so ordinary Wave C accepts are unchanged and a dispatch is never approved for a failing accept.
  if (precheck) await precheck({ alreadyApproved: invite.status === 'accepted' && same(invite.quote_id, quote.id) });
  if (!same(invite.quote_id, quote.id)) {
    // A live invite that still points at the quote this one replaced (the step that follows a replace never ran): it
    // follows now, so accepting the newer quote is the dispatch's approval of the newer terms. If it can't follow,
    // the quote is not accepted as a job outside its dispatch.
    const closed = () => fail(409, 'INVITE_CLOSED', "This quote isn't open for your request any more. Look at the request to see what is.", { quoteId: quote.id });
    if (!link.via) throw closed();
    await checkHome(dispatch);
    await follow(dispatch, invite, quote).catch((err) => {
      logger.warn('dispatch.newer_quote_not_followed', { dispatchId: dispatch.id, quoteId: quote.id, error: err.message, code: err.code });
      throw closed();
    });
    link = await linkOf(quote.id, { strict: true });
    if (!link?.live || !same(link.invite.quote_id, quote.id)) throw closed();
    ({ invite, dispatch } = link);
  }
  // Use the re-read link when a replacement just moved the invite.
  await checkHome(dispatch);
  if (!invite.terms_digest) return;
  // Asked before the choice is bound: a business that can't take a card can't be paid its deposit.
  if (quote.deposit_cents > 0 && invite.status !== 'accepted' && !(await require('../businessMoney/shared').payoutAccountReady(quote.business_user_id))) {
    throw fail(409, 'CANNOT_RECEIVE', "This business can't take card payments right now, so the deposit can't be paid.", { quoteId: quote.id });
  }
  try {
    await approveInDatabase(dispatch, invite, invite.terms_digest);
  } catch (err) {
    throw Object.assign(err, { quoteId: quote.id });
  }
}

/**
 * The live link of a quote no invite points at yet, when it was sent for one (found by its request id among the
 * business's unanswered invites from this customer) and could be linked now. Null for any other quote.
 */
async function adoptByRequestId(quote) {
  if (quote.status !== 'sent' || Date.parse(quote.expires_at) <= Date.now() || !quote.client_request_id) return null;
  // The business's invites that no quote is linked to: still unanswered, or let go before the link was written.
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*').eq('candidate_id', quote.business_user_id)
    .in('status', ['sent', 'released']).is('quote_id', null).order('sent_at', { ascending: false }).limit(50);
  if (error) {
    if (NO_TABLE.has(error.code)) return null;
    throw unavailable("Couldn't check this right now. Please try again.");
  }
  const rows = data || [];
  if (!rows.length) return null;
  // The quote itself and what it replaced: any of them may be the one that went out for an invite.
  const family = await lineageOf(quote);
  const keys = new Set(family.map((row) => String(row.client_request_id || '').toLowerCase()).filter(Boolean));
  let invite = rows.find((row) => keys.has(quoteRequestId(row.id))) || null;
  if (!invite) {
    // Not under an invite's own id: it may be the answer sent again after an earlier one was taken back. Only an
    // invite that has such an earlier answer can be it: ONE read finds those, and only they are walked further.
    const firstIds = new Map(rows.map((row) => [quoteRequestId(row.id), row]));
    const { data: firsts, error: unread } = await supabaseAdmin.from('BusinessQuote').select('client_request_id')
      .eq('business_user_id', quote.business_user_id).in('client_request_id', [...firstIds.keys()]);
    if (unread) throw unavailable("Couldn't check this right now. Please try again.");
    const ids = new Set(family.map((row) => String(row.id).toLowerCase()));
    for (const first of firsts || []) {
      const row = firstIds.get(String(first.client_request_id).toLowerCase());
      if (!row) continue;
      const open = (await openRequestId(row)).quote;
      if (open && ids.has(String(open.id).toLowerCase())) {
        invite = row;
        break;
      }
    }
  }
  if (!invite) return null;
  const dispatch = await store.readDispatch(invite.dispatch_id);
  if (!dispatch || !same(dispatch.origin_user_id, quote.customer_user_id)) return null;
  // A request that is over holds nobody: what the two then agree in the conversation is an ordinary quote.
  if (!LIVE.includes(dispatch.status)) return null;
  if (!(await adopt(dispatch, invite, quote))) {
    // It can't join its dispatch any more (the request moved on): it isn't accepted as a job outside it either.
    throw fail(409, 'INVITE_CLOSED', "This quote isn't open for your request any more. Look at the request to see what is.", { quoteId: quote.id });
  }
  return linkOf(quote.id, { strict: true });
}

/** A quote was accepted (at once, or its deposit was paid): its dispatch, if approved and waiting, is scheduled. Never throws. */
async function quoteAccepted(quote) {
  try {
    const link = await linkOf(quote.id);
    // With the approval made first and a chosen quote closed in Wave C before its dispatch is cancelled, an accepted
    // quote always has its dispatch. If one ever doesn't, it must not pass silently.
    if (link && !link.live && link.invite.status === 'accepted' && ['cancelled', 'unfilled'].includes(link.dispatch.status)) {
      logger.error('dispatch.accepted_quote_on_closed_dispatch', { dispatchId: link.dispatch.id, quoteId: quote.id, status: link.dispatch.status });
    }
    if (link?.live && link.invite.status === 'accepted') await finishApproval(link.dispatch.id);
  } catch (err) {
    logger.warn('dispatch.accept_follow_skipped', { quoteId: quote?.id, error: err.message });
  }
}

/** A quote was withdrawn, declined or called off: its invite and dispatch follow. Never throws. */
async function quoteClosed(quote) {
  try {
    const link = await linkOf(quote.id, { quote });
    if (!link?.live) return;
    const fresh = (await readQuotes([quote.id])).get(String(quote.id).toLowerCase());
    if (await settleInvite(link.dispatch, link.invite, fresh || quote, null)) {
      // And whatever follows from it now, not at the next read: a request whose time to answer is over closes here.
      const now = await store.readDispatch(link.dispatch.id);
      if (now) await reconcile(now, { depth: 1 });
    }
  } catch (err) {
    logger.warn('dispatch.close_follow_skipped', { quoteId: quote?.id, error: err.message });
  }
}

/** A quote was replaced by a newer one: the invite follows it. Never throws. */
async function quoteReplaced(oldQuoteId, fresh) {
  try {
    const link = await linkOf(oldQuoteId);
    if (!link?.live) return;
    if (['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'].includes(link.dispatch.status)) return;
    await follow(link.dispatch, link.invite, fresh);
  } catch (err) {
    logger.warn('dispatch.replace_follow_skipped', { quoteId: oldQuoteId, error: err.message });
  }
}

/**
 * Whether a quote's payouts are paused by a problem reported on its dispatch ("Something's wrong": the dispatch is
 * `needs_attention`). While they are, nothing in Wave C gives them a payout time again: not a new or moved visit, not
 * the final bill being paid. Only the dispatch's own end of the pause does (a confirm, or the Pantopus team).
 * A read that fails answers true: a hold is never lifted on a guess. A quote no dispatch holds: false.
 */
async function pauseState(quoteId) {
  if (!quoteId) return 'clear';
  // Asked twice before it is called unread: one dropped read is not a reason to treat a job as paused.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await supabaseAdmin.from('Dispatch').select('id').eq('linked_quote_id', quoteId).eq('status', 'needs_attention').limit(1);
    if (!error) return (data || []).length > 0 ? 'paused' : 'clear';
    logger.warn('dispatch.pause_unread', { quoteId, attempt, error: error.message });
  }
  return 'unread';
}

/** Whether support has decided about this job and the decision is being carried out: no new bill then. Throws when unread. */
async function beingEnded(quoteId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('id').eq('linked_quote_id', quoteId).eq('status', 'needs_attention')
    .eq('completion_proof->decision->>begun', 'true').eq('completion_proof->decision->>what', 'give_back').limit(1);
  if (error) throw unavailable();
  return data.length > 0;
}

/**
 * Whether a hold on this job's payouts may NOT be lifted: it is paused, or that could not be read (a hold is never
 * lifted on a guess). Only for "may I let it go?"; a caller that would MAKE a hold asks `pauseState` and holds on
 * 'paused' alone, so one failed read never holds the payouts of a job nothing is wrong with.
 */
async function payoutsPaused(quoteId) {
  return (await pauseState(quoteId)) !== 'clear';
}

// A confirmed dispatch is one outcome, even after it moves to recorded. Match its own winning
// invite and agreement, never a visit, a payment or another request from the same customer.
function confirmedWinner(row, business) {
  const { quote, winners } = row;
  const invite = winners?.length === 1 ? winners[0] : null;
  if (!invite || !quote || !isUuid(row.id) || !isUuid(invite.id) || !isUuid(quote.id)
    || !isUuid(row.origin_user_id) || row.origin_user_id === business
    || row.accepted_fulfiller_id !== business || invite.candidate_type !== 'business' || invite.candidate_id !== business
    || quote.business_user_id !== business || quote.customer_user_id !== row.origin_user_id
    || invite.dispatch_id !== row.id || invite.status !== 'accepted' || invite.quote_id !== row.linked_quote_id
    || quote.id !== row.linked_quote_id || !['accepted', 'done'].includes(quote.status) || quote.replaced_by_quote_id !== null
    || !/^[a-f0-9]{64}$/.test(row.terms_digest) || invite.terms_digest !== row.terms_digest
    || invite.quote_cents !== quote.total_cents || row.price_cents !== quote.total_cents
    || invite.deposit_cents !== quote.deposit_cents || row.deposit_cents !== quote.deposit_cents) return false;
  // PostgreSQL keeps microseconds. An acceptance after confirmation in the same millisecond is still too late.
  const micros = at => typeof at === 'string'
    ? Date.parse(at) * 1000 + Number((at.match(/\.(\d+)/)?.[1] || '').padEnd(6, '0').slice(3, 6)) : NaN;
  const accepted = micros(quote.accepted_at);
  return micros(invite.sent_at) <= accepted && accepted <= micros(row.confirmed_at);
}

/**
 * Private input to the combined closed-month comparison only. Its caller protects intersections,
 * complements and repeat reads across products. Never return, store or log the individual facts.
 * Confirmation is a status here. The transition actor isn't stored on Dispatch, so no confirmation
 * is attributed to a customer, an automatic action or a support decision.
 */
async function readDispatchMonth({ businessUserId, actorUserId, range }) {
  const business = String(businessUserId || '').toLowerCase();
  if (!isUuid(business) || !isUuid(actorUserId) || typeof range?.month !== 'string' || !/^\d{4}-\d{2}$/.test(range.month)) return null;
  const allowed = async () => {
    const access = await require('../businessActing').actingForBusiness({ businessUserId: business, actorUserId, permission: 'finance.view' });
    if (!access.ok) throw fail(access.status, access.code, access.error);
  };
  await allowed();
  const zone = await require('../businessInsights').timezoneOf(business, { fresh: true });
  const own = require('../businessStatement').monthRange(range.month, zone);
  if (!own || own.time_zone !== range.time_zone || own.from !== range.from || own.to !== range.to || !(Date.parse(own.to) <= Date.now())) return null;

  // Left joins keep a missing or ambiguous winner visible. Withhold the input rather than silently
  // reducing the cohort. No competing business, customer text or proof attachments are read.
  let count;
  const rows = await require('../businessMoney/shared').readAllRows(async (from, to) => {
    const page = await supabaseAdmin.from('Dispatch')
      .select('id, route_mode, status, confirmed_at, origin_user_id, accepted_fulfiller_id, linked_quote_id, terms_digest, price_cents, deposit_cents, '
        + 'winners:DispatchInvite(id, dispatch_id, candidate_type, candidate_id, status, sent_at, quote_id, terms_digest, quote_cents, deposit_cents), '
        + 'quote:BusinessQuote!linked_quote_id(id, business_user_id, customer_user_id, status, accepted_at, replaced_by_quote_id, total_cents, deposit_cents)',
      { count: 'exact' })
      .eq('dispatch_kind', 'service').eq('origin_type', 'user').in('route_mode', ['business_quote', 'direct_rebook'])
      .eq('accepted_fulfiller_type', 'business').eq('accepted_fulfiller_id', business).eq('winners.status', 'accepted')
      .in('status', ['confirmed', 'recorded']).gte('confirmed_at', own.from).lt('confirmed_at', own.to)
      .order('id').range(from, to);
    if (page.error || !Array.isArray(page.data) || !Number.isSafeInteger(page.count) || (count !== undefined && count !== page.count)) {
      throw unavailable('Could not verify the dispatch month.');
    }
    count = page.count;
    return page;
  });
  if (count !== rows.length || rows.some(row => !confirmedWinner(row, business))
    || new Set(rows.map(row => row.id)).size !== count || new Set(rows.map(row => row.linked_quote_id)).size !== count) return null;
  const minimum = Math.max(10, require('../place/densityReader').K_ANON_MIN);
  const enough = new Set(rows.map(row => row.origin_user_id)).size >= minimum;
  const facts = rows.map(row => ({
    businessUserId: business, id: `dispatch:${row.id}`, customerId: row.origin_user_id, at: row.confirmed_at,
    cells: ['dispatch:confirmed_service_quotes'],
    revision: crypto.createHash('sha256').update(JSON.stringify([
      row.status, row.route_mode, row.winners[0].id, row.winners[0].sent_at, row.terms_digest,
      row.linked_quote_id, row.quote.status, row.quote.accepted_at, row.price_cents, row.deposit_cents,
    ])).digest('hex'),
  }));
  await allowed();
  return { facts, count, value: {
    ...own, month_closed: true, currency: 'USD', min_distinct_customers: minimum, threshold_basis: 'linked_customer_accounts',
    counted: 'confirmed_service_dispatches', time_basis: 'confirmed_at', dispatches: enough ? count : null,
    not_measured: ['all_requests', 'conversion_rate', 'confirmation_actor', 'attribution', 'first_use', 'payments', 'incremental_sales'],
  } };
}

module.exports = {
  readDispatchMonth,
  payoutsPaused,
  pauseState,
  beingEnded,
  NOT_CHOSEN, termsDigest, inviteTerms, windowOfQuote, readQuotes, linkOf, accessWindow, quoteRequestId, openRequestId, closeChosenQuote, adopt,
  approveInDatabase, finishApproval, afterScheduled, cancelledNotices, reconcile,
  beforeAccept, quoteAccepted, quoteClosed, quoteReplaced,
};
