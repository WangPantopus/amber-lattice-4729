/**
 * In-app feedback
 *
 * The app's "Send feedback" form (Settings → Help) posts here, so a person can reach the team
 * without leaving the app. Google Play's Child Safety Standards policy asks for this, and it is
 * also where a person reports a child safety concern that is not about one post or one person.
 * There is no table: each send is an email to the team (child safety reports to the safety inbox and support),
 * with Reply-To set to the sender so a reply goes straight to them.
 *
 * Mount at: app.use('/api/support', require('./routes/supportFeedback'));
 *
 * Endpoints:
 *   POST /feedback — Send feedback, report a problem, or raise a child safety concern
 */

const express = require('express');
const Joi = require('joi');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { supportFeedbackLimiter } = require('../middleware/rateLimiter');
const { sendEmail } = require('../services/emailService');
const { idFrom } = require('../utils/sentTwice');
const logger = require('../utils/logger');

const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@pantopus.com';
const SAFETY_EMAIL = process.env.SAFETY_EMAIL || 'safety@pantopus.com';

const CATEGORIES = {
  feedback: { label: 'Feedback', to: () => SUPPORT_EMAIL },
  problem: { label: 'Problem', to: () => SUPPORT_EMAIL },
  // Both inboxes: a child safety report must reach a person even if one address is ever misconfigured.
  child_safety: { label: 'CHILD SAFETY CONCERN', to: () => [SAFETY_EMAIL, SUPPORT_EMAIL] },
};

const feedbackSchema = Joi.object({
  category: Joi.string().valid(...Object.keys(CATEGORIES)).default('feedback'),
  message: Joi.string().trim().min(5).max(4000).required(),
  platform: Joi.string().trim().max(20).allow('', null),
  app_version: Joi.string().trim().max(40).allow('', null),
  os_version: Joi.string().trim().max(60).allow('', null),
  device: Joi.string().trim().max(80).allow('', null),
});

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// A person's single-line details go in the email's text; collapse newlines so a field can't forge a line.
const oneLine = (value) => String(value || '').replace(/\s+/g, ' ').trim() || 'unknown';

// The same message again within ten minutes (the answer got lost, or two presses) is one email, and gets the first one's answer.
const emails = new Map();
function emailOnce(key, send) {
  if (!emails.has(key)) {
    emails.set(key, send());
    setTimeout(() => emails.delete(key), 10 * 60 * 1000).unref();
  }
  return emails.get(key);
}

router.post('/feedback', verifyToken, supportFeedbackLimiter, validate(feedbackSchema), async (req, res) => {
  try {
    const { category, message, platform, app_version: appVersion, os_version: osVersion, device } = req.body;
    const { id: userId, email } = req.user;
    const kind = CATEGORIES[category];

    const details = [
      ['Category', kind.label],
      ['From', email || 'no email on file'],
      ['User id', userId],
      ['Platform', oneLine(platform)],
      ['App version', oneLine(appVersion)],
      ['OS', oneLine(osVersion)],
      ['Device', oneLine(device)],
    ];
    const text = `${details.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${message}`;
    const html = `<p>${details.map(([k, v]) => `<strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}`).join('<br>')}</p>`
      + `<p style="white-space:pre-wrap">${escapeHtml(message)}</p>`;

    const key = idFrom(userId, category, message);
    const sent = await emailOnce(key, () => sendEmail({
      to: kind.to(),
      subject: `[In-app ${kind.label}] ${oneLine(platform)} ${oneLine(appVersion)}`.slice(0, 120),
      html,
      text,
      headers: email ? { 'Reply-To': email } : undefined,
    }).catch((err) => ({ success: false, error: err.message })));

    if (!sent.success) {
      emails.delete(key);
      // Don't tell the app it worked: the person keeps their text and can try again.
      logger.error('support.feedback_not_delivered', { user_id: userId, category, error: sent.error });
      return res.status(503).json({ error: 'We could not send your message right now. Please try again in a moment.' });
    }

    logger.info('support.feedback_received', { user_id: userId, category });
    return res.status(201).json({ received: true });
  } catch (err) {
    logger.error('support.feedback_failed', { error: err.message });
    return res.status(500).json({ error: 'We could not send your message right now. Please try again in a moment.' });
  }
});

module.exports = router;
