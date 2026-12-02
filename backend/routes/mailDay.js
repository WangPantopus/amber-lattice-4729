/**
 * My Mail Day — physical-mail triage routes (P3F / A13.16).
 *
 * Rebuilds the triage backend the screen renders (the prior one was removed
 * from the repo). The shape is defined directly from the MailDayViewModel /
 * MailDayContent render models so the clients decode it straight:
 *
 *   GET  /today                  → the full day frame (date, streak, last
 *                                  scan, unreviewed[], reviewed[], yesterday
 *                                  recap, setup nudges).
 *   POST /items                  → ingest a scanned piece (scanner hook;
 *                                  also used by tests/integration).
 *   POST /items/:itemId/route    → route to a recipient (→ reviewed/routed).
 *   POST /items/:itemId/junk     → junk a piece (→ reviewed/junked).
 *   POST /items/:itemId/return   → return to sender (→ reviewed/returned).
 *   POST /items/:itemId/undo     → move a reviewed piece back to unreviewed.
 *   POST /finish                 → close the day, bump the streak, snapshot
 *                                  the recap.
 *   POST /seed                   → dev-only fixtures.
 *
 * Reuses the digital-mail routing primitives where applicable: GET /today
 * best-effort backfills today's queue from the unresolved `MailRoutingQueue`
 * (the same source the old stop-gap read via /pending), and a routed/junked
 * decision on a linked piece clears that queue row + routes the `Mail`.
 *
 * Mounted at /api/mailbox/v2/mailday.
 */

const express = require('express');
const router = express.Router();
const Joi = require('joi');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
// Shared with jobs/mailDayNotification.js — this backfill used to live here
// with a single caller, which made GET /today the only writer of
// MailDayItem and silently gated the daily push on having opened the screen.
const { ensureTodayItems, getAccessibleHomeIds, kindFor } = require('../services/mailDayService');
// readableMail: the mailbox's per-item rule (own mail, or mail for a Home whose
// mail the caller may read), checked before a triage piece links or changes a Mail.
const { readableMail, sendHomeMailRemovedNotice } = require('../utils/homeMailAccess');

const UNDO_SECONDS = 5;
// The apps offer Undo on every piece reviewed today (each row, and "Undo all from today"), so a decision's letter can
// be moved back for three days after it was made: well past the longest the apps show it.
const UNDO_WINDOW_MS = 72 * 60 * 60 * 1000;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ============ HELPERS (mirrors of the mailboxV2 primitives) ============

async function logMailEvent(eventType, mailId, userId, metadata = {}) {
  try {
    await supabaseAdmin
      .from('MailEvent')
      .insert({ event_type: eventType, mail_id: mailId, user_id: userId, metadata });
  } catch (err) {
    logger.error('Failed to log mail event', { eventType, mailId, err: err.message });
  }
}

