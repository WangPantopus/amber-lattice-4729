'use strict';

/**
 * The mail campaign dispatcher (Wave E, E-PR2): one compact CampaignDelivery row per home, written in chunks.
 *
 *   scheduleCampaignDispatch(campaignId)   the entry point for whoever funds a campaign. It moves 'funded' to
 *                                          'scheduled' and, when the delivery morning is within 12 hours, plans it
 *                                          at once; otherwise the sweep below does, at T-12h.
 *   planBatches()                          queue `campaign-plan-batches`, every 5 minutes: each 'scheduled' campaign
 *                                          whose morning is within 12 hours becomes 'dispatching' and gets its first
 *                                          chunk job. A 'dispatching' campaign whose chunk job was lost gets one
 *                                          again from its saved cursor.
 *   deliverChunk({ campaignId, afterHomeId, batchSize })
 *                                          queue `campaign-deliver-chunk`: the next 500 audience homes after the
 *                                          cursor, by id. One bounded read, one bulk insert, one checkpoint, then the
 *                                          next chunk's job. A short page ends the run: 'dispatching' becomes
 *                                          'active' with the exact delivered count.
 *
 * Every statement runs on pg-boss's own connection (jobs/pgBossManager: statement_timeout 5s, lock_timeout 1s), so
 * the dispatcher adds no connections and can't outlive those limits. Delivery is exactly once per home: the insert
 * is ON CONFLICT DO NOTHING on (campaign_id, home_id), so a chunk that runs twice after a crash writes nothing new.
 *
 * Who gets a piece is audience.js. A home in the audience gets none when its household or every proven resident
 * opted out, the weekly cap or the business's 14-day cooldown applies, or everyone there is away on a vacation hold
 * that morning. Those homes get no row at all.
 *
 * A row is written as 'delivered' with a deliver_at in the future: like Mail.delivered_at, it is in the box once that
 * time has come, so delivery never waits on another job.
 *
 * deliver_at is 7:00 a.m. in the home's own time zone on the campaign's delivery date. The zone comes from an
 * in-memory ZIP → zone map, filled from the offline polygon lookup the rest of the mailbox uses (utils/timezone,
 * geo-tz): no database call per home, and no hand-kept ZIP table to go stale.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { timezoneFromCoordinates, validTimezone } = require('../../utils/timezone');
const { getFlag } = require('../featureFlagService');
const { getBoss } = require('../../jobs/pgBossManager');
const { params, audienceWhere, suppressionCase, provenResident } = require('./audience');
const C = require('./constants');

const MORNING_HOUR = 7;
const FALLBACK_TIME_ZONE = 'America/Los_Angeles';
const DAY_MS = 24 * 60 * 60 * 1000;

// ---- ZIP → time zone, in memory ----

const zipZones = new Map();
const ZIP_ZONES_MAX = 50000;

function zoneForHome(home, fallback) {
  const zip = home.zip || '';
  if (zip && zipZones.has(zip)) return zipZones.get(zip);
  const zone = home.lat != null && home.lng != null
    ? timezoneFromCoordinates(Number(home.lat), Number(home.lng), fallback)
    : fallback;
  if (zip && home.lat != null) {
    if (zipZones.size >= ZIP_ZONES_MAX) zipZones.clear();
    zipZones.set(zip, zone);
  }
  return zone;
}

/** 7:00 a.m. in `zone` on the campaign's delivery date; the next 7:00 there when that has already passed. */
function deliverAt(startsAt, campaignZone, zone, now) {
  const date = DateTime.fromJSDate(startsAt, { zone: campaignZone }).toISODate();
  let at = DateTime.fromISO(date, { zone }).set({ hour: MORNING_HOUR, minute: 0, second: 0, millisecond: 0 });
  const local = DateTime.fromJSDate(now, { zone });
  if (at <= local) {
    at = local.set({ hour: MORNING_HOUR, minute: 0, second: 0, millisecond: 0 });
    if (at <= local) at = at.plus({ days: 1 }).set({ hour: MORNING_HOUR, minute: 0, second: 0, millisecond: 0 });
  }
  return at.toJSDate();
}

// ---- the queue's database and sender ----

function queueDeps() {
  const boss = getBoss();
  if (!boss) return null;
  const db = boss.getDb();
  return {
    sql: async (text, values) => (await (db.executeWork || db.executeSql).call(db, text, values)).rows,
    send: (name, data, options) => boss.send(name, data, options),
  };
}

