'use strict';

// The proof ladder (contract §5.3, plan §4): phone (the record's or the listing's own number, by text or call),
// an email at the business's own domain, a DNS TXT record or homepage meta tag, a postcard to the commercial address.
// Each start writes one BusinessVerificationEvidence row; each confirm checks it and, once proved, links and upgrades
// (link.completeProof). Codes: 6 digits, 10 minutes (a postcard's: 30 days), 5 tries, 3 sends a day per business.

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const phoneProvider = require('../fastCheck/phoneProvider');
const mailVendorService = require('../addressValidation/mailVendorService');
const { validateBusinessAddress } = require('../businessAddressService');
const codes = require('./codes');
const evidence = require('./evidence');
const link = require('./link');
const {
  ownDomain, domainOf, isSharedSite, isFreeEmailDomain, maskPhone, displayPhone, maskEmail, isoDay, categoryOfRecord,
} = require('./proofs');
const { sendClaimCodeEmail, canSendEmail } = require('./emailCode');
const { findToken } = require('./domainCheck');
const { normalizeStreet } = require('../../utils/businessTieRule');

const { ClaimError } = evidence;
const PHONE_TYPES = ['registry_phone_code', 'catalog_phone_code'];
const MAIL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAIL_RESEND_AFTER_S = 5 * 24 * 60 * 60;
const DNS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAIL_DELIVERY_DAYS = 6;

const iso = (ms) => new Date(ms).toISOString();

async function businessName(businessUserId) {
  const { data } = await supabaseAdmin.from('User').select('name').eq('id', businessUserId).maybeSingle();
  return data?.name || null;
}

/** Refuse a send over the day's three or inside the cooldown. Answers the budget. */
async function checkBudget(businessUserId, evidenceType, cooldownS, options = {}) {
  const budget = await evidence.sendBudget(businessUserId, evidenceType, cooldownS, options);
  if (budget.retryAfterS > 0) {
    const daily = budget.sendsLeft === 0;
    throw new ClaimError(429, 'too_many_codes', daily
      ? 'That\'s three codes today. Try again tomorrow, or try another way.'
      : 'We just sent a code. Wait a moment before asking for another.', { retry_after_s: budget.retryAfterS });
  }
  return budget;
}

/** The common checks of a code confirm: the row, its expiry, its tries. */
function checkCodeRow(row) {
  if (row && Number(row.metadata?.tries || 0) >= codes.MAX_TRIES) {
    throw new ClaimError(429, 'too_many_tries', 'Too many wrong codes. Ask for a new code, or try another way.');
  }
  if (!row || row.status !== 'pending') {
    throw new ClaimError(410, 'code_expired', 'That code has ended. Ask for a new one.');
  }
  if (row.metadata?.expires_at && Date.now() > new Date(row.metadata.expires_at).getTime()) {
    evidence.end(row, 'expired').catch(() => {});
    throw new ClaimError(410, 'code_expired', 'That code has expired. Ask for a new one.');
  }
}

/** Count one wrong code; the fifth locks the row. */
async function spendTry(row) {
  const tries = Number(row.metadata?.tries || 0) + 1;
  const locked = tries >= codes.MAX_TRIES;
  const saved = await evidence.updateIfUnchanged(row, {
    metadata: { tries },
    ...(locked ? { status: 'rejected', reviewer_notes: 'locked' } : {}),
  });
  if (!saved) {
    // Another confirm of this row came first: count against what it left.
    const again = await evidence.load(row.business_user_id, row.id, [row.evidence_type]);
    checkCodeRow(again);
    return spendTry(again);
  }
  if (locked) throw new ClaimError(429, 'too_many_tries', 'Too many wrong codes. Ask for a new code, or try another way.');
  throw new ClaimError(403, 'wrong_code', 'That code isn\'t right. Check it and try again.',
    { tries_left: codes.MAX_TRIES - tries });
}

async function approve(row, extra = {}) {
  const saved = await evidence.updateIfUnchanged(row, {
    status: 'approved', reviewed_at: new Date().toISOString(), reviewer_notes: 'proved by the owner',
    metadata: { proved_at: new Date().toISOString(), ...extra },
  });
  if (!saved) throw new ClaimError(409, 'code_used', 'That code was already used.');
  return saved;
}

