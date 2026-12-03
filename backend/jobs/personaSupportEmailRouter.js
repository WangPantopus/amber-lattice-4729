/**
 * Routes incoming `support+<handle>@<domain>` emails to platform support
 * with a metadata header that identifies the persona. Triggered by AWS
 * SES (or equivalent) → Lambda → HMAC-signed POST to
 * /api/internal/email-inbound (see routes/internalEmailInbound.js).
 *
 * Per audience-profile design v2 §17 #8 + §6.3: the persona owner's
 * real email is never exposed on Stripe receipts. Customers who reply
 * to a receipt land here, and Pantopus support intermediates so the
 * creator's private inbox stays private.
 *
 * The router is a pure function over the parsed inbound email — it
 * has no HTTP concerns. The route layer owns parsing + auth.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const emailService = require('../services/emailService');
const logger = require('../utils/logger');

// Match `support+<handle>@<domain>`. Handle is constrained to the same
// character set as PublicPersona.handle.
const PERSONA_SUPPORT_TO_RE = /^support\+([a-zA-Z0-9_.-]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})$/i;

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// The sender's message as plain text. A message with only an HTML part loses its markup: support reads what was
// written, never markup someone else chose. One pass, whatever the input.
function messageText(text, html) {
  if (text) return String(text);
  let out = '';
  let inTag = false;
  for (const ch of String(html || '')) {
    if (ch === '<') inTag = true;
    else if (ch === '>') { inTag = false; out += ' '; }
    else if (!inTag) out += ch;
  }
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
  return out.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, name) => entities[name])
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

// Addresses that answer for machines: bounces, auto-responders and lists never get a reply.
const AUTOMATED_SENDER_RE = /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?|auto-?reply|autoresponder|listserv|majordomo|daemon)(?:[+._-][^@]*)?@/i;
const EMAIL_ADDRESS_RE = /^[^\s@<>",;]+@[^\s@<>",;]+$/;

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key === undefined ? '' : String(headers[key] ?? '').trim().toLowerCase();
}

function verdict(value) {
  return value === undefined || value === null || value === '' ? null : String(value).trim().toUpperCase();
}

/**
 * Why the polite reply is not sent, or null to send it. It goes only to a person: never to a machine's address, an
 * automatic or bulk message (RFC 3834 Auto-Submitted, Precedence, list headers), or a sender whose mail failed the
 * checks the receiving service ran on it (SPF and DKIM both not passing, or DMARC failing), since the From address
 * of such mail may belong to someone else. Headers and verdicts are read when the inbound payload carries them.
 */
function replySuppressedReason({ from, headers, spfVerdict, dkimVerdict, dmarcVerdict }) {
  const address = String(from || '').trim();
  if (address.length > 320 || !EMAIL_ADDRESS_RE.test(address)) return 'sender_address_invalid';
  if (AUTOMATED_SENDER_RE.test(address)) return 'automated_sender';
  const autoSubmitted = headerValue(headers, 'auto-submitted');
  if (autoSubmitted && autoSubmitted !== 'no') return 'auto_submitted';
  if (['bulk', 'list', 'junk', 'auto_reply'].includes(headerValue(headers, 'precedence'))) return 'bulk';
  if (headerValue(headers, 'list-id') || headerValue(headers, 'list-unsubscribe')) return 'list';
  if (headerValue(headers, 'x-auto-response-suppress')) return 'auto_response_suppressed';
  if (verdict(dmarcVerdict) === 'FAIL') return 'dmarc_fail';
  const checks = [verdict(spfVerdict), verdict(dkimVerdict)].filter(Boolean);
  if (checks.length > 0 && !checks.includes('PASS')) return 'sender_not_verified';
  return null;
}

/**
 * Parse a `to`-address into `{ handle, domain }` or null.
 */
function parsePersonaSupportAddress(toAddress) {
  const match = String(toAddress || '').match(PERSONA_SUPPORT_TO_RE);
  if (!match) return null;
  return { handle: match[1], domain: match[2] };
}

