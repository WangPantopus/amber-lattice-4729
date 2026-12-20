'use strict';

/**
 * What happens to a dispatch after it is sent (Real-World Dispatch, Stage 2, Sub-Wave 2A): a business answers its
 * invite, the requester approves a quote, the work is done, confirmed, or called off.
 *
 *   respond     a business passes (silently: nothing the requester can read changes, then or later) or quotes with a
 *               real Wave C quote
 *   approve     the requester picks a quote: the three steps of quoteLink.js. Safe to repeat and safe to stop between.
 *   setAccess   the requester gives, changes or takes back how to get in; taking it back ends the access window at once
 *   status      the accepted business: on the way, done (with proof)
 *   complete    the requester confirms; the home's record is written (writeBack.js) and the dispatch is recorded
 *   attention   either side reports a problem: payouts not yet made are held, the Pantopus team is told
 *   cancel      the requester (freely until a deposit is paid) or the accepted business (its deposit refunded first)
 *
 * No money moves here. A deposit and the final bill are Wave C's invoices, paid, refunded and paid out by its rail;
 * this file asks Wave C (accept, call off, hold a payout) and moves the dispatch to match. Every status move is the
 * database's (`transition_dispatch`, `approve_dispatch_quote`).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');
const trades = require('./trades');
const scope = require('./scope');
const sealing = require('./sealing');
const candidates = require('./candidates');
const store = require('./store');
const notices = require('./notices');
const quoteLink = require('./quoteLink');
const views = require('./views');
const requests = require('./requests');
const { fail, notFound, unavailable, invalidState, notAvailable, validation, isUuid, same } = require('./errors');

const quotes = () => require('../quotes/quotes');
const invoicePayments = () => require('../businessMoney/invoicePayments');

const ACCESS_KINDS = ['exterior_only', 'porch_pickup', 'gate_code', 'smart_lock_token', 'person_present'];

// ── A business answers its invite ────────────────────────────

/** The invite and its dispatch, for someone who may answer it; the 404 otherwise (also for one already declined). */
async function inviteForCaller(user, inviteId, businessId) {
  // Acting for a business: settle team permission before looking up the invite so a wrong role cannot probe ids.
  const actingAs = businessId ? await views.candidateIdFor(user, businessId) : null;
  const invite = await store.readInvite(inviteId);
  if (!invite || invite.status === 'declined') throw notFound();
  if (businessId && !same(actingAs, invite.candidate_id)) throw notFound();
  const candidateId = actingAs || await views.candidateIdFor(user, invite.candidate_type === 'business' ? invite.candidate_id : null);
  if (!same(candidateId, invite.candidate_id)) throw notFound();
  const dispatch = await store.readDispatch(invite.dispatch_id);
  if (!dispatch) throw notFound();
  return { invite, dispatch };
}

const inviteClosed = (dispatchId) => fail(409, 'INVITE_CLOSED', 'This request is no longer open.', { dispatchId });

/**
 * One tap, no reason, private: the invite is `declined` and gone from the business's lists. Nothing the requester can
 * read changes (not a count, not a status, not the time anything happens), and nobody is told.
 */
async function decline({ user, inviteId, businessId = null }) {
  const { invite } = await inviteForCaller(user, inviteId, businessId);
  if (invite.status !== 'sent') throw inviteClosed(null);
  const { error } = await supabaseAdmin.from('DispatchInvite').update({ status: 'declined', responded_at: new Date().toISOString() })
    .eq('id', invite.id).eq('candidate_id', invite.candidate_id).eq('status', 'sent');
  if (error) throw unavailable();
  return { ok: true };
}

