// "This person moved out" (migration 20261224014500): someone who proved the address tells Pantopus that a past tenant who
// is still a member has left. It opens a case in the address review queue (AddressReviewCase, trigger moved_out_report),
// tells the person so they can answer, and changes nobody's access. Only a Pantopus admin ends the membership
// (routes/adminAddressReview.js). Who reported is never shown to the person or the household.
const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUSALS = Object.freeze({
  MOVED_OUT_INVALID: [400, 'Check the report and try again.'],
  HOME_NOT_FOUND: [404, 'Home not found.'],
  MOVED_OUT_UNAVAILABLE: [409, 'This home isn\'t accepting changes right now.'],
  MOVED_OUT_SELF: [409, 'To leave this home, leave it from your own membership.'],
  MOVED_OUT_PROOF_REQUIRED: [403, 'Verify your address by mail first. Then you can tell Pantopus that someone moved out.'],
  MOVED_OUT_TARGET_UNAVAILABLE: [409, 'They aren\'t a current member of this home any more.'],
  MOVED_OUT_TARGET_OWNER: [409, 'They own this home here, so this can\'t end it. Contact help@pantopus.com if the owner changed.'],
  MOVED_OUT_IN_REVIEW: [409, 'Pantopus is already looking into this.'],
  MOVED_OUT_RECENTLY_REVIEWED: [409, 'Pantopus reviewed this in the last 30 days, and they stay. Contact help@pantopus.com if something changed.'],
  MOVED_OUT_REPORT_CLOSED: [409, 'This report is already closed.'],
});

function failure(code) {
  const known = Object.hasOwn(REFUSALS, code);
  const [status, message] = known ? REFUSALS[code] : [503, 'Couldn\'t reach Pantopus. Nothing was changed. Please try again.'];
  return Object.assign(new Error(message), { code: known ? code : 'MOVED_OUT_RETRY', status, statusCode: status });
}
function ids(...values) {
  if (!values.every(value => typeof value === 'string' && UUID.test(value))) throw failure('MOVED_OUT_INVALID');
  return values.map(value => value.toLowerCase());
}
async function rpc(name, args) {
  let response;
  try { response = await db.rpc(name, args); } catch { throw failure(); }
  if (!response || response.error || !response.data || typeof response.data !== 'object') throw failure();
  if (response.data.ok !== true) throw failure(response.data.code);
  return response.data;
}
async function homeOf(homeId) {
  try {
    const { data } = await db.from('Home').select('name, address, city, state').eq('id', homeId).maybeSingle();
    return data || {};
  } catch { return {}; }
}
/** Notices never reject: the report or the decision is already saved. */
async function tell(notice) {
  try { await require('./notificationService').createNotification(notice); }
  catch (err) { logger.warn('Moved-out notice failed', { type: notice.type, error: err.message }); }
}

async function list({ homeId, actorId }) {
  const [home, actor] = ids(homeId, actorId);
  const data = await rpc('list_home_moved_out_reports', { p_home_id: home, p_viewer_id: actor });
  const people = value => (Array.isArray(value) ? value.filter(id => UUID.test(String(id))) : []);
  const about = data.about_you;
  return {
    about_you: about && UUID.test(String(about.id)) ? { id: about.id, reported_at: about.reported_at, answered: about.answered === true } : null,
    reported: people(data.reported), can_report: people(data.can_report),
  };
}

async function report({ homeId, actorId, targetId, note = null }) {
  const [home, actor, target] = ids(homeId, actorId, targetId);
  const data = await rpc('report_home_moved_out', { p_home_id: home, p_actor_id: actor, p_target_id: target, p_note: note });
  if (!UUID.test(String(data.case_id))) throw failure();
  if (data.replayed !== true) {
    logger.info('home_moved_out.reported', { home_id: home, case_id: data.case_id });
    const place = await homeOf(home);
    await tell({ userId: target, type: 'home_moved_out_report', title: 'Do you still live here?',
      body: `Someone who lives at ${place.name || place.address || 'your home'} told Pantopus you moved out. You keep your access while we look into it. If you still live there, say so on the home's Members page, in the latest app or at pantopus.com. If you moved out, you can leave the home there.`,
      icon: '🏠', link: `/homes/${home}/members`, metadata: { home_id: home }, idempotencyKey: `moved-out-report:${data.case_id}` });
    require('./adminAlerts').notifyMovedOutToReview({ caseId: data.case_id, home: place }).catch(() => {});
  }
  return { replayed: data.replayed === true };
}

