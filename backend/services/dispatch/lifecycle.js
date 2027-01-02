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
 *   complete    the requester confirms; the business contact and the dispatch are recorded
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
const homes = require('./homes');
const requests = require('./requests');
const afterDone = require('./afterDone');
const { fail, notFound, unavailable, invalidState, notAvailable, validation, isUuid, same } = require('./errors');

const quotes = () => require('../quotes/quotes');
const payments = () => require('./payments');
// A dispatch whose money is on the dispatch rail (paid help, a Crew Day; Sub-Wave 2B), not a Wave C quote's.
// Only the modes that carry money there: a free favor or a request put to businesses is never on it, whatever a
// draft held before it was sent that way.
const RAIL_MODES = ['individual_paid', 'crew_day'];
const onRail = (dispatch) => !dispatch.linked_quote_id && Boolean(dispatch.payment_id || dispatch.deposit_payment_id)
  && (RAIL_MODES.includes(dispatch.route_mode) || dispatch.dispatch_kind === 'item');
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
/**
 * POST /api/dispatch/invites/:inviteId/preview. What the invited business would get for a price on this invite,
 * before it sends anything: Wave C's own preview and fee rule, priced for the requester the quote would go to. The
 * business never learns who that is: the server fills the customer in and the answer names nobody (it says only
 * whose customer the fee rule takes them for, as the quote itself will once it is sent). Nothing is written.
 * A Crew Day's price is on the dispatch rail: priced there.
 * @returns {Promise<object>} `{ quote, payouts_ready, ... }` as Wave C's preview answers it
 */
async function preview({ user, inviteId, businessId = null, body }) {
  const { invite, dispatch } = await inviteForCaller(user, inviteId, businessId);
  if (invite.candidate_type !== 'business') throw notAvailable();
  const open = store.OPEN_FOR_QUOTES.includes(dispatch.status) && !dispatch.accepted_fulfiller_id;
  const expired = invite.expires_at && Date.parse(invite.expires_at) <= Date.now();
  if (!open || !['sent', 'quoted'].includes(invite.status) || expired) throw inviteClosed(dispatch.id);
  if (dispatch.route_mode === 'crew_day') {
    const total = Number(body.quote_cents);
    if (!Number.isInteger(total) || total < payments().MIN_CENTS || total > payments().MAX_CENTS) throw validation('quote_cents', "That price isn't right.");
    const priced = await payments().priceFor({ role: 'price', amountCents: total, payeeId: invite.candidate_id });
    return {
      quote: {
        customer_pays_cents: total, customer_pays_text: money(total),
        fee_pct: Number(priced.fee_pct), pantopus_fee_cents: priced.fee_cents, pantopus_fee_text: money(priced.fee_cents),
        card_fee_cents: 0, card_fee_text: money(0), card_fee_note: 'Pantopus pays the card fee',
        you_get_cents: priced.payee_gets_cents, you_get_text: money(priced.payee_gets_cents),
        deposit_cents: 0, deposit_text: null,
      },
      payouts_ready: await payments().payeeReady(invite.candidate_id),
    };
  }
  const shaped = waveCBody(dispatch, invite, body, null);
  return quotes().preview(invite.candidate_id, {
    customer_user_id: dispatch.origin_user_id, line_items: shaped.line_items, tax_cents: shaped.tax_cents, deposit_cents: shaped.deposit_cents,
  });
}