/**
 * Uses the proof up and carries it out. When carrying it out breaks off (the database didn't answer), the proof is given back,
 * so the owner tries again with the code they have; nobody is mailed a second postcard for it. A refusal stands.
 */
async function finish(row, extra, proof) {
  const used = await approve(row, extra);
  try {
    return await link.completeProof({ ...proof, evidenceId: row.id });
  } catch (err) {
    if (!(err instanceof ClaimError)) {
      await evidence.updateIfUnchanged(used, { status: 'pending', reviewer_notes: null }).catch((again) => {
        logger.error('businessClaim.proof_not_given_back', { evidenceId: row.id, error: again.message });
      });
    }
    throw err;
  }
}

// ─── Phone ──────────────────────────────────────────────────────────────────

/**
 * The number a phone proof calls: the official record's (Postgres record, else the catalog row's embedded registry),
 * or the listing's public phone. Never one the person typed. `mode`: 'registry' | 'catalog' | 'auto'.
 */
function phoneTarget(target, mode = 'auto') {
  if (mode === 'registry' || mode === 'auto') {
    if (target.record) {
      const e164 = phoneProvider.normalizeUsNumber(target.record.phone_e164);
      if (e164) return { e164, method: 'registry_phone', type: 'registry_phone_code', hint: maskPhone(e164) };
    }
    if (target.place?.registry?.phone_e164) {
      const e164 = phoneProvider.normalizeUsNumber(target.place.registry.phone_e164);
      if (e164) return { e164, method: 'registry_phone', type: 'registry_phone_code', hint: maskPhone(e164) };
    }
    if (mode === 'registry') return null;
  }
  if (target.place) {
    const e164 = phoneProvider.normalizeUsNumber(target.place.phone_e164);
    return e164 ? { e164, method: 'catalog_phone', type: 'catalog_phone_code', hint: displayPhone(e164) } : null;
  }
  return null;
}

/** The listing's address must pass the business address checks before its phone can prove it (plan §4, tier 4). */
async function checkListingAddress(businessUserId, place) {
  if (!place || place.home_like || !place.street) return;
  const verdict = await validateBusinessAddress({
    address: place.street, city: place.city || '', state: place.state || '', zipcode: place.zipcode || '',
    country: 'US', business_user_id: businessUserId, business_name: place.name,
  });
  const status = verdict?.decision?.status;
  if (status === 'conflict') {
    throw new ClaimError(422, 'home_address', 'This listing\'s address belongs to a home on Pantopus, so its phone can\'t prove this business. Try another way.');
  }
}

async function phoneStart(businessUserId, actorUserId, body) {
  const channel = body.channel === 'call' ? 'call' : 'sms';
  if (!phoneProvider.verifyConfigured()) {
    throw new ClaimError(503, 'proof_unavailable', 'Phone codes aren\'t available right now. Try another way.');
  }
  const target = await link.resolveTarget(businessUserId, body);
  const phone = phoneTarget(target, body.record_id ? 'registry' : 'auto');
  if (!phone) throw new ClaimError(422, 'no_phone_on_record', 'There\'s no phone number on this record. Try another way.');
  if (phone.method === 'catalog_phone') await checkListingAddress(businessUserId, target.place);
  const budget = await checkBudget(businessUserId, phone.type, codes.RESEND_AFTER_S, { channel });

  const expiresAt = iso(Date.now() + codes.CODE_TTL_MS);
  const row = await evidence.insert(businessUserId, phone.type, {
    method: phone.method, channel, target: link.targetIds(target), expires_at: expiresAt, tries: 0,
    actor_user_id: actorUserId,
  });
  let sent;
  try {
    sent = await phoneProvider.startVerification(phone.e164, { channel });
  } catch (err) {
    await evidence.end(row, 'send_failed');
    if (phoneProvider.usedUp(err)) {
      throw new ClaimError(429, 'too_many_codes', 'That number has had too many codes. Wait ten minutes, or try another way.',
        { retry_after_s: 600 });
    }
    logger.warn('businessClaim.phone_send_failed', { businessUserId, status: err.status, code: err.twilioCode });
    throw new ClaimError(503, 'could_not_send', 'We couldn\'t send a code to that number just now. Try again, or try another way.');
  }
  await evidence.updateIfUnchanged(row, { metadata: { sent_at: new Date().toISOString(), verify_sid: sent.sid || null } });
  await evidence.supersede(businessUserId, phone.type, row.id);
  return {
    evidence_id: row.id, method: phone.method, channel, target_hint: phone.hint, expires_at: expiresAt,
    resend_after_s: codes.RESEND_AFTER_S, sends_left_today: Math.max(0, budget.sendsLeft - 1),
  };
}