/** Wave C's send body from what the business answered: spec §5.2's keys, with the quote form's own beside them. */
function waveCBody(dispatch, invite, body, requestId, unlinked = null) {
  const total = Number(body.quote_cents);
  if (!Number.isInteger(total) || total < 100 || total > 2_500_000) throw validation('quote_cents', 'A quote can be $1.00 to $25,000.00.');
  const tax = Number(body.tax_cents || 0);
  if (!Number.isInteger(tax) || tax < 0 || tax >= total) throw validation('tax_cents', "That tax isn't right.");
  const title = String(body.title || dispatch.scope_packet?.category_label || 'Your request').replace(/\s+/g, ' ').trim().slice(0, 120);
  const lines = Array.isArray(body.line_items) && body.line_items.length
    ? body.line_items.map((line) => ({ description: String(line?.description || '').slice(0, 255), amount_cents: Number(line?.amount_cents), quantity: Number(line?.quantity || 1) }))
    : [{ description: title, amount_cents: total - tax, quantity: 1 }];
  if (lines.length > 20 || lines.some((line) => !line.description.trim() || !Number.isInteger(line.amount_cents) || line.amount_cents < 1 || !Number.isInteger(line.quantity) || line.quantity < 1)) {
    throw validation('line_items', 'Say what each line is for, and its price.');
  }
  if (lines.reduce((sum, line) => sum + line.amount_cents * line.quantity, 0) + tax !== total) {
    throw validation('quote_cents', 'The lines and the tax must add up to the price.');
  }
  const window = body.proposed_window == null ? null : scope.windowFrom(body.proposed_window, 'proposed_window');
  if (window && !window.start_at) throw validation('proposed_window', 'Choose a day and a time, or leave it out.');
  const minutes = window ? Math.round((Date.parse(window.end_at) - Date.parse(window.start_at)) / 60000) : null;
  if (minutes != null && (minutes < 15 || minutes > 10_080)) throw validation('proposed_window', 'A visit can be 15 minutes to 7 days.');
  const deposit = Number(body.deposit_cents || 0);
  if (!Number.isInteger(deposit) || deposit < 0) throw validation('deposit_cents', "That deposit isn't right.");
  // A changed answer replaces the quote the invite holds; or, for an invite not linked yet, the quote an earlier try
  // sent for it that is still open (its link was never written): never a second open quote for one invite.
  const replaces = invite.status === 'quoted' ? invite.quote_id : (unlinked?.id || null);
  return {
    customer_user_id: dispatch.origin_user_id,
    // The same answer sent twice is one quote; a changed answer is a new one that replaces the last. Always derived
    // from the invite (never the caller's): a quote that was sent and never linked is found again by it (quoteLink).
    client_request_id: replaces ? quoteLink.quoteRequestId(invite.id, replaces) : requestId,
    title,
    line_items: lines,
    tax_cents: tax,
    deposit_cents: deposit,
    start_at: window ? window.start_at : null,
    duration_min: minutes,
    note: String(body.quote_scope_notes || '').trim().slice(0, 1000) || null,
    expires_at: body.expires_at || null,
    replaces_quote_id: replaces,
  };
}

/**
 * A business quotes: a real Wave C quote goes to the requester (its card in their conversation, its own notice), the
 * invite keeps its terms and their digest, and the dispatch has offers to look at. A quote a business already sent
 * this same customer can be linked instead (`quote_id`). Sent again on an invite already quoted, it replaces the quote.
 * @returns {Promise<{ made: boolean, quoteId: string, dispatchId: string, inviteId: string }>}
 */
