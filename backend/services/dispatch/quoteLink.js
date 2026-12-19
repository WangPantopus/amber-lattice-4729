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
async function linkOf(quoteId, { strict = false } = {}) {
  if (!isUuid(quoteId)) return null;
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*').eq('quote_id', quoteId).limit(2);
  if (error) {
    if (NO_TABLE.has(error.code)) return null;
    logger.warn('dispatch.quote_link_unread', { quoteId, error: error.message });
    if (strict) throw unavailable("Couldn't check this right now. Please try again.");
    return null;
  }
  const invite = (data || []).find((row) => ['quoted', 'accepted'].includes(row.status)) || data?.[0] || null;
  if (!invite) return null;
  const dispatch = await store.readDispatch(invite.dispatch_id).catch((err) => {
    if (strict) throw err;
    return null;
  });
  if (!dispatch) return null;
  return { invite, dispatch, live: LIVE.includes(dispatch.status) && ['quoted', 'accepted'].includes(invite.status) };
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
      return quotes.decline({ quoteId: invite.quote_id, customerId: dispatch.origin_user_id, reason: NOT_CHOSEN, fromDispatch: true }).catch((err) => {
        if (!(err.statusCode < 500)) logger.warn('dispatch.sibling_quote_not_closed', { dispatchId: dispatch.id, error: err.message });
      });
    }));
  } catch (err) {
    logger.warn('dispatch.after_scheduled_skipped', { dispatchId: dispatch.id, error: err.message });
  }
}

/** The invite follows its quote's newest row (a replace): the same move a first quote makes, with the new digest. */
async function follow(dispatch, invite, fresh) {
  const moved = await store.transition(dispatch.id, ['routing', 'offers_ready'], 'offers_ready', {
    actor: 'candidate', actor_id: invite.candidate_id, invite: inviteTerms(dispatch.id, invite, fresh),
  });
  if (moved.unapproved) {
    await notices.toRequester(moved.dispatch, {
      type: 'dispatch_status', title: 'The quote you chose changed', body: 'Look at the new terms and approve them if they work for you.',
      metadata: { dispatch_id: dispatch.id, status: 'offers_ready' }, idempotencyKey: `dispatch-terms-changed:${fresh.id}`,
    });
  }
  return moved.dispatch;
}