async function timed(timings, name, run) {
  const started = performance.now();
  try {
    return await run();
  } finally {
    timings[name] = Math.round((performance.now() - started) * 10) / 10;
  }
}

/** Off entirely (no row, or a row nobody is on): nothing is planned or delivered. */
async function switchedOn() {
  const flag = await getFlag(C.FLAG);
  return Boolean(flag) && (flag.enabled_globally === true || flag.enabled_for_internal_team === true
    || (Array.isArray(flag.beta_user_ids) && flag.beta_user_ids.length > 0));
}

// ---- planning ----

const MIN_ADAPTIVE_CHUNK = 50;

function chunkJob(campaignId, afterHomeId, batchSize = C.CHUNK_SIZE) {
  const suffix = batchSize < C.CHUNK_SIZE ? `:b${batchSize}` : '';
  return [C.QUEUE_CHUNK, { campaignId, afterHomeId: afterHomeId || null, batchSize },
    { singletonKey: `deliver:${campaignId}:${afterHomeId || 'start'}${suffix}` }];
}

/** 'scheduled' → 'dispatching' and the first chunk's job. Answers whether a chunk job is now queued. */
async function planCampaign(campaignId, deps) {
  const rows = await deps.sql(`
    UPDATE "AdCampaign" SET status = 'dispatching', updated_at = now()
    WHERE id = $1 AND status = 'scheduled'
    RETURNING id, dispatch_cursor_home_id`, [campaignId]);
  if (rows.length === 0) return false;
  await deps.send(...chunkJob(campaignId, rows[0].dispatch_cursor_home_id));
  logger.info('mailCampaigns.dispatch.planned', { campaignId });
  return true;
}

/** The sweep (queue `campaign-plan-batches`). */
async function planBatches({ deps = queueDeps(), now = new Date() } = {}) {
  if (!deps) return { planned: 0, resumed: 0 };
  if (!await switchedOn()) return { planned: 0, resumed: 0, off: true };
  const horizon = new Date(now.getTime() + C.PLAN_AHEAD_HOURS * 60 * 60 * 1000).toISOString();
  const due = await deps.sql(`
    SELECT id, status, dispatch_cursor_home_id FROM "AdCampaign"
    WHERE (status = 'scheduled' AND starts_at <= $1)
       OR (status = 'dispatching' AND dispatch_completed_at IS NULL AND ends_at > now() AND updated_at < now() - interval '10 minutes')
    ORDER BY starts_at LIMIT 100`, [horizon]);
  let planned = 0;
  let resumed = 0;
  for (const row of due) {
    if (row.status === 'scheduled') {
      if (await planCampaign(row.id, deps)) planned += 1;
    } else {
      // Its chunk job was lost or timed out on a dense chunk: resume with a smaller batch size so it clears the 5s limit.
      await deps.send(...chunkJob(row.id, row.dispatch_cursor_home_id, Math.min(100, C.CHUNK_SIZE)));
      resumed += 1;
    }
  }
  if (planned || resumed) logger.info('mailCampaigns.dispatch.sweep', { planned, resumed });
  return { planned, resumed };
}

/**
 * THE ENTRY POINT for funding: call it once a campaign is funded and its budget shards exist.
 * Never throws. { ok: true, status, planned } or { ok: false, code }.
 */
async function scheduleCampaignDispatch(campaignId, { now = new Date() } = {}) {
  try {
    const { data: campaign, error } = await supabaseAdmin.from('AdCampaign')
      .select('id, status, starts_at').eq('id', campaignId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!campaign) return { ok: false, code: 'CAMPAIGN_NOT_FOUND' };
    let { status } = campaign;
    if (status === 'funded') {
      const { data: moved, error: moveError } = await supabaseAdmin.from('AdCampaign')
        .update({ status: 'scheduled', updated_at: now.toISOString() })
        .eq('id', campaignId).eq('status', 'funded').select('id').maybeSingle();
      if (moveError) throw new Error(moveError.message);
      if (moved) status = 'scheduled';
    }
    if (!['scheduled', 'dispatching', 'active'].includes(status)) return { ok: false, code: 'CAMPAIGN_NOT_FUNDED' };
    let planned = status !== 'scheduled';
    const soon = new Date(campaign.starts_at).getTime() - now.getTime() <= C.PLAN_AHEAD_HOURS * 60 * 60 * 1000;
    const deps = queueDeps();
    // Without a queue in this process (an API container with PGBOSS_ENABLED=false) the worker's sweep plans it.
    if (status === 'scheduled' && soon && deps) {
      // Loaded here: the job module loads this one. It starts this process's chunk worker, once.
      // eslint-disable-next-line global-require
      await require('../../jobs/campaignDispatch').ensureChunkWorker();
      planned = await planCampaign(campaignId, deps);
      if (planned) status = 'dispatching';
    }
    return { ok: true, status, planned };
  } catch (err) {
    logger.error('mailCampaigns.dispatch.schedule_failed', { campaignId, error: err.message });
    return { ok: false, code: 'DISPATCH_UNAVAILABLE' };
  }
}

