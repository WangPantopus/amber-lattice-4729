'use strict';

/**
 * Timing a resident's read of a Local Offer (Wave E, spec section 5). The server times it; the client only says it is
 * still on screen.
 *
 *   start      the reader may open this delivery (offerDeliveries.readableDelivery): a "MailReadSession" for it, with a
 *              nonce only this reader's screen holds. The delivery is marked opened.
 *   heartbeat  "still in the foreground". Counted only once the session is four seconds old, so a script can't send
 *              its heartbeat with the open.
 *   close      complete_campaign_read_session decides: the dwell is the lesser of the server's clock and what the
 *              client reports, and a read under eight seconds or with no heartbeat reserves nothing. A verified read
 *              reserves one read slot of the campaign's budget, once per home, and (where paid reads are on for the
 *              campaign) one pending reward for the home.
 *
 * The risk score passed to close is made here from what the server itself saw (riskFor). It only decides whether a
 * reward waits for review; the 48-hour review and the payout are the Earn jobs'.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const qr = require('./couponQr');
const deliveries = require('./offerDeliveries');

const { fail } = deliveries;
const HEARTBEAT_MIN_AGE_MS = 4000;
const VERIFIED_READ_MS = 8000;
// The most offers one person can read one after another in a minute: 60 seconds at 8 seconds each.
const OPENS_A_MINUTE = 7;
// A session nobody closed is over after this long: a close that late verifies nothing.
const SESSION_MAX_MS = 30 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const SESSION_GONE = () => fail(404, 'READ_SESSION_NOT_FOUND', "This reading session isn't open any more.");

/** Whether this reader is barred from paid reads now (an open suspension, or the account's own hold). */
async function earnSuspended(userId) {
  const now = new Date().toISOString();
  const [{ data: suspensions, error }, { data: user, error: userError }] = await Promise.all([
    supabaseAdmin.from('EarnSuspension').select('id').eq('user_id', userId).eq('resolved', false)
      .or(`expires_at.is.null,expires_at.gt.${now}`).limit(1),
    supabaseAdmin.from('User').select('earn_suspended_until').eq('id', userId).maybeSingle(),
  ]);
  // Unread: treated as barred, so a reward is never promised on a guess.
  if (error || userError) return true;
  return Boolean(suspensions?.length) || Date.parse(user?.earn_suspended_until) > Date.now();
}

/**
 * Whether a verified read of this delivery would earn its home a reward: paid reads are on for the reader, the
 * campaign pays them, the home hasn't had this campaign's read verified yet, and the reader isn't suspended.
 */
async function earnEligible({ delivery, campaign }, user) {
  if (!delivery.home_id || !campaign.earn_enabled || !(campaign.resident_reward_cents > 0)) return false;
  if (delivery.verified_read_at || !['dispatching', 'active'].includes(campaign.status)) return false;
  if (!(await earnOpenFor(user))) return false;
  return !(await earnSuspended(user.id));
}

/**
 * Whether paid reads are open to this reader: the Earn gate's answer (its area has enough verified homes and funded
 * campaigns) where that gate is built, and until then the `mailbox_earn_rewards` switch alone. Off means no.
 */
async function earnOpenFor(user) {
  let gate = null;
  try {
    // eslint-disable-next-line global-require
    gate = require('../campaignMoney/earnGate');
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
  }
  if (typeof gate?.earnOpenForUser === 'function') return (await gate.earnOpenForUser(user.id)) === true;
  return require('../featureFlagService').isFeatureEnabled(deliveries.EARN_FLAG, user);
}

function clientMeta(req) {
  const { clientIpKey } = require('../../utils/clientIpKey');
  const device = String(req.get?.('x-device-id') || req.body?.device_id || '').trim().slice(0, 200);
  return {
    ip_hash: qr.sha256(`pantopus:read-ip:v1:${clientIpKey(req)}`).slice(0, 32),
    ...(device ? { device_hash: qr.sha256(`pantopus:read-device:v1:${device}`).slice(0, 32) } : {}),
    platform: String(req.get?.('x-client-platform') || req.body?.platform || '').slice(0, 20) || null,
  };
}

async function markDirty(campaignId) {
  // Only a campaign not already marked is touched, so a morning's opens don't queue on one row.
  const { error } = await supabaseAdmin.from('AdCampaign').update({ metrics_dirty: true }).eq('id', campaignId).eq('metrics_dirty', false);
  if (error) logger.warn('coupons.metrics_not_marked', { campaignId, error: error.message });
}

