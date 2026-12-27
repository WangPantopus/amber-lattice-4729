/**
 * Live cards: what a phone keeps on its Lock Screen while something is going on. On an iPhone it is a Live Activity, on
 * an Android phone an ongoing notification. Two kinds: a pickup order (its buyer) and a task (its owner and its helper).
 *
 * The phone puts the card up itself, then registers it here with the token that reaches it (PUT
 * /api/notifications/live-cards). From then on the card follows the order or the task while the app is closed: whatever
 * moves one calls follow(), which reads where it is now and tells every phone whose card says something else. A card is
 * told each thing once (LiveCard.state_key), by one server.
 *
 * The ordinary notices go out as before, card or no card: someone who swiped the card away still hears that their order
 * is ready. Nothing on a card may be more than anyone near the phone can read: no items, no prices, no addresses.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const apnsClient = require('./push/apnsClient');
const fcmClient = require('./push/fcmClient');

/** How long a finished card stays on the Lock Screen. */
const FINISHED_MS = 20 * 60 * 1000;
/** Rows of phones that never came back: no card lives this long. */
const FORGOTTEN_MS = 14 * 24 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 2000;

/** Nothing to follow any more, and nothing to say about it: the card leaves at once. */
const GONE = Object.freeze({ over: true, state: null, stale_at: null });

const iso = (ms) => new Date(ms).toISOString();
const seconds = (ms) => Math.floor(ms / 1000);

// ── The two kinds ────────────────────────────────────────────
// `bare`: the least an iPhone card can be. iOS throws away an end that carries no contents, and the card would stay up.

const order = {
  bare: { step: 'ended', title: '' },
  async read(id) {
    const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },
  async card(row, userId) {
    if (row.customer_user_id !== userId) return null;
    const views = require('./businessCommerce/orderViews');
    const place = (await views.businessCards([row])).get(row.id);
    return views.liveCard(row, place?.timezone);
  },
};

/** The same steps the apps read off the task (iOS GigLiveActivityController.phase, Android GigActiveNotifier). */
function taskPhase(gig) {
  if (gig.status === 'assigned') return { starting_now: 'onMyWay', running_late: 'runningLate' }[gig.worker_ack_status] || 'assigned';
  if (gig.status === 'in_progress') return 'inProgress';
  if (gig.status === 'completed') return gig.owner_confirmed_at ? 'confirmed' : 'markedDone';
  return null;
}

const task = {
  bare: { phase: 'assigned' },
  async read(id) {
    const { data, error } = await supabaseAdmin.from('Gig')
      .select('id, user_id, accepted_by, status, worker_ack_status, worker_ack_eta_minutes, owner_confirmed_at').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },
  async card(gig, userId) {
    const isOwner = gig.user_id === userId;
    // A helper who was let go keeps no card; someone who was never on the task gets none.
    if (!isOwner && gig.accepted_by !== userId) return null;
    const phase = taskPhase(gig);
    if (!phase) return GONE;
    // Only the owner's card names the helper.
    const workerName = isOwner && gig.accepted_by
      ? await require('../utils/listingCreatorIdentity').loadTaskPersonName(gig.accepted_by, null, userId) : null;
    const moving = phase === 'onMyWay' || phase === 'runningLate';
    return {
      over: phase === 'confirmed',
      stale_at: moving ? iso(Date.now() + 3 * 60 * 60 * 1000) : null,
      state: {
        phase,
        ...(phase === 'runningLate' && gig.worker_ack_eta_minutes ? { etaMinutes: gig.worker_ack_eta_minutes } : {}),
        ...(workerName ? { workerName } : {}),
      },
    };
  },
};

const KINDS = { order, task };

// ── Telling a phone ──────────────────────────────────────────

const keyOf = (card) => crypto.createHash('sha256').update(JSON.stringify([card.over, card.state])).digest('hex').slice(0, 32);

/** Answers 'ok', 'invalid' (that card is gone from that phone) or 'retry'. */
async function send(row, card, at) {
  if (row.platform === 'ios') {
    return apnsClient.sendCard(row.token, {
      state: card.state || KINDS[row.kind].bare, over: card.over, timestamp: seconds(at),
      staleAt: card.stale_at && !card.over ? seconds(Date.parse(card.stale_at)) : null,
      dismissAt: card.over ? seconds(card.state ? at + FINISHED_MS : at) : null,
    });
  }
  const { acceptedTokens, invalidTokens } = await fcmClient.sendMany([row.token], { data: {
    type: 'live_card', kind: row.kind, subject_id: row.subject_id, event: card.over ? 'end' : 'update', at,
    recipient_user_id: row.user_id, stale_at: card.stale_at, state: card.state,
  } });
  if (acceptedTokens.length) return 'ok';
  return invalidTokens.length ? 'invalid' : 'retry';
}

/** A card is worth a second try: the first send after a quiet hour can meet a connection that has gone. */
async function sendTwice(row, card, at) {
  const first = await send(row, card, at);
  if (first !== 'retry') return first;
  await new Promise((resolve) => { setTimeout(resolve, RETRY_AFTER_MS).unref?.(); });
  return send(row, card, at);
}

