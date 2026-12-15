'use strict';

/**
 * What a business's team changes tell people: a seat invite to the address it was made for, and a change of owner to the
 * two people it is about. Nothing here fails the change it tells of.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const emailService = require('./emailService');

const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@pantopus.com';
const ROLE_WORDS = { owner: 'an owner', admin: 'an admin', editor: 'an editor', staff: 'staff', viewer: 'a viewer' };

async function businessName(businessId) {
  const { data } = await supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle();
  return String(data?.name || data?.username || 'A business').trim().slice(0, 120);
}

/**
 * A notice in the app for someone whose account has the invited address, unless they and the inviter or the business
 * blocked each other. The inviter is never told there is an account.
 */
async function tellInvitedAccount({ businessId, inviterId, name, role, email, path, token }) {
  const { data: people, error } = await supabaseAdmin.from('User').select('id, email').eq('account_type', 'individual')
    .ilike('email', String(email).trim().replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/\*/g, '_')).limit(5);
  if (error) throw error;
  const person = (people || []).find((row) => String(row.email || '').toLowerCase() === String(email).trim().toLowerCase());
  if (!person) return;
  const { isBlocked } = require('./blockService');
  if (await isBlocked(inviterId, person.id) || await isBlocked(businessId, person.id)) return;
  await require('./notificationService').createNotification({
    userId: person.id, type: 'business_seat_invite', title: `${name} invited you to its team`, body: `Join as ${role}.`, icon: '🏢', link: path,
    // One notice a link: an invite sent again has a new link.
    idempotencyKey: `seat-invite:${crypto.createHash('sha256').update(token).digest('hex').slice(0, 32)}`,
  });
}

/** Emails a seat invite, made or renewed. Answers whether the email went out. */
async function sendSeatInvite({ businessId, inviterId, inviteEmail, roleBase, token, expiresAt }) {
  try {
    const name = await businessName(businessId);
    const role = ROLE_WORDS[roleBase] || 'a team member';
    const path = `/invite/seat?token=${encodeURIComponent(token)}`;
    const [sent] = await Promise.all([
      emailService.sendBusinessSeatInviteEmail({ toEmail: inviteEmail, businessName: name, role, path, expiresAt }),
      tellInvitedAccount({ businessId, inviterId, name, role, email: inviteEmail, path, token })
        .catch((err) => logger.warn('Seat invite notice not made', { businessId, error: err.message })),
    ]);
    return sent?.success === true;
  } catch (err) {
    logger.warn('Seat invite email not sent', { businessId, error: err.message });
    return false;
  }
}

/** Tells the new owner and the person who handed the business over, in the app and by email. Never throws. */
async function ownershipTransferred({ businessId, fromUserId, toUserId }) {
  try {
    const name = await businessName(businessId);
    const path = `/app/businesses/${businessId}/dashboard`;
    const { data: people } = await supabaseAdmin.from('User').select('id, email').in('id', [fromUserId, toUserId]);
    const words = {
      [toUserId]: { heading: `You now own ${name} on Pantopus`, lines: ['Its previous owner handed the business over to you. You can manage its team, its payouts and its settings.'] },
      [fromUserId]: {
        heading: `You handed over ${name}`,
        lines: ['Someone else on the team owns the business now, and you are an admin.', `If you didn't do this, write to ${SUPPORT_EMAIL} right away.`],
      },
    };
    await Promise.all((people || []).map(async (person) => {
      const { heading, lines } = words[person.id];
      await Promise.all([
        require('./notificationService').createNotification({
          userId: person.id, type: 'business_ownership', title: heading, body: lines[0], icon: '🏢', link: path, metadata: { business_user_id: businessId },
        }),
        person.email ? emailService.sendClaimNoticeEmail({ toEmail: person.email, heading, paragraphs: lines, buttonLabel: `Open ${name}`, path }) : null,
      ]).catch((err) => logger.warn('Ownership notice not sent', { businessId, error: err.message }));
    }));
  } catch (err) {
    logger.warn('Ownership notices not sent', { businessId, error: err.message });
  }
}

module.exports = { sendSeatInvite, ownershipTransferred };