function todayDate() {
  return new Date().toISOString().slice(0, 10); // UTC YYYY-MM-DD
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayLabel(date) {
  return `${DAY_NAMES[date.getUTCDay()]} · ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function relativeLabel(iso) {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 60000) return 'just now';
  const min = Math.floor(diffMs / 60000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

function clockLabel(iso) {
  const d = new Date(iso);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h %= 12;
  if (h === 0) h = 12;
  return `closed ${h}:${m} ${ampm}`;
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

function tintForAvatar(avatar) {
  return avatar === 'household_green' ? 'household_home' : 'person_primary';
}

// ============ SERIALIZERS (snake_case mirror of MailDayContent) ============

function serializeUnreviewed(row) {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    sender: row.sender || '',
    suggested_name: row.suggested_name || '',
    suggested_avatar: row.suggested_avatar || 'personal_sky',
    confidence_percent: row.confidence_percent || 0,
    secondary_label: row.secondary_label || 'Other',
  };
}

function serializeReviewed(row, isLatest) {
  const inWindow =
    isLatest &&
    row.reviewed_at &&
    Date.now() - new Date(row.reviewed_at).getTime() < UNDO_SECONDS * 1000;
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    action: row.action,
    routed_to: row.routed_to || null,
    routed_tint: row.routed_tint || null,
    when_label: relativeLabel(row.reviewed_at),
    undo_countdown: inWindow ? UNDO_SECONDS : null,
  };
}

// ============ DAY-SESSION DERIVATIONS ============

/**
 * The streak shown before today is finished: today's session streak if it
 * exists, else yesterday's carried streak when yesterday was finished.
 */
async function currentStreak(userId, today) {
  const { data: todaySession } = await supabaseAdmin
    .from('MailDaySession')
    .select('streak_days, finished_at')
    .eq('user_id', userId)
    .eq('day_date', today)
    .maybeSingle();
  // Only trust today's row once the day is FINISHED. The notification job
  // now claims the day by creating this row before the user has triaged
  // anything, and `streak_days` defaults to 0 — so returning it on mere
  // existence would blank a live streak for every notified user, all day.
  if (todaySession && todaySession.finished_at) return todaySession.streak_days || 0;

  const { data: ySession } = await supabaseAdmin
    .from('MailDaySession')
    .select('streak_days, finished_at')
    .eq('user_id', userId)
    .eq('day_date', addDays(today, -1))
    .maybeSingle();
  if (ySession && ySession.finished_at) return ySession.streak_days || 0;
  return 0;
}

/** Yesterday's recap card — only when yesterday's session was finished. */
async function yesterdayRecap(userId, today) {
  const yDate = addDays(today, -1);
  const { data: session } = await supabaseAdmin
    .from('MailDaySession')
    .select('*')
    .eq('user_id', userId)
    .eq('day_date', yDate)
    .maybeSingle();
  if (!session || !session.finished_at) return null;

  const { data: items } = await supabaseAdmin
    .from('MailDayItem')
    .select('*')
    .eq('user_id', userId)
    .eq('day_date', yDate)
    .eq('status', 'reviewed');
  const rows = items || [];
  const pieces = session.pieces || rows.length;

  const segments = [];
  const byRecipient = {};
  for (const r of rows.filter((x) => x.action === 'routed')) {
    const name = r.routed_to || 'Routed';
    if (!byRecipient[name]) {
      byRecipient[name] = { count: 0, tint: r.routed_tint === 'household_home' ? 'household' : 'person_primary' };
    }
    byRecipient[name].count += 1;
  }
  for (const [name, info] of Object.entries(byRecipient)) {
    segments.push({
      id: `rcp-${name}`,
      percent: pieces ? info.count / pieces : 0,
      label: `${info.count} to ${name}`,
      tint: info.tint,
    });
  }
  const junked = rows.filter((x) => x.action === 'junked').length;
  if (junked > 0) {
    segments.push({ id: 'junked', percent: pieces ? junked / pieces : 0, label: `${junked} junked`, tint: 'junked' });
  }
  const returned = rows.filter((x) => x.action === 'returned').length;
  if (returned > 0) {
    segments.push({ id: 'returned', percent: pieces ? returned / pieces : 0, label: `${returned} returned`, tint: 'returned' });
  }

  return {
    date_label: dayLabel(new Date(`${yDate}T00:00:00Z`)),
    pieces,
    closed_at_label: clockLabel(session.finished_at),
    segments,
  };
}

/**
 * Empty-state setup nudges. The copy + dynamic auto-route count come from
 * the server; the icon/tint are owned by the client's design (mapped from
 * the stable `id`), so this stays UI-agnostic.
 */
async function setupNudges(userId) {
  let aliasCount = 0;
  // null = the occupancy read failed (distinct from [] = no homes).
  const homeIds = await getAccessibleHomeIds(userId);
  if (homeIds && homeIds.length > 0) {
    const { count } = await supabaseAdmin
      .from('MailAlias')
      .select('*', { count: 'exact', head: true })
      .in('home_id', homeIds);
    aliasCount = count || 0;
  }
  return [
    {
      id: 'daily-reminder',
      title: 'Daily reminder · 5:00 PM',
      subtitle: 'Ping me to scan before the day closes.',
    },
    {
      id: 'auto-route',
      title: 'Auto-route rules',
      subtitle: aliasCount > 0 ? `${aliasCount} active` : 'Set up auto-routing',
    },
  ];
}

/**
 * Best-effort: if today has no triage items yet, pull the user's unresolved
 * digital routing queue into today's triage (reuse of the /pending source).
 * Idempotent — only runs when today is empty. Never throws.
 */
/**
 * When a triaged piece is linked to a digital `Mail`, reuse the resolve
 * primitive: route the Mail + clear its `MailRoutingQueue` row so it doesn't
 * re-backfill. Best-effort; never throws.
 */
async function resolveLinkedMail(item, action, drawer, userId, recipientUserId = userId) {
  if (!item.mail_id) return;
  try {
    const readable = await readableMail(item.mail_id, userId);
    if (!readable) return;
    const nowIso = new Date().toISOString();
    if (action === 'routed') {
      const privacyMap = { personal: 'private_to_person', home: 'shared_household', business: 'business_team' };
      const d = ['personal', 'home', 'business'].includes(drawer) ? drawer : 'personal';
      const update = {
        drawer: d,
        privacy: privacyMap[d] || 'private_to_person',
        routing_confidence: 1.0,
        routing_method: 'mailday_resolved',
      };
      if (d === 'personal') update.recipient_user_id = recipientUserId;
      await supabaseAdmin.from('Mail').update(update).eq('id', item.mail_id);
    } else if (action === 'junked') {
      await supabaseAdmin.from('Mail').update({ lifecycle: 'shredded' }).eq('id', item.mail_id);
      // Junking a household letter dismisses it for everyone: the same notice
      // (and Restore) as a Dismiss in the mailbox.
      if (readable.recipient_home_id && readable.lifecycle !== 'shredded') {
        await sendHomeMailRemovedNotice(readable, userId, 'dismissed');
      }
    }
    await supabaseAdmin
      .from('MailRoutingQueue')
      .update({
        resolved: true,
        resolved_drawer: action === 'routed' ? drawer : null,
        resolved_by: userId,
        resolved_at: nowIso,
      })
      .eq('mail_id', item.mail_id);
  } catch (err) {
    logger.warn('resolveLinkedMail failed (non-fatal)', { error: err.message });
  }
}

/**
 * Today's pieces without those whose letter was deleted: a deleted letter's
 * piece hides with it (and cannot hold up Finish) and returns if the letter
 * is restored.
 */
async function withoutDeletedLetters(items) {
  const mailIds = [...new Set(items.map((i) => i.mail_id).filter(Boolean))];
  if (!mailIds.length) return items;
  const { data: deleted, error } = await supabaseAdmin
    .from('Mail')
    .select('id')
    .in('id', mailIds)
    .not('deleted_at', 'is', null);
  if (error) throw error;
  const deletedIds = new Set((deleted || []).map((m) => m.id));
  return items.filter((i) => !deletedIds.has(i.mail_id));
}

async function loadOwnedItem(itemId, userId) {
  const { data: item } = await supabaseAdmin
    .from('MailDayItem')
    .select('*')
    .eq('id', itemId)
    .eq('user_id', userId)
    .maybeSingle();
  return item || null;
}

// ============ VALIDATION ============

const createItemSchema = Joi.object({
  kind: Joi.string().valid('envelope', 'magazine', 'postcard', 'bill', 'package', 'flyer').default('envelope'),
  label: Joi.string().max(200).allow('').default(''),
  sender: Joi.string().max(200).allow('', null),
  suggested_name: Joi.string().max(200).allow('', null),
  suggested_avatar: Joi.string().valid('personal_sky', 'household_green').default('personal_sky'),
  confidence_percent: Joi.number().integer().min(0).max(100).default(0),
  secondary_label: Joi.string().max(100).allow('', null),
  home_id: Joi.string().uuid().allow(null),
  mail_id: Joi.string().uuid().allow(null),
});

// ============ ROUTES ============

// GET /today — the full day frame.
router.get('/today', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const today = todayDate();

    await ensureTodayItems(userId, today);

    const { data: items } = await supabaseAdmin
      .from('MailDayItem')
      .select('*')
      .eq('user_id', userId)
      .eq('day_date', today);
    const all = await withoutDeletedLetters(items || []);

    const unreviewed = all
      .filter((i) => i.status === 'unreviewed')
      .sort((a, b) => String(b.scanned_at || '').localeCompare(String(a.scanned_at || '')))
      .map(serializeUnreviewed);

    const reviewed = all
      .filter((i) => i.status === 'reviewed')
      .sort((a, b) => String(b.reviewed_at || '').localeCompare(String(a.reviewed_at || '')))
      .map((row, idx) => serializeReviewed(row, idx === 0));

    const scanDates = all.map((i) => i.scanned_at).filter(Boolean).sort();
    const lastScan = scanDates.length ? scanDates[scanDates.length - 1] : null;

    return res.json({
      date_label: dayLabel(new Date()),
      streak_days: await currentStreak(userId, today),
      last_scan_label: relativeLabel(lastScan),
      unreviewed,
      reviewed,
      yesterday_recap: await yesterdayRecap(userId, today),
      setup_nudges: await setupNudges(userId),
    });
  } catch (err) {
    logger.error('Mail day today error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load mail day' });
  }
});

// POST /items — ingest a scanned piece into today's triage queue.
router.post('/items', verifyToken, validate(createItemSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const today = todayDate();
    const b = req.body;

    if (b.home_id) {
      const homeIds = await getAccessibleHomeIds(userId);
      if (!homeIds.includes(b.home_id)) {
        return res.status(403).json({ error: 'Not a member of that home' });
      }
    }
    if (b.mail_id && !(await readableMail(b.mail_id, userId))) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const nowIso = new Date().toISOString();
    const { data: item, error } = await supabaseAdmin
      .from('MailDayItem')
      .insert({
        user_id: userId,
        home_id: b.home_id || null,
        mail_id: b.mail_id || null,
        kind: b.kind,
        label: b.label || '',
        sender: b.sender || null,
        suggested_name: b.suggested_name || '',
        suggested_avatar: b.suggested_avatar,
        confidence_percent: b.confidence_percent,
        secondary_label: b.secondary_label || 'Other',
        status: 'unreviewed',
        action: null,
        day_date: today,
        scanned_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select()
      .single();

    if (error) {
      logger.error('Mail day ingest error', { error: error.message });
      return res.status(500).json({ error: 'Failed to add mail item' });
    }
    return res.status(201).json({ item: serializeUnreviewed(item) });
  } catch (err) {
    logger.error('Mail day ingest error', { error: err.message });
    return res.status(500).json({ error: 'Failed to add mail item' });
  }
});

/**
 * Who "Route to <name>" hands a piece's letter to. Every occupant sees the same
 * queued household letter, so the triager is not its addressee: the letter goes
 * to the member the router matched (an active occupant of the piece's Home), and
 * with no such member it stays with the household (shared drawer). A piece with
 * no letter (ingested or seeded) keeps the old behaviour.
 */
async function routeTarget(item, userId) {
  if (!item.mail_id) return null;
  const { data: queue, error } = await supabaseAdmin
    .from('MailRoutingQueue')
    .select('best_match_user_id')
    .eq('mail_id', item.mail_id)
    .limit(1);
  if (error) throw error;
  const match = (queue && queue[0] && queue[0].best_match_user_id) || null;
  if (match && match === userId) return { userId, drawer: 'personal' };
  if (match && item.home_id) {
    const { data: occ, error: occErr } = await supabaseAdmin
      .from('HomeOccupancy')
      .select('id')
      .eq('home_id', item.home_id)
      .eq('user_id', match)
      .eq('is_active', true)
      .limit(1);
    if (occErr) throw occErr;
    if (occ && occ.length) return { userId: match, drawer: 'personal' };
  }
  return { userId: null, drawer: 'home' };
}

function buildDecision(item, action, body, target = null) {
  const nowIso = new Date().toISOString();
  const decision = { status: 'reviewed', action, reviewed_at: nowIso, updated_at: nowIso };
  if (action === 'routed' && ((target && target.drawer === 'home') || body.drawer === 'home')) {
    // No member matched, or the household keeps it: the chip says where the letter went.
    decision.routed_tint = 'household_home';
    decision.routed_to = 'Household';
  } else if (action === 'routed') {
    decision.routed_tint = ['person_primary', 'household_home'].includes(body.tint)
      ? body.tint
      : tintForAvatar(item.suggested_avatar);
    const recipient =
      typeof body.recipient === 'string' && body.recipient.trim()
        ? body.recipient.trim()
        : firstName(item.suggested_name);
    decision.routed_to = recipient || null;
  } else {
    decision.routed_tint = null;
    decision.routed_to = null;
  }
  return decision;
}

async function applyDecision(req, res, action) {
  try {
    const userId = req.user.id;
    const item = await loadOwnedItem(req.params.itemId, userId);
    if (!item) return res.status(404).json({ error: 'Mail item not found' });

    const body = req.body || {};
    const target = action === 'routed' ? await routeTarget(item, userId) : null;
    const decision = buildDecision(item, action, body, target);

    const { data: updated, error } = await supabaseAdmin
      .from('MailDayItem')
      .update(decision)
      .eq('id', item.id)
      .select()
      .single();

    if (error) {
      logger.error('Mail day decision error', { error: error.message, action });
      return res.status(500).json({ error: 'Failed to record decision' });
    }

    const asked = ['personal', 'home', 'business'].includes(body.drawer) ? body.drawer : null;
    // A letter is only personal to someone: with no matched member, "personal"
    // keeps it with the household instead of filing it as nobody's private mail.
    const drawer = asked === 'personal' && target && !target.userId
      ? 'home'
      : asked || (target ? target.drawer
        : decision.routed_tint === 'household_home' ? 'home' : 'personal');
    await resolveLinkedMail(item, action, drawer, userId, target ? target.userId : userId);
    await logMailEvent(`mailday_${action}`, item.mail_id || null, userId, { item_id: item.id });

    return res.json({ item: serializeReviewed(updated, true) });
  } catch (err) {
    logger.error('Mail day decision error', { error: err.message, action });
    return res.status(500).json({ error: 'Failed to record decision' });
  }
}

router.post('/items/:itemId/route', verifyToken, (req, res) => applyDecision(req, res, 'routed'));
router.post('/items/:itemId/junk', verifyToken, (req, res) => applyDecision(req, res, 'junked'));
router.post('/items/:itemId/return', verifyToken, (req, res) => applyDecision(req, res, 'returned'));

/**
 * Undo puts a decided piece's letter back where the routing queue had it: a
 * household letter nobody has claimed yet. Each write is guarded on the state
 * this piece's own decision left (a Mail Day route, a shredded letter, a queue
 * row this user resolved), so an undo never overwrites someone's later change.
 * A failed write fails the undo, so the piece stays decided rather than looking
 * undone while its letter has not moved. `mail` is the letter as undoCheck read it.
 */
async function revertLinkedMail(item, userId, mail) {
  if (!item.mail_id || item.status !== 'reviewed') return;
  if (item.action === 'routed') {
    const { error } = await supabaseAdmin
      .from('Mail')
      .update({
        recipient_user_id: null,
        drawer: 'home',
        privacy: 'shared_household',
        routing_confidence: null,
        routing_method: 'mailday_undone',
      })
      .eq('id', item.mail_id)
      .eq('routing_method', 'mailday_resolved')
      .not('recipient_home_id', 'is', null);
    if (error) throw error;
  } else if (item.action === 'junked') {
    const { error } = await supabaseAdmin
      .from('Mail')
      .update({ lifecycle: mail && (mail.opened_at || mail.viewed_at) ? 'opened' : 'delivered' })
      .eq('id', item.mail_id)
      .eq('lifecycle', 'shredded');
    if (error) throw error;
  }
  const { error: queueErr } = await supabaseAdmin
    .from('MailRoutingQueue')
    .update({ resolved: false, resolved_drawer: null, resolved_by: null, resolved_at: null })
    .eq('mail_id', item.mail_id)
    .eq('resolved_by', userId);
  if (queueErr) throw queueErr;
}

const UNDO_CLOSED = { code: 'MAIL_DAY_UNDO_CLOSED', error: 'This piece can no longer be undone.' };

/**
 * May this person still move a decided piece's letter back? Only within the undo window, only while they may read
 * mail for the piece's Home (and the letter's), and not once the member it was routed to has opened it since the
 * decision. A piece without a letter changes only the person's own row and needs no check.
 * Returns { refusal } to send, or { mail } (the letter, read once here for the revert).
 */
async function undoCheck(item, userId) {
  if (!item.mail_id || item.status !== 'reviewed') return { mail: null };
  const decidedAt = Date.parse(item.reviewed_at || '');
  if (!Number.isFinite(decidedAt) || Date.now() - decidedAt > UNDO_WINDOW_MS) {
    return { refusal: { status: 409, body: UNDO_CLOSED } };
  }
  const [homeIds, { data: mail, error }] = await Promise.all([
    getAccessibleHomeIds(userId),
    supabaseAdmin.from('Mail')
      .select('recipient_home_id, recipient_user_id, opened_at, viewed_at, routing_method')
      .eq('id', item.mail_id)
      .maybeSingle(),
  ]);
  if (homeIds === null || error) throw new Error('Mail day undo access could not be checked');
  const notMember = { refusal: { status: 403, body: { error: 'Not a member of that home' } } };
  if (item.home_id && !homeIds.includes(item.home_id)) return notMember;
  if (!mail) return { mail: null };
  if (mail.recipient_home_id ? !homeIds.includes(mail.recipient_home_id) : mail.recipient_user_id !== userId) {
    return notMember;
  }
  // Older clients record an open as viewed_at only, so either time at or after the decision counts.
  const openedByRecipient = item.action === 'routed' && mail.routing_method === 'mailday_resolved'
    && mail.recipient_user_id && mail.recipient_user_id !== userId
    && [mail.opened_at, mail.viewed_at].some((at) => at && Date.parse(at) >= decidedAt);
  if (openedByRecipient) return { refusal: { status: 409, body: UNDO_CLOSED } };
  return { mail };
}

// POST /items/:itemId/undo — back to unreviewed, with the letter back in the queue.
router.post('/items/:itemId/undo', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const item = await loadOwnedItem(req.params.itemId, userId);
    if (!item) return res.status(404).json({ error: 'Mail item not found' });

    const { refusal, mail } = await undoCheck(item, userId);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    await revertLinkedMail(item, userId, mail);

    const { data: updated, error } = await supabaseAdmin
      .from('MailDayItem')
      .update({
        status: 'unreviewed',
        action: null,
        routed_to: null,
        routed_tint: null,
        reviewed_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', item.id)
      .select()
      .single();

    if (error) {
      logger.error('Mail day undo error', { error: error.message });
      return res.status(500).json({ error: 'Failed to undo' });
    }
    return res.json({ item: serializeUnreviewed(updated) });
  } catch (err) {
    logger.error('Mail day undo error', { error: err.message });
    return res.status(500).json({ error: 'Failed to undo' });
  }
});

// POST /finish — close the day, bump the streak, snapshot the recap.
router.post('/finish', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const today = todayDate();

    const { data: items } = await supabaseAdmin
      .from('MailDayItem')
      .select('*')
      .eq('user_id', userId)
      .eq('day_date', today);
    const all = await withoutDeletedLetters(items || []);
    const remaining = all.filter((i) => i.status === 'unreviewed').length;
    const reviewed = all.filter((i) => i.status === 'reviewed');

    if (all.length === 0 || remaining > 0) {
      return res.status(400).json({ error: 'Day not ready to finish', remaining });
    }

    const routedCount = reviewed.filter((i) => i.action === 'routed').length;
    const junkedCount = reviewed.filter((i) => i.action === 'junked').length;
    const returnedCount = reviewed.filter((i) => i.action === 'returned').length;

    const { data: ySession } = await supabaseAdmin
      .from('MailDaySession')
      .select('*')
      .eq('user_id', userId)
      .eq('day_date', addDays(today, -1))
      .maybeSingle();
    const streakDays = ySession && ySession.finished_at ? (ySession.streak_days || 0) + 1 : 1;

    const nowIso = new Date().toISOString();
    const { data: existing } = await supabaseAdmin
      .from('MailDaySession')
      .select('*')
      .eq('user_id', userId)
      .eq('day_date', today)
      .maybeSingle();

    const payload = {
      ...(existing || {}),
      user_id: userId,
      day_date: today,
      finished_at: nowIso,
      streak_days: streakDays,
      pieces: reviewed.length,
      routed_count: routedCount,
      junked_count: junkedCount,
      returned_count: returnedCount,
      updated_at: nowIso,
    };
    if (!existing) payload.created_at = nowIso;

    const { data: saved, error } = await supabaseAdmin
      .from('MailDaySession')
      .upsert(payload, { onConflict: 'user_id,day_date' })
      .select()
      .single();

    if (error) {
      logger.error('Mail day finish error', { error: error.message });
      return res.status(500).json({ error: 'Failed to finish day' });
    }

    await logMailEvent('mailday_finished', null, userId, {
      pieces: reviewed.length,
      routed: routedCount,
      junked: junkedCount,
      returned: returnedCount,
      streak: streakDays,
    });

    return res.json({
      streak_days: saved.streak_days,
      pieces: saved.pieces,
      routed_count: saved.routed_count,
      junked_count: saved.junked_count,
      returned_count: saved.returned_count,
      finished_at: saved.finished_at,
    });
  } catch (err) {
    logger.error('Mail day finish error', { error: err.message });
    return res.status(500).json({ error: 'Failed to finish day' });
  }
});

// POST /seed — dev-only fixtures so the screen renders live data locally.
router.post('/seed', verifyToken, async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(404).json({ error: 'Route not found' });
    }
    const userId = req.user.id;
    const today = todayDate();
    const homeIds = await getAccessibleHomeIds(userId);
    const homeId = homeIds[0] || null;
    const nowIso = new Date().toISOString();

    const samples = [
      { kind: 'bill', label: 'Con Edison bill', sender: 'Con Edison · NY', suggested_name: 'Maria Kovács', suggested_avatar: 'personal_sky', confidence_percent: 94, secondary_label: 'Other' },
      { kind: 'postcard', label: 'Postcard from Lisbon', sender: 'P. Almeida · Lisbon, PT', suggested_name: 'Marcus Khan', suggested_avatar: 'household_green', confidence_percent: 71, secondary_label: 'Route to…' },
    ];
    const inserts = samples.map((s) => ({
      user_id: userId,
      home_id: homeId,
      mail_id: null,
      kind: s.kind,
      label: s.label,
      sender: s.sender,
      suggested_name: s.suggested_name,
      suggested_avatar: s.suggested_avatar,
      confidence_percent: s.confidence_percent,
      secondary_label: s.secondary_label,
      status: 'unreviewed',
      action: null,
      day_date: today,
      scanned_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    }));
    await supabaseAdmin.from('MailDayItem').insert(inserts);
    return res.json({ seeded: inserts.length });
  } catch (err) {
    logger.error('Mail day seed error', { error: err.message });
    return res.status(500).json({ error: 'Failed to seed' });
  }
});

module.exports = router;
