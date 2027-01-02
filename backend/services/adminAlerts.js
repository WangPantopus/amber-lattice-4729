// ============================================================
// ADMIN ALERTS — "usually within hours" is a promise a person has to
// be able to keep. When a home claim (ownership, residency, address,
// challenge, or instant claim) lands, the founder/admin inbox gets an
// email with a link to the review queue; reports and address watch
// cases do the same.
//
// Delivery is best-effort and never affects the request: no street
// address in the subject or body, no document contents in the body —
// the queue has those.
// Recipients combine ADMIN_ALERT_EMAIL (comma-separated, optional) and
// active platform admin accounts (User.role = 'admin'), deduplicated.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const emailService = require('./emailService');
const { isInternalBusinessEmail } = require('./businessClaim/internalEmail');
const logger = require('../utils/logger');

const BARE_EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const PERMANENT_MAIL_ERRORS = new Set(['EMAIL_UNAVAILABLE', 'EMAIL_INTERNAL_ADDRESS', 'EMAIL_REJECTED']);
const RETRY_DELAY_MS = 750;

function oneLine(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isDeliverableEmail(value) {
  const email = String(value || '').trim();
  if (!email || email.length > 254 || !BARE_EMAIL_RE.test(email)) return false;
  if (email.toLowerCase().endsWith('.invalid')) return false;
  if (isInternalBusinessEmail(email)) return false;
  return true;
}

function envRecipients() {
  return String(process.env.ADMIN_ALERT_EMAIL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(isDeliverableEmail);
}

async function isAuthUserDisabled(userId) {
  if (!userId || typeof supabaseAdmin?.auth?.admin?.getUserById !== 'function') return false;
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (error || !data?.user) return false;
    const { user } = data;
    if (user.deleted_at) return true;
    if (user.banned_until) {
      const until = Date.parse(user.banned_until);
      if (Number.isFinite(until) && until > Date.now()) return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function adminAccountEmails() {
  try {
    const { data, error } = await supabaseAdmin
      .from('User')
      .select('id, email, role, account_type')
      .eq('role', 'admin');
    if (error || !Array.isArray(data)) {
      if (error) logger.warn('adminAlerts: failed to read admin accounts (non-fatal)', { error: error.message });
      return [];
    }
    const candidates = data.filter((row) =>
      row
      && row.role === 'admin'
      && (!row.account_type || row.account_type === 'individual')
      && isDeliverableEmail(row.email),
    );
    const active = await Promise.all(
      candidates.map(async (row) => ((await isAuthUserDisabled(row.id)) ? null : String(row.email).trim())),
    );
    return active.filter(Boolean);
  } catch (err) {
    logger.warn('adminAlerts: failed to read admin accounts (non-fatal)', { error: err.message });
    return [];
  }
}

async function recipients() {
  const seen = new Set();
  const out = [];
  for (const email of [...envRecipients(), ...(await adminAccountEmails())]) {
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  if (!out.length && process.env.NODE_ENV !== 'test') {
    logger.warn('adminAlerts: no admin recipients configured or found');
  }
  return out;
}

async function loadHomeArea(homeId) {
  if (!homeId) return null;
  try {
    const { data } = await supabaseAdmin
      .from('Home')
      .select('city, state')
      .eq('id', homeId)
      .maybeSingle();
    return data || null;
  } catch (_) {
    return null;
  }
}

function formatArea(place) {
  const parts = [place && (place.city || place.city_norm), place && place.state]
    .map((part) => oneLine(part))
    .filter(Boolean);
  return parts.join(', ') || 'unknown area';
}

async function sendToRecipient({ address, subject, text, html }) {
  const canRetry = process.env.NODE_ENV !== 'test';
  for (let attempt = 0; attempt <= (canRetry ? 1 : 0); attempt++) {
    try {
      const result = await emailService.sendEmail({ to: address, subject, text, html });
      if (!result || result.success !== false) return { ok: true };
      if (!canRetry || attempt > 0 || PERMANENT_MAIL_ERRORS.has(result.error)) {
        return { ok: false, error: result.error || 'EMAIL_SEND_FAILED' };
      }
    } catch (err) {
      if (!canRetry || attempt > 0) return { ok: false, error: err.message };
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  return { ok: false, error: 'EMAIL_SEND_FAILED' };
}

async function deliver({ to, subject, text, html, label, meta = {} }) {
  const safeSubject = oneLine(subject);
  const outcomes = await Promise.all(
    to.map((address) => sendToRecipient({ address, subject: safeSubject, text, html })),
  );
  const delivered = outcomes.filter((o) => o.ok).length;
  const failed = outcomes.filter((o) => !o.ok);
  if (failed.length) {
    logger.warn(`adminAlerts: ${label} email delivery failed for ${failed.length}/${to.length} recipient(s) (non-fatal)`, {
      ...meta,
      delivered,
      errors: [...new Set(failed.map((f) => f.error))],
    });
  }
  return delivered > 0;
}

function appBaseUrl() {
  const raw = oneLine(process.env.WEB_APP_URL || process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/+$/, '');
  return /^https?:\/\//i.test(raw) ? raw : '';
}

function queueUrl() {
  return `${appBaseUrl()}/app/admin/review-claims`;
}

/** One case of the address review queue, on its screen, which says what each decision does before it's made. */
function caseUrl(caseId) {
  return `${appBaseUrl()}/app/admin/address-review?case=${encodeURIComponent(caseId)}`;
}

function caseLink(caseId) {
  return `<p><a href="${escapeHtml(caseUrl(caseId))}">Open the case</a></p>`;
}

/**
 * @param {object} params
 * @param {object} params.claim   The HomeOwnershipClaim row (id, home_id?, claim_type, method, created_at).
 * @param {object} [params.home]  The Home row (city, state) — city only is printed.
 * @param {string} params.claimantUserId
 * @param {boolean} [params.firstDocument] true when alerting that a previously submitted claim received its first uploaded document.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyClaimToReview({ claim, home = null, claimantUserId, firstDocument = false }) {
  const to = await recipients();
  if (!to.length || !claim) return false;

  const areaHome = home || (claim.home_id ? await loadHomeArea(claim.home_id) : null);
  const kind = claim.claim_type === 'resident' ? 'Residency' : 'Ownership';
  const where = formatArea(areaHome);
  const article = kind === 'Ownership' ? 'An' : 'A';
  const method = claim.method || 'doc_upload';
  const submitted = claim.created_at || new Date().toISOString();
  const url = queueUrl();

  const subject = firstDocument
    ? `[Pantopus] Document uploaded for ${article.toLowerCase()} ${kind.toLowerCase()} claim · ${where}`
    : `[Pantopus] ${kind} claim to review · ${where}`;
  const leadText = firstDocument
    ? `A claimant uploaded their first document for ${article.toLowerCase()} ${kind.toLowerCase()} claim. It is ready for review.`
    : `${article} ${kind.toLowerCase()} claim is waiting for review.`;
  const leadHtml = firstDocument
    ? `A claimant uploaded their first document for ${article.toLowerCase()} <strong>${kind.toLowerCase()}</strong> claim. It is ready for review.`
    : `${article} <strong>${kind.toLowerCase()}</strong> claim is waiting for review.`;

  const lines = [
    ['Claim', claim.id, true],
    ...(claim.home_id ? [['Home', claim.home_id, true]] : []),
    ['Method', method, false],
    ['Area', where, false],
    ['Claimant', claimantUserId, true],
    ['Submitted', submitted, false],
  ];
  const text = [
    leadText,
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Review it: ${url}`,
    '',
    'The promise on the door is "usually within hours".',
  ].join('\n');
  const html = `<p>${leadHtml}</p>
<ul>
${lines.map(([label, value, isCode]) => `  <li>${label}: ${isCode ? `<code>${escapeHtml(value)}</code>` : escapeHtml(value)}</li>`).join('\n')}
</ul>
<p><a href="${escapeHtml(url)}">Open the review queue</a></p>
<p>The promise on the door is “usually within hours”.</p>`;

  return deliver({ to, subject, text, html, label: 'claim-to-review', meta: { claimId: claim.id } });
}

/**
 * A claimant explicitly challenged a verified household on an ownership claim.
 *
 * @param {object} params
 * @param {object} params.claim
 * @param {object} [params.home]
 * @param {string} params.claimantUserId
 * @param {string|null} [params.claimStrength]
 * @returns {Promise<boolean>}
 */
async function notifyClaimChallenged({ claim, home = null, claimantUserId, claimStrength = null }) {
  const to = await recipients();
  if (!to.length || !claim) return false;

  const areaHome = home || (claim.home_id ? await loadHomeArea(claim.home_id) : null);
  const where = formatArea(areaHome);
  const strength = /^[a-z_]+$/.test(claimStrength || '') ? claimStrength : null;
  const url = queueUrl();
  const subject = `[Pantopus] Ownership claim challenged · ${where}`;
  const lines = [
    ['Claim', claim.id, true],
    ...(claim.home_id ? [['Home', claim.home_id, true]] : []),
    ...(strength ? [['Strength', strength, false]] : []),
    ['Area', where, false],
    ['Claimant', claimantUserId, true],
  ];
  const text = [
    'A claimant challenged a verified household on an ownership claim.',
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Review it: ${url}`,
  ].join('\n');
  const html = `<p>A claimant <strong>challenged a verified household</strong> on an ownership claim.</p>
<ul>
${lines.map(([label, value, isCode]) => `  <li>${label}: ${isCode ? `<code>${escapeHtml(value)}</code>` : escapeHtml(value)}</li>`).join('\n')}
</ul>
<p><a href="${escapeHtml(url)}">Open the review queue</a></p>`;

  return deliver({ to, subject, text, html, label: 'claim-challenged', meta: { claimId: claim.id } });
}

const RESIDENCY_ROLES = new Set(['renter', 'household']);
const RESIDENCY_ROUTINGS = new Set(['household_review', 'self_bootstrap', 'external_postcard', 'stale_authority_postcard']);

/**
 * Someone submitted a household residency claim (HomeResidencyClaim) on a home.
 * Never includes the street address or any free-text claimed_address assertion.
 *
 * @param {object} params
 * @param {string} params.claimId
 * @param {string} params.homeId
 * @param {string} params.claimantUserId
 * @param {string} [params.claimedRole]
 * @param {string} [params.routing]
 * @param {string} [params.createdAt]
 * @param {object} [params.home]
 * @returns {Promise<boolean>}
 */
async function notifyResidencyClaimSubmitted({ claimId, homeId, claimantUserId, claimedRole = null, routing = null, createdAt = null, home = null }) {
  const to = await recipients();
  if (!to.length || !claimId) return false;

  const areaHome = home || (homeId ? await loadHomeArea(homeId) : null);
  const where = formatArea(areaHome);
  const role = RESIDENCY_ROLES.has(claimedRole) ? claimedRole : 'resident';
  const route = RESIDENCY_ROUTINGS.has(routing) ? routing : 'unknown';
  const submitted = createdAt || new Date().toISOString();
  const url = queueUrl();
  const subject = `[Pantopus] Residency claim submitted · ${where}`;
  const lines = [
    ['Claim', claimId, true],
    ...(homeId ? [['Home', homeId, true]] : []),
    ['Role', role, false],
    ['Routing', route, false],
    ['Area', where, false],
    ['Claimant', claimantUserId, true],
    ['Submitted', submitted, false],
  ];
  const routingNote = route === 'household_review'
    ? 'Routed to the household for review (informational alert for admins).'
    : 'Routed to address verification (informational alert for admins).';
  const text = [
    `A residency claim was submitted for a home. ${routingNote}`,
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Ownership & document claims queue: ${url}`,
  ].join('\n');
  const html = `<p>A <strong>residency claim</strong> was submitted for a home. ${escapeHtml(routingNote)}</p>
<ul>
${lines.map(([label, value, isCode]) => `  <li>${label}: ${isCode ? `<code>${escapeHtml(value)}</code>` : escapeHtml(value)}</li>`).join('\n')}
</ul>
<p><a href="${escapeHtml(url)}">Open the ownership &amp; document claims queue</a></p>`;

  return deliver({ to, subject, text, html, label: 'residency-claim-submitted', meta: { claimId, homeId } });
}

const ADDRESS_CLAIM_STATUSES = new Set(['verified', 'pending']);
const ADDRESS_CLAIM_METHODS = new Set(['autocomplete_ok', 'manual_review']);

/**
 * Someone submitted an address claim (POST /api/v1/address/claim).
 * Never includes the street line or unit.
 *
 * @param {object} params
 * @param {object} params.claim
 * @param {object} [params.address]
 * @param {string} params.claimantUserId
 * @returns {Promise<boolean>}
 */
async function notifyAddressClaimSubmitted({ claim, address = null, claimantUserId }) {
  const to = await recipients();
  if (!to.length || !claim) return false;

  const where = formatArea(address);
  const status = ADDRESS_CLAIM_STATUSES.has(claim.claim_status) ? claim.claim_status : 'unknown';
  const method = ADDRESS_CLAIM_METHODS.has(claim.verification_method) ? claim.verification_method : 'unknown';
  const submitted = claim.created_at || new Date().toISOString();
  const url = queueUrl();
  const subject = `[Pantopus] Address claim submitted · ${where}`;
  const lines = [
    ['Claim', claim.id, true],
    ...(claim.address_id ? [['Address', claim.address_id, true]] : []),
    ['Status', status, false],
    ['Method', method, false],
    ['Area', where, false],
    ['Claimant', claimantUserId, true],
    ['Submitted', submitted, false],
  ];
  const text = [
    'An address claim was submitted (informational alert for admins).',
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Ownership & document claims queue: ${url}`,
  ].join('\n');
  const html = `<p>An <strong>address claim</strong> was submitted (informational alert for admins).</p>
<ul>
${lines.map(([label, value, isCode]) => `  <li>${label}: ${isCode ? `<code>${escapeHtml(value)}</code>` : escapeHtml(value)}</li>`).join('\n')}
</ul>
<p><a href="${escapeHtml(url)}">Open the ownership &amp; document claims queue</a></p>`;

  return deliver({ to, subject, text, html, label: 'address-claim-submitted', meta: { claimId: claim.id } });
}

/**
 * Someone claimed a home via instant claim (home_instant_claim).
 *
 * @param {object} params
 * @param {string} params.homeId
 * @param {string} params.claimantUserId
 * @param {string|null} [params.settlesAt]
 * @param {object} [params.home]
 * @returns {Promise<boolean>}
 */
async function notifyInstantClaimSubmitted({ homeId, claimantUserId, settlesAt = null, home = null }) {
  const to = await recipients();
  if (!to.length || !homeId) return false;

  const areaHome = home || await loadHomeArea(homeId);
  const where = formatArea(areaHome);
  const url = queueUrl();
  const subject = `[Pantopus] Home claimed (instant) · ${where}`;
  const lines = [
    ['Home', homeId, true],
    ['Area', where, false],
    ['Claimant', claimantUserId, true],
    ...(settlesAt ? [['Settles at', settlesAt, false]] : []),
  ];
  const text = [
    'A home was claimed through instant claim (informational alert for admins).',
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Ownership & document claims queue: ${url}`,
  ].join('\n');
  const html = `<p>A home was claimed through <strong>instant claim</strong> (informational alert for admins).</p>
<ul>
${lines.map(([label, value, isCode]) => `  <li>${label}: ${isCode ? `<code>${escapeHtml(value)}</code>` : escapeHtml(value)}</li>`).join('\n')}
</ul>
<p><a href="${escapeHtml(url)}">Open the ownership &amp; document claims queue</a></p>`;

  return deliver({ to, subject, text, html, label: 'instant-claim-submitted', meta: { homeId } });
}

/**
 * A claimant sent a document after a reviewer asked for more (Request info): the claim is waiting for review again.
 * Same shape as notifyClaimToReview; no address, no document contents.
 *
 * @param {object} params
 * @param {object} params.claim   The HomeOwnershipClaim row (id, claim_type, claimant_user_id, reviewed_at).
 * @param {object} params.home    The Home row (city, state) — city only is printed.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyClaimInfoSent({ claim, home }) {
  const to = await recipients();
  if (!to.length || !claim) return false;

  const kind = claim.claim_type === 'resident' ? 'Residency' : 'Ownership';
  const where = formatArea(home);
  const subject = `[Pantopus] Document sent for ${kind === 'Ownership' ? 'an' : 'a'} ${kind.toLowerCase()} claim · ${where}`;
  const text = [
    `A claimant sent a document after a reviewer asked for more. The ${kind.toLowerCase()} claim is waiting for review again.`,
    '',
    `Claim: ${claim.id}`,
    `Area: ${where}`,
    `Claimant: ${claim.claimant_user_id}`,
    `Asked: ${claim.reviewed_at || 'unknown'}`,
    '',
    `Review it: ${queueUrl()}`,
  ].join('\n');
  const html = `<p>A claimant sent a document after a reviewer asked for more. The <strong>${kind.toLowerCase()}</strong> claim is waiting for review again.</p>
<ul>
  <li>Claim: <code>${escapeHtml(claim.id)}</code></li>
  <li>Area: ${escapeHtml(where)}</li>
  <li>Claimant: <code>${escapeHtml(claim.claimant_user_id)}</code></li>
  <li>Asked: ${escapeHtml(claim.reviewed_at || 'unknown')}</li>
</ul>
<p><a href="${escapeHtml(queueUrl())}">Open the review queue</a></p>`;

  return deliver({ to, subject, text, html, label: 'claim info-sent', meta: { claimId: claim.id } });
}

/**
 * Once a day: claims whose document has waited more than a day for a reviewer. One email with the count and the
 * longest wait; no names, addresses or documents. Nothing is sent when nothing waits.
 *
 * @param {object} params
 * @param {number} params.count        Claims waiting on a reviewer for more than a day.
 * @param {number} params.oldestDays   Whole days the longest of them has waited.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyClaimsStillWaiting({ count, oldestDays }) {
  const to = await recipients();
  if (!to.length || !(count > 0)) return false;

  const claims = count === 1 ? '1 claim has' : `${count} claims have`;
  const longest = `${oldestDays} day${oldestDays === 1 ? '' : 's'}`;
  const subject = `[Pantopus] ${count === 1 ? '1 claim' : `${count} claims`} waiting for review more than a day`;
  const text = [
    `${claims} had a document waiting for a reviewer for more than a day. The longest wait is ${longest}.`,
    '',
    `Review: ${queueUrl()}`,
    '',
    'The promise on the door is "usually within hours".',
  ].join('\n');
  const html = `<p>${claims} had a document waiting for a reviewer for more than a day. The longest wait is <strong>${longest}</strong>.</p>
<p><a href="${escapeHtml(queueUrl())}">Open the review queue</a></p>
<p>The promise on the door is “usually within hours”.</p>`;

  return deliver({ to, subject, text, html, label: 'claims-still-waiting' });
}

const REPORTED = { user: 'person', post: 'post', reply: 'reply', gig: 'task', listing: 'item for sale', train: 'Support Train', message: 'message between homes', card: 'Christmas card' };
const REASONS = new Set(['spam', 'harassment', 'inappropriate', 'misinformation', 'safety', 'scam', 'prohibited', 'counterfeit', 'other']);

function reportsQueueUrl() {
  return `${appBaseUrl()}/app/admin/reports`;
}

/**
 * People who report someone, a post, a task, an item or a neighbor message are told their report will be reviewed.
 * One email per new report with a link to the report queue. It carries only the kind, the reason category and
 * the report id: never the reporter, the reported person, the free-text details or the reported content.
 *
 * @param {object} params
 * @param {'user'|'post'|'gig'|'listing'|'train'|'message'} params.kind
 * @param {string} [params.reason]   A report reason category; anything else (free text) is left out.
 * @param {string} [params.reportId] The report row id (for a neighbor message, the flagged message id).
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyReportToReview({ kind, reason, reportId }) {
  const to = await recipients();
  if (!to.length || !REPORTED[kind]) return false;

  const what = REPORTED[kind];
  const why = REASONS.has(reason) ? reason : null;
  const subject = `[Pantopus] Report to review · ${what}${why ? ` · ${why}` : ''}`;
  const text = [
    `A ${what} was reported${why ? ` for ${why}` : ''}.`,
    '',
    `Report: ${reportId || 'n/a'}`,
    `Review it: ${reportsQueueUrl()}`,
  ].join('\n');
  const html = `<p>A <strong>${what}</strong> was reported${why ? ` for <strong>${why}</strong>` : ''}.</p>
<ul><li>Report: <code>${escapeHtml(reportId || 'n/a')}</code></li></ul>
<p><a href="${escapeHtml(reportsQueueUrl())}">Open the report queue</a></p>`;

  return deliver({ to, subject, text, html, label: 'report-to-review', meta: { kind, reportId } });
}

const WITH_RECEIPT = new Set(['invoice', 'pay_link', 'booking', 'package', 'plan_spot', 'plan_bill']);
const TODAY_SAYS_MS = 24 * 60 * 60 * 1000;
/** What the customer has read in Pantopus about a refund their bank sent back: nothing was sent to them, on purpose. */
async function toldOfReturned(payment, returnedAt) {
  if (payment.sold_type !== 'catalog_order') {
    return WITH_RECEIPT.has(payment.sold_type) ? "Pantopus hasn't told them: only their receipt says that it came back."
      : "Pantopus hasn't told them, and still shows it to them as refunded.";
  }
  try {
    const on = (name) => require('./featureFlagService').isFeatureEnabled(name, String(payment.payer_id));
    // Today says it for a day, from when it came back first.
    const today = Date.parse(returnedAt) > Date.now() - TODAY_SAYS_MS && payment.payer_id && await on('order_help') && await on('taken_care_of');
    return `They got no notice from Pantopus, but their order${today ? ', and their Today for a day,' : ''} says that their bank sent it back and that Pantopus has to look at it.`;
  } catch (err) {
    logger.warn('adminAlerts: could not tell what the customer knows of a returned refund', { paymentId: payment.id, error: err.message });
    return 'Look at what Pantopus tells them before you write to them.';
  }
}

const RETURNED_DISPUTE = {
  open: "The customer's bank is looking at this payment. Answer the dispute at Stripe, and don't repay before it is decided, or the customer is paid twice.",
  lost: "The bank decided a dispute over this payment for the customer, and took money back for them. They may have this already. Look at the dispute at Stripe before you repay anything.",
};

/**
 * A refund that had gone through was sent back by the customer's bank (services/paymentRefundService): the money is in
 * Pantopus's own Stripe balance, and the customer still has to get it. It carries the amounts and the ids that find
 * them: never who paid, whom, or what for. Sent again, with the same ids, whenever what to do has changed.
 *
 * @param {object} params
 * @param {object} params.payment      The payment's row.
 * @param {string} params.refundId     Stripe's id of the refund.
 * @param {string} params.refundRowId  Its row in Pantopus, for the page where it is marked as settled.
 * @param {string} params.returnedAt   When Pantopus noticed that it came back.
 * @param {{ cents: number, made: number, again: number, owed: number, over: number }} params.stand  How it stands (services/returnedRefunds.js).
 * @param {string[]} [params.failed]   Those made by hand in its place that didn't go through either.
 * @param {{ id: string, cents: number }[]} [params.since]  Other refunds of the same payment made after it.
 * @param {{ id: string, cents: number }[]} [params.extra]  What was refunded at Stripe beyond what was owed.
 * @param {number} [params.twice]     What the bank gave them in a dispute although they had it already, in cents.
 * @param {'open'|'lost'|null} [params.dispute]  A dispute over the same payment.
 * @param {boolean} [params.stuck]     Something at Stripe can't be recorded.
 * @param {('stuck'|'over'|'dispute')[]} [params.cleared]  What they were told of before, and has come right since.
 * @param {boolean} [params.first]     Whether they hear of this one for the first time.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyRefundSentBack({ payment, refundId, refundRowId, returnedAt, stand, failed = [], since = [], extra = [], twice = 0, dispute = null, stuck = false, cleared = [], first = true }) {
  const to = await recipients();
  if (!to.length) return false;
  const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
  const amount = usd(stand.cents);
  const total = (list) => usd(list.reduce((sum, one) => sum + one.cents, 0));
  const page = `${appBaseUrl()}/app/admin/refunds?refund=${encodeURIComponent(refundRowId)}`;
  const careful = Boolean(dispute) || since.length > 0;
  const what = careful ? 'Check before you repay: a' : stand.owed > 0 || first ? 'A' : stand.over > 0 || twice > 0 ? 'Maybe paid twice: a'
    : extra.length ? 'More was refunded than was owed: a' : stuck ? "Something at Stripe doesn't add up: a" : 'Come right since: a';
  const subject = `[Pantopus] ${what} refund of ${amount} was sent back by the bank`;
  const again = stand.made + stand.again;
  const owed = usd(stand.owed);
  const words = [
    ...(cleared.includes('stuck') ? ["What couldn't be recorded before adds up again. Nothing is left to do about that."] : []),
    ...(cleared.includes('over') ? [`The refund at Stripe didn't go through after all, so nothing was paid twice. ${stand.settled > 0 ? `${usd(stand.settled)} still counts as settled another way: make sure that the customer really gets it.` : ''}`.trim()] : []),
    ...(cleared.includes('dispute') ? ['The bank decided the dispute for the customer and took this money back for them. Nothing is left to repay.'] : []),
    ...(dispute ? [RETURNED_DISPUTE[dispute]] : []),
    ...(since.length ? [`After this refund, the same payment was refunded again: ${total(since)}. That counts as a refund of its own, which whoever was paid gives back. If it was meant to make this one good, don't repay: say on the page below that this one was settled another way, and put it right with whoever was paid.`] : []),
    ...(stand.over > 0 ? [`This refund was settled another way, and refunded at Stripe as well: ${usd(stand.over)} may have been paid twice. Look at both.`] : []),
    ...(twice > 0 ? [`In the dispute the bank took ${usd(twice)} for the customer that they had already, from a refund or another way: that much may have been paid twice. Look at the dispute at Stripe.`] : []),
    ...(extra.length ? [`${total(extra)} more was refunded at Stripe than was owed. Pantopus can't count that part: whoever was paid still gets it. Look at the payment at Stripe.`] : []),
    ...(stuck ? ["Something refunded at Stripe can't be recorded in Pantopus. Compare the payment at Stripe with what Pantopus shows."] : []),
  ];
  if (stand.owed > 0) {
    words.push([
      `A refund of ${amount} that had gone through was sent back by the customer's bank.`,
      again > 0 ? `${usd(again)} of it was refunded again at Stripe.` : null,
      failed.length ? `Another one made in its place didn't go through${again > 0 ? '' : ' either'}.` : null,
      stand.settled > 0 ? `${usd(stand.settled)} was settled another way.` : null,
      `The money is in the Pantopus balance at Stripe, and the customer still has to get ${stand.owed === stand.cents ? 'it' : owed}.`,
    ].filter(Boolean).join(' '));
    words.push(await toldOfReturned(payment, returnedAt));
    words.push(`Find the refund at Stripe and see why it failed.${dispute ? '' : ' If the customer disputed the charge with their bank, answer the dispute there instead, so they are not paid twice.'}`);
    words.push(`${careful ? 'If it is still owed,' : 'Otherwise'} repay them ${owed}. If Stripe lets you refund the payment again, do it at Stripe, not in Pantopus: in one refund or in parts, but never more than ${owed}. A larger one counts wholly as another refund: whoever was paid gives all of it back, and ${owed} is still owed.`);
    words.push("If Stripe doesn't let you, pay them another way. Then say so on this page, so that their order stops saying that something is owed:");
  }
  if (stand.owed > 0 || stand.over > 0 || cleared.includes('over')) words.push(page);
  const ids = [['Refund at Stripe', refundId], ...failed.map((id) => ['Made in its place, failed', id]), ...since.map((one) => [`Refunded after it, ${usd(one.cents)}`, one.id]),
    ...extra.map((one) => [`More than was owed, ${usd(one.cents)}`, one.id]), ['Payment in Pantopus', payment.id]];
  const text = [...words, ids.map(([name, id]) => `${name}: ${id}`).join('\n')].join('\n\n');
  const html = `${words.map((one) => (one === page ? `<p><a href="${escapeHtml(page)}">This refund in Pantopus</a></p>` : `<p>${escapeHtml(one)}</p>`)).join('\n')}
<ul>${ids.map(([name, id]) => `<li>${escapeHtml(name)}: <code>${escapeHtml(id)}</code></li>`).join('')}</ul>`;
  return deliver({ to, subject, text, html, label: 'refund-sent-back', meta: { paymentId: payment.id, refundId } });
}

/**
 * A refund, or letting go of a card's hold, that doesn't go through. Told once: when Stripe turned it down or didn't finish it in several tries (it goes on once
 * a day), or with `why` when nothing more is sent by itself: 'unknown' (Stripe never said what became of it) or 'made_since' (somebody refunded at Stripe meanwhile).
 * `task`: it is part of calling off a task, which ends only with our own refund: then one made at Stripe instead is no way out, and staff can't close it.
 */
async function notifyRefundNotThrough({ request, payment, tries, refused, why = null, task = false, part = null }) {
  const to = await recipients();
  if (!to.length) return false;
  const what = request.operation === 'release' ? 'Letting go of a card hold' : 'A refund';
  const amount = `$${(request.amount_cents / 100).toFixed(2)}`;
  const release = request.operation === 'release';
  const page = `${appBaseUrl()}/app/admin/handovers?money=${encodeURIComponent(`refund:${request.id}`)}`;
  const sum = (cents) => `$${(cents / 100).toFixed(2)}`;
  const words = [
    part ? `A refund of ${amount} was still open when the customer’s bank took ${sum(part.tookCents)} of this payment in a dispute. The customer has that, and ${part.missingCents ? `${sum(part.missingCents)} is still missing` : 'the rest was given back at Stripe'}. Nothing more is sent by itself.`
      : why === 'made_since' ? `A refund of ${amount} was not sent: another refund of the same payment was made at Stripe after this one was asked for. Nothing more is sent by itself.`
      : why ? `${what} of ${amount} did not go through: Stripe never said what became of it, and shows nothing of it. Nothing more is sent by itself.`
        : `${what} of ${amount} did not go through: Stripe ${refused ? 'refused it' : 'did not finish it'} ${tries} times. It is tried again once a day.`,
    `Until this is settled, the payment stays on "refund pending"${release ? '.' : task ? ', and the task isn’t called off yet.' : ', and whoever sold it is not paid what is left of it.'}`,
    release ? 'Look at the payment at Stripe to see why. If you let the hold go there, Pantopus sees that by itself.'
      : part ? `${part.missingCents ? `Give the ${sum(part.missingCents)} back at Stripe. Then close` : 'Close'} this refund here:`
      : task ? `This refund is part of calling off a task. ${why === 'made_since' ? 'Please don’t give back any more at Stripe' : 'Please don’t give it back at Stripe'}: the task ends only with our own refund. ${why ? 'Whoever' : 'If it still doesn’t go through, whoever'} looks after Pantopus’s code finishes it together with the task. Take it here, and give them the numbers below:`
      : why === 'made_since' ? 'Look at the payment at Stripe. If that refund takes the place of this one, close this one here:'
        : `Look at the payment at Stripe to see why. If the money is still owed, you can give it back there: Pantopus sees that${why ? '' : ' before its next try'} and sends nothing. Then close this refund here${why ? ', a day after our last try at the earliest (Stripe may still finish it until then)' : ''}:`,
    ...(release ? [] : [page]),
  ];
  const ids = [['Payment at Stripe', payment.stripe_payment_intent_id], ['Payment in Pantopus', payment.id], ['Refund request', request.id]];
  return deliver({ to, subject: `[Pantopus] ${what} of ${amount} does not go through`,
    text: [...words, ids.map(([name, id]) => `${name}: ${id}`).join('\n')].join('\n\n'),
    html: `${words.map((one) => (one === page ? `<p><a href="${escapeHtml(page)}">This refund in Pantopus</a></p>` : `<p>${escapeHtml(one)}</p>`)).join('\n')}
<ul>${ids.map(([name, id]) => `<li>${escapeHtml(name)}: <code>${escapeHtml(id)}</code></li>`).join('')}</ul>`,
    label: 'refund-not-through', meta: { paymentId: payment.id, requestId: request.id } });
}

/** A shop has a returned order back, and its refund hasn't gone out three days later (businessCommerce/orderReturns.js). Told once; it names nobody. `why`: one sentence. */
async function notifyReturnWaits({ id, cents, why, stopped, orderNumber }) {
  const to = await recipients();
  if (!to.length) return false;
  const amount = `$${(cents / 100).toFixed(2)}`;
  const page = `${appBaseUrl()}/app/admin/handovers?money=${encodeURIComponent(`return:${id}`)}`;
  const words = [
    `A shop has something back from a customer since three days, and the refund of ${amount} hasn’t gone out. ${why}`,
    stopped ? 'Look at the payment at Stripe. If you gave it back there, or settled it another way, say so here, and nothing more is sent for it:'
      : 'It still goes by itself once it can. If you settle it with them another way, say so here, and nothing more is sent for it:', page,
  ];
  return deliver({ to, subject: `[Pantopus] A return’s refund of ${amount} hasn’t gone out`, text: [...words, `Order: ${orderNumber}`].join('\n\n'),
    html: `${words.map((one) => (one === page ? `<p><a href="${escapeHtml(page)}">This return in Pantopus</a></p>` : `<p>${escapeHtml(one)}</p>`)).join('\n')}\n<p>Order: ${escapeHtml(orderNumber)}</p>`,
    label: 'return-waits', meta: { returnId: id } });
}

/** Staff had given a refund back at Stripe and closed ours, and then Stripe made ours after all: the customer may have the money twice. Told once. */
async function notifyClosedRefundCame({ request, payment, refundId, givenCents }) {
  const to = await recipients();
  if (!to.length) return false;
  const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
  const page = `${appBaseUrl()}/app/admin/handovers?money=${encodeURIComponent(`refund:${request.id}`)}`;
  const words = [
    `Stripe made a refund of ${dollars(request.amount_cents)} that was closed in Pantopus. It was closed because ${dollars(givenCents)} had been given back in Stripe’s own pages instead.`,
    'So the customer may have got the money twice, and whoever sold it may already be paid for what was left. Nothing of this is taken back by itself.',
    'Look at the payment at Stripe and settle it with them. Who closed it, and when:', page,
  ];
  const ids = [['Payment at Stripe', payment.stripe_payment_intent_id], ['The refund that came', refundId], ['Payment in Pantopus', payment.id], ['Refund request', request.id]];
  return deliver({ to, subject: `[Pantopus] A closed refund of ${dollars(request.amount_cents)} was made after all`,
    text: [...words, ids.map(([name, id]) => `${name}: ${id}`).join('\n')].join('\n\n'),
    html: `${words.map((one) => (one === page ? `<p><a href="${escapeHtml(page)}">This refund in Pantopus</a></p>` : `<p>${escapeHtml(one)}</p>`)).join('\n')}
<ul>${ids.map(([name, id]) => `<li>${escapeHtml(name)}: <code>${escapeHtml(id)}</code></li>`).join('')}</ul>`,
    label: 'closed-refund-came', meta: { paymentId: payment.id, requestId: request.id } });
}

/**
 * The bank sent back the refund of something bought from Pantopus itself (a stamp book, a mail campaign, a property value review
 * packet) or from a creator. None of them is among the payments that /app/admin/refunds lists, so this email is all there is of it.
 *
 * @param {object} params
 * @param {string} params.refundId  Stripe's id of the refund.
 * @param {number} params.cents
 * @param {string} params.forWhat   "a book of 10 stamps"
 * @param {string} [params.who]     Who should have got the money: "buyer", "business", "member".
 * @param {string} params.stands    How things stand for them now, in sentences.
 * @param {[string, string][]} params.ids  Ids worth having, with their names.
 * @param {string|null} [params.creatorAccount]  The creator's Stripe account, when they were paid and not Pantopus.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyOwnRefundSentBack({ refundId, cents, forWhat, who = 'buyer', stands, ids, creatorAccount = null }) {
  const to = await recipients();
  if (!to.length) return false;
  const amount = `$${(cents / 100).toFixed(2)}`;
  const words = [
    `A refund of ${amount} for ${forWhat} was sent back by the ${who}'s bank. The money is in the ${creatorAccount ? "creator's own Stripe balance, not in Pantopus's" : 'Pantopus balance at Stripe'}.`,
    stands,
    `Find the refund at Stripe${creatorAccount ? ", in the creator's account," : ''} and see why it failed. If the ${who} disputed the charge with their bank as well, answer the dispute there instead, so they are not paid twice. Otherwise ${creatorAccount ? `the creator still owes them ${amount}: ask the creator to repay it,` : `repay them ${amount}:`} at Stripe if it lets you refund it again, or another way.`,
  ];
  const all = [['Refund at Stripe', refundId], ...(creatorAccount ? [['Creator at Stripe', creatorAccount]] : []), ...ids];
  return deliver({ to, subject: `[Pantopus] A refund of ${amount} for ${forWhat} was sent back by the bank`,
    text: [...words, all.map(([name, id]) => `${name}: ${id}`).join('\n')].join('\n\n'),
    html: `${words.map((one) => `<p>${escapeHtml(one)}</p>`).join('\n')}
<ul>${all.map(([name, id]) => `<li>${escapeHtml(name)}: <code>${escapeHtml(id)}</code></li>`).join('')}</ul>`,
    label: 'own-refund-sent-back', meta: { refundId } });
}

/** Pantopus held a card in a way nobody had allowed: automatic holds are off for everybody, and only the founder turns them on again. */
async function notifyHoldsStopped({ offerId, why }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/handovers${offerId ? `?offer=${encodeURIComponent(offerId)}` : ''}`;
  const line = 'A second check found an automatic hold on a card that nobody had allowed. Automatic holds are off for everybody now, and stay off until you turn them on again.';
  return deliver({ to, subject: '[Pantopus] Automatic holds have stopped', text: [line, `What was wrong: ${why}.`, url].join('\n\n'), html: `<p>${escapeHtml(line)}</p><p>What was wrong: ${escapeHtml(why)}.</p><p><a href="${escapeHtml(url)}">Open it</a></p>`, label: 'holds-stopped', meta: { offerId } });
}

/** A booking that nobody had allowed isn't undone after an hour of trying (services/deals/spend/taskWatchman.js). Its card hold stands on the page, under the money to look at. */
async function notifyBookingNotUndone({ attemptId, gigId, since }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/handovers`;
  const line = 'Pantopus booked a helper in a way that nobody had allowed, and after more than an hour it still isn’t undone, or the poster couldn’t be told. It is tried again every two minutes. If the card is still held, it stands on this page.';
  const facts = [['Stopped', since], ['Task', gigId], ['Booking', attemptId]];
  return deliver({ to, subject: '[Pantopus] A booking isn’t undone yet', text: [line, facts.map(([name, value]) => `${name}: ${value}`).join('\n'), url].join('\n\n'),
    html: `<p>${escapeHtml(line)}</p><ul>${facts.map(([name, value]) => `<li>${escapeHtml(name)}: ${escapeHtml(value)}</li>`).join('')}</ul><p><a href="${escapeHtml(url)}">Open it</a></p>`, label: 'booking-not-undone', meta: { attemptId } });
}

/**
 * A buyer or a seller says that something is wrong with a Marketplace handover whose card is held, or was charged. `stage`: new, half (half of the time is
 * over and nobody has begun) or overdue. Only the case's number and its deadlines: who, what and how much are on its page.
 */
async function notifyHandoverProblem({ offerId, stage, beginBy = null, holdEndsAt = null }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/handovers?offer=${encodeURIComponent(offerId)}`;
  const say = {
    new: ['A Marketplace handover needs a look', 'Something is wrong with a handover. Somebody has to begin within 24 hours, and at the latest 12 hours before the bank ends the hold.'],
    half: ['Nobody has begun: a Marketplace handover', 'Half of the time is over, and nobody has begun to look at this handover.'],
    ended: ['The hold has ended: a Marketplace handover', 'The hold on the card is over while this handover is still open. Nothing was charged. The seller says that the buyer has the item: then the seller has neither the item nor the money. Whether Pantopus pays a seller is decided for each one by itself, outside this page. This comes once a day until somebody has settled it.'],
    overdue: ['Overdue: a Marketplace handover', 'Nobody began in time. Until somebody does, nothing is bought automatically for the buyer or the seller of this one.'],
  }[stage];
  const times = [...(beginBy ? [['Begin by', beginBy]] : []), ...(holdEndsAt ? [['The bank ends the hold', holdEndsAt]] : [])];
  return deliver({ to, subject: `[Pantopus] ${say[0]}`, text: [say[1], times.map(([name, at]) => `${name}: ${at}`).join('\n'), url].filter(Boolean).join('\n\n'),
    html: `<p>${escapeHtml(say[1])}</p>${times.length ? `<ul>${times.map(([name, at]) => `<li>${escapeHtml(name)}: ${escapeHtml(at)}</li>`).join('')}</ul>` : ''}<p><a href="${escapeHtml(url)}">Open it</a></p>`,
    label: 'handover-problem', meta: { offerId, stage } });
}

/** Somebody canceled a task for an emergency and asked us to look at the late fee (services/gigLateFee.js). Never why: the page has it. */
async function notifyTaskFee({ requestId, dueAt }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/handovers?fee=${encodeURIComponent(requestId)}`;
  const say = 'Somebody asked us to look at the late fee of a task they canceled. Nothing is charged before you decide, and there is no fee when nobody does in time.';
  return deliver({ to, subject: '[Pantopus] A late fee needs a look', text: [say, `Decide by: ${dueAt}`, url].join('\n\n'),
    html: `<p>${escapeHtml(say)}</p><ul><li>Decide by: ${escapeHtml(dueAt)}</li></ul><p><a href="${escapeHtml(url)}">Open it</a></p>`, label: 'task-fee', meta: { requestId } });
}

/** Somebody opened a support case for a task (services/gigCases.js). Only its number and its deadline: who and what are on its page. */
async function notifyTaskCase({ caseId, caseNo, dueText }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/handovers?case=${encodeURIComponent(caseId)}`;
  const say = 'Something went wrong with a task, and one of its two people asked us for help.';
  return deliver({ to, subject: `[Pantopus] Case ${caseNo} needs a look`, text: [say, `Answer by: ${dueText}`, url].join('\n\n'),
    html: `<p>${escapeHtml(say)}</p><ul><li>Answer by: ${escapeHtml(dueText)}</li></ul><p><a href="${escapeHtml(url)}">Open it</a></p>`, label: 'task-case', meta: { caseId } });
}

/**
 * A cardholder disputed a payment with their bank, or (`again`) the bank's deadline is near and nothing was sent (services/disputeDesk.js).
 * What was sold in two words, the amount, the reason and the deadline: never who, and nothing of the sale itself.
 */
async function notifyBankDispute({ id, kind, amount, reason, due, again, inquiry, answer, owed }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/disputes?dispute=${encodeURIComponent(id)}`;
  const subject = owed ? "[Pantopus] Won after a loss: the payee's money needs a person" : again ? '[Pantopus] Answer soon: a bank dispute' : `[Pantopus] ${inquiry ? 'A bank asks about a payment' : 'A customer disputed a payment with their bank'}`;
  const say = owed ? `We lost this dispute, and now the bank decided for us and gave the money back to Pantopus. ${kind === 'Mail campaign' ? 'The campaign stays stopped. The business must get this much of its budget back' : 'The helper or shop must get this much back: their share'}. A person has to do that, and then say so on the page.`
    : again ? "The bank's deadline is less than two days away, and nothing was sent. Without an answer we lose this money."
    : answer ? 'Read what we have about this sale, and send it to the bank before the deadline. Pantopus sends nothing by itself.' : 'The bank is deciding. There is nothing to send now.';
  const facts = [['What was sold', kind], [owed ? 'To give back' : 'Amount', amount], ['Reason', reason], ...(answer ? [['Answer before', due || 'not known yet: look at the page']] : [])];
  return deliver({ to, subject, text: [say, facts.map(([name, value]) => `${name}: ${value}`).join('\n'), url].join('\n\n'),
    html: `<p>${escapeHtml(say)}</p><ul>${facts.map(([name, value]) => `<li>${escapeHtml(name)}: ${escapeHtml(value)}</li>`).join('')}</ul><p><a href="${escapeHtml(url)}">Open it</a></p>`,
    label: 'bank-dispute', meta: { id, again: Boolean(again) } });
}

/** A dispute was won after we had lost it, and something that ended with the loss needs a look (`words`, services/disputeDesk.js). Never who it was. */
async function notifyLateWin({ id, kind, words }) {
  const to = await recipients();
  if (!to.length) return false;
  const url = `${appBaseUrl()}/app/admin/disputes?dispute=${encodeURIComponent(id)}`;
  const facts = [['What was sold', kind], ['Payment in Pantopus', id]];
  return deliver({ to, subject: '[Pantopus] Won after a loss: look at what ended with it', text: [...words, facts.map(([name, value]) => `${name}: ${value}`).join('\n'), url].join('\n\n'),
    html: `${words.map((one) => `<p>${escapeHtml(one)}</p>`).join('')}<ul>${facts.map(([name, value]) => `<li>${escapeHtml(name)}: ${escapeHtml(value)}</li>`).join('')}</ul><p><a href="${escapeHtml(url)}">Open it</a></p>`,
    label: 'late-win', meta: { id } });
}

const GUEST_CARD_REPORT_EVERY_MS = 60 * 60 * 1000;
let guestCardReportToldAt = 0;
/**
 * Someone reported a card made before signing up, from its own link (routes/mailbox POST /claim/:mailId/report). The
 * card is already closed for everyone, so nothing waits on an admin; this says it happened. It carries only the card's
 * id: never its note, the name typed on it or who has its link. At most one an hour (per process): anyone can make such
 * a card and report it, and that mustn't fill an inbox. The admin Funnel page counts every report.
 *
 * @param {object} params
 * @param {string} params.mailId
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyGuestCardReported({ mailId }) {
  if (!mailId || Date.now() - guestCardReportToldAt < GUEST_CARD_REPORT_EVERY_MS) return false;
  guestCardReportToldAt = Date.now();
  const to = await recipients();
  if (!to.length) return false;
  const subject = '[Pantopus] A card made without an account was reported';
  const words = 'Someone with the link to a card made without an account reported it. The card is closed: its link no longer opens it. Nothing waits on you. You get at most one of these an hour; the Funnel page counts them all.';
  return deliver({ to, subject, text: `${words}\n\nCard: ${mailId}`,
    html: `<p>${words}</p>\n<ul><li>Card: <code>${escapeHtml(mailId)}</code></li></ul>`,
    label: 'guest-card-reported', meta: { mailId } });
}

const LISTING_WAITING = {
  report: 'a report about a business listing',
  submission: 'a business someone suggested',
};

/**
 * The business map's review queue (/app/admin/listings): people are told their report or suggestion will be checked, so
 * an admin is told it waits. At most one email a day per kind (the caller asks whether something of that kind was
 * already waiting); it carries only the kind: never the business, the address, the note or who sent it.
 *
 * @param {object} params
 * @param {'report'|'submission'} params.kind
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyListingToReview({ kind }) {
  const what = LISTING_WAITING[kind];
  if (!what) return false;
  const to = await recipients();
  if (!to.length) return false;

  const url = `${appBaseUrl()}/app/admin/listings${kind === 'submission' ? '?tab=suggested' : ''}`;
  const subject = `[Pantopus] Business map to review \u00b7 ${kind === 'submission' ? 'suggested business' : 'listing report'}`;
  const text = [
    `There is ${what} waiting for a decision.`,
    '',
    `Review it: ${url}`,
    '',
    'You get at most one of these a day for each kind.',
  ].join('\n');
  const html = `<p>There is <strong>${what}</strong> waiting for a decision.</p>
<p><a href="${escapeHtml(url)}">Open the listings queue</a></p>
<p>You get at most one of these a day for each kind.</p>`;

  return deliver({ to, subject, text, html, label: 'listing-to-review', meta: { kind } });
}

/**
 * A household removal vote passed, but the member it was about proved the address and contested it, so an
 * AddressReviewCase (trigger removal_vote) waits for Pantopus and the member keeps access until it's decided
 * (homeRemovalVoteService). One email per case with the case id and a link to decide it; never names or the address.
 *
 * @param {object} params
 * @param {string} params.caseId
 * @param {object} [params.home] The Home row (city, state): city only is printed.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyRemovalVoteToReview({ caseId, home }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;

  const where = formatArea(home);
  const subject = `[Pantopus] Contested household vote to review · ${where}`;
  const text = [
    'A household voted to remove a member who proved the address and contested the vote. They keep access until it\'s decided.',
    '',
    `Case: ${caseId}`,
    `Area: ${where}`,
    '',
    `Decide it: ${caseUrl(caseId)}`,
  ].join('\n');
  const html = `<p>A household voted to remove a member who <strong>proved the address and contested</strong> the vote. They keep access until it’s decided.</p>
<ul>
  <li>Case: <code>${escapeHtml(caseId)}</code></li>
  <li>Area: ${escapeHtml(where)}</li>
</ul>
${caseLink(caseId)}`;

  return deliver({ to, subject, text, html, label: 'removal-vote-to-review', meta: { caseId } });
}

/**
 * Someone who proved the address said a past tenant moved out (homeMovedOutService). The person keeps access until
 * Pantopus decides. One email per case, with ids and the city only.
 */
async function notifyMovedOutToReview({ caseId, home, answered = false }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;
  const where = formatArea(home);
  const what = answered ? 'The person a moved-out report is about says they still live there.'
    : 'A resident who proved the address says another member moved out. That member keeps access until it\'s decided, and was told.';
  const text = [what, '', `Case: ${caseId}`, `Area: ${where}`, '', `Decide it: ${caseUrl(caseId)}`].join('\n');
  const html = `<p>${escapeHtml(what)}</p><ul><li>Case: <code>${escapeHtml(caseId)}</code></li><li>Area: ${escapeHtml(where)}</li></ul>
${caseLink(caseId)}`;
  return deliver({ to, subject: `[Pantopus] ${answered ? 'Answer to a moved-out report' : 'Moved-out report to review'} · ${where}`, text, html,
    label: 'moved-out-to-review', meta: { caseId } });
}

/** Someone at a home says the person confirmed as its owner of record isn't its owner (VERIFY2): the wait stopped. */
async function notifyOwnerObjection({ caseId, home }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;
  const where = formatArea(home);
  const what = 'Someone with access to a home says the person whose ID matched its owner of record doesn\'t own it. The claim stopped and waits for a person.';
  const text = [what, '', `Case: ${caseId}`, `Area: ${where}`, '', `Read it: ${caseUrl(caseId)}`].join('\n');
  const html = `<p>${escapeHtml(what)}</p><ul><li>Case: <code>${escapeHtml(caseId)}</code></li><li>Area: ${escapeHtml(where)}</li></ul>
${caseLink(caseId)}`;
  return deliver({ to, subject: `[Pantopus] Owner check stopped · ${where}`, text, html, label: 'owner-objection', meta: { caseId } });
}

/**
 * The address watch opened a case in the address review queue: a request to live at a home, or a home many people
 * are asking to live at, that a person should look at. One email per case addressReviewService.flagAddressWatch
 * says to send. It carries the case, home and account ids, the signal codes and the city: never the street address,
 * a name or a document.
 *
 * @param {object} params
 * @param {string} params.caseId
 * @param {string} params.homeId
 * @param {string|null} [params.userId]  null for a case about the home.
 * @param {string[]} [params.signals]    Address watch signal codes (homeSecurityPolicy.ADDRESS_WATCH_SIGNALS).
 * @param {object} [params.home]         The Home row (city, state) — city only is printed.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyAddressWatchCase({ caseId, homeId, userId = null, signals = [], home = null }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;

  const where = formatArea(home);
  const what = userId ? 'A request to live at a home' : 'A home';
  const codes = (Array.isArray(signals) ? signals : []).filter((s) => /^[A-Z_]+$/.test(s)).join(', ') || 'none recorded';
  const subject = `[Pantopus] Address watch case to review · ${where}`;
  const lines = [
    ['Case', caseId],
    ['Home', homeId],
    ...(userId ? [['Account', userId]] : []),
    ['Signals', codes],
    ['Area', where],
  ];
  const text = [
    `${what} needs a look from the address watch.`,
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Review it: ${caseUrl(caseId)}`,
  ].join('\n');
  const html = `<p>${what} needs a look from the address watch.</p>
<ul>
${lines.map(([label, value]) => `  <li>${label}: <code>${escapeHtml(value)}</code></li>`).join('\n')}
</ul>
${caseLink(caseId)}`;

  return deliver({ to, subject, text, html, label: 'address watch', meta: { caseId } });
}

/**
 * Someone at a home scanned a verify postcard they didn't ask for and tapped "This wasn't me" (FASTVERIFY,
 * POST /api/public/postcard-report): the card is cancelled and an AddressReviewCase (trigger postcard_report) waits
 * for Pantopus, while the person who asked for the card can't make a fast check there. One email per report with the
 * case id and a link to decide it; never a name, the address or the code.
 *
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyPostcardReported({ caseId, homeId, userId = null, home = null }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;
  const where = formatArea(home);
  const subject = `[Pantopus] A verify postcard was reported · ${where}`;
  const lines = [['Case', caseId], ['Home', homeId], ...(userId ? [['Account that asked for the card', userId]] : []), ['Area', where]];
  const text = [
    'Someone at a home scanned a verify postcard they did not ask for and tapped "This wasn\'t me". The card is cancelled.',
    '',
    ...lines.map(([label, value]) => `${label}: ${value}`),
    '',
    `Review it: ${caseUrl(caseId)}`,
  ].join('\n');
  const html = `<p>Someone at a home scanned a verify postcard they did not ask for and tapped "This wasn't me". The card is cancelled.</p>
<ul>
${lines.map(([label, value]) => `  <li>${label}: <code>${escapeHtml(value)}</code></li>`).join('\n')}
</ul>
${caseLink(caseId)}`;

  return deliver({ to, subject, text, html, label: 'postcard report', meta: { caseId } });
}

/**
 * Someone a household turned down proved the address by mail, before or after the no, so an AddressReviewCase (trigger
 * probation_dispute) waits for Pantopus and their access stays off until it's decided (homePostcardVerificationService).
 * One email per case with the case id and a link to decide it; never names or the address.
 *
 * @param {object} params
 * @param {string} params.caseId
 * @param {object} [params.home] The Home row (city, state): city only is printed.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyProbationDisputeToReview({ caseId, home }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;

  const where = formatArea(home);
  const subject = `[Pantopus] Residency dispute to review · ${where}`;
  const text = [
    'A household said no to someone who proved the address by mail. Their access stays off until it\'s decided.',
    '',
    `Case: ${caseId}`,
    `Area: ${where}`,
    '',
    `Decide it: ${caseUrl(caseId)}`,
  ].join('\n');
  const html = `<p>A household said no to someone who <strong>proved the address by mail</strong>. Their access stays off until it’s decided.</p>
<ul>
  <li>Case: <code>${escapeHtml(caseId)}</code></li>
  <li>Area: ${escapeHtml(where)}</li>
</ul>
${caseLink(caseId)}`;

  return deliver({ to, subject, text, html, label: 'probation-dispute', meta: { caseId } });
}

/**
 * Someone reported a problem with a Home's county record, or a household's entry disagrees with a fact the record
 * keeps showing, so an AddressReviewCase (trigger record_problem) waits for a look (addressReviewService). One email
 * per new case with the case id; never names, the address or the person's note.
 *
 * @param {object} params
 * @param {string} params.caseId
 * @param {object} [params.home] The Home row (city, state): city only is printed.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyRecordProblemToReview({ caseId, home, floorPlan = false }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;

  const where = formatArea(home);
  const subject = `[Pantopus] ${floorPlan ? 'Floor plan' : 'County record'} problem to review · ${where}`;
  const lead = floorPlan
    ? "A resident says their building's floor plan isn't their layout. Nothing on their page changed."
    : 'A household says something on its county record looks wrong. Nothing on their page changed.';
  const text = [
    lead,
    '',
    `Case: ${caseId}`,
    `Area: ${where}`,
    '',
    `Review it: ${caseUrl(caseId)}`,
  ].join('\n');
  const html = `<p>${lead}</p>
<ul><li>Case: <code>${escapeHtml(caseId)}</code></li><li>Area: ${escapeHtml(where)}</li></ul>
${caseLink(caseId)}`;

  return deliver({ to, subject, text, html, label: 'record problem', meta: { caseId } });
}

/**
 * A building's floor-plan sheet has come in. Nothing reaches a screen until a release is built from it.
 *
 * @param {object} params
 * @param {string} params.caseId
 * @param {string} [params.area] City and state: no street line.
 * @param {object} [params.summary] How many plans and units it names.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifyFloorPlanSheetToReview({ caseId, area, summary }) {
  const to = await recipients();
  if (!to.length || !caseId) return false;

  const where = area || 'unknown area';
  const counts = `${summary?.plans ?? 0} plans, ${summary?.mapped_units ?? 0} units named`;
  const subject = `[Pantopus] Floor-plan sheet to review · ${where}`;
  const lead = 'A building sent its floor-plan sheet. Check it and its permission before building a release; nothing is on any screen yet.';
  const text = [lead, '', `Case: ${caseId}`, `Area: ${where}`, `Sheet: ${counts}`, '', `Review it: ${caseUrl(caseId)}`].join('\n');
  const html = `<p>${lead}</p>
<ul><li>Case: <code>${escapeHtml(caseId)}</code></li><li>Area: ${escapeHtml(where)}</li><li>Sheet: ${escapeHtml(counts)}</li></ul>
${caseLink(caseId)}`;

  return deliver({ to, subject, text, html, label: 'floor plan sheet', meta: { caseId } });
}

const SIGN_IN_PROVIDERS = { apple: 'Apple', google: 'Google' };
const SIGN_IN_SETUP_ALERT_EVERY_MS = 24 * 60 * 60 * 1000;
const signInSetupAlerted = new Map();

/**
 * Supabase Auth refused a genuine Sign in with Apple or Google token because of its own provider setup (POST
 * /api/users/oauth/native), so everyone who taps that button in the app is turned away until the setting changes.
 * At most one email per provider and cause a day from each server process. It names the provider, the cause and
 * the app's public ID: never the person or the token.
 *
 * @param {object} params
 * @param {'apple'|'google'} params.provider
 * @param {'app_id_not_accepted'|'provider_disabled'} params.reason
 * @param {string} [params.appId] The app's bundle ID, for app_id_not_accepted.
 * @returns {Promise<boolean>} true when an email was handed to the mailer.
 */
async function notifySignInSetupProblem({ provider, reason, appId }) {
  const to = await recipients();
  const label = SIGN_IN_PROVIDERS[provider];
  if (!to.length || !label) return false;

  const id = /^[A-Za-z0-9.-]{1,255}$/.test(appId || '') ? appId : null;
  const where = `Supabase > Authentication > Sign In / Providers > ${label}`;
  const fixes = {
    app_id_not_accepted: id && [`the app's ID, ${id}, isn't in the provider's Client IDs`, `${where} > Client IDs: add ${id} and keep the IDs already there.`],
    provider_disabled: [`the ${label} provider is switched off`, `${where}: turn it on and check its Client IDs.`],
  };
  if (!fixes[reason]) return false;
  const [cause, fix] = fixes[reason];

  const key = `${provider}:${reason}`;
  if (Date.now() - (signInSetupAlerted.get(key) || 0) < SIGN_IN_SETUP_ALERT_EVERY_MS) return false;
  signInSetupAlerted.set(key, Date.now());

  const site = appBaseUrl() || 'unknown site';
  const subject = `[Pantopus] Continue with ${label} is failing in the app`;
  const lead = `Supabase Auth is refusing Sign in with ${label} from the app, so everyone who taps Continue with ${label} there is turned away. Email sign-in still works.`;
  const text = [lead, '', `Cause: ${cause}.`, `Fix: ${fix}`, `Site: ${site}`, '', 'This repeats at most once a day while it lasts.'].join('\n');
  const html = `<p>${lead}</p>
<ul><li>Cause: ${escapeHtml(cause)}.</li><li>Fix: ${escapeHtml(fix)}</li><li>Site: ${escapeHtml(site)}</li></ul>
<p>This repeats at most once a day while it lasts.</p>`;

  const sent = await deliver({ to, subject, text, html, label: 'sign-in setup', meta: { provider, reason } });
  if (!sent) signInSetupAlerted.delete(key);
  return sent;
}

module.exports = {
  notifyClaimToReview,
  notifyClaimChallenged,
  notifyResidencyClaimSubmitted,
  notifyAddressClaimSubmitted,
  notifyInstantClaimSubmitted,
  notifyClaimInfoSent,
  notifyClaimsStillWaiting,
  notifyReportToReview,
  notifyRefundSentBack,
  notifyRefundNotThrough,
  notifyClosedRefundCame,
  notifyReturnWaits,
  notifyOwnRefundSentBack,
  notifyHandoverProblem, notifyHoldsStopped, notifyBookingNotUndone,
  notifyTaskFee,
  notifyTaskCase,
  notifyBankDispute,
  notifyLateWin,
  notifyGuestCardReported,
  notifyListingToReview,
  notifyRemovalVoteToReview,
  notifyMovedOutToReview,
  notifyOwnerObjection,
  notifyAddressWatchCase,
  notifyPostcardReported,
  notifyProbationDisputeToReview,
  notifyRecordProblemToReview,
  notifyFloorPlanSheetToReview,
  notifySignInSetupProblem,
  recipients,
};