/**
 * Opens a read session. Answers { session_id, session_nonce, started_at, heartbeat_after_ms, verified_after_ms,
 * earn_eligible, offer }.
 */
async function start({ deliveryId, user, req }) {
  const loaded = await deliveries.readableDelivery(deliveryId, user.id);
  const { delivery, campaign } = loaded;
  const { data: session, error } = await supabaseAdmin.from('MailReadSession')
    .insert({ campaign_delivery_id: delivery.id, user_id: user.id, client_meta: clientMeta(req) })
    .select('id, session_started_at').single();
  if (error) throw fail(503, 'READ_SESSION_UNAVAILABLE', "We couldn't open this offer. Please try again.");
  const nonce = qr.newSessionNonce({ sessionId: session.id, deliveryId: delivery.id, userId: user.id });
  const { error: nonceError } = await supabaseAdmin.from('MailReadSession')
    .update({ session_nonce_hash: qr.sha256(nonce) }).eq('id', session.id);
  if (nonceError) throw fail(503, 'READ_SESSION_UNAVAILABLE', "We couldn't open this offer. Please try again.");

  // The first open is the one recorded; a later one changes nothing.
  if (!delivery.opened_at) {
    const { data: opened } = await supabaseAdmin.from('CampaignDelivery')
      .update({ status: 'opened', opened_at: new Date().toISOString(), opened_by_user_id: user.id })
      .eq('id', delivery.id).is('opened_at', null).in('status', ['scheduled', 'delivered']).select('id, status, opened_at');
    if (opened?.length) {
      Object.assign(delivery, opened[0]);
      await markDirty(campaign.id);
    }
  }
  const redemption = await require('./offerRedemptions').redemptionForDelivery(loaded, user.id);
  return {
    session_id: session.id,
    session_nonce: nonce,
    started_at: session.session_started_at,
    heartbeat_after_ms: HEARTBEAT_MIN_AGE_MS,
    verified_after_ms: VERIFIED_READ_MS,
    earn_eligible: await earnEligible(loaded, user),
    earn_reward_cents: campaign.earn_enabled ? campaign.resident_reward_cents || 0 : 0,
    offer: await deliveries.offerView(loaded, redemption, user),
  };
}

/** The reader's own open session for this delivery, its nonce checked; a 404 otherwise. */
async function ownSession({ deliveryId, sessionId, nonce, userId }) {
  if (!deliveries.UUID.test(String(sessionId || '')) || !deliveries.UUID.test(String(deliveryId || ''))) throw SESSION_GONE();
  if (!qr.sessionNonceValid(nonce, { sessionId, deliveryId, userId })) throw fail(403, 'READ_SESSION_INVALID', "This reading session isn't valid.");
  const { data: session, error } = await supabaseAdmin.from('MailReadSession')
    .select('id, user_id, campaign_delivery_id, session_started_at, session_ended_at, heartbeat_count, session_nonce_hash, verified_dwell_ms')
    .eq('id', sessionId).eq('user_id', userId).eq('campaign_delivery_id', deliveryId).maybeSingle();
  if (error) throw fail(503, 'READ_SESSION_UNAVAILABLE', "We couldn't check this reading session. Please try again.");
  if (!session || session.session_nonce_hash !== qr.sha256(nonce)) throw SESSION_GONE();
  return session;
}

/** "Still reading." Answers { counted, heartbeat_count }: `counted` is false for one sent in the first four seconds. */
async function heartbeat({ deliveryId, sessionId, nonce, userId }) {
  const session = await ownSession({ deliveryId, sessionId, nonce, userId });
  if (session.session_ended_at) throw SESSION_GONE();
  const age = Date.now() - Date.parse(session.session_started_at);
  if (age > SESSION_MAX_MS) throw SESSION_GONE();
  if (age < HEARTBEAT_MIN_AGE_MS) return { counted: false, heartbeat_count: session.heartbeat_count, retry_after_ms: HEARTBEAT_MIN_AGE_MS - age };
  const now = new Date().toISOString();
  // Two heartbeats at once count once: the second finds the count already moved.
  const { data: rows, error } = await supabaseAdmin.from('MailReadSession')
    .update({ heartbeat_count: session.heartbeat_count + 1, last_heartbeat_at: now, session_last_seen_at: now })
    .eq('id', session.id).eq('heartbeat_count', session.heartbeat_count).is('session_ended_at', null).select('heartbeat_count');
  if (error) throw fail(503, 'READ_SESSION_UNAVAILABLE', "We couldn't check this reading session. Please try again.");
  return { counted: Boolean(rows?.length), heartbeat_count: rows?.[0]?.heartbeat_count ?? session.heartbeat_count + 1 };
}