async function phoneConfirm(businessUserId, actorUserId, { evidence_id: evidenceId, code }) {
  const row = await evidence.load(businessUserId, evidenceId, PHONE_TYPES);
  if (!row) throw new ClaimError(404, 'not_found', 'We couldn\'t find that code request. Ask for a new code.');
  checkCodeRow(row);
  if (!/^\d{6}$/.test(String(code || ''))) return spendTry(row);
  if (!phoneProvider.verifyConfigured()) {
    throw new ClaimError(503, 'proof_unavailable', 'Phone codes aren\'t available right now. Try another way.');
  }
  const target = await link.reloadTarget(businessUserId, row.metadata?.target);
  const phone = phoneTarget(target, row.evidence_type === 'registry_phone_code' ? 'registry' : 'catalog');
  if (!phone) throw new ClaimError(422, 'no_phone_on_record', 'There\'s no phone number on this record anymore. Try another way.');
  let result;
  try {
    // A code the provider already accepted, given back because the rest broke off: it accepts each code once.
    result = row.metadata?.proved_at ? 'approved' : await phoneProvider.checkVerification(phone.e164, String(code));
  } catch (err) {
    logger.warn('businessClaim.phone_check_failed', { businessUserId, status: err.status });
    throw new ClaimError(503, 'could_not_send', 'We couldn\'t check the code just now. Try again in a moment.');
  }
  if (result === 'locked') {
    await evidence.end(row, 'locked');
    throw new ClaimError(429, 'too_many_tries', 'Too many wrong codes. Ask for a new code, or try another way.');
  }
  if (result === 'closed') {
    await evidence.end(row, 'expired');
    throw new ClaimError(410, 'code_expired', 'That code has expired. Ask for a new one.');
  }
  if (result !== 'approved') return spendTry(row);
  return finish(row, {}, { businessUserId, actorUserId, method: phone.method, target });
}

// ─── Domain email ───────────────────────────────────────────────────────────

/** The business's own domain the target names (record's website domain, else the listing's website). */
function targetDomain(target) {
  return ownDomain(target.record?.website_domain) || ownDomain(target.place?.website_domain || target.place?.website);
}

/** The email's domain is the site's domain, or one is a subdomain of the other (mail.joes.com, www.joes.com). */
/**
 * Does a domain the person controls (an email's, or one they point DNS at) prove this site? The same domain, or one
 * under it (mail.joescafe.com for joescafe.com). Never one above it: the domain above a site's subdomain
 * (food-ts.com above cafenatalia.food-ts.com) belongs to whoever hosts the subdomain, usually a platform that serves
 * many businesses, so its staff could otherwise prove any business it hosts. `www.` is already dropped (domainOf).
 */
function sameSite(provingDomain, siteDomain) {
  return provingDomain === siteDomain || provingDomain.endsWith(`.${siteDomain}`);
}