async function stillHere({ homeId, actorId, reportId, note = null }) {
  const [home, actor, id] = ids(homeId, actorId, reportId);
  const data = await rpc('answer_home_moved_out_report', { p_home_id: home, p_actor_id: actor, p_case_id: id, p_note: note });
  if (data.replayed !== true) {
    require('./adminAlerts').notifyMovedOutToReview({ caseId: id, home: await homeOf(home), answered: true }).catch(() => {});
  }
  return { answered: true };
}

/**
 * Pantopus resolved a review case. A moved-out report's case decides it in one transaction: approved ends the membership,
 * rejected keeps it, dismissed closes the case. Returns null for any other case, which the caller resolves as before.
 */
async function resolveCase({ caseId, reviewerId, outcome, note = null }) {
  if (!UUID.test(String(caseId)) || !UUID.test(String(reviewerId))) return null;
  const { data, error } = await db.rpc('resolve_home_moved_out_report', { p_case_id: caseId.toLowerCase(),
    p_reviewer_id: reviewerId.toLowerCase(), p_outcome: outcome, p_note: note });
  if (error || !data || typeof data !== 'object') throw new Error('Moved-out report could not be resolved');
  if (data.ok === true && data.handled === false) return null;
  if (data.ok !== true) {
    return {
      REVIEW_CASE_RESOLVED: { success: false, error: 'Case not found or already resolved' },
      MOVED_OUT_CHANGED: { success: false, status: 409, error: 'Their membership changed since the report, so it can\'t be ended from here. Reject or dismiss the case instead.' },
      MOVED_OUT_REVIEW_DENIED: { success: false, status: 403, error: 'You can\'t decide a report you are part of.' },
    }[data.code] || { success: false, status: 400, error: 'Invalid outcome' };
  }
  logger.info('home_moved_out.decided', { home_id: data.home_id, case_id: caseId, outcome });
  const link = `/homes/${data.home_id}/members`;
  const place = await homeOf(data.home_id);
  const name = place.name || place.address || 'the home';
  if (outcome === 'approved') {
    await require('./homeAuthorityService').notifyRemovedMember({ homeId: data.home_id, targetId: data.user_id,
      occupancyId: data.occupancy_id, completedAt: data.completed_at });
  } else {
    await tell({ userId: data.user_id, type: 'home_moved_out_decided', title: 'You stay in the home', icon: '🏠', link,
      body: `Pantopus looked into the report that you moved out of ${name}. Nothing changes for you.`,
      metadata: { home_id: data.home_id }, idempotencyKey: `moved-out-kept:${caseId}` });
  }
  if (UUID.test(String(data.reporter_id || ''))) {
    await tell({ userId: data.reporter_id, type: 'home_moved_out_decided', title: 'Pantopus looked into your report', icon: '🏠', link,
      body: outcome === 'approved' ? `The person you reported no longer has access to ${name}.`
        : `The person you reported stays a member of ${name}. Contact help@pantopus.com if you have more to show us.`,
      metadata: { home_id: data.home_id }, idempotencyKey: `moved-out-decided:${caseId}` });
  }
  return { success: true };
}

function sendError(res, error) {
  const safe = error && Object.hasOwn(REFUSALS, error.code) ? error : failure();
  if (safe.status >= 500) logger.warn('Moved-out report unavailable', { error: error?.message });
  return res.status(safe.status).json({ error: safe.message, code: safe.code });
}

module.exports = { list, report, stillHere, resolveCase, sendError };
