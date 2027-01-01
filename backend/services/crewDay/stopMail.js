'use strict';

/**
 * An email a household chose to get and can stop: why it came in one line, and a way out in one tap, for a guest as well.
 * Everything about a booked visit goes by ../emailService's Crew Day email instead, which has no such link.
 */

const emailService = require('../emailService');
const logger = require('../../utils/logger');
const rules = require('./rules');

const safe = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** `why`: "You asked to hear …". `stop`: { label, path, post }: the page with one button, and what a mail app's own button posts to. */
async function send(to, { subject, lead, fact, button, link, why, stop }) {
  const [open, off] = [rules.webUrl(link), rules.webUrl(stop.path)];
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0; padding:0; background-color:#f9fafb; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:480px; margin:40px auto; background:#ffffff; border-radius:16px; overflow:hidden; box-shadow:0 1px 3px rgba(0,0,0,0.1);">
    <div style="background:#111827; padding:28px 32px 24px; text-align:center;">
      <p style="color:#d1d5db; font-size:12px; font-weight:600; letter-spacing:0.08em; text-transform:uppercase; margin:0 0 8px;">Crew Day</p>
      <h1 style="color:#ffffff; font-size:20px; font-weight:600; line-height:1.3; margin:0;">${safe(subject)}</h1>
    </div>
    <div style="padding:32px;">
      <p style="color:#374151; font-size:15px; line-height:1.6; margin:0 0 20px;">${safe(lead)}</p>
      <div style="border:1px solid #e5e7eb; border-radius:12px; padding:16px 18px;">
        <p style="color:#111827; font-size:16px; font-weight:600; line-height:1.4; margin:0;">${safe(fact)}</p>
      </div>
      <div style="text-align:center; margin:28px 0 4px;">
        <a href="${safe(open)}" style="display:inline-block; background:#111827; color:#ffffff; font-size:15px; font-weight:600; padding:14px 32px; border-radius:10px; text-decoration:none;">${safe(button)}</a>
      </div>
    </div>
    <div style="background:#f9fafb; border-top:1px solid #e5e7eb; padding:16px 32px; text-align:center;">
      <p style="color:#4b5563; font-size:13px; line-height:1.5; margin:0;">${safe(why)}</p>
      <p style="font-size:13px; line-height:1.5; margin:8px 0 0;"><a href="${safe(off)}" style="color:#4b5563; text-decoration:underline;">${safe(stop.label)}</a></p>
    </div>
  </div>
</body>
</html>`;
  const text = [subject, '', lead, '', fact, '', `${button}: ${open}`, '', why, `${stop.label}: ${off}`].join('\n');
  const sent = await emailService.sendEmail({ to, subject, html, text, headers: { 'List-Unsubscribe': `<${rules.webUrl(stop.post)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
  if (!sent?.success) logger.warn('crewDay.email_not_sent', { error: sent?.error });
  return Boolean(sent?.success);
}

module.exports = { send };