async function domainStart(businessUserId, actorUserId, body) {
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new ClaimError(400, 'bad_email', 'Enter an email address at your business\'s website.');
  }
  const emailDomain = email.split('@')[1];
  if (isFreeEmailDomain(emailDomain)) {
    throw new ClaimError(422, 'free_email_domain', 'Use an email at your business\'s own website, not a free email address.');
  }
  const target = await link.resolveTarget(businessUserId, body);
  const siteDomain = targetDomain(target);
  if (!siteDomain) throw new ClaimError(422, 'no_domain_on_record', 'This record doesn\'t list a website of the business\'s own. Try another way.');
  if (target.place?.brand || (await link.chainDomainsOf([siteDomain])).has(siteDomain)) {
    throw new ClaimError(422, 'no_domain_on_record', "This website is shared by a chain's many locations, so it can't prove this one. Use this location's phone or a postcard.", { chain: true });
  }
  if (!sameSite(emailDomain, siteDomain)) {
    throw new ClaimError(422, 'domain_mismatch', `Use an email ending in @${siteDomain}, the website on this record.`,
      { domain: siteDomain });
  }
  if (!codes.canHashCodes() || !await canSendEmail()) {
    throw new ClaimError(503, 'proof_unavailable', 'Email codes aren\'t available right now. Try another way.');
  }
  const budget = await checkBudget(businessUserId, 'domain_code', codes.RESEND_AFTER_S);
  const code = codes.newCode();
  const expiresAt = iso(Date.now() + codes.CODE_TTL_MS);
  const row = await evidence.insert(businessUserId, 'domain_code', {
    method: 'domain_email', target: link.targetIds(target), domain: siteDomain, email_hint: maskEmail(email),
    expires_at: expiresAt, tries: 0, actor_user_id: actorUserId,
  });
  await evidence.updateIfUnchanged(row, { metadata: { code_hash: codes.codeHash(row.id, code) } });
  const { sent } = await sendClaimCodeEmail({ toEmail: email, code, businessName: await businessName(businessUserId) });
  const latest = await evidence.load(businessUserId, row.id, ['domain_code']);
  if (!sent) {
    await evidence.end(latest || row, 'send_failed');
    throw new ClaimError(503, 'could_not_send', 'We couldn\'t send the email just now. Try again, or try another way.');
  }
  await evidence.updateIfUnchanged(latest, { metadata: { sent_at: new Date().toISOString() } });
  await evidence.supersede(businessUserId, 'domain_code', row.id);
  return {
    evidence_id: row.id, method: 'domain_email', target_hint: maskEmail(email), expires_at: expiresAt,
    resend_after_s: codes.RESEND_AFTER_S, sends_left_today: Math.max(0, budget.sendsLeft - 1),
  };
}

async function codeConfirm(businessUserId, actorUserId, { evidence_id: evidenceId, code }, type, method) {
  const row = await evidence.load(businessUserId, evidenceId, [type]);
  if (!row) throw new ClaimError(404, 'not_found', 'We couldn\'t find that code request. Ask for a new code.');
  checkCodeRow(row);
  if (!codes.codeMatches(row.id, code, row.metadata?.code_hash)) return spendTry(row);
  const target = await link.reloadTarget(businessUserId, row.metadata?.target);
  return finish(row, {}, { businessUserId, actorUserId, method, target });
}

const domainConfirm = (b, a, body) => codeConfirm(b, a, body, 'domain_code', 'domain_email');

// ─── DNS TXT / homepage meta tag ────────────────────────────────────────────

async function dnsStart(businessUserId, actorUserId, body) {
  const target = await link.resolveTarget(businessUserId, body);
  const named = [target.record?.website_domain, target.place?.website_domain || target.place?.website]
    .map(domainOf).filter((d) => d && !isSharedSite(d));
  if (!named.length) throw new ClaimError(422, 'no_domain_on_record', 'This record doesn\'t list a website of the business\'s own. Try another way.');
  const chains = target.place?.brand ? new Set(named) : await link.chainDomainsOf(named);
  const listed = named.filter((d) => !chains.has(d));
  if (!listed.length) throw new ClaimError(422, 'no_domain_on_record', "This website is shared by a chain's many locations, so it can't prove this one. Use this location's phone or a postcard.", { chain: true });
  let domain = listed[0];
  if (body.domain) {
    const asked = domainOf(body.domain);
    const match = asked && listed.find((d) => sameSite(asked, d));
    if (!match) {
      throw new ClaimError(422, 'domain_mismatch', `Use ${listed[0]}, the website on this record.`, { domain: listed[0] });
    }
    domain = asked;
  }
  // The same token while one is waiting for this domain, so a DNS change made yesterday still counts.
  const waiting = (await evidence.pending(businessUserId))
    .find((row) => row.evidence_type === 'dns_txt' && row.metadata?.domain === domain);
  let row = waiting;
  if (!row) {
    row = await evidence.insert(businessUserId, 'dns_txt', {
      method: 'dns_txt', target: link.targetIds(target), domain, token: codes.newToken(),
      expires_at: iso(Date.now() + DNS_TTL_MS), checks: 0, actor_user_id: actorUserId,
    });
  }
  const { token } = row.metadata;
  return {
    evidence_id: row.id, method: 'dns_txt', domain, txt_record: `pantopus-verify=${token}`,
    meta_tag: `<meta name="pantopus-verify" content="${token}">`, expires_at: row.metadata.expires_at,
  };
}