async function quote({ user, inviteId, businessId = null, body }) {
  let { invite, dispatch } = await inviteForCaller(user, inviteId, businessId);
  if (invite.candidate_type !== 'business') throw notAvailable();
  dispatch = await quoteLink.reconcile(dispatch);
  invite = await store.readInvite(invite.id);
  const open = store.OPEN_FOR_QUOTES.includes(dispatch.status) && !dispatch.accepted_fulfiller_id;
  const expired = invite.expires_at && Date.parse(invite.expires_at) <= Date.now();
  if (!open || !['sent', 'quoted'].includes(invite.status) || expired) throw inviteClosed(dispatch.id);
  // The firewall once more, at the moment of the quote: a licence that lapsed since the invite doesn't quote.
  if (dispatch.license_required && !(await candidates.licenceOf(invite.candidate_id, dispatch.scope_packet?.category || null)).active) {
    throw fail(422, 'LICENSE_REQUIRED', 'This job needs a business with an active licence.');
  }

  let sent;
  let made = true;
  if (body.quote_id) {
    if (!isUuid(body.quote_id)) throw notFound();
    sent = (await quoteLink.readQuotes([body.quote_id])).get(String(body.quote_id).toLowerCase());
    // Only this business's own open quote to this same customer; anything else is "not here".
    if (!sent || !same(sent.business_user_id, invite.candidate_id) || !same(sent.customer_user_id, dispatch.origin_user_id)
      || sent.status !== 'sent' || Date.parse(sent.expires_at) <= Date.now()) throw notFound();
    // One quote answers one request: a quote another open invite already holds is "not here" for this one.
    // (Also one let go with it: an undone approval puts that invite back with its quote.)
    const { data: held, error: heldError } = await supabaseAdmin.from('DispatchInvite').select('id').eq('quote_id', sent.id)
      .in('status', ['quoted', 'accepted', 'released']).neq('id', invite.id).limit(1);
    if (heldError) throw unavailable();
    if (held.length) throw notFound();
    // An invite already answered keeps its quote: to change the answer the quote itself is changed (a new price sent
    // here, or in the conversation), never swapped for another, which would leave the first open outside the request.
    if (invite.status === 'quoted' && invite.quote_id && !same(invite.quote_id, sent.id)) {
      throw fail(409, 'INVALID_STATE', 'You already answered this request with another quote. Change that quote, or take it back first.', { dispatchId: dispatch.id });
    }
    made = !same(invite.quote_id, sent.id);
  } else {
    // For an invite not answered yet: the request id this answer goes out under, and the open quote an earlier try
    // may have sent for it without its link being written.
    const pending = invite.status === 'quoted' ? null : await quoteLink.openRequestId(invite);
    const result = await quotes().send({
      businessId: invite.candidate_id,
      businessName: await invoicePayments().businessNameOf(invite.candidate_id),
      actorId: user.id,
      // A first answer goes out under the invite's own request id, or the next one when an earlier try's quote was
      // taken back (quoteLink.openRequestId): the business can always answer again.
      body: waveCBody(dispatch, invite, body, pending?.id || null, pending?.quote || null),
      // The requester chose to ask this business: it may quote a customer it has not met. Every other rule stands.
      invited: true,
    });
    sent = result.quote;
    made = result.made;
  }
  try {
    await store.transition(dispatch.id, ['routing', 'offers_ready'], 'offers_ready', {
      actor: 'candidate', actor_id: invite.candidate_id, invite: quoteLink.inviteTerms(dispatch.id, invite, sent),
    });
  } catch (err) {
    // The move may have gone through with only its answer lost: then the invite points at the quote, and that is that.
    const now = await store.readInvite(invite.id).catch(() => null);
    if (now && now.status === 'quoted' && same(now.quote_id, sent.id)) return { made, quoteId: sent.id, dispatchId: dispatch.id, inviteId: invite.id };
    // The quote went out and the invite doesn't point at it. Left open in the conversation it is still the request's:
    // an accept of it there, and the next read of the dispatch, link it first (by its request id, or through the
    // quote it replaced), and it is refused there if it can no longer join. So:
    //  - the request has moved on for good (a refusal, not a failure): the quote this call sent is taken back now;
    //  - anything else (a timeout, the database away): nothing is taken back. Taking back a quote that replaced the
    //    invite's own would leave both dead and cost the business its place; the next read follows or links it.
    const refused = Boolean(err.statusCode) && err.statusCode < 500;
    if (!body.quote_id && refused) {
      await quotes().withdraw({
        businessId: invite.candidate_id, businessName: await invoicePayments().businessNameOf(invite.candidate_id),
        quoteId: sent.id, actorId: user.id, expectedState: 'sent', fromDispatch: true,
      }).catch((failed) => logger.error('dispatch.unlinked_quote_not_withdrawn', { quoteId: sent.id, error: failed.message }));
    }
    if (['INVITE_CLOSED', 'NOT_FOUND', 'INVALID_STATE', 'ALREADY_APPROVED'].includes(err.code)) throw inviteClosed(dispatch.id);
    throw err;
  }
  return { made, quoteId: sent.id, dispatchId: dispatch.id, inviteId: invite.id };
}

// ── The requester approves ───────────────────────────────────

const { accessWindow } = quoteLink;

/** What the body says about access, checked; the note is sealed here and its words go no further. */
function accessColumns(dispatch, { accessKind = null, accessInstructions = null }) {
  const note = accessInstructions == null ? '' : String(accessInstructions).trim();
  if (accessKind != null && !ACCESS_KINDS.includes(accessKind)) throw validation('access_kind', 'Choose how they get in.');
  if (note && !accessKind) throw validation('access_kind', 'Choose how they get in.');
  if (note.length > sealing.MAX_NOTE) throw validation('access_instructions', `Keep this under ${sealing.MAX_NOTE} characters.`);
  // Without the key a note is refused before anything is written (fail closed); no note needs no key.
  if (note && !sealing.configured()) throw sealing.keyMissing();
  return { access_kind: accessKind, access_grant_encrypted: note ? sealing.seal(note, dispatch.id) : null };
}

/** Saves the access columns (never the status; the database allows these on a dispatch that is not closed). */
async function saveAccess(dispatch, columns, { open = false } = {}) {
  // Always for a dispatch somebody is chosen for; `open`: only while it is not booked yet (the approve path).
  const { data, error } = await supabaseAdmin.from('Dispatch').update(columns).eq('id', dispatch.id).eq('origin_user_id', dispatch.origin_user_id)
    .not('accepted_fulfiller_id', 'is', null)
    .in('status', open ? ['routing', 'offers_ready'] : ['offers_ready', 'scheduled', 'changed', 'in_motion']).select('*');
  if (error) {
    logger.error('dispatch.access_not_saved', { dispatchId: dispatch.id, error: error.message, code: error.code });
    throw unavailable();
  }
  return data?.[0] || null;
}

/**
 * POST /api/dispatch/:id/approve. Safe to repeat with the same body at any point, and safe to stop between any two
 * steps: every stop leaves the dispatch either not approved (nothing happened), approved and waiting for the deposit
 * (`pending_approval`; pay the same invoice, or cancel), or scheduled.
 * @returns {Promise<{ dispatchId: string, pay: { invoice_id, amount_cents, amount_text } | null }>}
 */
