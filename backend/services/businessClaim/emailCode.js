'use strict';

// The domain-email proof's message: a 6-digit code to an address at the business's own domain. Through the existing
// email service (its transport, its preview mode, its refusal of internal addresses). The code is in the message
// only; nothing here logs it or the address.

const emailService = require('../emailService');

const escapeHtml = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function claimCodeEmailContent({ code, businessName }) {
  const name = businessName || 'your business';
  const subject = `${code} is your Pantopus code for ${name}`;
  const supportEmail = process.env.SUPPORT_EMAIL || 'support@pantopus.com';
  const text = [
    `Your code to prove ${name} on Pantopus is ${code}.`,
    '',
    'Type it in the Pantopus app within 10 minutes. It works once.',
    '',
    'If you didn\'t ask for this, someone may have typed this address by mistake. You can ignore this email;',
    `nothing changes unless the code is entered. Questions: ${supportEmail}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f9fafb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;border:1px solid #e5e7eb;">
    <p style="font-size:15px;color:#111827;margin:0 0 16px;">Your code to prove <strong>${escapeHtml(name)}</strong> on Pantopus:</p>
    <div style="font-size:34px;font-weight:700;letter-spacing:8px;color:#111827;margin:8px 0 20px;">${escapeHtml(code)}</div>
    <p style="font-size:14px;color:#374151;margin:0 0 16px;">Type it in the Pantopus app within 10 minutes. It works once.</p>
    <p style="font-size:12px;color:#6b7280;margin:0;">If you didn't ask for this, someone may have typed this address by mistake. You can ignore this email; nothing changes unless the code is entered. Questions: <a href="mailto:${escapeHtml(supportEmail)}" style="color:#6b7280;">${escapeHtml(supportEmail)}</a></p>
  </div></body></html>`;
  return { subject, text, html };
}

/** Send the code. Answers { sent: boolean }. */
async function sendClaimCodeEmail({ toEmail, code, businessName }) {
  const { subject, text, html } = claimCodeEmailContent({ code, businessName });
  const result = await emailService.sendEmail({ to: toEmail, subject, html, text });
  return { sent: Boolean(result && result.success) };
}

/** Can this server send email right now? */
async function canSendEmail() {
  const availability = await emailService.checkDeliveryAvailability();
  return Boolean(availability && availability.available);
}

module.exports = { sendClaimCodeEmail, canSendEmail, claimCodeEmailContent };