/**
 * The read's risk, 0 to 100, from what the server saw (spec section 5; a proven address is already required to open
 * the delivery at all):
 *   rapid_opens         more offer reads opened by this reader in the last 60 seconds than one person can
 *                       read one after another (OPENS_A_MINUTE)                                         +45
 *   regular_dwell       this read and the reader's last 4 all lasted the same, within 150 ms             +35
 *   shared_device       the same device or network opened offers for 3 or more other homes in a day     +50
 *   no_interaction      the reader's last 15 verified reads led to no clip, redemption or dismissal      +20
 * Not available at close, so not scored here: whether the network is a data centre's (no ASN source).
 * A signal that can't be read counts as absent and is named in `unread`, so the review job can see it.
 */
async function riskFor({ session, delivery, userId, serverElapsedMs, clientActiveMs }) {
  const flags = [];
  const unread = [];
  let score = 0;
  const add = (flag, points) => { flags.push(flag); score += points; };
  const since = (ms) => new Date(Date.now() - ms).toISOString();
  const sessions = () => supabaseAdmin.from('MailReadSession');

  const [rapid, recent, sameClient, verified] = await Promise.all([
    sessions().select('id', { count: 'exact', head: true }).eq('user_id', userId).not('campaign_delivery_id', 'is', null)
      .gte('session_started_at', since(MINUTE_MS)),
    sessions().select('verified_dwell_ms').eq('user_id', userId).not('campaign_delivery_id', 'is', null)
      .not('verified_dwell_ms', 'is', null).neq('id', session.id).order('session_started_at', { ascending: false }).limit(4),
    (async () => {
      const { data: own } = await sessions().select('client_meta').eq('id', session.id).maybeSingle();
      const meta = own?.client_meta || {};
      const keys = [['device_hash', meta.device_hash], ['ip_hash', meta.ip_hash]].filter(([, value]) => value);
      const homes = new Set();
      for (const [key, value] of keys) {
        const { data, error } = await sessions().select('campaign_delivery_id').eq(`client_meta->>${key}`, value)
          .not('campaign_delivery_id', 'is', null).gte('session_started_at', since(DAY_MS)).limit(200);
        if (error) return { error };
        const ids = [...new Set((data || []).map((r) => r.campaign_delivery_id))];
        if (!ids.length) continue;
        const { data: rows, error: homeError } = await supabaseAdmin.from('CampaignDelivery').select('home_id').in('id', ids);
        if (homeError) return { error: homeError };
        (rows || []).forEach((r) => { if (r.home_id && r.home_id !== delivery.home_id) homes.add(r.home_id); });
      }
      return { homes: homes.size };
    })(),
    supabaseAdmin.from('CampaignDelivery').select('clipped_at, redeemed_at, dismissed_at').eq('opened_by_user_id', userId)
      .not('verified_read_at', 'is', null).order('verified_read_at', { ascending: false }).limit(15),
  ]);

  if (rapid.error) unread.push('rapid_opens'); else if ((rapid.count || 0) > OPENS_A_MINUTE) add('rapid_opens', 45);

  if (recent.error) unread.push('regular_dwell');
  else {
    const dwell = Math.min(serverElapsedMs, Math.max(0, clientActiveMs));
    const last = (recent.data || []).map((r) => r.verified_dwell_ms);
    if (last.length === 4 && last.every((ms) => Math.abs(ms - dwell) <= 150)) add('regular_dwell', 35);
  }

  if (sameClient.error) unread.push('shared_device'); else if (sameClient.homes >= 3) add('shared_device', 50);

  if (verified.error) unread.push('no_interaction');
  else if ((verified.data || []).length === 15 && verified.data.every((d) => !d.clipped_at && !d.redeemed_at && !d.dismissed_at)) add('no_interaction', 20);

  return { score: Math.min(100, score), flags: [...flags, ...unread.map((name) => `unread:${name}`)] };
}

/**
 * Closes the session. Answers { verified, verified_dwell_ms, reason, slot_reserved, earn: { status, amount_cents } | null }.
 * `reason` says why a read wasn't verified: 'too_short', 'no_heartbeat', 'already_closed'.
 */