async function dnsConfirm(businessUserId, actorUserId, { evidence_id: evidenceId }) {
  const row = await evidence.load(businessUserId, evidenceId, ['dns_txt']);
  if (!row || row.status !== 'pending') throw new ClaimError(404, 'not_found', 'We couldn\'t find that check. Start again.');
  if (Date.now() > new Date(row.metadata?.expires_at || 0).getTime()) {
    await evidence.end(row, 'expired');
    throw new ClaimError(410, 'code_expired', 'That check has expired. Start again for a new record to add.');
  }
  const { found, checked } = await findToken(row.metadata.domain, row.metadata.token, { userId: actorUserId });
  if (!found) {
    await evidence.updateIfUnchanged(row, { metadata: { checks: Number(row.metadata.checks || 0) + 1,
      last_checked_at: new Date().toISOString() } }).catch(() => {});
    throw new ClaimError(422, 'not_found_yet', 'We don\'t see it yet. DNS changes can take a while; try again in a few minutes.',
      { checked });
  }
  const target = await link.reloadTarget(businessUserId, row.metadata?.target);
  return finish(row, { found_in: found }, { businessUserId, actorUserId, method: 'dns_txt', target });
}

// ─── Postcard ───────────────────────────────────────────────────────────────

/**
 * Where a postcard goes: the street of the listing or record it proves (never a home-like or individual one). A postcard
 * proves only that address, so it proves the business only when that is the record's or listing's street. The
 * business's own location may be named (location_id, for its suite line) when its street is that same one.
 */
async function mailAddress(businessUserId, target, locationId) {
  let address = null;
  if (target.place && !target.place.home_like && target.place.street) {
    address = { line1: target.place.street, line2: null, city: target.place.city, state: target.place.state,
      zip: target.place.zipcode };
  } else if (target.record && !target.record.is_home_like && !target.record.is_individual && target.record.address) {
    const record = target.record;
    address = { line1: record.address, line2: null, city: record.city, state: record.state, zip: record.zipcode };
  }
  if (!address || !locationId) return address;
  const { data: location, error } = await supabaseAdmin.from('BusinessLocation')
    .select('id, address, address2, city, state, zipcode, is_active')
    .eq('id', locationId).eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw error;
  if (!location || !location.is_active) throw new ClaimError(404, 'not_found', 'We couldn\'t find that location.');
  const same = normalizeStreet(location.address, location.zipcode);
  if (!same || same !== normalizeStreet(address.line1, address.zip)) {
    throw new ClaimError(422, 'no_street_for_mail',
      'A postcard can only prove the street address on this record. Choose that address, or try another way.');
  }
  return { ...address, line2: location.address2 || null };
}

