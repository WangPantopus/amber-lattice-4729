const { randomUUID } = require('node:crypto');
const db = require('../config/supabaseAdmin');
const material = require('../utils/homePostcardCodeMaterial');
const { hashPostcardCode, dispatchPostcardCode } = require('../utils/postcardDispatch');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const STATES = ['pending', 'completed', 'rejected', 'cancelled'];
const { MESSAGES, STATUS_CODES, failure } = require('../utils/homePostcardErrors');
const logger = require('../utils/logger');
const mailVendorService = require('./addressValidation/mailVendorService');
const { RECONCILE_GRACE_MS, AUTO_RESEND_WINDOW_MS, RECONCILE_BATCH } = require('./addressValidation/mailEvents');
const MAIL_STATES = ['sending', 'delayed', 'returned', 'rerouted', 'failed'];
function identity({ homeId, actorId, requestId }, requireRequest = true) {
  if (![homeId, actorId, ...(requireRequest ? [requestId] : [])].every(v => typeof v === 'string' && UUID.test(v))) throw failure('POSTCARD_REQUEST_INVALID', 400);
  return { p_home_id: homeId.toLowerCase(), p_actor_id: actorId.toLowerCase(), ...(requireRequest ? { p_request_id: requestId.toLowerCase() } : {}) };
}
function validAddress(address) {
  const fields = { line1: 255, line2: 255, city: 100, state: 50, postal_code: 20, country: 100 };
  return !!address && typeof address === 'object' && !Array.isArray(address)
    && Object.keys(address).length === 6 && Object.keys(address).every(k => Object.hasOwn(fields, k))
    && Object.entries(fields).every(([k, max]) => typeof address[k] === 'string' && address[k].length <= max && (k === 'line2' || address[k].trim()));
}
function safeFailure(r) {
  return Object.hasOwn(MESSAGES, r?.code) && STATUS_CODES.includes(r.status) ? failure(r.code, r.status) : failure();
}
async function rpc(name, args) {
  let response;
  try { response = await db.rpc(name, args); } catch (_) { throw failure(); }
  if (!response || response.error || !response.data || typeof response.data !== 'object') throw failure();
  if (response.data.ok !== true) throw safeFailure(response.data);
  return response.data;
}
const date = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
function projectCommand(r, args) {
  if (!STATES.includes(r.state) || r.home_id !== args.p_home_id || r.command?.actor_id !== args.p_actor_id
    || (args.p_request_id && r.command?.request_id !== args.p_request_id) || !UUID.test(r.command?.request_id || '')
    || !date(r.command.created_at) || !date(r.command.updated_at)
    || (r.state === 'completed' ? !UUID.test(r.postcard_id || '') : r.postcard_id !== null)
    || (r.state === 'rejected' && (!Object.hasOwn(MESSAGES, r.code) || !STATUS_CODES.includes(r.status)))) throw failure();
  return { state: r.state, home_id: r.home_id, command: {
    actor_id: r.command.actor_id, request_id: r.command.request_id,
    created_at: r.command.created_at, updated_at: r.command.updated_at,
  }, postcard_id: r.postcard_id, ...(r.state === 'rejected' ? { code: r.code, status: r.status, error: MESSAGES[r.code] } : {}) };
}
async function read(input) {
  const args = identity(input);
  return projectCommand(await rpc('get_home_postcard_request', args), args);
}
async function cancel(input) {
  const args = identity(input);
  return projectCommand(await rpc('cancel_home_postcard_request', args), args);
}
// A request must repeat the Home's saved address exactly, so someone who may
// request a postcard now gets it to confirm instead of retyping it.
async function mailingAddress(homeId) {
  let response;
  try { response = await db.from('Home').select('address, address2, city, state, zipcode, country').eq('id', homeId).maybeSingle(); }
  catch (_) { return null; }
  const h = response?.data;
  if (response?.error || !h) return null;
  const address = { line1: h.address, line2: h.address2 || '', city: h.city, state: h.state,
    postal_code: h.zipcode, country: h.country || 'US' };
  return validAddress(address) ? address : null;
}
async function current(input, { includeAddress = true } = {}) {
  const args = identity(input, false);
  const r = await rpc('get_home_postcard_current_status', args);
  if (r.home_id !== args.p_home_id || r.actor_id !== args.p_actor_id || !date(r.checked_at)
    || !['can_request', 'can_resume', 'can_verify'].every(k => typeof r[k] === 'boolean')
    || (r.restriction !== null && !Object.hasOwn(MESSAGES, r.restriction))) throw failure();
  const p = r.postcard;
  if (p !== null && (!p || !UUID.test(p.id || '') || !date(p.requested_at) || !date(p.expires_at)
    || !['pending', 'verified', 'expired', 'cancelled'].includes(p.status)
    || !['not_started', 'accepted', 'unknown', 'rejected'].includes(p.delivery)
    || !Number.isInteger(p.attempts_remaining) || p.attempts_remaining < 0 || p.attempts_remaining > 5
    || !(p.mail_state == null || MAIL_STATES.includes(p.mail_state)))) throw failure();
  let request = null;
  if (r.request !== null) {
    request = projectCommand(r.request, args);
    if (request.state !== 'completed' || request.postcard_id !== p?.id || !validAddress(r.request.address)) throw failure();
    request.address = { ...r.request.address };
  }
  const canSend = mailVendorService.canSendPostcards();
  const canRequest = canSend && r.can_request;
  const restriction = r.restriction || (!canSend && (r.can_request || r.can_resume) ? 'POSTCARD_HOME_UNAVAILABLE' : null);
  return { home_id: r.home_id, actor_id: r.actor_id, checked_at: r.checked_at,
    can_request: canRequest, can_resume: canSend && r.can_resume, can_verify: r.can_verify,
    restriction, restriction_message: restriction ? MESSAGES[restriction] : null,
    request, postcard: p === null ? null : { id: p.id, requested_at: p.requested_at, expires_at: p.expires_at,
      status: p.status, delivery: p.delivery, attempts_remaining: p.attempts_remaining, mail_state: p.mail_state ?? null },
    current_access: 'not_checked',
    mailing_address: includeAddress && canRequest ? await mailingAddress(args.p_home_id) : null,
  };
}
async function available(input) {
  const status = await current(input, { includeAddress: false });
  return status.can_request || status.can_resume || status.can_verify;
}
/** Should a screen offer this person mail here? Not while a hold stops their cards (homeOwnership's reportedCardHold). */
async function offered(input) {
  if (!await available(input)) return false;
  return !(await require('./addressValidation/addressReviewService').postcardReportOpen(input.homeId, input.actorId).catch(() => true));
}
async function cardInTheMail(args) {
  try {
    const { data } = await db.from('HomePostcardCode').select('id, vendor_job_id, mail_provider')
      .eq('home_id', args.p_home_id).eq('user_id', args.p_actor_id).eq('status', 'pending')
      .not('vendor_job_id', 'is', null).maybeSingle();
    return data || null;
  } catch (_) { return null; }
}
// A new address retired this card. The printer may still have time to pull it,
// which saves the postage; if it can't, the retired code simply doesn't work.
async function pullBack(card) {
  try {
    const provider = mailVendorService.providerForPiece(card.mail_provider, card.vendor_job_id);
    if (await provider.cancelPiece(card.vendor_job_id)) {
      await db.from('HomePostcardCode').update({ mail_outcome: 'canceled', mail_outcome_at: new Date().toISOString() })
        .eq('id', card.id).is('mail_outcome', null);
    }
  } catch (_) { /* best effort */ }
}
async function submit(input) {
  const args = identity(input);
  if (!validAddress(input.address)) throw failure('POSTCARD_REQUEST_INVALID', 400);
  let candidate = null, codeHash = null, keyId = null;
  try {
    keyId = material.activeKeyId(); candidate = randomUUID();
    codeHash = hashPostcardCode(material.deriveCode({ actorId: args.p_actor_id, homeId: args.p_home_id, postcardId: candidate, keyId }));
  } catch (_) {
    // Missing new-code configuration must not hide an already saved request.
    candidate = null; codeHash = null; keyId = null;
  }
  const canSend = mailVendorService.canSendPostcards();
  const replaced = canSend ? await cardInTheMail(args) : null;
  const work = await rpc('begin_home_postcard_request', { ...args, p_address: input.address,
    p_candidate_id: canSend ? candidate : null, p_code_hash: codeHash, p_code_key_id: keyId }).catch(error => {
    if (!canSend && error.code === 'POSTCARD_CODE_KEY_UNAVAILABLE') throw failure('POSTCARD_HOME_UNAVAILABLE', 503);
    throw error;
  });
  const result = projectCommand(work, args);
  if (result.state !== 'completed') return result;
  if (replaced && replaced.id !== result.postcard_id) await pullBack(replaced);
  result.current_access = 'not_checked';
  const card = work.postcard;
  if (!card || card.id !== result.postcard_id || card.home_id !== args.p_home_id || card.user_id !== args.p_actor_id) {
    result.dispatch_error = 'POSTCARD_NO_LONGER_AVAILABLE'; return result;
  }
  if (card.status !== 'pending' || card.dispatch_status !== 'pending' || !work.code_key_id) return result;
  if (!canSend) { result.dispatch_error = 'POSTCARD_HOME_UNAVAILABLE'; return result; }
  try {
    const code = material.deriveCode({ actorId: args.p_actor_id, homeId: args.p_home_id, postcardId: card.id, keyId: work.code_key_id });
    const claimed = await rpc('claim_home_postcard_current_dispatch', { ...args, p_postcard_id: card.id, p_code_hash: hashPostcardCode(code) });
    if (claimed.claimed === false) return result;
    if (claimed.claimed !== true || claimed.postcard?.id !== card.id || claimed.postcard.home_id !== args.p_home_id
      || claimed.postcard.user_id !== args.p_actor_id || claimed.postcard.code_hash !== hashPostcardCode(code)
      || !claimed.postcard.destination || typeof claimed.postcard.destination !== 'object') throw failure();
    let sent;
    try { sent = await dispatchPostcardCode(claimed.postcard.destination, code, card.id, args.p_home_id); }
    catch (_) { sent = { success: false, deliveryUnknown: true }; }
    const accepted = sent?.success === true && typeof sent.vendorJobId === 'string' && sent.vendorJobId.length > 0 && sent.vendorJobId.length <= 200;
    const rejected = sent?.success === false && sent.deliveryUnknown === false;
    await rpc('record_home_postcard_current_dispatch', { p_home_id: args.p_home_id, p_actor_id: args.p_actor_id, p_postcard_id: card.id,
      p_outcome: accepted ? 'accepted' : rejected ? 'rejected' : 'delivery_unknown', p_vendor_job_id: accepted ? sent.vendorJobId : null });
  } catch (error) {
    result.dispatch_error = Object.hasOwn(MESSAGES, error?.code) ? error.code : 'POSTCARD_REQUEST_UNAVAILABLE';
  }
  return result;
}
async function endUnmailed(card) {
  await db.from('HomePostcardCode').update({ status: 'cancelled', dispatch_status: 'rejected', mail_outcome: 'failed',
    mail_outcome_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', card.id).eq('status', 'pending').eq('dispatch_status', card.dispatch_status).is('vendor_job_id', null);
}
// The printer confirmed it holds no such piece, so nothing is in the mail. A card whose
// code can be derived again goes back through the same claim as any send, which
// rechecks current access. Others end, and the person can request another.
async function sendAgainOrEnd(card, now) {
  const { data: command } = await db.from('HomePostcardRequestCommand').select('request_id, code_key_id')
    .eq('postcard_id', card.id).eq('actor_user_id', card.user_id).eq('home_id', card.home_id)
    .eq('state', 'completed').not('code_key_id', 'is', null).limit(1).maybeSingle();
  if (!command || now - Date.parse(card.requested_at) > AUTO_RESEND_WINDOW_MS) { await endUnmailed(card); return 'ended'; }
  const args = { p_home_id: card.home_id, p_actor_id: card.user_id, p_request_id: command.request_id };
  const code = material.deriveCode({ actorId: card.user_id, homeId: card.home_id, postcardId: card.id, keyId: command.code_key_id });
  const { data: reset } = await db.from('HomePostcardCode').update({ dispatch_status: 'pending', updated_at: new Date(now).toISOString() })
    .eq('id', card.id).eq('status', 'pending').eq('dispatch_status', card.dispatch_status).is('vendor_job_id', null).select('id');
  if (!reset?.length) return 'moved';
  const claimed = await rpc('claim_home_postcard_current_dispatch', { ...args, p_postcard_id: card.id, p_code_hash: hashPostcardCode(code) });
  if (claimed.claimed !== true) return 'moved';
  let sent;
  try { sent = await dispatchPostcardCode(claimed.postcard.destination, code, card.id, card.home_id); }
  catch (_) { sent = { success: false, deliveryUnknown: true }; }
  const accepted = sent?.success === true && typeof sent.vendorJobId === 'string' && sent.vendorJobId.length > 0;
  const rejected = sent?.success === false && sent.deliveryUnknown === false;
  await rpc('record_home_postcard_current_dispatch', { p_home_id: card.home_id, p_actor_id: card.user_id, p_postcard_id: card.id,
    p_outcome: accepted ? 'accepted' : rejected ? 'rejected' : 'delivery_unknown', p_vendor_job_id: accepted ? sent.vendorJobId : null });
  return 'sent_again';
}
/** Settle cards whose send got no answer. See jobs/reconcileMailPieces.js. */
async function reconcileCards(now = Date.now()) {
  const counts = { found: 0, sent_again: 0, ended: 0, moved: 0, unanswered: 0, failed: 0 };
  const { data: cards, error } = await db.from('HomePostcardCode')
    .select('id, home_id, user_id, dispatch_status, mail_provider, requested_at')
    .eq('status', 'pending').in('dispatch_status', ['dispatching', 'delivery_unknown']).is('vendor_job_id', null)
    .lt('updated_at', new Date(now - RECONCILE_GRACE_MS).toISOString()).gt('expires_at', new Date(now).toISOString())
    .order('updated_at', { ascending: true }).limit(RECONCILE_BATCH);
  if (error) throw new Error('Unresolved postcard queue is unavailable');
  for (const card of cards || []) {
    try {
      let pieces;
      try { pieces = await mailVendorService.providerForPiece(card.mail_provider).findPieces('pantopus_home_postcard_id', card.id); }
      catch (_) { counts.unanswered += 1; continue; }
      if (pieces.length) {
        const { data: saved } = await db.from('HomePostcardCode')
          .update({ vendor_job_id: pieces[0].vendorJobId, dispatch_status: 'accepted', updated_at: new Date(now).toISOString() })
          .eq('id', card.id).eq('dispatch_status', card.dispatch_status).is('vendor_job_id', null).select('id');
        counts[saved?.length ? 'found' : 'moved'] += 1;
      } else counts[await sendAgainOrEnd(card, now)] += 1;
    } catch (err) {
      counts.failed += 1;
      logger.warn('reconcileCards: card still unresolved', { postcardId: card.id, errorCode: err.code || 'unresolved' });
    }
  }
  return counts;
}
function send(res, result) {
  res.set('Cache-Control', 'private, no-store');
  if (result.state === 'rejected') return res.status(result.status).json(result);
  const message = result.state === 'completed'
    ? 'Your request is saved. Check postcard status for the mailing outcome and your residency status for current access.'
    : result.state === 'cancelled' ? 'This request was cancelled before admission. It cannot request a postcard.'
      : 'The original request is still being resolved. Check its status.';
  return res.status(result.state === 'pending' ? 202 : 200).json({ ...result, message });
}
function sendError(res, error) {
  res.set('Cache-Control', 'private, no-store');
  const safe = (Object.hasOwn(MESSAGES, error?.code) || error?.code === 'POSTCARD_REQUEST_UNAVAILABLE') && STATUS_CODES.includes(error.statusCode) ? error : failure();
  return res.status(safe.statusCode).json({ code: safe.code, error: safe.message });
}
module.exports = { submit, read, cancel, current, available, offered, reconcileCards, send, sendError };