async function quote({ user, inviteId, businessId = null, body }) {
  let { invite, dispatch } = await inviteForCaller(user, inviteId, businessId);
  if (invite.candidate_type !== 'business') throw notAvailable();
  dispatch = await quoteLink.reconcile(dispatch);
  invite = await store.readInvite(invite.id);
  const open = store.OPEN_FOR_QUOTES.includes(dispatch.status) && !dispatch.accepted_fulfiller_id;
  const expired = invite.expires_at && Date.parse(invite.expires_at) <= Date.now();
  if (!open || !['sent', 'quoted'].includes(invite.status) || expired) throw inviteClosed(dispatch.id);
  // The firewall once more, at the moment of the quote: a licence that lapsed since the invite doesn't quote. For
  // every trade the request names, as the router asked.
  const needed = trades.tradesToLicense(dispatch.scope_packet?.category || null, dispatch.scope_packet?.prompt, dispatch.scope_packet?.summary);
  if (dispatch.license_required && !(await candidates.licenceForAll(invite.candidate_id, needed)).active) {
    throw fail(422, 'LICENSE_REQUIRED', 'This job needs a business with an active license.');
  }

  // A Crew Day is priced on the invite itself and paid through the dispatch rail: no Wave C quote.
  if (dispatch.route_mode === 'crew_day') return { ...(await require('./crewDays').quote({ dispatch, invite, body })), quoteId: null };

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
    const shaped = waveCBody(dispatch, invite, body, pending?.id || null, pending?.quote || null);
    // The same answer once more (a second press, an answer that got lost) finds the quote it made, as long as the
    // customer can still accept it: nothing is replaced and nobody is told of a change that isn't one.
    const current = pending ? pending.quote : (await quoteLink.readQuotes([invite.quote_id])).get(String(invite.quote_id).toLowerCase());
    if (current && await quotes().alreadySays(invite.candidate_id, current, shaped)) {
      if (!pending) return { made: false, quoteId: current.id, dispatchId: dispatch.id, inviteId: invite.id };
      sent = current;
      made = false;
    } else {
      const result = await quotes().send({
        businessId: invite.candidate_id,
        businessName: await invoicePayments().businessNameOf(invite.candidate_id),
        actorId: user.id,
        // A first answer goes out under the invite's own request id, or the next one when an earlier try's quote was
        // taken back (quoteLink.openRequestId): the business can always answer again.
        body: shaped,
        // The requester chose to ask this business: it may quote a customer it has not met. Every other rule stands.
        invited: true,
      });
      sent = result.quote;
      made = result.made;
    }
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
    // Never a quote the invite holds: the same answer sent beside this one linked it, and the customer may have chosen it.
    if (!body.quote_id && refused && (now ? !same(now.quote_id, sent.id) : made)) {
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
  if (typeof termsDigest !== 'string' || !/^[0-9a-f]{64}$/.test(termsDigest)) throw validation('terms_digest', 'Send the terms you were shown.');
  // A Crew Day home approves its own price (or a moved day) and holds its own card: crewDays.js.
  if (dispatch.route_mode === 'crew_day') {
    const crewInvite = isUuid(inviteId) ? await store.readInvite(inviteId) : null;
    const booked = ['scheduled', 'in_motion', 'reported_done'].includes(dispatch.status) && dispatch.terms_digest === termsDigest;
    if (dispatch.status !== 'changed' && !booked && (!crewInvite || !same(crewInvite.dispatch_id, dispatch.id) || !['quoted', 'accepted'].includes(crewInvite.status))) throw notFound();
    if (!booked) await homes.requireResident(dispatch.home_id, user.id);
    const access = dispatch.status === 'changed' ? null : accessColumns(dispatch, { accessKind, accessInstructions });
    return require('./crewDays').approve({ user, dispatch, invite: crewInvite, termsDigest, access: accessKind ? access : null });
  }
  if (!isUuid(inviteId)) throw notFound();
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
  if (!alreadyOurs && quote.status === 'sent' && quote.start_at) {
    await quotes().checkVisitFree(quote).catch((err) => { throw Object.assign(err, { dispatchId: dispatch.id }); });
  }

  await homes.requireResident(dispatch.home_id, user.id);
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
  await homes.requireResident(dispatch.home_id, user.id);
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
    completion_proof: { notes, media_file_ids: media.map((photo) => photo.id), reported_at: new Date().toISOString(), reported_by: user.id,
      ...(afterDone.counts(dispatch) ? { confirm_at: new Date(Date.now() + afterDone.WAIT_MS[dispatch.route_mode]).toISOString() } : {}) },
  });
  if (!moved.replayed) {
    await notices.toRequester(moved.dispatch, { type: 'dispatch_status', title: 'Marked done', body: [`${notices.what(dispatch)}: confirm when you've looked.`, afterDone.silenceWords(moved.dispatch)].filter(Boolean).join(' '),
      metadata: { dispatch_id: dispatch.id, status: 'reported_done' }, idempotencyKey: `dispatch-done:${dispatch.id}` });
  }
  return { dispatchId: dispatch.id, actedFor: actedFor(dispatch) };
}

/**
 * Record the customer relationship for a confirmed job, then `confirmed → recorded`. Run right after a confirm and
 * again by any read while the dispatch is still `confirmed`: settlement and customer accounting are repeatable. Never throws.
 */
async function record(dispatch) {
  if (dispatch.status !== 'confirmed') return dispatch;
  try {
    await require('./writeBack').writeBack({ dispatch, actorId: dispatch.origin_user_id });
    const moved = await store.transition(dispatch.id, ['confirmed'], 'recorded', { actor: 'system' });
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
    // Confirmed: a job left without a visit no longer gives its deposit back after 14 days.
    await quotes().stopClock(dispatch.linked_quote_id);
  } catch (err) {
    logger.error('dispatch.hold_not_released', { dispatchId: dispatch.id, error: err.message });
  }
}