async function mailStart(businessUserId, actorUserId, body) {
  const target = await link.resolveTarget(businessUserId, body);
  const address = await mailAddress(businessUserId, target, body.location_id);
  if (!address || !address.line1 || !address.city || !address.zip) {
    throw new ClaimError(422, 'no_street_for_mail', 'There\'s no business street address to mail a code to. Try another way.');
  }
  const name = await businessName(businessUserId);
  // The business address checks, fail-closed: no home, no PO box or mailbox store, no address it can't find.
  const verdict = await validateBusinessAddress({
    address: address.line1, address2: address.line2 || undefined, city: address.city, state: address.state || '',
    zipcode: address.zip || '', country: 'US', business_user_id: businessUserId, business_name: name,
  });
  const status = verdict?.decision?.status;
  if (status === 'conflict') {
    throw new ClaimError(422, 'home_address', 'A postcard can\'t go to this address: it belongs to a home on Pantopus. Try another way.');
  }
  if (status !== 'ok' && status !== 'mixed_use' && status !== 'place_mismatch') {
    throw new ClaimError(422, 'no_street_for_mail', 'We can only mail a code to a business street address we can find. Try another way.');
  }
  if (!codes.canHashCodes() || !mailVendorService.canSendPostcards()) {
    throw new ClaimError(503, 'proof_unavailable', 'Postcards aren\'t available right now. Try another way.');
  }
  const budget = await checkBudget(businessUserId, 'mail_code', MAIL_RESEND_AFTER_S);
  const code = codes.newCode();
  const expiresAt = iso(Date.now() + MAIL_TTL_MS);
  const addressHint = [address.line1, address.city].filter(Boolean).join(', ');
  const row = await evidence.insert(businessUserId, 'mail_code', {
    method: 'mail_code', target: link.targetIds(target), location_id: body.location_id || null,
    address_hint: addressHint, expires_at: expiresAt, tries: 0, actor_user_id: actorUserId,
  });
  const withHash = await evidence.updateIfUnchanged(row, { metadata: { code_hash: codes.codeHash(row.id, code) } });
  const sent = await mailVendorService.dispatchBusinessClaimPostcard({
    evidenceId: row.id, address, code, businessName: name,
  });
  if (!sent.success) {
    if (!sent.deliveryUnknown) await evidence.end(withHash || row, 'send_failed');
    throw new ClaimError(503, 'could_not_send', 'We couldn\'t send the postcard just now. Try again later, or try another way.');
  }
  await evidence.updateIfUnchanged(withHash, { metadata: { sent_at: new Date().toISOString(), vendor: sent.vendor,
    vendor_job_id: sent.vendorJobId } });
  await evidence.supersede(businessUserId, 'mail_code', row.id);
  return {
    evidence_id: row.id, method: 'mail_code', address_hint: addressHint,
    expected_by: iso(Date.now() + MAIL_DELIVERY_DAYS * 24 * 60 * 60 * 1000).slice(0, 10),
    resend_after_s: MAIL_RESEND_AFTER_S, expires_at: expiresAt,
    sends_left_today: Math.max(0, budget.sendsLeft - 1),
  };
}

const mailConfirm = (b, a, body) => codeConfirm(b, a, body, 'mail_code', 'mail_code');

// ─── Status ─────────────────────────────────────────────────────────────────

async function claimStatus(businessUserId) {
  const [{ data: profile, error }, rows] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('verification_status, identity_verification_tier, attributes')
      .eq('business_user_id', businessUserId).maybeSingle(),
    evidence.pending(businessUserId),
  ]);
  if (error) throw error;
  const linkedRecords = await linkedRecordCandidates(businessUserId);
  return {
    verification_status: profile?.verification_status || 'unverified',
    identity_verification_tier: profile?.identity_verification_tier || 'bi0_unverified',
    linked_records: linkedRecords,
    catalog_ids: profile?.attributes?.catalog_ids || null,
    pending: rows.map((row) => ({
      evidence_id: row.id,
      method: row.metadata?.method,
      target_hint: row.metadata?.email_hint || row.metadata?.address_hint || row.metadata?.domain || null,
      expires_at: row.metadata?.expires_at || null,
    })),
  };
}

/** The records linked to this business, in the RecordCandidate shape (never private_people or a full phone). */
async function linkedRecordCandidates(businessUserId) {
  const { data, error } = await supabaseAdmin.from('PublicBusinessRecord')
    .select('id').eq('business_user_id', businessUserId).limit(8);
  if (error || !(data || []).length) return [];
  const sources = require('./sources');
  const more = await Promise.all(data.map((r) => sources.call('records', 'getRecord', [r.id], null)));
  const toCandidate = (r) => r && ({
      id: r.id, source: r.source, source_label: r.source_label, kind: r.kind, name: r.name, city: r.city,
      state: r.state, zipcode: r.zipcode, street: r.is_home_like || r.is_individual ? null : (r.address || null),
      licence: r.identifiers?.licence || null, status: r.status, valid_until: isoDay(r.valid_until),
      phone_hint: maskPhone(r.phone_e164), has_phone: Boolean(r.phone_e164), website_domain: r.website_domain || null,
      checked_on: r.checked_on || isoDay(r.fetched_at), claimed: true, category: categoryOfRecord(r),
    is_individual: Boolean(r.is_individual), is_home_like: Boolean(r.is_home_like),
  });
  return more.map((m) => toCandidate(m.value)).filter(Boolean);
}

module.exports = {
  phoneStart, phoneConfirm, domainStart, domainConfirm, dnsStart, dnsConfirm, mailStart, mailConfirm, claimStatus,
  sameSite, targetDomain, linkedRecordCandidates,
};
