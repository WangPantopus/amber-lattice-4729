const crypto = require('crypto');
const db = require('../config/supabaseAdmin');
const verificationAge = require('../utils/verificationAge');
const logger = require('../utils/logger');
const { nameUnlessMadeUp } = require('../utils/personalUsername');
const { shownName } = require('../utils/shownNames');
const { loadChatPeople, nameFor, chatPersonRow, reviewerRow } = require('./chatPeople');
const { blockedUserIds, isBlocked } = require('./blockService');
const { notEndedYet } = require('../utils/homeAccessPolicy');
const MESSAGES = {
  INVITE_SENDER_NOT_FOUND: 'This invitation attempt has not been found. Retry or cancel its original attempt.',
  INVITE_SENDER_CONFLICT: 'This attempt has different details. Recover its original invitation command.',
  INVITE_SENDER_CHANGED: 'The invitation details changed. Review them before making a new attempt.',
  INVITE_ACCOUNT_UNAVAILABLE: 'Sign in again to recover your invitation decision.',
  INVITE_DECISION_NOT_FOUND: 'This decision has not been found. Retry or cancel its original attempt.',
  INVITE_DECISION_CONFLICT: 'This attempt has different details. Recover its original decision.',
  INVITE_DECISION_CHANGED: 'This invitation changed. Review its current details before making a new decision.',
  INVITE_INVALID: 'Check the invitation details and try again.',
  INVITE_DATES_INVALID: 'Choose valid access dates with an explicit time zone.',
  HOME_NOT_FOUND: 'Home not found.', USER_NOT_FOUND: 'User not found.',
  MEMBERS_MANAGE_REQUIRED: 'You do not have permission to manage invitations.',
  INVITER_ACCESS_CHANGED: 'The inviter can no longer grant access. Request a new invitation.',
  SELF_ADMISSION_FORBIDDEN: 'You cannot approve your own membership.',
  INVITE_POLICY_INVALID: 'Choose a supported role or preset.',
  INVITE_POLICY_CHANGED: 'This invitation’s access policy changed. Request a new invitation.',
  INVITE_SOURCE_CHANGED: 'This access request changed. Request a new invitation.',
  MEMBERSHIP_RENEWAL_REQUIRED: 'This person’s household access is under review, so an invitation can’t change it right now.',
  PROPOSED_ROLE_FORBIDDEN: 'That role exceeds the permitted authority or age limit.',
  PERMISSION_DELEGATION_FORBIDDEN: 'You cannot grant permissions that you do not hold.',
  OWNERSHIP_FLOW_REQUIRED: 'Use the ownership flow to add an owner.',
  CLAIM_MERGE_PRESET_FORBIDDEN: 'Claim-merge invitations use the ownership flow.',
  OWNER_INVITE_FORBIDDEN: 'Use the ownership flow to add an owner.',
  MEMBER_ALREADY_EXISTS: 'This person is already a member of this home.',
  INVITE_ALREADY_PENDING: 'A pending invitation already exists for this person.',
  TARGETED_INVITE_REQUIRED: 'This role needs an invitation addressed to a specific person.',
  INVITE_RECIPIENT_MISMATCH: 'The selected user and email address do not match.',
  INVITE_EMAIL_MISMATCH: 'This invitation is addressed to a different account.',
  INVITE_NOT_FOUND: 'Invitation not found.', INVITE_ALREADY_USED: 'This invitation is no longer available.',
  INVITE_EXPIRED: 'Invitation has expired.',
  REQUEST_RECENTLY_DECLINED: 'This home declined your request. You can ask again 30 days after that, or someone there can invite you.',
  REQUEST_NOT_FOUND: 'Request not found.', REQUEST_NOT_PENDING: 'This request is no longer pending.',
  HOME_ADMISSION_CLOSED: 'This home is not accepting membership requests.',
  VERIFIED_OWNER_REQUIRED: 'This home needs a verified owner before you can request an invitation.',
};
function failure(code = 'INVITE_UNAVAILABLE', status = 503) {
  return Object.assign(new Error(MESSAGES[code] || 'Could not confirm this invitation. Please retry.'),
    { code, status, statusCode: status });
}
async function rpc(name,args) {
  let response;
  try { response = await db.rpc(name,args); } catch (_) { throw failure(); }
  if (!response || response.error || !response.data) {
    if (response?.error?.code?.startsWith('22')) throw failure('INVITE_INVALID',400);
    throw failure();
  }
  const result = response.data;
  if (result.ok !== true) {
    if (Object.hasOwn(MESSAGES,result.code) && [400,403,404,409,410].includes(result.status)) throw failure(result.code,result.status);
    throw failure();
  }
  return result;
}
// People in invitations, requests to join and their notices (and the invite email) go by the name neighbors see on
// their posts and in chats (services/chatPeople.js): their Local Profile's name, handle and photo, or the account's for
// a business or anyone without one. The SQL names them by the account, so they are named here from its account ids.
// `reader` is the one the notice goes to (several who get the same words, or null for an email address): whole for their
// connections and household, "Lena H." for anybody else (utils/shownNames.js). `because` names one of its exceptions.
function personName(userId, fallback, reader = null, because = null) {
  return nameFor(reader, userId, fallback, { because });
}
// A person as the SQL returns them (an id and some of username, name, profile_picture_url), named that way in the keys
// it has, so each response keeps its shape. Anyone loadChatPeople can't read keeps the SQL's values.
function namedPerson(person, people) {
  const named = chatPersonRow(person, people);
  return Object.fromEntries(Object.keys(person).map((key) => [key, named[key]]));
}
// Who invited, and the words they added: { invited_by, message }, or {} when it can't be read.
async function inviterAndWords(invitationId) {
  try {
    const { data, error } = await db.from('HomeInvite').select('invited_by, message').eq('id', invitationId).maybeSingle();
    return error ? {} : data || {};
  } catch (_) { return {}; }
}
// The inviter's words stay with the invitation: its page says them as the email does. Best effort, an invitation
// without them is still one.
async function keepWords(invitationId, message) {
  const words = typeof message === 'string' ? message.trim() : '';
  if (!words || !invitationId) return;
  try {
    const { error } = await db.from('HomeInvite').update({ message: words }).eq('id', invitationId);
    if (error) logger.warn('Home invitation words not kept', { inviteId: invitationId, errorCode: error.code });
  } catch (err) { logger.warn('Home invitation words not kept', { inviteId: invitationId, errorCode: err.code }); }
}
// A preview's inviter ({ name, username, profilePicture }) carries no id; it is the invitation's invited_by. The SQL
// names them coalesce(name, first_name, username, 'Someone'), and a made-up username isn't a name.
async function namePreview(preview) {
  if (!preview?.inviter || typeof preview.inviter.name !== 'string') return preview;
  const { invited_by: invitedBy, message } = await inviterAndWords(preview.invitation?.id);
  const person = invitedBy ? (await loadChatPeople([invitedBy])).get(String(invitedBy)) : null;
  const inviter = person
    ? { ...preview.inviter, name: person.displayName, username: person.handle || null, profilePicture: person.avatarUrl || null }
    : { ...preview.inviter, name: shownName(invitedBy, nameUnlessMadeUp(preview.inviter.name, 'Someone')) };
  // The street stays out of a preview (a link can be passed on), and a home without a name of its own arrives as "A Home".
  const home = preview.home?.name === 'A Home' && inviter.name !== 'Someone' ? { ...preview.home, name: `${inviter.name}'s home` } : preview.home;
  return { ...preview, ...(home ? { home } : {}), invitation: { ...preview.invitation, message: message || null }, inviter };
}
async function write({ homeId, actorId, action, payload = {} }) {
  const result = await rpc('write_home_invitation', { p_home_id: homeId, p_actor_id: actorId, p_action: action,
    p_payload: payload, p_token: ['create','approve_request'].includes(action) ? crypto.randomBytes(32).toString('hex') : null });
  if (typeof result.replayed !== 'boolean') throw failure();
  if (['create','approve_request'].includes(action) && !result.replayed
    && (!result.invitation?.id || typeof result.invitation.token !== 'string')) throw failure();
  if (action==='request' && !Array.isArray(result.notify_user_ids)) throw failure();
  return result;
}
async function act({ actorId = null, invitationId = null, token = null, action }) {
  const result = await rpc('act_on_home_invitation', { p_invite_id: invitationId, p_token: token,
    p_actor_id: actorId, p_action: action, p_validity_days: verificationAge.validityDays() });
  if (action==='preview' && !result.invitation?.id) throw failure();
  if (action==='accept' && (result.kind==='claim_merge' ? !result.invitation?.id
    : (!result.occupancy?.id || !result.homeId || typeof result.replayed!=='boolean'))) throw failure();
  if (action==='decline' && typeof result.replayed!=='boolean') throw failure();
  if (action==='decline' && !result.replayed) await notifyDeclined(invitationId || await invitationOf(token), actorId);
  require('../utils/homeAccessPolicy').withoutVerifyChecks(result.occupancy);
  return namePreview(result);
}
async function list(actorId,homeId=null) {
  const result = await rpc('list_home_invitations', { p_actor_id: actorId, p_home_id: homeId });
  if (!Array.isArray(result.invitations)) throw failure();
  const people = await loadChatPeople(result.invitations.map((invite) => invite?.inviter?.id));
  return result.invitations.map((invite) => (invite?.inviter ? { ...invite, inviter: namedPerson(invite.inviter, people) } : invite));
}
// A household invitation emailed before the person had an account reaches them only through the email's link: sending
// it saved no notice (notifyCreated notifies accounts only), and someone who installs the app and signs up there never
// sees it. When they sign in, each pending one sent to their confirmed address (the SQL's recipient rule) gets
// a link of its own, a capability as a resend makes, and the notice an account gets when invited, once per
// invitation. No push: the app opens the newest right away. Returns that one's token, or null.
async function deliverEmailInvitations(userId) {
  const emailed = (await list(userId)).filter((invite) => !invite.invitee_user_id && invite.invitee_email);
  if (!emailed.length) return null;
  const key = (invite) => `home-invite-email:${invite.id}:${userId}`;
  const { data: noticed, error } = await db.from('Notification').select('idempotency_key')
    .eq('user_id', userId).in('idempotency_key', emailed.map(key));
  if (error) throw failure();
  const seen = new Set((noticed || []).map((row) => row.idempotency_key));
  let newest = null;
  for (const invite of emailed.filter((row) => !seen.has(key(row)))) { // newest first, as the SQL orders them
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
    const { error: capabilityError } = await db.from('HomeInvitationCapability')
      .insert({ token_hash: tokenHash, invitation_id: invite.id });
    if (capabilityError) {
      logger.warn('Household invitation link for an emailed invitation unsaved', { inviteId: invite.id });
      continue;
    }
    // A concurrent sign-in that saved this notice first wins (null here); the unused capability opens nothing more
    // than the invitation's own email link does.
    const notice = await require('./notificationService').notifyHomeInvite({ inviteeUserId: userId,
      inviterName: await personName(invite.invited_by, 'Someone', userId), homeName: invite.home?.name || 'a home',
      homeId: invite.home_id, inviteToken: token, idempotencyKey: key(invite), sendPush: false });
    if (notice && !newest) newest = token;
  }
  return newest;
}
async function listRequests(homeId,actorId,status='pending') {
  const result=await rpc('list_home_household_requests',{p_home_id:homeId,p_actor_id:actorId,p_status:status});
  if (!Array.isArray(result.requests)) throw failure();
  // A requester with a Local Profile goes by it alone, with no first or last name: those belong to the private account
  // (chatPeople.reviewerRow, the same row shape and rule as review lists). Anyone else keeps the account row.
  // Someone the reviewer blocked, or who blocked them, isn't listed for that reviewer.
  const blocked = result.requests.length ? await blockedAround(actorId) : new Set();
  const requests = result.requests.filter((request) => !blocked.has(request?.requester_user_id));
  const people = await loadChatPeople(requests.map((request) => request?.requester?.id), { because: 'askingForAHome' });
  return requests.map((request) => (request?.requester ? { ...request, requester: reviewerRow(request.requester, people) } : request));
}
// Everyone on either side of a block with this person. Unreadable blocks stop the request rather than look like none.
async function blockedAround(userId) {
  try { return await blockedUserIds(userId); } catch (_) { throw failure(); }
}
// Admins answer requests to join as owners do (members.manage), so they hear of one too; the SQL names the owners. Best
// effort: without an answer the owners alone are told.
async function adminsOf(homeId) {
  const { data } = await db.from('HomeOccupancy').select('user_id').eq('home_id', homeId).eq('is_active', true)
    .eq('verification_status', 'verified').eq('role_base', 'admin').or(notEndedYet()).then((read) => read, () => ({ data: null }));
  const { hasPermission } = require('../utils/homePermissions');
  const answers = await Promise.all((data || []).map((row) => hasPermission(homeId, row.user_id, 'members.manage').catch(() => false)));
  return (data || []).filter((_, index) => answers[index]).map((row) => row.user_id);
}
// No notice or email goes out between two people when either has blocked the other. The inviter is told what any other
// unconfirmed delivery says, never that they are blocked. A check that fails counts as blocked: nothing is sent.
async function blockedInvitee(inviterUserId, inviteeUserId) {
  if (!inviterUserId || !inviteeUserId) return false;
  try { return await isBlocked(inviterUserId, inviteeUserId); } catch (_) { return true; }
}
async function notifyCreated(result,message) {
  if (result.replayed) return false;
  const invite = result.invitation;
  await keepWords(invite.id, message);
  if (await blockedInvitee(invite.invited_by, invite.invitee_user_id)) return false;
  const inviterName = await personName(invite.invited_by, 'Someone', invite.invitee_user_id);
  let emailSent = false;
  if (result.delivery_email) {
    try {
      const delivery = await require('./emailService').sendHomeInviteEmail({ toEmail: result.delivery_email,
        inviterName, homeName: result.home_label, homeCity: result.home_city,
        role: invite.proposed_role, token: invite.token, message: message || null, isExistingUser: !!invite.invitee_user_id });
      emailSent = delivery?.success === true && delivery?.preview !== true;
    } catch (err) { logger.error('Home invitation email failed after commit', { errorCode: err.code, inviteId: invite.id }); }
  }
  if (invite.invitee_user_id) {
    try { await require('./notificationService').notifyHomeInvite({ inviteeUserId: invite.invitee_user_id,
      inviterName, homeName: result.home_label, homeId: invite.home_id, inviteToken: invite.token });
    } catch (err) { logger.error('Home invitation notification failed after commit', { errorCode: err.code, inviteId: invite.id }); }
  }
  return emailSent;
}
async function notifySenderDelivery(result, message) {
  const invite = result.invitation;
  // A resend goes out in the original inviter's name, who may be another manager than the one resending.
  if (message) await keepWords(invite.id, message);
  // Sent again, it says the words it was first sent with.
  const { invited_by: invitedBy, message: kept } = await inviterAndWords(invite.id);
  const words = message || kept || null;
  const inviterName = await personName(invitedBy, 'Someone', invite.invitee_user_id);
  const proof = { email: result.delivery_email ? 'unconfirmed' : 'not_requested',
    in_app: invite.invitee_user_id ? 'unconfirmed' : 'not_requested' };
  if (await blockedInvitee(invitedBy, invite.invitee_user_id)) return proof;
  if (result.delivery_email) {
    try {
      const delivery = await require('./emailService').sendHomeInviteEmail({ toEmail:result.delivery_email,
        inviterName, homeName:result.home_label, homeCity:result.home_city,
        role:invite.proposed_role, token:invite.token, message:words, isExistingUser:!!invite.invitee_user_id });
      if (delivery?.success === true && delivery?.preview !== true) proof.email = 'provider_accepted';
    } catch { logger.warn('Home invitation email handoff unconfirmed', { inviteId:invite.id }); }
  }
  if (invite.invitee_user_id) {
    try {
      const notification = await require('./notificationService').notifyHomeInvite({ inviteeUserId:invite.invitee_user_id,
        inviterName, homeName:result.home_label, homeId:invite.home_id, inviteToken:invite.token });
      if (typeof notification?.id === 'string' && notification.id.length > 0 && notification.user_id === invite.invitee_user_id) proof.in_app = 'saved';
    } catch { logger.warn('Home invitation notification save unconfirmed', { inviteId:invite.id }); }
  }
  return proof;
}
async function notifyAccepted(result,actorId) {
  if (result.replayed) return;
  try {
    await require('./notificationService').notifyHomeInviteAccepted({ inviterUserId: result.inviter_id,
      accepterId: actorId, accepterName: await personName(actorId, 'Someone', result.inviter_id), homeName: result.home_label, homeId: result.homeId });
  } catch (err) { logger.error('Home invite acceptance notification failed after commit', { errorCode: err.code }); }
}
/** The invitation a link belongs to: its own first link, or one made for it later (a resend, an emailed one). */
async function invitationOf(token) {
  const hash = crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
  try {
    const { data: own } = await db.from('HomeInvite').select('id').eq('token_hash', hash).maybeSingle();
    if (own) return own.id;
    const { data: later } = await db.from('HomeInvitationCapability').select('invitation_id').eq('token_hash', hash).maybeSingle();
    return later?.invitation_id || null;
  } catch (_) { return null; }
}
// Whoever invited somebody hears that they said no: until now the invitation just went from the list. Best effort, once
// per invitation; never across a block. Only when the person it was for said so: a manager who takes one back ends it the
// same way, and an invitation that was only a link named nobody.
async function notifyDeclined(invitationId, actorId) {
  if (!invitationId) return;
  try {
    const { data: invite, error } = await db.from('HomeInvite').select('id, home_id, invited_by, invitee_user_id, invitee_email, status').eq('id', invitationId).maybeSingle();
    if (error || !invite?.invited_by || invite.status === 'pending' || invite.invited_by === actorId) return;
    if (invite.invitee_user_id !== actorId) {
      const { data: actor } = await db.from('User').select('email').eq('id', actorId).maybeSingle();
      if (!invite.invitee_email || actor?.email?.toLowerCase() !== invite.invitee_email.toLowerCase()) return;
    }
    if (await blockedInvitee(invite.invited_by, actorId)) return;
    const { data: home } = await db.from('Home').select('name, address').eq('id', invite.home_id).maybeSingle();
    const name = await personName(actorId, 'Someone', invite.invited_by);
    await require('./notificationService').createNotification({ userId: invite.invited_by, type: 'home_invite_declined',
      title: `${name} said no to your invitation`, body: `They won't join ${home?.name || home?.address || 'your home'}.`, icon: '🏠',
      link: `/app/homes/${invite.home_id}/members`, metadata: { home_id: invite.home_id, decliner_id: actorId },
      idempotencyKey: `home-invite-declined:${invite.id}` });
  } catch (err) { logger.warn('Home invitation decline notice not sent', { invitationId, errorCode: err.code }); }
}
module.exports = { write, act, list, listRequests, deliverEmailInvitations, notifyCreated, notifySenderDelivery,
  notifyAccepted, notifyDeclined, blockedAround, adminsOf, failure, personName, namePreview };