/**
 * Takes the money of a dispatch on the dispatch rail (its price; a deposit is never taken here). Throws when the card
 * can't be charged yet, with the dispatch where it was; safe to ask again.
 */
async function captureFor(dispatch, options = {}) {
  if (!dispatch.payment_id) return;
  let state;
  try {
    state = await payments().capture(dispatch.payment_id, options);
  } catch (err) {
    // Refused by Stripe: when the hold is simply gone there (it lapsed, the bank took it back) and nothing has told
    // this server yet, it is marked so now, and the payer is asked for the card again (`actions.pay`).
    if (['INVALID_STATE', 'TERMS_CHANGED', 'NOT_FOUND'].includes(err.code) || !(await payments().goneAtStripe(dispatch.payment_id))) throw err;
    state = 'released';
  }
  // Taken (also when part or all of it has since gone back, or a dispute is open on it): nothing more to take.
  if (['captured', 'refund_pending', 'refunded_part', 'refunded', 'disputed'].includes(state) || (options.frozen && state === 'frozen')) return;
  if (state === 'capture_pending') throw fail(503, 'UNAVAILABLE', 'The payment is still going through. Try again in a moment.');
  throw fail(409, 'PAYMENT_NOT_AUTHORIZED', "The card hold for this isn't there any more. Pay again to finish.", { dispatchId: dispatch.id });
}

/**
 * POST /api/dispatch/:id/confirm. The requester confirms the work. No money moves here in 2A: the final bill is Wave
 * C's and arrives as any bill does. Confirming a dispatch that needed attention ends the hold on its payouts.
 */
async function complete({ user, dispatchId }) {
  let dispatch = await quoteLink.reconcile(await requests.own(dispatchId, user.id));
  if (dispatch.dispatch_kind !== 'service') throw notAvailable();
  if (['confirmed', 'recorded'].includes(dispatch.status)) return confirmedAlready(dispatch);
  const held = dispatch.status === 'needs_attention';
  if (held && dispatch.completion_proof?.decision?.begun) throw invalidState(dispatch.id, 'Support has decided about this already.');
  const from = held ? ['needs_attention'] : ['scheduled', 'in_motion', 'reported_done'];
  // Checked before any money: a dispatch that can't be confirmed as it stands (terms waiting to be approved again,
  // an offer not yet booked, one that is over) is never charged for.
  if (!from.includes(dispatch.status)) throw invalidState(dispatch.id);
  // On the dispatch rail the money is taken when the work is confirmed (D2-INV-5): before the status moves, so a
  // dispatch is never confirmed over a card that couldn't be charged. One paused for a problem is taken and kept
  // back (`frozen`); the confirm then ends the pause.
  if (onRail(dispatch)) await captureFor(dispatch, held ? { frozen: true } : {});
  let moved;
  try {
    moved = await store.transition(dispatch.id, from, 'confirmed', { actor: 'origin', actor_id: user.id });
  } catch (err) {
    // Taken, and the dispatch was called off in the same moment: nothing of a closed dispatch stays taken.
    if (onRail(dispatch)) await voidIfClosed(dispatch.id);
    // Confirmed all the same: a second press at the same moment got here first and is at the customer record already,
    // or only the answer to this move was lost. Whoever did the work hears it once (the notice's key).
    const now = await store.readDispatch(dispatch.id).catch(() => null);
    if (!['confirmed', 'recorded'].includes(now?.status)) throw err;
    if (now.status === 'recorded') await tellConfirmed(now);
    return confirmedAlready(now);
  }
  dispatch = moved.dispatch;
  // The status first, then the release: the other order would let money move while the dispatch still says paused.
  await releaseAfterConfirm(dispatch);
  if (onRail(dispatch)) await payments().unfreeze(dispatch.id);
  if (!moved.replayed) await tellConfirmed(dispatch);
  await record(dispatch);
  return { dispatchId: dispatch.id };
}

/**
 * Confirmed already: what a first try left undone is done now (a payout still held, a capture that didn't finish, the
 * customer record), and whoever did the work is told if the server stopped before it. Nothing is ever taken, released
 * or told twice (the notice's key).
 */
async function confirmedAlready(dispatch) {
  await releaseAfterConfirm(dispatch);
  if (onRail(dispatch)) {
    await payments().unfreeze(dispatch.id);
    await captureFor(dispatch);
  }
  await tellUnrecorded(dispatch);
  return { dispatchId: (await record(dispatch)).id };
}