// ---- delivering ----

async function loadForDispatch(campaignId, deps) {
  const rows = await deps.sql(`
    SELECT c.id, c.business_user_id, c.status, c.audience_mode, c.audience_segment, c.target_zipcodes,
      c.target_radius_meters, c.starts_at, c.ends_at, c.dispatch_completed_at, c.dispatch_cursor_home_id,
      c.creative_payload->>'time_zone' AS time_zone,
      ST_Y(c.target_location::geometry) AS lat, ST_X(c.target_location::geometry) AS lng,
      COALESCE(bp.categories, '{}'::text[]) AS categories
    FROM "AdCampaign" c
    LEFT JOIN "BusinessProfile" bp ON bp.business_user_id = c.business_user_id
    WHERE c.id = $1`, [campaignId]);
  return rows[0] || null;
}

async function finalizeExhausted(campaignId, deps) {
  const rows = await deps.sql(`
    UPDATE "AdCampaign" SET dispatch_completed_at = COALESCE(dispatch_completed_at, now()),
      delivered_count = (SELECT count(*) FROM "CampaignDelivery" d WHERE d.campaign_id = $1 AND d.status <> 'suppressed'),
      metrics_dirty = true, updated_at = now()
    WHERE id = $1 AND status = 'budget_exhausted' AND dispatch_completed_at IS NULL
    RETURNING delivered_count`, [campaignId]);
  return rows[0]?.delivered_count ?? null;
}

async function finish(campaign, lastHomeId, deps) {
  const rows = await deps.sql(`
    UPDATE "AdCampaign" SET status = 'active', dispatch_completed_at = now(),
      dispatch_cursor_home_id = COALESCE($2::uuid, dispatch_cursor_home_id),
      delivered_count = (SELECT count(*) FROM "CampaignDelivery" d WHERE d.campaign_id = $1 AND d.status <> 'suppressed'),
      metrics_dirty = true, updated_at = now()
    WHERE id = $1 AND status = 'dispatching'
    RETURNING delivered_count`, [campaign.id, lastHomeId || null]);
  let delivered = rows[0]?.delivered_count ?? null;
  if (rows.length === 0) {
    // If early reads flipped dispatching -> budget_exhausted while this final chunk was mid-flight, still finalize stats.
    delivered = await finalizeExhausted(campaign.id, deps);
  }
  logger.info('mailCampaigns.dispatch.completed', { campaignId: campaign.id, delivered });
  return delivered;
}

/** A free note's one chunk: the business's own customers and followers, each addressed as a person. */
async function deliverNotes(campaign, deps, now, timings) {
  // eslint-disable-next-line global-require
  const { ownCustomerIds } = require('./reach');
  const ids = await timed(timings, 'recipients_ms', () => ownCustomerIds(campaign.business_user_id));
  const zone = validTimezone(campaign.time_zone) || FALLBACK_TIME_ZONE;
  const at = deliverAt(new Date(campaign.starts_at), zone, zone, now);
  let inserted = 0;
  if (ids.length > 0 && new Date(campaign.ends_at) > at) {
    const rows = await timed(timings, 'insert_ms', () => deps.sql(`
      INSERT INTO "CampaignDelivery" (campaign_id, business_user_id, target_user_id, status, deliver_at, expires_at)
      SELECT $1, $2, u.id, 'delivered', $4, $5
      FROM unnest($3::uuid[]) AS u(id)
      ON CONFLICT (campaign_id, target_user_id) WHERE target_user_id IS NOT NULL DO NOTHING
      RETURNING target_user_id`, [campaign.id, campaign.business_user_id, ids, at.toISOString(), campaign.ends_at]));
    inserted = rows.length;
  }
  const delivered = await timed(timings, 'finish_ms', () => finish(campaign, null, deps));
  return { done: true, page: ids.length, inserted, suppressed: {}, delivered, timings };
}