async function approve({ user, dispatchId, inviteId, termsDigest, accessKind = null, accessInstructions = null }) {
  let dispatch = await quoteLink.reconcile(await requests.own(dispatchId, user.id));
  if (dispatch.dispatch_kind !== 'service') throw notAvailable();
  if (!isUuid(inviteId)) throw notFound();
  if (typeof termsDigest !== 'string' || !/^[0-9a-f]{64}$/.test(termsDigest)) throw validation('terms_digest', 'Send the terms you were shown.');
  const invite = await store.readInvite(inviteId);
  // One answer for an invite that isn't this dispatch's, was declined, or was never quoted.
  if (!invite || !same(invite.dispatch_id, dispatch.id) || !['quoted', 'accepted'].includes(invite.status) || !invite.quote_id) {
    if (dispatch.accepted_fulfiller_id) throw fail(409, 'ALREADY_APPROVED', 'You already chose a quote for this request.', { dispatchId: dispatch.id });
    throw notFound();
  }
  const access = accessColumns(dispatch, { accessKind, accessInstructions });
  const alreadyOurs = invite.status === 'accepted' && same(dispatch.accepted_fulfiller_id, invite.candidate_id);
  if (!alreadyOurs && !store.OPEN_FOR_QUOTES.includes(dispatch.status)) throw invalidState(dispatch.id);
  // Asked again once the job is booked: it is booked, and nothing is written (never a note or a window, which the
  // requester may have taken back since). Asked again on a dispatch that has moved past that, or is over: not here.
  if (alreadyOurs && dispatch.status !== 'offers_ready') {
    if (dispatch.status === 'scheduled' && invite.terms_digest === termsDigest) return { dispatchId: dispatch.id, pay: null };
    throw invalidState(dispatch.id);
  }
  if (invite.terms_digest !== termsDigest) throw fail(409, 'TERMS_CHANGED', 'The terms changed since you looked. Check them and approve again.', { dispatchId: dispatch.id });

  const quote = (await quoteLink.readQuotes([invite.quote_id])).get(String(invite.quote_id).toLowerCase());
  if (!quote) throw fail(409, 'TERMS_CHANGED', "That quote isn't open any more. Check what is.", { dispatchId: dispatch.id });
  // Asked before anything is bound: a business that can't take a card can't be paid a deposit.
  if (!alreadyOurs && quote.deposit_cents > 0 && !(await require('../businessMoney/shared').payoutAccountReady(quote.business_user_id))) {
    throw fail(409, 'CANNOT_RECEIVE', "This business can't take card payments right now, so its deposit can't be paid. Choose another quote, or ask them to set up payouts.", { dispatchId: dispatch.id });
  }

  // Asked before anything is bound, too: for a deposit quote, a time somebody else just took (Wave C tells the business
  // to send another; a no-deposit quote accepts and books its visit on Wave C's own rule without a deposit notice).
  if (!alreadyOurs && quote.status === 'sent' && quote.deposit_cents > 0 && quote.start_at) {
    await quotes().checkVisitFree(quote).catch((err) => { throw Object.assign(err, { dispatchId: dispatch.id }); });
  }

  // Step 1: the database binds the digest, accepts this invite and closes the others, under the dispatch's lock.
  const approved = await quoteLink.approveInDatabase(dispatch, invite, termsDigest);
  dispatch = approved.dispatch;
  // The note, sealed, and the window it opens in: saved before any money moves, so a deposit that finishes with the
  // app closed still ends in a scheduled dispatch that has its note. Only while the job is not booked yet.
  //  - A new approval (not a repeat) always gets its own note and its own window, from this call alone: whatever was
  //    saved for an earlier choice (another business, another day) is never carried over to this one (D2-INV-2).
  //  - A repeat only fills access when no window was written yet (a first try stopped before saveAccess, or an approval
  //    started from chat): once set (including revoked via setAccess, which sets access_expires_at = now), never re-sealed.
  if (['routing', 'offers_ready'].includes(dispatch.status)) {
    if (!approved.replayed || !dispatch.access_expires_at) {
      dispatch = (await saveAccess(dispatch, { ...access, ...accessWindow(dispatch) }, { open: true })) || dispatch;
    }
  }

  // Step 2: Wave C's accept (its own lock, its own check of the total). With a deposit, the invoice to pay.
  let pay = null;
  if (!['accepted', 'done'].includes(quote.status)) {
    try {
      pay = await quotes().accept({ quoteId: quote.id, customerId: user.id, expectedTotalCents: invite.quote_cents, fromDispatch: true });
    } catch (err) {
      // The quote moved under the approval (changed, taken back, run out): the dispatch follows, and the requester looks again.
      if (['QUOTE_CHANGED', 'QUOTE_EXPIRED', 'QUOTE_CLOSED'].includes(err.code)) {
        await quoteLink.reconcile(await store.readDispatch(dispatch.id));
        throw fail(409, 'TERMS_CHANGED', "That quote isn't open any more. Check what is.", { dispatchId: dispatch.id });
      }
      throw Object.assign(err, { dispatchId: err.statusCode === 409 ? dispatch.id : undefined });
    }
  }
  // Step 3: accepted (no deposit, or one already paid): scheduled now. A deposit still to pay finishes it when it lands.
  if (!pay) await quoteLink.finishApproval(dispatch.id);
  return { dispatchId: dispatch.id, pay };
}