/** Tells one phone's card where things are now, if it doesn't already say so. False: another server told it something meanwhile. */
async function tell(row, card) {
  const key = keyOf(card);
  if (row.state_key === key) return true;
  // Apple shows the update with the latest time, in whole seconds: two steps in one second still go up in order.
  const at = Math.max(Date.now(), row.sent_at ? Date.parse(row.sent_at) + 1000 : 0);
  const claim = supabaseAdmin.from('LiveCard').update({ state_key: key, sent_at: iso(at), updated_at: iso(Date.now()) }).eq('id', row.id);
  const { data, error } = await (row.state_key === null ? claim.is('state_key', null) : claim.eq('state_key', row.state_key)).select('id');
  if (error) throw new Error(error.message);
  if (!data.length) return false;
  const answer = await sendTwice(row, card, at);
  if (card.over || answer === 'invalid') await supabaseAdmin.from('LiveCard').delete().eq('id', row.id);
  // Not told after all: the next step, or the phone registering again, tells it.
  else if (answer === 'retry') await supabaseAdmin.from('LiveCard').update({ state_key: null }).eq('id', row.id).eq('state_key', key);
  return true;
}

/**
 * The order or task moved: every card about it follows. Reads where it is now rather than taking the caller's word, so
 * steps that arrive out of order still end at the right one. Never throws, and costs one small read when no phone has a card.
 */
async function follow(kind, subjectId) {
  try {
    for (let round = 0; round < 3; round += 1) {
      const { data: rows, error } = await supabaseAdmin.from('LiveCard')
        .select('id, user_id, platform, kind, subject_id, token, state_key, sent_at').eq('kind', kind).eq('subject_id', subjectId);
      if (error) throw new Error(error.message);
      if (!rows.length) return;
      const subject = await KINDS[kind].read(subjectId);
      const told = await Promise.all(rows.map(async (row) => tell(row, (subject && await KINDS[kind].card(subject, row.user_id)) || GONE)));
      if (told.every(Boolean)) return;
    }
  } catch (err) {
    logger.warn('liveCards.follow_skipped', { kind, subjectId, error: err.message });
  }
}

const TASK_EVENTS = new Set(['status-change', 'worker-ack', 'completion-update', 'rescheduled']);

/** The task's page was told of `eventType` (emitGigUpdate): its cards follow the ones that can change a step. */
function followTask(gigId, eventType) {
  if (TASK_EVENTS.has(eventType)) void follow('task', gigId);
}

// ── What a phone asks for ────────────────────────────────────

/**
 * A phone put a card up (or its token changed). Answers the card as things stand now, which may have moved since the
 * phone drew it; `over` means there is nothing to follow and nothing was kept. The answer is the same for something that
 * isn't this person's (a helper who was let go) and for no such thing.
 */
async function register({ userId, deviceId, platform, kind, subjectId, token }) {
  const { read, card } = KINDS[kind];
  const subject = await read(subjectId);
  if (!subject || !(await card(subject, userId))) {
    await remove({ userId, deviceId, kind, subjectId });
    return GONE;
  }
  const { error } = await supabaseAdmin.from('LiveCard').upsert({
    user_id: userId, device_id: deviceId, platform, kind, subject_id: subjectId, token, state_key: null, updated_at: iso(Date.now()),
  }, { onConflict: 'device_id,kind,subject_id' });
  if (error) throw new Error(error.message);
  // Read again now that the row is there: a step just before it reached no card, and one after it is told to this one.
  const now = (await card(await read(subjectId), userId)) || GONE;
  if (now.over) await remove({ userId, deviceId, kind, subjectId });
  void supabaseAdmin.from('LiveCard').delete().lt('updated_at', iso(Date.now() - FORGOTTEN_MS))
    .then(({ error: sweepError }) => { if (sweepError) logger.warn('liveCards.sweep_skipped', { error: sweepError.message }); });
  return now;
}

/** The phone took its card down. */
async function remove({ userId, deviceId, kind, subjectId }) {
  const { error } = await supabaseAdmin.from('LiveCard').delete()
    .eq('user_id', userId).eq('device_id', deviceId).eq('kind', kind).eq('subject_id', subjectId);
  if (error) throw new Error(error.message);
}

/** This person signed out on that phone (`deviceId`), or everywhere: their cards leave its Lock Screen. Never throws. */
async function signedOut(userId, deviceId = null) {
  try {
    const rows = supabaseAdmin.from('LiveCard').delete().eq('user_id', userId);
    const { data, error } = await (deviceId ? rows.eq('device_id', deviceId) : rows)
      .select('id, user_id, platform, kind, subject_id, token, sent_at');
    if (error) throw new Error(error.message);
    await Promise.all(data.map((row) => send(row, GONE, Math.max(Date.now(), row.sent_at ? Date.parse(row.sent_at) + 1000 : 0))));
  } catch (err) {
    logger.warn('liveCards.sign_out_skipped', { userId, error: err.message });
  }
}

module.exports = { KINDS: Object.keys(KINDS), follow, followTask, register, remove, signedOut };