/** One chunk (queue `campaign-deliver-chunk`). */
async function deliverChunk(job, { deps = queueDeps(), now = new Date() } = {}) {
  if (!deps) throw new Error('The queue database is not available');
  const { campaignId } = job || {};
  const timings = {};
  const campaign = await timed(timings, 'campaign_ms', () => loadForDispatch(campaignId, deps));
  // If early reads exhausted the budget mid-dispatch, stop delivering more pieces while still finalizing stats.
  if (campaign?.status === 'budget_exhausted' && !campaign.dispatch_completed_at) {
    const delivered = await timed(timings, 'finish_ms', () => finalizeExhausted(campaign.id, deps));
    return { skipped: true, status: campaign.status, delivered, timings };
  }
  // A campaign that was stopped or already finished leaves the rest of its run undone.
  if (!campaign || campaign.status !== 'dispatching') return { skipped: true, status: campaign?.status || null };
  if (campaign.audience_mode === 'own_customers') return deliverNotes(campaign, deps, now, timings);
  // Skip stale/forked chunk retries if the dispatch cursor has already advanced past this job's starting cursor.
  const currentCursor = campaign.dispatch_cursor_home_id || null;
  const jobCursor = job.afterHomeId || null;
  if (currentCursor && (!jobCursor || String(currentCursor) > String(jobCursor))) {
    return { skipped: true, reason: 'cursor_advanced', currentCursor };
  }

  const limit = Math.min(Math.max(parseInt(job.batchSize, 10) || C.CHUNK_SIZE, 1), C.CHUNK_SIZE);
  const startsAt = new Date(campaign.starts_at);
  const p = params();
  const target = {
    audience_mode: campaign.audience_mode, lat: campaign.lat, lng: campaign.lng,
    radius_meters: campaign.target_radius_meters, zipcodes: campaign.target_zipcodes || [],
    audience_segment: campaign.audience_segment, business_user_id: campaign.business_user_id,
  };
  // The audience may have shrunk under the 25-home floor since it was paid for: then nothing is delivered, and the
  // campaign ends with its budget refunded in full as a system abort (never charged the untouched-campaign fee).
  // eslint-disable-next-line global-require
  if (!job.afterHomeId && await timed(timings, 'floor_ms', () => require('./reach').belowFloor(target, deps.sql))) {
    logger.warn('mailCampaigns.dispatch.below_floor', { campaignId });
    // eslint-disable-next-line global-require
    await require('../campaignMoney/settlement').end(campaign, { reason: 'below_floor' });
    return { done: true, page: 0, inserted: 0, suppressed: {}, below_floor: true, timings };
  }
  const where = audienceWhere(target, p);
  const reason = suppressionCase({
    business_user_id: campaign.business_user_id, categories: campaign.categories, campaign_id: campaign.id, audience_segment: campaign.audience_segment,
    cap_window_start: new Date(startsAt.getTime() - C.WEEKLY_CAP_DAYS * DAY_MS).toISOString(),
    cooldown_window_start: new Date(startsAt.getTime() - C.BUSINESS_COOLDOWN_DAYS * DAY_MS).toISOString(),
  }, p);
  const after = p.add(job.afterHomeId || null);
  let page;
  try {
    // Materialize the bounded candidate page first so suppression subqueries run only on the exact `limit` rows.
    page = await timed(timings, 'page_ms', () => deps.sql(`
      WITH candidates AS MATERIALIZED (
        SELECT h.id, left(h.zipcode, 5) AS zip,
          ST_Y(h.location::geometry) AS lat, ST_X(h.location::geometry) AS lng
        FROM "Home" h
        WHERE ${where}
          AND (${after}::uuid IS NULL OR h.id > ${after}::uuid)
        ORDER BY h.id
        LIMIT ${p.add(limit)}
      )
      SELECT h.id, h.zip, h.lat, h.lng,
        ${reason} AS suppress_reason
      FROM candidates h
      LEFT JOIN "HomeMailPreferences" p ON p.home_id = h.id
      ORDER BY h.id`, p.values));
  } catch (err) {
    const isTimeout = err?.code === '57014' || /statement timeout/i.test(String(err?.message || ''));
    if (isTimeout && limit > MIN_ADAPTIVE_CHUNK) {
      const smaller = Math.max(MIN_ADAPTIVE_CHUNK, Math.floor(limit / 2));
      logger.warn('mailCampaigns.dispatch.chunk_shrunk', { campaignId, from: limit, to: smaller });
      // Keep updated_at fresh so planBatches doesn't treat an actively shrinking chunk as stalled and fork a parallel chain.
      await deps.sql('UPDATE "AdCampaign" SET updated_at = now() WHERE id = $1 AND status = \'dispatching\'', [campaign.id]);
      await deps.send(...chunkJob(campaign.id, job.afterHomeId || null, smaller));
      return { done: false, shrunk_to: smaller, timings };
    }
    throw err;
  }

  const suppressed = {};
  const homeIds = [];
  const times = [];
  const zones = [];
  const campaignZone = validTimezone(campaign.time_zone) || FALLBACK_TIME_ZONE;
  const endsAt = new Date(campaign.ends_at);
  for (const home of page) {
    if (home.suppress_reason) {
      suppressed[home.suppress_reason] = (suppressed[home.suppress_reason] || 0) + 1;
      continue;
    }
    const zone = zoneForHome(home, campaignZone);
    const at = deliverAt(startsAt, campaignZone, zone, now);
    if (endsAt <= at) {
      suppressed.expired = (suppressed.expired || 0) + 1;
      continue;
    }
    homeIds.push(home.id);
    times.push(at.toISOString());
    zones.push(zone);
  }

  let inserted = 0;
  if (homeIds.length > 0) {
    // A home whose every proven resident is away on a vacation hold that morning gets nothing.
    const rows = await timed(timings, 'insert_ms', () => deps.sql(`
      INSERT INTO "CampaignDelivery" (campaign_id, business_user_id, home_id, status, deliver_at, expires_at)
      SELECT $1, $2, c.home_id, 'delivered', c.deliver_at, $6
      FROM unnest($3::uuid[], $4::timestamptz[], $5::text[]) AS c(home_id, deliver_at, zone)
      WHERE EXISTS (
        SELECT 1 FROM "HomeOccupancy" ho
        WHERE ho.home_id = c.home_id AND ${provenResident('ho')}
          AND NOT EXISTS (
            SELECT 1 FROM "VacationHold" v
            WHERE v.user_id = ho.user_id AND v.status IN ('scheduled', 'active')
              AND v.start_date <= (c.deliver_at AT TIME ZONE c.zone)::date
              AND v.end_date > (c.deliver_at AT TIME ZONE c.zone)::date))
      ON CONFLICT (campaign_id, home_id) WHERE home_id IS NOT NULL DO NOTHING
      RETURNING home_id`, [campaign.id, campaign.business_user_id, homeIds, times, zones, campaign.ends_at]));
    inserted = rows.length;
  }

  const lastHomeId = page.length > 0 ? page[page.length - 1].id : null;
  if (page.length === limit) {
    // Advance dispatch_cursor_home_id monotonically so a slower duplicate/forked chunk can never rewind it or spawn a parallel chain.
    const moved = await timed(timings, 'checkpoint_ms', () => deps.sql(`
      UPDATE "AdCampaign" SET dispatch_cursor_home_id = $2, updated_at = now()
      WHERE id = $1 AND status = 'dispatching'
        AND (dispatch_cursor_home_id IS NULL OR dispatch_cursor_home_id < $2::uuid)
      RETURNING id`, [campaign.id, lastHomeId]));
    if (moved.length > 0) {
      await timed(timings, 'enqueue_ms', () => deps.send(...chunkJob(campaign.id, lastHomeId)));
    }
    logger.info('mailCampaigns.dispatch.chunk', { campaignId, page: page.length, inserted, suppressed, timings, advanced: moved.length > 0 });
    return { done: false, page: page.length, inserted, suppressed, lastHomeId, timings };
  }
  const delivered = await timed(timings, 'finish_ms', () => finish(campaign, lastHomeId, deps));
  logger.info('mailCampaigns.dispatch.chunk', { campaignId, page: page.length, inserted, suppressed, timings, done: true });
  return { done: true, page: page.length, inserted, suppressed, lastHomeId, delivered, timings };
}

module.exports = { scheduleCampaignDispatch, planBatches, planCampaign, deliverChunk, deliverAt, queueDeps, switchedOn };