/**
 * POST /api/dispatch/:id/access. The requester gives or changes how to get in, or (`revoke`) takes it back: the note
 * is wiped and the access window ends now, so the address locks too, without cancelling anything.
 */
async function setAccess({ user, dispatchId, accessKind = null, accessInstructions = null, revoke = false }) {
  const dispatch = await quoteLink.reconcile(await requests.own(dispatchId, user.id));
  if (!['offers_ready', 'scheduled', 'changed', 'in_motion'].includes(dispatch.status) || !dispatch.accepted_fulfiller_id) throw invalidState(dispatch.id);
  // Nothing saved (the dispatch moved on in the same moment): said so, never answered as done. A note that was
  // meant to be taken back and wasn't must not read as taken back.
  const moved = () => invalidState(dispatch.id);
  if (revoke) {
    if (!(await saveAccess(dispatch, { access_kind: null, access_grant_encrypted: null, access_expires_at: new Date().toISOString() }))) throw moved();
    return { dispatchId: dispatch.id };
  }
  if (!accessKind) throw validation('access_kind', 'Choose how they get in.');
  let window = accessWindow(dispatch);
  // The job ran past its day (the computed window is over): giving access again opens it from now, for a day.
  if (Date.parse(window.access_expires_at) <= Date.now()) {
    window = { access_valid_from: new Date().toISOString(), access_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() };
  }
  // A window that was ended on purpose is opened again by giving access again.
  if (!(await saveAccess(dispatch, { ...accessColumns(dispatch, { accessKind, accessInstructions }), ...window }))) throw moved();
  return { dispatchId: dispatch.id };
}

// ── The work ─────────────────────────────────────────────────

/** The dispatch, for the caller acting as its accepted fulfiller; the 404 otherwise. */
/** The business a caller acted for as the accepted fulfiller (for the answer's read); null for a person. */
const actedFor = (dispatch) => (dispatch.accepted_fulfiller_type === 'business' ? dispatch.accepted_fulfiller_id : null);

async function asFulfiller(user, dispatchId, businessId, permission = 'quotes.manage', { row = null, actingAs = null } = {}) {
  // Acting for a business: settle team permission before reading the dispatch so a wrong role gets 403 uniformly, never
  // an existence oracle (403 on a real id vs 404 on a missing one).
  const resolved = actingAs || (businessId ? await views.candidateIdFor(user, businessId, permission) : null);
  const dispatch = row || await store.readDispatch(dispatchId);
  if (!dispatch || !dispatch.accepted_fulfiller_id) throw notFound();
  if (businessId && !same(resolved, dispatch.accepted_fulfiller_id)) throw notFound();
  const candidateId = resolved || await views.candidateIdFor(user, dispatch.accepted_fulfiller_type === 'business' ? dispatch.accepted_fulfiller_id : null, permission);
  if (!same(candidateId, dispatch.accepted_fulfiller_id)) throw notFound();
  return dispatch;
}

/** POST /api/dispatch/:id/status. The accepted business says it is on the way, or done (with what it wants to show). */
async function status({ user, dispatchId, businessId = null, status: to, completionProof = null }) {
  let dispatch = await quoteLink.reconcile(await asFulfiller(user, dispatchId, businessId));
  if (!['in_motion', 'reported_done'].includes(to)) throw validation('status', 'Choose on the way or done.');
  const actor = { actor: 'fulfiller', actor_id: dispatch.accepted_fulfiller_id };
  if (to === 'in_motion') {
    const moved = await store.transition(dispatch.id, ['scheduled'], 'in_motion', actor);
    dispatch = moved.dispatch;
    if (!moved.replayed) {
      await notices.toRequester(dispatch, { type: 'dispatch_status', title: 'On the way', body: `${notices.what(dispatch)}: they are on the way.`,
        metadata: { dispatch_id: dispatch.id, status: 'in_motion' }, idempotencyKey: `dispatch-in-motion:${dispatch.id}` });
    }
    return { dispatchId: dispatch.id, actedFor: actedFor(dispatch) };
  }
  const notes = completionProof?.notes == null ? null : String(completionProof.notes).trim().slice(0, 1000) || null;
  const media = await scope.ownPhotos(completionProof?.media_file_ids || [], user.id, 'completion_proof.media_file_ids');
  const moved = await store.transition(dispatch.id, ['scheduled', 'in_motion'], 'reported_done', {
    ...actor,
    completion_proof: { notes, media_file_ids: media.map((photo) => photo.id), reported_at: new Date().toISOString(), reported_by: user.id },
  });
  if (!moved.replayed) {
    await notices.toRequester(moved.dispatch, { type: 'dispatch_status', title: 'Marked done', body: `${notices.what(dispatch)}: confirm when you've looked.`,
      metadata: { dispatch_id: dispatch.id, status: 'reported_done' }, idempotencyKey: `dispatch-done:${dispatch.id}` });
  }
  return { dispatchId: dispatch.id, actedFor: actedFor(dispatch) };
}