async function close({ deliveryId, sessionId, nonce, userId, userRole = null, activeTimeMs }) {
  const session = await ownSession({ deliveryId, sessionId, nonce, userId });
  if (session.session_ended_at) {
    return { verified: false, verified_dwell_ms: session.verified_dwell_ms || 0, reason: 'already_closed', slot_reserved: false, earn: null };
  }
  const active = Number.isSafeInteger(Number(activeTimeMs)) ? Math.min(Math.max(0, Number(activeTimeMs)), SESSION_MAX_MS) : 0;
  const elapsed = Date.now() - Date.parse(session.session_started_at);
  const mayVerify = elapsed >= VERIFIED_READ_MS && active >= VERIFIED_READ_MS && session.heartbeat_count >= 1 && elapsed <= SESSION_MAX_MS;

  let risk = { score: 0, flags: [] };
  if (mayVerify) {
    const { data: delivery } = await supabaseAdmin.from('CampaignDelivery').select('id, home_id').eq('id', deliveryId).maybeSingle();
    risk = await riskFor({ session, delivery: delivery || { home_id: null }, userId, serverElapsedMs: elapsed, clientActiveMs: active })
      .catch((err) => {
        logger.warn('coupons.read_risk_unscored', { sessionId, error: err.message });
        return { score: 0, flags: ['unread:all'] };
      });
  }

  // Whether a verified read may earn this home a reward: said by the server, never by the client.
  let earnOpen = false;
  if (mayVerify) {
    const loaded = await deliveries.loadDelivery(deliveryId).catch(() => null);
    earnOpen = loaded ? await earnEligible(loaded, { id: userId, role: userRole }).catch(() => false) : false;
  }
  const { data, error } = await supabaseAdmin.rpc('complete_campaign_read_session', {
    p_session_id: session.id,
    p_user_id: userId,
    // A session left open past its limit verifies nothing, whatever the client reports.
    p_active_time_ms: elapsed > SESSION_MAX_MS ? 0 : active,
    p_nonce_hash: qr.sha256(nonce),
    p_risk_score: risk.score,
    p_risk_flags: risk.flags,
    p_earn_eligible: earnOpen,
  });
  if (error) {
    logger.error('coupons.read_close_failed', { sessionId, error: error.message });
    throw fail(503, 'READ_SESSION_UNAVAILABLE', "We couldn't finish this reading session. Please try again.");
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (row?.success !== true) {
    if (row?.error === 'NONCE_MISMATCH') throw fail(403, 'READ_SESSION_INVALID', "This reading session isn't valid.");
    throw SESSION_GONE();
  }
  // The last read slot is gone: the campaign stops billing reads (its offers stay open to read, clip and redeem).
  if (row.budget_exhausted === true && row.campaign_id) {
    const { error: spentError } = await supabaseAdmin.from('AdCampaign').update({ status: 'budget_exhausted', metrics_dirty: true })
      .eq('id', row.campaign_id).in('status', ['active', 'dispatching']);
    if (spentError) logger.warn('coupons.budget_exhausted_not_marked', { campaignId: row.campaign_id, error: spentError.message });
  }
  // A paid read marks its campaign in the database, before any budget slot is held. A customer note has no budget there.
  if (row.verified_read === true && !row.home_id && row.campaign_id) await markDirty(row.campaign_id);
  return closeResult(row);
}

const CLOSE_REASONS = {
  DWELL_TOO_SHORT: 'too_short', NO_HEARTBEAT: 'no_heartbeat', ALREADY_VERIFIED: 'already_verified', DELIVERY_NOT_LIVE: 'not_live',
  CAMPAIGN_NOT_BILLABLE: 'campaign_not_billable', USER_SUSPENDED: 'suspended', BUDGET_EXHAUSTED: 'budget_exhausted',
  SESSION_ALREADY_CLOSED: 'already_closed',
};

/** The database's answer, as the route gives it. */
function closeResult(row) {
  const verified = row.verified_read === true;
  return {
    verified,
    verified_dwell_ms: Number(row.verified_dwell_ms) || 0,
    reason: verified ? null : CLOSE_REASONS[row.reason] || (row.already_closed ? 'already_closed' : 'not_counted'),
    slot_reserved: row.billed === true,
    earn: row.earn_transaction_id ? { status: row.earn_status || 'verified', amount_cents: Number(row.reward_cents) || 0 } : null,
  };
}

module.exports = { start, heartbeat, close, earnEligible, markDirty, HEARTBEAT_MIN_AGE_MS, VERIFIED_READ_MS, OPENS_A_MINUTE };
