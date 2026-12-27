'use strict';

// What a proof proves and what it changes (contract §5.3, plan §4): which record or listing it is about, linking it to
// the business (never over another business's link), the status it earns (never lower), the blank fields it fills,
// and the nonprofit check by EIN.

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { VERIFICATION_RANK } = require('../../utils/businessConstants');
const { writeAuditLog } = require('../../utils/businessPermissions');
const { calculateAndStoreCompleteness } = require('../../utils/businessCompleteness');
const { namesAgree } = require('../../utils/businessTieRule');
const { grantVerifiedTypeFee } = require('../businessEntityService');
const { weeklyHoursProblem } = require('../scheduling/businessHours');
const sources = require('./sources');
const { ClaimError } = require('./evidence');
const { CHAIN_LISTINGS, domainOf, httpsUrl, recordFromCatalog } = require('./proofs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORT_URL = `${String(process.env.WEB_APP_URL || process.env.APP_URL || 'https://pantopus.com').replace(/\/+$/, '')}/support`;

const STATUS_TIER = {
  government_verified: 'bi4_authority',
  document_verified: 'bi3_documented',
};

// What each proof earns, and how a linked record says it was linked.
const METHODS = {
  registry_phone: { status: 'government_verified', linkMethod: 'registry_phone_code', evidenceType: 'registry_phone_code' },
  catalog_phone: { status: 'document_verified', linkMethod: 'catalog_phone_code', evidenceType: 'catalog_phone_code' },
  domain_email: { status: 'document_verified', linkMethod: 'domain_code', evidenceType: 'domain_code' },
  dns_txt: { status: 'document_verified', linkMethod: 'dns_txt', evidenceType: 'dns_txt' },
  mail_code: { status: 'document_verified', linkMethod: 'mail_code', evidenceType: 'mail_code' },
};

const linkedRefusal = () => new ClaimError(409, 'record_linked',
  'Another business on Pantopus has already proved this one. If it\'s yours, contact support and we\'ll sort it out.',
  { support_url: SUPPORT_URL });

/** 'rec:<uuid>' or '<uuid>' → uuid. */
function recordIdOf(value) {
  const id = String(value || '').replace(/^rec:/, '');
  return UUID.test(id) ? id : null;
}

/** 'cat:<pantopus id>' → { pantopusId }, 'osm:node/123' → { osmRef: 'node/123' }. */
function catalogRefOf(value) {
  const text = String(value || '').trim();
  const osm = text.match(/^osm:((?:node|way|relation)\/\d+)$/);
  if (osm) return { osmRef: osm[1] };
  const id = text.replace(/^cat:/, '');
  return /^[A-Za-z0-9:_-]{3,80}$/.test(id) ? { pantopusId: id } : null;
}

/** Is this catalog or map place already proved by another business? A deleted one no longer holds it. */
async function placeLinkedElsewhere(businessUserId, { pantopusId, osmRef }) {
  const path = pantopusId ? 'attributes->catalog_ids->>pantopus_id' : 'attributes->catalog_ids->>osm_ref';
  const { data, error } = await supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, account:business_user_id!inner(account_type)')
    .eq('account.account_type', 'business')
    .eq(path, pantopusId || osmRef)
    .not('attributes->claim', 'is', null)
    .neq('business_user_id', businessUserId)
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

/**
 * The record and/or listing a proof is about. Refuses 409 record_linked when another business already proved either;
 * 404 when it doesn't exist; 503 proof_unavailable when its source can't be read.
 *
 * @returns {Promise<{ record: object|null, place: object|null, osmRef: string|null }>}
 */
async function resolveTarget(businessUserId, { record_id: recordInput, catalog_id: catalogInput }, { required = true } = {}) {
  const recordId = recordInput ? recordIdOf(recordInput) : null;
  const catalogRef = catalogInput ? catalogRefOf(catalogInput) : null;
  if ((recordInput && !recordId) || (catalogInput && !catalogRef)) {
    throw new ClaimError(400, 'bad_target', 'That record or listing id isn\'t one we know.');
  }
  if (!recordId && !catalogRef && required) {
    throw new ClaimError(400, 'bad_target', 'Choose your business from the list first.');
  }
  let record = null;
  let place = null;
  if (recordId) {
    const { ok, value } = await sources.call('records', 'getRecord', [recordId], null);
    if (!ok) throw new ClaimError(503, 'proof_unavailable', 'We can\'t check public records right now. Try again soon, or try another way.');
    if (!value) throw new ClaimError(404, 'not_found', 'We couldn\'t find that record anymore.');
    record = value;
    if (record.business_user_id && record.business_user_id !== businessUserId) throw linkedRefusal();
  }
  if (catalogRef?.pantopusId) {
    if (/^biz_sub_[a-z0-9]{1,32}$/.test(catalogRef.pantopusId)) {
      // eslint-disable-next-line global-require
      const submissions = require('../businessMap/submissions');
      const sub = await submissions.getApprovedSubmission(catalogRef.pantopusId);
      if (!sub) throw new ClaimError(404, 'not_found', 'We couldn\'t find that listing anymore.');
      place = submissions.submissionToCatalogPlace(sub);
    } else {
      const { ok, value } = await sources.call('catalog', 'byId', [catalogRef.pantopusId], null);
      if (!ok) throw new ClaimError(503, 'proof_unavailable', 'We can\'t check business listings right now. Try again soon, or try another way.');
      if (!value) throw new ClaimError(404, 'not_found', 'We couldn\'t find that listing anymore.');
      place = value;
    }
  }
  if (catalogRef && await placeLinkedElsewhere(businessUserId, catalogRef)) throw linkedRefusal();
  return { record, place, osmRef: catalogRef?.osmRef || null };
}

/** The target as kept in an evidence row's metadata (ids only, never a phone or an owner name). */
function targetIds(target) {
  return {
    record_id: target.record?.id || null,
    catalog_id: target.place?.pantopus_id || null,
    osm_ref: target.osmRef || null,
  };
}

/** Load a target again from the ids an evidence row kept. */
async function reloadTarget(businessUserId, ids) {
  return resolveTarget(businessUserId, {
    record_id: ids?.record_id || undefined,
    catalog_id: ids?.catalog_id ? `cat:${ids.catalog_id}` : ids?.osm_ref ? `osm:${ids.osm_ref}` : undefined,
  }, { required: false });
}

/**
 * The domains among these that belong to a chain: on CHAIN_LISTINGS or more catalog listings, or on a branded one.
 * A chain's email or DNS proves a job at the chain, not ownership of one store (S2's finding). Unknown when the
 * catalog can't be read: then nothing counts as a chain here, and the proofs still need the domain on the record.
 */
async function chainDomainsOf(domains) {
  const unique = [...new Set(domains.map(domainOf).filter(Boolean))];
  const answers = await Promise.all(unique.map((domain) => sources.call('catalog', 'byDomain',
    [domain, { limit: CHAIN_LISTINGS }], [])));
  const chains = new Set();
  unique.forEach((domain, i) => {
    const listings = answers[i].value || [];
    if (listings.length >= CHAIN_LISTINGS || listings.some((p) => p && p.brand)) chains.add(domain);
  });
  return chains;
}

// ─── Linking ────────────────────────────────────────────────────────────────

/** Link the record to this business, atomically: a record another business holds is never taken over. */
async function linkRecord(businessUserId, recordId, linkMethod) {
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('PublicBusinessRecord')
    .update({ business_user_id: businessUserId, linked_at: now, link_method: linkMethod })
    .eq('id', recordId)
    .or(`business_user_id.is.null,business_user_id.eq.${businessUserId}`)
    .select('id');
  if (error) throw error;
  if (!(data || []).length) throw linkedRefusal();
}

/** Undo a record link this business made (a lost race): only its own. */
async function unlinkRecord(businessUserId, recordId) {
  const { error } = await supabaseAdmin.from('PublicBusinessRecord')
    .update({ business_user_id: null, linked_at: null, link_method: null })
    .eq('id', recordId).eq('business_user_id', businessUserId);
  if (error) logger.warn('businessClaim.unlink_failed', { businessUserId, error: error.message });
}

/**
 * Did another business link this listing at the same time and first? The earlier claim.at wins; on the same instant,
 * the smaller business id (every racer decides the same way).
 */
async function lostPlaceRace(businessUserId, { pantopusId, osmRef }, mine) {
  const path = pantopusId ? 'attributes->catalog_ids->>pantopus_id' : 'attributes->catalog_ids->>osm_ref';
  const { data, error } = await supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, attributes, account:business_user_id!inner(account_type)')
    .eq('account.account_type', 'business')
    .eq(path, pantopusId || osmRef)
    .not('attributes->claim', 'is', null)
    .neq('business_user_id', businessUserId);
  if (error) throw error;
  return (data || []).some((row) => {
    const at = String(row.attributes?.claim?.at || '');
    return at < mine || (at === mine && String(row.business_user_id) < String(businessUserId));
  });
}

/** Put back this business's catalog_ids and claim as they were before the lost proof. */
async function restoreLink(businessUserId, before) {
  const { data } = await supabaseAdmin.from('BusinessProfile')
    .select('attributes').eq('business_user_id', businessUserId).maybeSingle();
  const attributes = { ...(data?.attributes || {}) };
  for (const key of ['catalog_ids', 'claim']) {
    if (before[key] === undefined) delete attributes[key];
    else attributes[key] = before[key];
  }
  const { error } = await supabaseAdmin.from('BusinessProfile')
    .update({ attributes, updated_at: new Date().toISOString() }).eq('business_user_id', businessUserId);
  if (error) logger.error('businessClaim.restore_link_failed', { businessUserId, error: error.message });
}

/** Raise the business's status to `status`; a higher status stays. Answers the status it has now. */
async function upgradeStatus(businessUserId, status, actorUserId) {
  const lower = Object.keys(VERIFICATION_RANK).filter((s) => VERIFICATION_RANK[s] < VERIFICATION_RANK[status]);
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('BusinessProfile')
    .update({
      verification_status: status,
      verification_tier: status,
      identity_verification_tier: STATUS_TIER[status],
      verified_at: now,
      verified_by: actorUserId,
      updated_at: now,
    })
    .eq('business_user_id', businessUserId)
    .or(`verification_status.is.null,verification_status.in.(${lower.join(',')})`)
    .select('verification_status, identity_verification_tier');
  if (error) throw error;
  if ((data || []).length) return data[0];
  const { data: current, error: readError } = await supabaseAdmin.from('BusinessProfile')
    .select('verification_status, identity_verification_tier').eq('business_user_id', businessUserId).maybeSingle();
  if (readError) throw readError;
  return current || { verification_status: status, identity_verification_tier: STATUS_TIER[status] };
}

// ─── Filling blanks ─────────────────────────────────────────────────────────

const blank = (value) => value == null || (typeof value === 'string' && value.trim() === '')
  || (Array.isArray(value) && value.length === 0);

/**
 * Fill only what the business left blank, from what the proof is about: the listing's public phone and website, the
 * record's website domain and legal name, and the listing's hours on a location that has none. The registry phone is
 * never written anywhere public. A street is never added here: locations go through the address checks of the
 * location routes, and the app's "Confirm or fix" step offers them. A line the owner hid in the business file is empty
 * on purpose (the file keeps what it hid), so it stays empty.
 */
async function fillBlanks(businessUserId, { record, place }) {
  const filled = [];
  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile')
    .select('public_phone, website, primary_location_id, attributes')
    .eq('business_user_id', businessUserId)
    .maybeSingle();
  if (error) throw error;
  if (!profile) return filled;
  const hidden = (key) => profile.attributes?.file_overrides?.[key]?.state === 'hidden';
  const updates = {};
  if (blank(profile.public_phone) && !hidden('public_phone') && place?.phone_e164) {
    updates.public_phone = place.phone_e164;
    filled.push('public_phone');
  }
  const website = httpsUrl(place?.website) || httpsUrl(record?.website_domain);
  if (blank(profile.website) && !hidden('website') && website) {
    updates.website = website;
    filled.push('website');
  }
  if (Object.keys(updates).length) {
    const { error: updateError } = await supabaseAdmin.from('BusinessProfile')
      .update({ ...updates, updated_at: new Date().toISOString() }).eq('business_user_id', businessUserId);
    if (updateError) throw updateError;
  }

  const legalName = record?.name || (place?.registry ? place.name : null);
  if (legalName) {
    const { data: priv } = await supabaseAdmin.from('BusinessPrivate')
      .select('legal_name').eq('business_user_id', businessUserId).maybeSingle();
    if (priv && blank(priv.legal_name)) {
      await supabaseAdmin.from('BusinessPrivate')
        .update({ legal_name: legalName, updated_at: new Date().toISOString() }).eq('business_user_id', businessUserId);
      filled.push('legal_name');
    }
  }

  const hours = Array.isArray(place?.hours) ? place.hours.filter((h) => Number.isInteger(h.day_of_week)
    && h.day_of_week >= 0 && h.day_of_week <= 6 && /^\d{2}:\d{2}$/.test(h.open_time || '')
    && /^\d{2}:\d{2}$/.test(h.close_time || '')) : [];
  // Through the weekly-hours function the hours editor uses (up to three open times a day, atomically). A week it
  // wouldn't take is left to the owner's "Confirm or fix" step.
  if (hours.length && !weeklyHoursProblem(hours) && profile.primary_location_id) {
    const { count, error: countError } = await supabaseAdmin.from('BusinessHours')
      .select('id', { count: 'exact', head: true }).eq('location_id', profile.primary_location_id);
    if (!countError && (count || 0) === 0) {
      const { error: hoursError } = await supabaseAdmin.rpc('replace_business_weekly_hours', {
        p_business_id: businessUserId,
        p_location_id: profile.primary_location_id,
        p_hours: hours.map((h) => ({ day_of_week: h.day_of_week, open_time: h.open_time, close_time: h.close_time,
          is_closed: false, notes: null })),
      });
      if (!hoursError) filled.push('hours');
      else logger.warn('businessClaim.fill_hours_failed', { businessUserId, error: hoursError.message });
    }
  }
  return filled;
}

// ─── Nonprofits: the IRS list by EIN ────────────────────────────────────────

/**
 * A 501(c)(3) on the IRS exempt organizations list, matched by EIN to a record this proof linked (or one that shares
 * its EIN), with a name that agrees with the business's, is a verified nonprofit without a reviewer: the same
 * approved 'ein_verification' row a reviewer would leave, and the same 0% rate (grantVerifiedTypeFee). Only for a
 * business that is a nonprofit_501c3 and proved who it is.
 */
async function approveNonprofitByEin(businessUserId, record, actorUserId, place = null) {
  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile')
    .select('business_type, attributes').eq('business_user_id', businessUserId).maybeSingle();
  const official = record || recordFromCatalog(place);
  if (error || profile?.business_type !== 'nonprofit_501c3' || !official) return false;
  const ein = official.identifiers?.ein || (official.source === 'irs_eo_bmf' ? official.source_id : null);
  if (!ein) return false;
  let irs = official.source === 'irs_eo_bmf' ? official : null;
  if (!irs) {
    const { value } = await sources.call('records', 'nonprofitByEin', [ein], null);
    irs = value;
  }
  if (!irs) {
    const { value: hits } = await sources.call('catalog', 'byNumber', [ein, { limit: 5 }], []);
    const match = (hits || []).find((p) => p?.registry?.source === 'irs_eo_bmf');
    if (match) irs = recordFromCatalog(match);
  }
  if (!irs || String(irs.facts?.nonprofit?.subsection || '') !== '03') return false;
  const { data: business } = await supabaseAdmin.from('User').select('name').eq('id', businessUserId).maybeSingle();
  if (!namesAgree(irs.name, business?.name) && !namesAgree(irs.name, official.name)) return false;

  const { data: existing } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .select('id').eq('business_user_id', businessUserId).in('evidence_type', ['ein_verification', 'tax_exempt_letter'])
    .eq('status', 'approved').limit(1);
  if ((existing || []).length) return true;
  const now = new Date().toISOString();
  const { error: insertError } = await supabaseAdmin.from('BusinessVerificationEvidence').insert({
    business_user_id: businessUserId,
    evidence_type: 'ein_verification',
    status: 'approved',
    reviewed_at: now,
    reviewer_notes: 'Matched by EIN on the IRS exempt organizations list',
    metadata: { auto: 'irs_eo_bmf', record_id: irs.id || null, catalog_id: place?.pantopus_id || null, ein_last4: String(ein).slice(-4) },
  });
  if (insertError) throw insertError;
  await grantVerifiedTypeFee(businessUserId, 'ein_verification', actorUserId);
  const attrs = { ...(profile.attributes || {}) };
  if (attrs.awaiting_nonprofit_verification) {
    delete attrs.awaiting_nonprofit_verification;
    await supabaseAdmin.from('BusinessProfile').update({ attributes: attrs, updated_at: now })
      .eq('business_user_id', businessUserId);
  }
  return true;
}

// ─── Finishing a proof ──────────────────────────────────────────────────────

/**
 * A proof succeeded: link what it proved, raise the status, fill blanks, keep catalog_ids and claim, recalculate
 * completeness. Answers the contract's ClaimResult.
 */
async function completeProof({ businessUserId, actorUserId, method, target, evidenceId }) {
  const rule = METHODS[method];
  const { record, place, osmRef } = target;
  // A record link this proof makes (not one the business had already), so a lost listing race can undo it.
  const newRecordLink = Boolean(record) && record.business_user_id !== businessUserId;
  if (record) await linkRecord(businessUserId, record.id, rule.linkMethod);
  const placeRef = { pantopusId: place?.pantopus_id, osmRef };
  if ((place || osmRef) && await placeLinkedElsewhere(businessUserId, placeRef)) {
    if (newRecordLink) await unlinkRecord(businessUserId, record.id);
    throw linkedRefusal();
  }

  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile')
    .select('attributes').eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw error;
  const before = profile?.attributes || {};
  const attributes = { ...before };
  if (place || osmRef) {
    attributes.catalog_ids = {
      ...(attributes.catalog_ids || {}),
      ...(place ? { pantopus_id: place.pantopus_id, overture_id: place.ids?.overture_id || null,
        fsq_id: place.ids?.fsq_id || null } : {}),
      ...(osmRef ? { osm_ref: osmRef } : {}),
    };
  }
  const now = new Date().toISOString();
  attributes.claim = { method, at: now, record_id: record?.id || attributes.claim?.record_id || null,
    catalog_id: place?.pantopus_id || attributes.claim?.catalog_id || null };
  const { error: attrError } = await supabaseAdmin.from('BusinessProfile')
    .update({ attributes, updated_at: now }).eq('business_user_id', businessUserId);
  if (attrError) throw attrError;

  // Two businesses proving one listing at the same moment both pass the check above. Read back: the earlier claim
  // keeps it; the later one puts back its own earlier link and answers 409, before any status changes.
  if ((place || osmRef) && await lostPlaceRace(businessUserId, placeRef, now)) {
    await restoreLink(businessUserId, before);
    if (newRecordLink) await unlinkRecord(businessUserId, record.id);
    throw linkedRefusal();
  }

  if (place?.pantopus_id) {
    try { require('../businessMap/exclusions').invalidate(place.pantopus_id); } catch { /* best-effort */ }
  }
  if (osmRef) {
    try {
      const osmId = require('../businessMap/osmFallback').osmListingIdFromRef(osmRef);
      if (osmId) require('../businessMap/exclusions').invalidate(osmId);
    } catch { /* best-effort */ }
  }

  // The owner's own proof: verified_by stays for a reviewer's name.
  const status = await upgradeStatus(businessUserId, rule.status, null);

  let filled = [];
  try {
    filled = await fillBlanks(businessUserId, { record, place });
  } catch (err) {
    logger.warn('businessClaim.fill_failed', { businessUserId, error: err.message });
  }
  let nonprofit = false;
  try {
    nonprofit = await approveNonprofitByEin(businessUserId, record, actorUserId, place);
  } catch (err) {
    logger.warn('businessClaim.nonprofit_check_failed', { businessUserId, error: err.message });
  }
  calculateAndStoreCompleteness(businessUserId).catch((err) => {
    logger.warn('businessClaim.completeness_failed', { businessUserId, error: err.message });
  });
  await writeAuditLog(businessUserId, actorUserId, 'business_claim.proved', 'BusinessVerificationEvidence', evidenceId, {
    method, record_id: record?.id || null, catalog_id: place?.pantopus_id || null, osm_ref: osmRef || null,
    nonprofit_by_ein: nonprofit,
  });

  const { data: business } = await supabaseAdmin.from('User').select('id, username, name').eq('id', businessUserId).maybeSingle();
  const { data: pub } = await supabaseAdmin.from('BusinessProfile').select('is_published').eq('business_user_id', businessUserId).maybeSingle();
  return {
    verified: true,
    verification_status: status.verification_status,
    identity_verification_tier: status.identity_verification_tier,
    linked: { record_id: record?.id || null, catalog_id: place?.pantopus_id || (osmRef ? `osm:${osmRef}` : null) },
    filled,
    ...(nonprofit ? { nonprofit_verified: true } : {}),
    business: { id: businessUserId, username: business?.username || null, name: business?.name || null,
      is_published: Boolean(pub?.is_published) },
  };
}

module.exports = {
  chainDomainsOf, METHODS, SUPPORT_URL, recordIdOf, catalogRefOf, resolveTarget, reloadTarget, targetIds, linkRecord, upgradeStatus,
  fillBlanks, approveNonprofitByEin, completeProof, placeLinkedElsewhere, linkedRefusal,
};