/**
 * The home's record for a confirmed dispatch (writeBack.js), then `confirmed → recorded`. Run right after a confirm and
 * again by any read while the dispatch is still `confirmed`: the write-back finds its own earlier row. Never throws.
 */
async function record(dispatch) {
  if (dispatch.status !== 'confirmed') return dispatch;
  try {
    const written = await require('./writeBack').writeBack({ dispatch, actorId: dispatch.origin_user_id });
    // The stub records nothing: the dispatch waits, confirmed, for the real write-back.
    if (written?.skipped === 'stub') return dispatch;
    const moved = await store.transition(dispatch.id, ['confirmed'], 'recorded', { actor: 'system', ...(written?.home_log_id ? { home_log_id: written.home_log_id } : {}) });
    return moved.dispatch;
  } catch (err) {
    logger.warn('dispatch.write_back_skipped', { dispatchId: dispatch.id, error: err.message });
    return dispatch;
  }
}

const RELEASE_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * A job its requester confirmed holds no payout back: whatever "Something's wrong" held (payout_after 'infinity') goes
 * out 48 hours from now, as Wave C releases a payment it held. Run at the confirm, at every confirm again, and by any
 * read while the dispatch is confirmed or recorded (views.upToDate), so one failed write never leaves a business's
 * money held on a job that reads Done. Only payments still held are touched. Never throws.
 */
async function releaseAfterConfirm(dispatch) {
  try {
    if (!dispatch.linked_quote_id || !['confirmed', 'recorded'].includes(dispatch.status)) return;
    if (!dispatch.confirmed_at || Date.now() - Date.parse(dispatch.confirmed_at) > RELEASE_LOOKBACK_MS) return;
    const [deposit, bill] = await Promise.all([
      quotes().depositPaymentOf(dispatch.linked_quote_id, { strict: true }), quotes().billPaymentOf(dispatch.linked_quote_id, { strict: true }),
    ]);
    await quotes().releaseHeld([deposit, bill]);
  } catch (err) {
    logger.error('dispatch.hold_not_released', { dispatchId: dispatch.id, error: err.message });
  }
}

/**
 * POST /api/dispatch/:id/confirm. The requester confirms the work. No money moves here in 2A: the final bill is Wave
 * C's and arrives as any bill does. Confirming a dispatch that needed attention ends the hold on its payouts.
 */
async function complete({ user, dispatchId }) {
  let dispatch = await quoteLink.reconcile(await requests.own(dispatchId, user.id));
  if (dispatch.dispatch_kind !== 'service') throw notAvailable();
  if (['confirmed', 'recorded'].includes(dispatch.status)) {
    // Confirmed already: what a first try left undone is done now (a payout still held; the home's record).
    await releaseAfterConfirm(dispatch);
    return { dispatchId: (await record(dispatch)).id };
  }
  const held = dispatch.status === 'needs_attention';
  // The status first, then the release: the other order would let money move while the dispatch still says paused.
  const moved = await store.transition(dispatch.id, held ? ['needs_attention'] : ['scheduled', 'in_motion', 'reported_done'], 'confirmed', { actor: 'origin', actor_id: user.id });
  dispatch = moved.dispatch;
  await releaseAfterConfirm(dispatch);
  if (!moved.replayed && dispatch.accepted_fulfiller_id) {
    await notices.toTeam(dispatch.accepted_fulfiller_id, {
      type: 'dispatch_status', title: 'The customer confirmed the work', body: `${notices.what(dispatch)}${notices.where(dispatch)} is confirmed.`,
      link: notices.businessLink(dispatch.accepted_fulfiller_id, dispatch.id), metadata: { dispatch_id: dispatch.id, business_id: dispatch.accepted_fulfiller_id, status: 'confirmed' },
      idempotencyKeyPrefix: `dispatch-confirmed:${dispatch.id}`,
    });
  }
  await record(dispatch);
  return { dispatchId: dispatch.id };
}

// ── A problem ────────────────────────────────────────────────

/** Who the caller is to a dispatch that has a fulfiller: its requester, or (acting for) its accepted business. */
async function partyOf(user, dispatchId, businessId, permission = 'quotes.manage') {
  const actingAs = businessId ? await views.candidateIdFor(user, businessId, permission) : null;
  const row = await store.readDispatch(dispatchId);
  if (!row) throw notFound();
  if (same(row.origin_user_id, user.id) && !businessId) return { dispatch: row, side: 'requester' };
  return { dispatch: await asFulfiller(user, dispatchId, businessId, permission, { row, actingAs }), side: 'business' };
}