/** A plain close of an invite that is still open (the database allows sent|quoted → declined|expired). */
async function closeInvite(invite, status) {
  const { error } = await supabaseAdmin.from('DispatchInvite').update({ status, responded_at: new Date().toISOString() })
    .eq('id', invite.id).in('status', ['sent', 'quoted']);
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
 * A scheduled dispatch whose job was called off in Wave C itself (the business cancelled it from the quote or the
 * visit, its deposit went back by the deadline, the customer called an unscheduled job off) is cancelled with it.
 * Wave C has already told both sides about the job; the dispatch adds no second notice.
 */
async function cancelWithJob(dispatch) {
  const from = ['scheduled', 'changed', 'in_motion'];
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
async function settleInvite(dispatch, invite, quote, newer) {
  const approved = invite.status === 'accepted';
  const working = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'].includes(dispatch.status);
  if (!quote) return false;
  if (quote.status === 'replaced' && newer && newer.status === 'sent' && !working) {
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
    if (approved && quote.status === 'withdrawn' && ['scheduled', 'changed', 'in_motion'].includes(dispatch.status)) {
      await cancelWithJob(dispatch);
      return true;
    }
    return false;
  }
  if (approved) {
    // Chosen, not yet scheduled, and the quote is gone with no new one: the others were already let go, so this
    // request can't go on. The requester is told, and asks again.
    const moved = await store.transition(dispatch.id, ['routing', 'offers_ready'], 'cancelled', { actor: 'system' });
    if (!moved.replayed) {
      await notices.toRequester(moved.dispatch, {
        type: 'dispatch_cancelled', title: 'The quote you chose is no longer open',
        body: quote.status === 'declined' ? 'This request was closed. You can ask again any time.'
          : expired ? "The quote you chose ran out before it was booked. You weren't charged. You can ask again any time."
            : "The business took its quote back before it was booked. You weren't charged. You can ask again any time.",
        idempotencyKey: `dispatch-quote-gone:${dispatch.id}`,
      });
    }
    return true;
  }
  // A quote taken back, passed on, or run out before anyone was chosen simply leaves the list.
  await closeInvite(invite, quote.status === 'withdrawn' ? 'declined' : 'expired');
  await backToRouting(dispatch.id);
  return true;
}

/**
 * Puts a dispatch in step with Wave C and the clock before it is read: quotes replaced, taken back, accepted or run
 * out; an approval whose last step never ran; a routing window that ended with no quote. Never throws: a dispatch that
 * can't be brought up to date is answered as it is (and tried again on the next read).
 * @returns {Promise<object>} the Dispatch row as it is now
 */
async function reconcile(dispatch) {
  try {
    if (!LIVE.includes(dispatch.status)) return dispatch;
    let moved = false;
    const invites = await store.invitesOf([dispatch.id]);
    const linked = invites.filter((invite) => invite.quote_id && ['quoted', 'accepted'].includes(invite.status));
    if (linked.length) {
      const quotes = await readQuotes(linked.map((invite) => invite.quote_id));
      const replacedBy = [...quotes.values()].map((quote) => quote.replaced_by_quote_id).filter(Boolean);
      const newest = replacedBy.length ? await newestOf(replacedBy) : new Map();
      for (const invite of linked) {
        const quote = quotes.get(String(invite.quote_id).toLowerCase());
        const newer = quote?.replaced_by_quote_id ? newest.get(String(quote.replaced_by_quote_id).toLowerCase()) : null;
        if (await settleInvite(dispatch, invite, quote, newer)) moved = true;
      }
    }
    // Scheduled, and a business that was let go still holds an open quote: the step that tells them never ran.
    if (dispatch.status === 'scheduled') {
      const letGo = invites.filter((invite) => invite.status === 'released' && invite.quote_id);
      const open = letGo.length ? [...(await readQuotes(letGo.map((invite) => invite.quote_id))).values()] : [];
      if (open.some((quote) => quote.status === 'sent' && Date.parse(quote.expires_at) > Date.now())) await afterScheduled(dispatch);
    }
    let now = moved ? await store.readDispatch(dispatch.id) : dispatch;
    // The window to answer ended with nobody having quoted: nobody could take it. (With a quote in hand it stays open.)
    if (now?.status === 'routing' && now.routing_expires_at && Date.parse(now.routing_expires_at) <= Date.now()) {
      const done = await store.transition(now.id, ['routing'], 'unfilled', { actor: 'system' });
      if (!done.replayed) await notices.unfilled(done.dispatch);
      now = done.dispatch;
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
async function beforeAccept(quote) {
  const link = await linkOf(quote.id, { strict: true });
  if (!link) return;
  const { invite, dispatch } = link;
  if (!link.live) {
    // Let go because the requester chose another business: that choice stands until the dispatch is over.
    if (invite.status === 'released' && LIVE.includes(dispatch.status) && dispatch.accepted_fulfiller_id && !same(dispatch.accepted_fulfiller_id, invite.candidate_id)) {
      throw fail(409, 'ALREADY_APPROVED', 'You already chose another quote for this request.', { quoteId: quote.id });
    }
    return;
  }
  if (!same(invite.quote_id, quote.id) || !invite.terms_digest) return;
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

/** A quote was accepted (at once, or its deposit was paid): its dispatch, if approved and waiting, is scheduled. Never throws. */
async function quoteAccepted(quote) {
  try {
    const link = await linkOf(quote.id);
    if (link?.live && link.invite.status === 'accepted') await finishApproval(link.dispatch.id);
  } catch (err) {
    logger.warn('dispatch.accept_follow_skipped', { quoteId: quote?.id, error: err.message });
  }
}

/** A quote was withdrawn, declined or called off: its invite and dispatch follow. Never throws. */
async function quoteClosed(quote) {
  try {
    const link = await linkOf(quote.id);
    if (!link?.live) return;
    const fresh = (await readQuotes([quote.id])).get(String(quote.id).toLowerCase());
    await settleInvite(link.dispatch, link.invite, fresh || quote, null);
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

module.exports = {
  NOT_CHOSEN, termsDigest, inviteTerms, windowOfQuote, readQuotes, linkOf, accessWindow,
  approveInDatabase, finishApproval, afterScheduled, cancelledNotices, reconcile,
  beforeAccept, quoteAccepted, quoteClosed, quoteReplaced,
};