/** Whoever did the work hears that it is confirmed: by its requester, or because nobody answered in time. */
async function tellConfirmed(dispatch, { bySilence = false, late = false, comes = onRail(dispatch) } = {}) {
  const how = bySilence ? 'counts as confirmed: no answer came in time' : 'is confirmed';
  if (dispatch.accepted_fulfiller_type === 'person') {
    await notices.toPerson(dispatch.accepted_fulfiller_id, dispatch, { type: 'dispatch_status', title: bySilence ? 'Your work counts as confirmed' : late ? 'Your work is confirmed' : 'Confirmed. Thank you!',
      body: `${notices.what(dispatch)} ${how}.${comes ? ' Your payment is on its way to your wallet.' : ''}`, idempotencyKey: `dispatch-confirmed:${dispatch.id}` });
  } else if (dispatch.accepted_fulfiller_id) {
    await notices.toTeam(dispatch.accepted_fulfiller_id, {
      type: 'dispatch_status', title: bySilence ? 'The work counts as confirmed' : late ? 'The work is confirmed' : 'The customer confirmed the work', body: `${notices.what(dispatch)}${notices.where(dispatch)} ${how}.`,
      link: notices.businessLink(dispatch.accepted_fulfiller_id, dispatch.id), metadata: { dispatch_id: dispatch.id, business_id: dispatch.accepted_fulfiller_id, status: 'confirmed' },
      idempotencyKeyPrefix: `dispatch-confirmed:${dispatch.id}`,
    });
  }
}

/**
 * Confirmed and not recorded yet: the server may have stopped before whoever did the work was told. Who confirmed it isn't known here any more (the
 * customer, or the clock), so the words don't say. The notice's key keeps anybody from hearing it twice. What support decided is told by itself (problems.js).
 */