/**
 * POST /api/dispatch/:id/attention. Either side says something is wrong. Every payment of the job not yet paid out is
 * held (Wave C's own hold), the Pantopus team is told (ids only), and the other side hears. It can't freeze money
 * already paid out, and it refunds nothing by itself. It takes no words: what is wrong is written to the team at the
 * address the answer carries (`attention.support_url`), never kept here, logged or sent to a model.
 */
async function attention({ user, dispatchId, businessId = null }) {
  const party = await partyOf(user, dispatchId, businessId);
  const dispatch = await quoteLink.reconcile(party.dispatch);
  const from = ['scheduled', 'changed', 'in_motion', 'reported_done'];
  if (dispatch.status !== 'needs_attention' && !from.includes(dispatch.status)) throw invalidState(dispatch.id);
  // Held before the status moves, so a failure never leaves "needs attention" with payouts going out. Asked again on
  // a dispatch that already needs attention, the hold is taken again (it is safe to repeat): a first try whose move
  // went through with its answer lost is put right by the second.
  const hold = dispatch.linked_quote_id ? await quotes().holdPayouts(dispatch.linked_quote_id) : { ok: true, previous: [] };
  if (!hold.ok) throw unavailable("We couldn't pause this job. Please try again.");
  if (dispatch.status === 'needs_attention') return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
  let moved;
  try {
    moved = await store.transition(dispatch.id, from, 'needs_attention', party.side === 'requester'
      ? { actor: 'origin', actor_id: user.id } : { actor: 'fulfiller', actor_id: dispatch.accepted_fulfiller_id });
  } catch (err) {
    // Given back only when the dispatch really isn't paused: a move that went through with its answer lost keeps the hold.
    const now = await store.readDispatch(dispatch.id).catch(() => null);
    if (now && now.status !== 'needs_attention') await quotes().restorePayouts(hold.previous);
    throw err;
  }
  if (moved.replayed) return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
  // The team hears ids and the side that asked: never an address, a name or what was typed.
  void require('../alertingService').sendAlert({
    severity: 'warning',
    title: 'A dispatch needs attention',
    message: `Reported by the ${party.side}. Payouts of its quote are held. They were sent to write to support.`,
    metadata: { dispatch_id: dispatch.id, quote_id: dispatch.linked_quote_id || null, reported_by_side: party.side, reported_by: user.id },
    dedup_key: `dispatch-attention:${dispatch.id}`,
  }).catch((err) => logger.warn('dispatch.attention_alert_failed', { dispatchId: dispatch.id, error: err.message }));
  const text = { type: 'dispatch_attention', title: 'A problem was reported', body: "We've paused this job and told the Pantopus team." };
  if (party.side === 'requester' && dispatch.accepted_fulfiller_id) {
    await notices.toTeam(dispatch.accepted_fulfiller_id, { ...text, link: notices.businessLink(dispatch.accepted_fulfiller_id, dispatch.id),
      metadata: { dispatch_id: dispatch.id, business_id: dispatch.accepted_fulfiller_id }, idempotencyKeyPrefix: `dispatch-attention:${dispatch.id}` });
  } else if (party.side === 'business') {
    await notices.toRequester(dispatch, { ...text, idempotencyKey: `dispatch-attention:${dispatch.id}` });
  }
  return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
}

// ── Calling it off ───────────────────────────────────────────

/**
 * POST /api/dispatch/:id/cancel.
 *  - The requester, before anyone is scheduled: free. Nobody's Wave C quote is closed by it but the one they had
 *    chosen and not yet paid for (its pending deposit can't be paid afterwards). A deposit that went through in that
 *    moment stands: the dispatch is scheduled and the answer is the next line's.
 *  - The requester, once scheduled: free while no deposit is paid. With one paid, the deposit is the business's to
 *    refund (Wave C's rule): 409 DEPOSIT_PAID with the two ways on (message the business; report a problem).
 *  - The accepted business, while scheduled or on the way: Wave C's own call-off, the deposit refunded in full first.
 */