/**
 * Route an inbound email. Returns one of:
 *   { handled: false, reason }          — not a persona-support address
 *   { handled: true, action: 'forwarded', personaId }
 *   { handled: true, action: 'bounce_polite', handle }
 *   { handled: true, action: 'bounce_suppressed', handle, reason }  — no reply sent (replySuppressedReason)
 *
 * `from`/`subject`/`text`/`html` come from the Lambda's parsed payload; `headers` (name → value) and the receiving
 * service's `spfVerdict`/`dkimVerdict`/`dmarcVerdict` ('PASS', 'FAIL', ...) are read when present.
 */
async function routeInboundPersonaSupportEmail({ to, from, subject, text, html, headers, spfVerdict, dkimVerdict, dmarcVerdict }) {
  const parsed = parsePersonaSupportAddress(to);
  if (!parsed) {
    logger.warn('persona_support_email.unrecognized_to', { to });
    return { handled: false, reason: 'unrecognized_to_address' };
  }

  const { handle } = parsed;
  // Look up by case-insensitive handle. PublicPersona.handle_normalized
  // stores the lowercased canonical form; query that for safety.
  const lcHandle = handle.toLowerCase();
  const { data: persona, error } = await supabaseAdmin
    .from('PublicPersona')
    .select('id, handle, display_name, status')
    .eq('handle_normalized', lcHandle)
    .maybeSingle();

  if (error) {
    logger.error('persona_support_email.lookup_failed', { handle: lcHandle, error: error.message });
    return { handled: false, reason: 'lookup_failed' };
  }

  if (!persona || persona.status !== 'active') {
    // Polite bounce — never drop a customer mail silently. They get a
    // friendly "we couldn't find that profile" reply; the original
    // message is summarized in our logs for support to triage if it
    // looks legitimate.
    logger.info('persona_support_email.no_persona', { handle: lcHandle });
    const suppressed = replySuppressedReason({ from, headers, spfVerdict, dkimVerdict, dmarcVerdict });
    if (suppressed) {
      logger.info('persona_support_email.reply_suppressed', { handle: lcHandle, reason: suppressed });
      return { handled: true, action: 'bounce_suppressed', handle: lcHandle, reason: suppressed };
    }
    await emailService.sendEmail({
      to: from,
      subject: `Re: ${subject || 'your message'}`,
      html: `
        <p>Hi,</p>
        <p>Thanks for writing to Pantopus support. We couldn't find a Beacon
        matching this address. If you meant to contact a different creator, please
        reach out via their Beacon on Pantopus.</p>
        <p>If you think this is a mistake, reply with the creator's name or @handle
        and our support team will help connect you.</p>
        <p>— The Pantopus team</p>
      `,
    });
    return { handled: true, action: 'bounce_polite', handle: lcHandle };
  }

  // Forward to platform support. The subject prefix lets support route
  // the conversation back to the right persona without us forwarding
  // the creator's real email anywhere.
  const platformSupport = process.env.PLATFORM_SUPPORT_EMAIL || 'support@pantopus.com';
  const safeFrom = escapeHtml(from);
  const safeHandle = escapeHtml(persona.handle);
  const safeDisplayName = escapeHtml(persona.display_name || persona.handle);
  // The sender's words go to support as text, escaped: their markup never renders in the support inbox.
  const bodyText = messageText(text, html);
  const safeBody = `<pre style="white-space:pre-wrap;font-family:inherit;">${escapeHtml(bodyText)}</pre>`;

  await emailService.sendEmail({
    to: platformSupport,
    subject: `[@${persona.handle}] ${subject || '(no subject)'}`,
    text: [
      'Inbound persona-support email',
      `From: ${from}`,
      `Persona: @${persona.handle} (${persona.display_name || persona.handle})`,
      `Persona id (internal): ${persona.id}`,
      '',
      bodyText,
    ].join('\n'),
    html: `
      <p><strong>Inbound persona-support email</strong></p>
      <p><strong>From:</strong> ${safeFrom}</p>
      <p><strong>Persona:</strong> @${safeHandle} (${safeDisplayName})</p>
      <p><strong>Persona id (internal):</strong> ${escapeHtml(persona.id)}</p>
      <hr/>
      ${safeBody}
    `,
  });
  return { handled: true, action: 'forwarded', personaId: persona.id };
}

module.exports = {
  parsePersonaSupportAddress,
  routeInboundPersonaSupportEmail,
};