async function tellUnrecorded(dispatch) {
  if (dispatch.status !== 'confirmed' || dispatch.dispatch_kind !== 'service' || dispatch.completion_proof?.decision) return;
  try {
    const comes = onRail(dispatch) && (await payments().paymentsOf(dispatch)).every((payment) => payments().CAPTURED_STATES.includes(payment.payment_status) && payment.payout_after !== 'infinity');
    await tellConfirmed(dispatch, { late: true, comes });
  } catch (err) {
    logger.warn('dispatch.late_notice_skipped', { dispatchId: dispatch.id, error: err.message });
  }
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
  // On the dispatch rail: captured money not yet paid out is held; a card hold is frozen by the status itself.
  if (onRail(dispatch)) await payments().freeze(dispatch.id);
  if (dispatch.status === 'needs_attention') return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
  let moved;
  try {
    moved = await store.transition(dispatch.id, from, 'needs_attention', party.side === 'requester'
      ? { actor: 'origin', actor_id: user.id } : { actor: 'fulfiller', actor_id: dispatch.accepted_fulfiller_id });
  } catch (err) {
    // Given back only when the dispatch really isn't paused: a move that went through with its answer lost keeps the hold.
    const now = await store.readDispatch(dispatch.id).catch(() => null);
    if (now && now.status !== 'needs_attention') {
      await quotes().restorePayouts(hold.previous);
      if (onRail(dispatch)) await payments().unfreeze(dispatch.id).catch(() => {});
    }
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
  await require('./problems').tellSupport(moved.dispatch, { side: party.side === 'requester' ? 'who asked for it' : 'who does it' });
  const text = { type: 'dispatch_attention', title: 'A problem was reported', body: "We've paused this job and told the Pantopus team." };
  if (party.side === 'requester' && dispatch.accepted_fulfiller_type === 'person') {
    await notices.toPerson(dispatch.accepted_fulfiller_id, dispatch, { ...text, idempotencyKey: `dispatch-attention:${dispatch.id}` });
  } else if (party.side === 'requester' && dispatch.accepted_fulfiller_id) {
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
 * `reason` is the requester's, if they chose one (store.CANCEL_REASONS); from whoever does the job none is kept.
 */
async function cancel({ user, dispatchId, businessId = null, reason = null }) {
  const party = await partyOf(user, dispatchId, businessId).catch(async (err) => {
    // A dispatch with nobody accepted has only its requester.
    if (err.code !== 'NOT_FOUND') throw err;
    return { dispatch: await requests.own(dispatchId, user.id), side: 'requester' };
  });
  let dispatch = await quoteLink.reconcile(party.dispatch);
  if (dispatch.status === 'cancelled') return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
  // With no Wave C quote behind it (a favor, paid help, a Crew Day): called off freely by either side until the work
  // is reported done, and any card hold is let go in full.
  if (!dispatch.linked_quote_id && ['favor', 'individual_paid', 'crew_day'].includes(dispatch.route_mode)) return cancelOnRail(dispatch, party, user, reason);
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
      await store.cancelAs(dispatch.id, ['drafting', 'routing', 'offers_ready'], { actor: 'origin', actor_id: user.id }, reason);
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
  const moved = await store.cancelAs(dispatch.id, ['scheduled', 'changed', 'in_motion'], { actor: 'origin', actor_id: user.id }, reason);
  if (!moved.replayed && !job) await quoteLink.cancelledNotices(moved.dispatch, { by: 'requester' });
  return { dispatchId: dispatch.id };
}

/**
 * The work was reported done and neither confirmed nor questioned in its time (jobs/dispatchSweep.js): the money is
 * taken and the dispatch confirmed by the server, as the requester's own confirm does. Only for a dispatch on the
 * dispatch rail; never one that needs attention.
 */
async function completeBySystem(dispatch) {
  if (dispatch.status !== 'reported_done') return;
  // A free favor nobody confirmed: closed by the clock too, so it doesn't stay in the helper's list for good.
  if (dispatch.route_mode === 'favor' && !dispatch.linked_quote_id && !dispatch.payment_id) {
    const done = await store.transition(dispatch.id, ['reported_done'], 'confirmed', { actor: 'system' });
    await record(done.dispatch);
    return;
  }
  if (!onRail(dispatch)) return;
  await captureFor(dispatch);
  let moved;
  try {
    moved = await store.transition(dispatch.id, ['reported_done'], 'confirmed', { actor: 'system' });
  } catch (err) {
    await voidIfClosed(dispatch.id);
    throw err;
  }
  await payments().unfreeze(dispatch.id);
  if (!moved.replayed) {
    await notices.toRequester(moved.dispatch, { type: 'dispatch_payment', title: `Paid: ${money(dispatch.price_cents)}`,
      body: `${notices.what(dispatch)} was marked done and nothing was reported, so it counts as confirmed.`, idempotencyKey: `dispatch-auto-paid:${dispatch.id}` });
    await tellConfirmed(moved.dispatch, { bySilence: true });
  }
  await record(moved.dispatch);
}

/**
 * Cancel for a dispatch on the dispatch rail or with no money at all. The status moves first; the hold is let go
 * right after, and again by the sweep if that fails (a hold on a cancelled dispatch is never taken).
 */
async function cancelOnRail(dispatch, party, user, reason) {
  const before = ['drafting', 'routing', 'offers_ready'];
  const during = ['scheduled', 'changed', 'in_motion'];
  if (party.side === 'business' && !during.includes(dispatch.status)) throw invalidState(dispatch.id);
  if (![...before, ...during].includes(dispatch.status)) throw invalidState(dispatch.id);
  const actor = party.side === 'requester' ? { actor: 'origin', actor_id: user.id } : { actor: 'fulfiller', actor_id: dispatch.accepted_fulfiller_id };
  // A confirm may be in flight, or may have taken the money and stopped before the dispatch was marked: that is a
  // confirmed job, not one to call off. (Money taken only to keep a hold from lapsing is given back by the cancel.)
  for (const payment of await payments().paymentsOf(dispatch)) {
    if (payment.payment_status === 'capture_pending') throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment for this is going through. Try again in a moment.', { dispatchId: dispatch.id });
    if (payments().CAPTURED_STATES.includes(payment.payment_status) && !payment.metadata?.captured_to_hold) {
      await landConfirm(dispatch);
      throw invalidState(dispatch.id);
    }
  }
  const moved = await store.cancelAs(dispatch.id, before.includes(dispatch.status) ? before : during, actor, party.side === 'requester' ? reason : null);
  await releaseHolds(moved.dispatch);
  if (!moved.replayed && dispatch.accepted_fulfiller_id) {
    if (party.side === 'requester' && dispatch.accepted_fulfiller_type === 'person') {
      await notices.toPerson(dispatch.accepted_fulfiller_id, dispatch, { type: 'dispatch_cancelled', title: 'Request cancelled', body: `${notices.what(dispatch)} was called off. Thank you for saying yes.`, idempotencyKey: `dispatch-cancelled:${dispatch.id}` });
    } else {
      await quoteLink.cancelledNotices(moved.dispatch, { by: party.side });
    }
  }
  return { dispatchId: dispatch.id, ...(party.side === 'business' ? { actedFor: actedFor(dispatch) } : {}) };
}

/**
 * POST /api/dispatch/:id/refund. The one who was paid gives all of it back by their own tap, while it has not been
 * paid out yet: a person themself, or for a business whoever handles its money. The same request never refunds twice.
 * The dispatch reads `refunded` once the money is back (afterGiveBack), not while Stripe says pending. Part refunds, and anything after a payout, are the Pantopus team's.
 */
async function refund({ user, dispatchId, businessId = null }) {
  const dispatch = await asFulfiller(user, dispatchId, businessId, 'finance.manage');
  if (dispatch.status === 'refunded') return { dispatchId: dispatch.id, actedFor: actedFor(dispatch) };
  if (!onRail(dispatch) || !dispatch.payment_id || !['confirmed', 'recorded'].includes(dispatch.status)) throw invalidState(dispatch.id);
  let back;
  try {
    back = await payments().giveBack(dispatch.payment_id, { requestId: invoicePayments().uuidFrom(`dispatch-refund:${dispatch.id}`) });
  } catch (err) {
    if (['REFUND_ACTIVE', 'REFUND_NOT_TAKEN'].includes(err.code)) throw err;
    if (err.statusCode && err.statusCode < 500) throw fail(409, 'INVALID_STATE', "This can't be given back here any more. Write to Pantopus support.", { dispatchId: dispatch.id });
    throw err;
  }
  if (back === 'refused') throw payments().refundRefused(dispatch.id);
  if (back === 'returned') await endRefunded(dispatch);
  return { dispatchId: dispatch.id, actedFor: actedFor(dispatch) };
}

/** What was given back has arrived: the dispatch ends as refunded, and who paid hears it, once. */
async function endRefunded(dispatch) {
  const moved = await store.transition(dispatch.id, ['confirmed', 'recorded'], 'refunded', { actor: 'system' });
  if (!moved.replayed) {
    await notices.toRequester(moved.dispatch, { type: 'dispatch_payment', title: `Refunded: ${money(dispatch.price_cents)}`,
      body: `${notices.what(dispatch)}: your payment was given back in full.`, idempotencyKey: `dispatch-refunded:${dispatch.id}` });
  }
}

/**
 * Stripe said how the refund (`asked`) stands that the payee gave: the money is back, or it was refused. Then the dispatch is as
 * it was and can be given back again; whoever gave it back hears it, and who paid, as both could read that it was on its way.
 */
async function afterGiveBack(dispatch, asked, refused) {
  if (!refused) return endRefunded(dispatch);
  const title = "A refund didn't go through";
  const key = `dispatch-refund-refused:${asked.id}`;
  const body = `${notices.what(dispatch)}: the bank didn't accept it, so the ${money(dispatch.price_cents)} hasn't gone back. It is held and isn't paid out to you. Open it to give it back again, or write to the Pantopus team.`;
  const payee = dispatch.accepted_fulfiller_id;
  if (dispatch.accepted_fulfiller_type === 'business') {
    await notices.toTeam(payee, { type: 'dispatch_payment', permissions: ['finance.manage'], title, body, link: notices.businessLink(payee, dispatch.id),
      metadata: { dispatch_id: dispatch.id, business_id: payee }, idempotencyKeyPrefix: key });
  } else {
    await notices.toPerson(payee, dispatch, { type: 'dispatch_payment', title, body, idempotencyKey: key });
  }
  await notices.toRequester(dispatch, { type: 'dispatch_payment', title,
    body: `${notices.what(dispatch)}: your bank didn't accept it, so nothing has come back to your card. The money is held. They can send it again, and the Pantopus team knows.`, idempotencyKey: `${key}:payer` });
}

/**
 * One of two people blocked the other (marketplace/listingOfferService.letGoBetween, and the sweep for one that didn't get
 * through): what the two booked as a favor or as paid help doesn't go on. Not started yet, it is called off and its hold let
 * go. Under way with money held, it is paused, which closes the address, and support decides. Reported done, it goes on as
 * always: the address is closed by then. Nobody reads that it was a block. A business's job is not a person's: untouched.
 */
async function endBetween(first, second) {
  const pair = (asked, does) => `and(origin_user_id.eq.${asked},accepted_fulfiller_id.eq.${does})`;
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('dispatch_kind', 'service').eq('accepted_fulfiller_type', 'person')
    .in('status', ['scheduled', 'changed', 'in_motion']).or(`${pair(first, second)},${pair(second, first)}`).limit(100);
  if (error) throw unavailable();
  for (const row of data || []) await endForBlock(row).catch((err) => logger.error('dispatch.block_not_followed', { dispatchId: row.id, error: err.message }));
}

async function endForBlock(row) {
  if (row.status === 'in_motion' && onRail(row)) return pauseForSupport(row, 'block', 'One of the two blocked the other while the work was under way.');
  const moved = await store.transition(row.id, [row.status], 'cancelled', { actor: 'system' });
  if (moved.replayed) return;
  await releaseHolds(moved.dispatch);
  await toBoth(row, { type: 'dispatch_cancelled', title: 'Request called off', body: `${notices.what(row)} was called off.${row.payment_id ? ' Any hold on the card was released.' : ''}` }, 'dispatch-cancelled');
}

const toBoth = (row, text, key) => Promise.all([notices.toRequester(row, { ...text, idempotencyKey: `${key}:${row.id}` }),
  row.accepted_fulfiller_type === 'person' ? notices.toPerson(row.accepted_fulfiller_id, row, { ...text, idempotencyKey: `${key}-helper:${row.id}` })
    : notices.toTeam(row.accepted_fulfiller_id, { ...text, link: notices.businessLink(row.accepted_fulfiller_id, row.id), metadata: { dispatch_id: row.id, business_id: row.accepted_fulfiller_id }, idempotencyKeyPrefix: `${key}:${row.id}` })]);

/** Pantopus itself gives a request to support: paused like a reported problem. `why` is read by support alone. */
async function pauseForSupport(row, kind, why) {
  const moved = await store.transition(row.id, [row.status], 'needs_attention', { actor: 'system',
    completion_proof: { ...(row.completion_proof || {}), problem: { by: 'system', kind, from: row.status, at: new Date().toISOString(), notes: why } } });
  if (moved.replayed) return;
  await payments().freeze(row.id);
  await require('./problems').tellSupport(moved.dispatch, { side: 'the app', notes: why });
  await toBoth(row, { type: 'dispatch_attention', title: `Support looks at it: ${notices.what(row)}`, body: 'This one is paused, and nobody is paid before support has decided. Write to them if they should know something.' }, 'dispatch-paused');
}

/** Lets every uncaptured hold of a dispatch go. Never throws: the sweep tries again. */
async function releaseHolds(dispatch) {
  return payments().voidAll(dispatch);
}

/** After a move that failed: if the dispatch is over by now, nothing of it stays taken. Never throws. */
async function voidIfClosed(dispatchId) {
  try {
    const now = await store.readDispatch(dispatchId);
    if (now && ['cancelled', 'unfilled'].includes(now.status)) await payments().voidAll(now);
  } catch (err) {
    logger.warn('dispatch.void_check_failed', { dispatchId, error: err.message });
  }
}

/**
 * The money of a booked dispatch was taken by a confirm and the dispatch was never marked (the process stopped, or
 * the move timed out): it is marked now, by the system, and recorded, and whoever did the work hears it. Money taken
 * only to keep a hold from lapsing is not a confirm. Safe to repeat; answers whether it confirmed.
 */
async function landConfirm(dispatch) {
  if (!onRail(dispatch) || !['scheduled', 'in_motion', 'reported_done'].includes(dispatch.status)) return false;
  const taken = (await payments().paymentsOf(dispatch)).filter((payment) => payments().CAPTURED_STATES.includes(payment.payment_status));
  if (!taken.length || taken.some((payment) => payment.metadata?.captured_to_hold)) return false;
  const moved = await store.transition(dispatch.id, ['scheduled', 'in_motion', 'reported_done'], 'confirmed', { actor: 'system' });
  await payments().unfreeze(dispatch.id);
  // The confirm that took the money finds the dispatch confirmed and says nothing: whoever marks it tells.
  if (!moved.replayed) await tellConfirmed(moved.dispatch);
  await record(moved.dispatch);
  return true;
}

/**
 * A confirmed dispatch whose card hold was never taken (a stop between the two), or whose held payout was never
 * unfrozen (a stop after a confirm or a closed dispute), or that was never told and recorded: settled now. Safe to
 * repeat; answers whether it moved anything.
 */
async function captureConfirmed(dispatch) {
  if (!onRail(dispatch) || !['confirmed', 'recorded'].includes(dispatch.status)) return false;
  const list = await payments().paymentsOf(dispatch);
  const waiting = list.filter((payment) => payment.payment_status === 'authorized' && (payment.metadata?.role || 'price') !== 'deposit');
  let frozen = false;
  for (const payment of list) {
    // Held because its refund was refused: that isn't a hold that somebody forgot.
    if (payment.payout_after === 'infinity' && !payment.transfer_completed_at && payment.payment_status !== 'disputed' && !(await payments().waitsForRefund(payment, dispatch))) frozen = true;
  }
  const untold = dispatch.status === 'confirmed' && dispatch.dispatch_kind === 'service';
  if (!waiting.length && !frozen && !untold) return false;
  if (waiting.length) await captureFor(dispatch);
  await payments().unfreeze(dispatch.id);
  await tellUnrecorded(dispatch);
  return (await record(dispatch)).status !== dispatch.status || waiting.length > 0 || frozen;
}

/** The dispatch payment a caller still owes a card for, or null. */
async function owedBy(dispatch, userId) {
  // A hold that lapsed or failed on a dispatch that still needs it (not sent yet, or booked and not yet paid for) is
  // owed again: the same amount and terms, on a new hold.
  const open = ['drafting', 'offers_ready', 'changed', 'scheduled', 'in_motion', 'reported_done'].includes(dispatch.status);
  for (const payment of await payments().paymentsOf(dispatch)) {
    if (!same(payment.payer_id, userId)) continue;
    if (['authorize_pending', 'setup_pending', 'ready_to_authorize', 'authorization_failed'].includes(payment.payment_status)) return payment;
    if (open && payment.payment_status === 'canceled' && payments().matchesTerms(payment, dispatch)) return payment;
  }
  return null;
}

/** The dispatch, for someone who pays on it: its requester, or (an item, Sub-Wave 2C) whoever holds a payment on it. */
async function forPayer(user, dispatchId) {
  const dispatch = await store.readDispatch(dispatchId);
  if (!dispatch) throw notFound();
  if (same(dispatch.origin_user_id, user.id)) return dispatch;
  const mine = (await payments().paymentsOf(dispatch)).some((payment) => same(payment.payer_id, user.id));
  if (!mine) throw notFound();
  return dispatch;
}

/** POST /api/dispatch/:id/pay: the payment sheet of the hold this dispatch waits on from the caller, or null. */
async function pay({ user, dispatchId }) {
  const dispatch = await forPayer(user, dispatchId);
  const owed = await owedBy(dispatch, user.id);
  if (!owed) return { dispatchId: dispatch.id, pay: null };
  // Finished work whose hold is gone: once the amount is held again its days begin anew (afterDone.heldAgain).
  if (dispatch.status === 'reported_done' && owed.payment_status === 'canceled') await afterDone.holdGone(dispatch, owed, { quiet: true });
  const now = await payments().sync(owed.id).catch(() => owed);
  if (now.payment_status === 'authorized') {
    await payments().onPaymentEvent(now, 'authorized');
    return { dispatchId: dispatch.id, pay: null };
  }
  // A hold whose card failed for good is made again; one still waiting is the same intent.
  const again = await payments().hold({
    dispatchId: dispatch.id, role: owed.metadata?.role || 'price', payerId: user.id,
    payeeId: owed.metadata?.payee_pending ? null : owed.payee_id, amountCents: owed.amount_total, termsDigest: owed.metadata?.terms_digest || null,
  });
  return { dispatchId: dispatch.id, pay: again.sheet };
}

/** POST /api/dispatch/:id/pay/confirm: asks Stripe now (the webhook may be late) and moves the dispatch on. */
async function payConfirm({ user, dispatchId }) {
  const dispatch = await forPayer(user, dispatchId);
  for (const payment of await payments().paymentsOf(dispatch)) {
    if (!same(payment.payer_id, user.id)) continue;
    const now = await payments().sync(payment.id).catch(() => payment);
    if (now.payment_status === 'authorized') await payments().onPaymentEvent(now, 'authorized');
  }
  // The card went through and nobody could be asked after all (either during this call or by the Stripe webhook moments
  // earlier): the hold was let go, and the answer says so (never a plain "done" on a request that was not sent).
  const after = await store.readDispatch(dispatch.id);
  if (after && after.status === 'drafting' && after.route_mode === 'individual_paid' && !after.payment_id) {
    throw fail(409, 'NOBODY_AVAILABLE', "Nobody nearby can take this at that amount right now. You weren't charged. Try another amount, or ask a business.", { dispatchId: dispatch.id });
  }
  return { dispatchId: dispatch.id };
}

module.exports = {
  decline, quote, preview, approve, setAccess, status, complete, completeBySystem, record, releaseAfterConfirm, attention, cancel, endBetween, endForBlock, pauseForSupport, refund, afterGiveBack, pay, payConfirm, releaseHolds,
  captureFor, onRail, landConfirm, captureConfirmed, tellUnrecorded, RAIL_MODES,
  ACCESS_KINDS, trades,
};