async function cancel({ user, dispatchId, businessId = null }) {
  const party = await partyOf(user, dispatchId, businessId).catch(async (err) => {
    // A dispatch with nobody accepted has only its requester.
    if (err.code !== 'NOT_FOUND') throw err;
    return { dispatch: await requests.own(dispatchId, user.id), side: 'requester' };
  });
  let dispatch = await quoteLink.reconcile(party.dispatch);
  if (dispatch.status === 'cancelled') return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
  const quote = dispatch.linked_quote_id ? (await quoteLink.readQuotes([dispatch.linked_quote_id])).get(String(dispatch.linked_quote_id).toLowerCase()) : null;

  if (party.side === 'business') {
    if (!['scheduled', 'changed', 'in_motion'].includes(dispatch.status)) throw invalidState(dispatch.id);
    if (quote && quote.status === 'accepted') {
      // Wave C calls the job off: its deposit goes back in full first, and that needs whoever handles the money.
      await quotes().withdraw({
        businessId: dispatch.accepted_fulfiller_id, businessName: await invoicePayments().businessNameOf(dispatch.accepted_fulfiller_id),
        quoteId: quote.id, actorId: user.id, expectedState: 'accepted', fromDispatch: true,
      });
    } else if (quote && quote.status === 'done') {
      throw fail(409, 'QUOTE_PAID', 'This job is paid in full. Refund its payments first.', { dispatchId: dispatch.id });
    }
    const moved = await store.transition(dispatch.id, ['scheduled', 'changed', 'in_motion'], 'cancelled', { actor: 'fulfiller', actor_id: dispatch.accepted_fulfiller_id });
    // Wave C told the customer that the job is off (and what came back); with no quote, the dispatch tells them.
    if (!moved.replayed && !quote) await quoteLink.cancelledNotices(moved.dispatch, { by: 'business' });
    return { dispatchId: dispatch.id, actedFor: actedFor(dispatch) };
  }

  if (['drafting', 'routing', 'offers_ready'].includes(dispatch.status)) {
    if (quote && dispatch.accepted_fulfiller_id) {
      // A chosen quote: the dispatch is cancelled for free only once Wave C has really closed that quote, which voids
      // its deposit invoice under the quote's own lock. Whatever else Wave C answers (the deposit is paid, a payment is
      // going through, it couldn't check), nothing is cancelled: a paid deposit never ends on a cancelled dispatch.
      const closed = await quoteLink.closeChosenQuote(dispatch, quote, { customerId: user.id });
      if (!closed) {
        dispatch = (await quoteLink.finishApproval(dispatch.id)) || await store.readDispatch(dispatch.id);
        if (['drafting', 'routing', 'offers_ready'].includes(dispatch.status)) {
          throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment for this is going through right now. Try again in a moment.', { dispatchId: dispatch.id });
        }
      }
    }
    if (['drafting', 'routing', 'offers_ready'].includes(dispatch.status)) {
      await store.transition(dispatch.id, ['drafting', 'routing', 'offers_ready'], 'cancelled', { actor: 'origin', actor_id: user.id });
      return { dispatchId: dispatch.id };
    }
  }
  if (!['scheduled', 'changed', 'in_motion'].includes(dispatch.status)) throw invalidState(dispatch.id);
  // The quote as Wave C holds it NOW (it may have been accepted a moment ago, above): a scheduled job is never
  // cancelled for free on what was read before.
  const job = dispatch.linked_quote_id ? (await quoteLink.readQuotes([dispatch.linked_quote_id])).get(String(dispatch.linked_quote_id).toLowerCase()) : null;
  if (dispatch.linked_quote_id && !job) throw unavailable();
  if (job && ['accepted', 'done'].includes(job.status)) {
    try {
      // Refused by Wave C when a deposit is paid: giving it back is the business's.
      if (job.status === 'done') throw fail(409, 'DEPOSIT_PAID', 'paid');
      await quotes().customerCancel({ quoteId: job.id, customerId: user.id, fromDispatch: true });
    } catch (err) {
      // A bill is out for the job: taking that back isn't the customer's to do either.
      if (err.code === 'not_allowed') {
        throw fail(409, 'INVALID_STATE', "The business has sent its bill for this job. Message them, or tell us there's a problem.", { dispatchId: dispatch.id, room_id: job.room_id || null });
      }
      // A deposit recorded between Wave C's read and its close is refused there ("Refund the deposit first"): the same answer.
      if (!['DEPOSIT_PAID', 'QUOTE_ALREADY_ACCEPTED'].includes(err.code)) throw Object.assign(err, { dispatchId: err.statusCode === 409 ? dispatch.id : undefined });
      const paid = job.status === 'done' ? job.total_cents : job.deposit_cents;
      throw fail(409, 'DEPOSIT_PAID',
        `You paid ${money(paid)} for this job, so the business cancels it and refunds you. Message them, or tell us there's a problem.`,
        { dispatchId: dispatch.id, room_id: job.room_id || null, paid_text: money(paid), doors: ['message_business', 'attention'] });
    }
  }
  const moved = await store.transition(dispatch.id, ['scheduled', 'changed', 'in_motion'], 'cancelled', { actor: 'origin', actor_id: user.id });
  if (!moved.replayed && !job) await quoteLink.cancelledNotices(moved.dispatch, { by: 'requester' });
  return { dispatchId: dispatch.id };
}

module.exports = { decline, quote, approve, setAccess, status, complete, record, releaseAfterConfirm, attention, cancel, ACCESS_KINDS, trades };
