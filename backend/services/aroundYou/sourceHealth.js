/**
 * Around you's source health (Around you Magazine build, December 2, 2026; spec section 3.4, Tier C).
 *
 * Every hour the feeds job (jobs/aroundYouFeeds.js) reads a slice of the active feeds itself, so each is read about
 * every six hours, through the same fetch guard and robots.txt rules as the source finder, and keeps on each
 * seeder_sources row: consecutive_failures, last_item_at and health_score (100 healthy, lower for failed reads and
 * staleness). Calendars are recorded as the job reads them; the civic adapters record their own reads.
 *
 *  - Paused (active false, review_state 'paused'): 5 failed reads in a row, no new item for 30 days, or a robots.txt
 *    that now asks automated readers to stay out (never worked around). A source the monitor paused is read again
 *    on its turn and turned back on when it reads with a fresh item; one a person paused or rejected stays as left.
 *  - Quarantined (active false, review_state 'quarantined'): QUARANTINE_AT readers' reports ("Not local", "Low
 *    quality") since its last review. A "Broken link" report reads the source again at once instead. Reporters are
 *    told apart in memory only, for a day; no person is stored or logged here.
 *  - Paused by its terms (active false, review_state 'paused', health.paused_by 'terms'): a source on a site whose own
 *    terms forbid what Pantopus does with it (stateOutlets.js TERMS_FORBID), by termsPass at the start of every hourly
 *    run. Never read or turned back on by a rule; a person turns it on only with the site's written permission.
 *  - Rights: a source on a government's own site (governments.isGovernmentAddress) is public record (civic_full); a
 *    state capitol outlet's feed (stateOutlets.js) is brief-only (commercial_brief). Its licence was read on
 *    December 3, 2026: States Newsroom's 39 outlets are CC BY-NC-ND 4.0 (not for commercial use, no adaptations); the
 *    partners that allow commercial republication allow it word for word only; none licenses a brief.
 *
 * Both wait for a person on /app/admin/sources, where approving turns them back on and clears the count.
 */

const { createHash } = require('crypto');
const { parseFeed } = require('htmlparser2');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { pacedFetch } = require('./guardedFetch');
const { isGovernmentAddress } = require('./governments');
const { STATE_OUTLETS, TERMS_FORBID, termsForbid } = require('./stateOutlets');

// The capitol outlets (States Newsroom and its partners): free to read, but no licence that covers a commercial app's
// brief (see above), so their stories are brief-only like any outlet's: headline and feed summary.
const CAPITOL_FEEDS = new Set(Object.values(STATE_OUTLETS).map((outlet) => outlet.feed.toLowerCase()));

// What a source's address says about its rights, when it says anything: public record, brief-only, or null.
function rightsOf(url) {
  if (isGovernmentAddress(url)) return 'civic_full';
  if (CAPITOL_FEEDS.has(String(url || '').toLowerCase())) return 'commercial_brief';
  return null;
}

// The tier a row moves to by rule, or null. A partner's own agreement (partner_full) is never changed by a rule.
function ruleTier(row) {
  if (!row?.url || !/^https?:\/\//i.test(row.url) || row.rights_tier === 'partner_full') return null;
  const tier = rightsOf(row.url);
  return tier && tier !== row.rights_tier ? tier : null;
}

const PAUSE_AFTER_FAILURES = 5;
const STALE_DAYS = 30;
const QUARANTINE_AT = 5;
const DAY_MS = 24 * 3_600_000;
const HOUR_MS = 3_600_000;
const PROBE_PER_RUN = 400;
const PROBE_PARALLEL_HOSTS = 6;
const SITE_SPACING_MS = 1000;
const PAGE = 1000;
const PROBED_TYPES = ['rss'];
const FEED_ACCEPT = 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5';
const COLUMNS = 'id, source_id, source_type, url, region, active, review_state, auto_approved, rights_tier, '
  + 'consecutive_failures, health_score, last_item_at, user_flag_count, check_note, created_at';

function parsedNote(text) {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function hostOf(address) {
  try {
    return new URL(address).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * 100 for a healthy source, less for failed reads in a row, for days without a new item past a week, and for readers'
 * reports since its last review (4 each, at most 40).
 */
function healthScore({ failures, lastItemAt, flags = 0, now = Date.now() }) {
  let score = 100 - 20 * Math.min(failures, 5) - 4 * Math.min(flags || 0, 10);
  const last = lastItemAt ? Date.parse(lastItemAt) : NaN;
  if (Number.isFinite(last)) score -= Math.max(0, Math.floor((now - last) / DAY_MS) - 7) * 2;
  return Math.max(0, Math.min(100, score));
}

/**
 * Records one read of a source and pauses or resumes it by the rules above. `read`: { ok, newestAt, items, error,
 * refused }. Resolves to 'paused', 'resumed', 'ok', 'failed' or 'kept'.
 */
async function recordRead(row, read, now = new Date()) {
  const note = parsedNote(row.check_note);
  const health = note.health || {};
  const failures = read.ok ? 0 : (row.consecutive_failures || 0) + 1;
  const newest = read.newestAt && Number.isFinite(Date.parse(read.newestAt)) ? new Date(read.newestAt).toISOString() : null;
  const lastItemAt = [row.last_item_at, newest].filter(Boolean).sort().pop() || null;
  const ageMs = Date.now() - Date.parse(row.created_at || now.toISOString());
  const stale = Boolean(lastItemAt) && now - Date.parse(lastItemAt) > STALE_DAYS * DAY_MS && ageMs > STALE_DAYS * DAY_MS;
  const nextHealth = {
    ...health,
    checked_at: now.toISOString(),
    ok: Boolean(read.ok),
    items: read.items ?? null,
    newest_at: newest,
    error: read.ok ? null : String(read.error || 'failed').slice(0, 200),
  };
  const update = {
    consecutive_failures: Math.min(failures, 32767),
    health_score: healthScore({ failures, lastItemAt, flags: row.user_flag_count, now: now.getTime() }),
    ...(lastItemAt ? { last_item_at: lastItemAt } : {}),
  };
  let outcome = read.ok ? 'ok' : 'failed';
  const pausedByMonitor = !row.active && row.review_state === 'paused' && health.paused_by === 'monitor';
  if (row.active && (read.refused || failures >= PAUSE_AFTER_FAILURES || stale)) {
    const reason = read.refused ? 'robots.txt or the site now refuses automated readers'
      : failures >= PAUSE_AFTER_FAILURES ? `${failures} failed reads in a row (${nextHealth.error})`
        : `no new item for ${STALE_DAYS} days`;
    Object.assign(update, { active: false, review_state: 'paused' });
    Object.assign(nextHealth, {
      paused_at: now.toISOString(), paused_by: 'monitor', paused_reason: reason, resume_state: row.review_state || null,
    });
    outcome = 'paused';
  } else if (pausedByMonitor && read.ok && !stale && !read.refused) {
    Object.assign(update, { active: true, review_state: health.resume_state || 'approved' });
    Object.assign(nextHealth, { paused_at: null, paused_by: null, paused_reason: null, resumed_at: now.toISOString() });
    outcome = 'resumed';
  } else if (!row.active) {
    outcome = 'kept';
  }
  // A government's own site is public record; a capitol outlet is brief-only.
  if (ruleTier(row)) update.rights_tier = ruleTier(row);
  update.check_note = JSON.stringify({ ...note, health: nextHealth });
  const { error } = await supabaseAdmin.from('seeder_sources').update(update).eq('id', row.id);
  if (error) throw error;
  if (outcome === 'paused' || outcome === 'resumed') {
    logger.info(`Around you source ${outcome}`, {
      region: row.region, source: row.source_id, reason: nextHealth.paused_reason || null,
    });
  }
  return outcome;
}

// ── Reading a feed ──────────────────────────────────────────────────────────

async function readFeedHealth(row, robotsFor) {
  let url;
  try {
    url = new URL(String(row.url || '').replace(/^http:\/\//i, 'https://'));
  } catch {
    return { ok: false, error: 'not an address' };
  }
  if (!(await robotsFor(url)).allowed) return { ok: false, refused: true, error: 'robots.txt asks automated readers to stay out' };
  let answer;
  try {
    answer = await pacedFetch(url.href, { accept: FEED_ACCEPT });
  } catch (error) {
    return { ok: false, error: `${error.code || 'error'}: ${error.message}` };
  }
  if ([401, 403, 451].includes(answer.status)) return { ok: false, error: `answered ${answer.status}` };
  if (answer.status !== 200) return { ok: false, error: `answered ${answer.status}` };
  let feed = null;
  try {
    feed = parseFeed(answer.body.toString('utf8'));
  } catch {
    feed = null;
  }
  if (!feed || !Array.isArray(feed.items)) return { ok: false, error: 'not a feed' };
  const dates = feed.items.map((item) => item.pubDate).filter((date) => date instanceof Date && Number.isFinite(date.getTime()))
    .filter((date) => date.getTime() < Date.now() + DAY_MS);
  const newest = dates.sort((a, b) => b - a)[0] || null;
  return { ok: feed.items.length > 0, items: feed.items.length, newestAt: newest ? newest.toISOString() : null,
    error: feed.items.length ? null : 'the feed has no items' };
}

function bucketOf(id, buckets) {
  return createHash('sha256').update(String(id)).digest().readUInt32BE(0) % buckets;
}

async function probeCandidates() {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin.from('seeder_sources').select(COLUMNS)
      .in('source_type', PROBED_TYPES).or('active.eq.true,review_state.eq.paused')
      .order('id', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows.filter((row) => row.active || parsedNote(row.check_note).health?.paused_by === 'monitor');
}

/**
 * Reads this hour's slice of the feeds and records each read. Every feed falls in one of `buckets` slices (at least 6,
 * so each is read about every six hours; more when there are over PROBE_PER_RUN × 6 feeds). Resolves to a summary.
 */
async function probeSources({ now = new Date(), only = null } = {}) {
  const { robotsReader } = require('./sourceFinder');
  const all = only || await probeCandidates();
  const buckets = only ? 1 : Math.max(6, Math.ceil(all.length / PROBE_PER_RUN));
  const slice = only ? all : all.filter((row) => bucketOf(row.id, buckets) === Math.floor(now.getTime() / HOUR_MS) % buckets);
  const byHost = new Map();
  for (const row of slice) {
    const host = hostOf(row.url);
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(row);
  }
  const robotsFor = robotsReader();
  const summary = { feeds: all.length, read: 0, ok: 0, failed: 0, paused: 0, resumed: 0 };
  const changed = new Set();
  const hosts = [...byHost.values()];
  const work = async (rows) => {
    for (const [i, row] of rows.entries()) {
      if (i) await new Promise((resolve) => { setTimeout(resolve, SITE_SPACING_MS); });
      try {
        const outcome = await recordRead(row, await readFeedHealth(row, robotsFor), now);
        summary.read += 1;
        if (outcome === 'ok' || outcome === 'resumed') summary.ok += 1;
        if (outcome === 'failed' || outcome === 'paused') summary.failed += 1;
        if (outcome === 'paused') summary.paused += 1;
        if (outcome === 'resumed') summary.resumed += 1;
        if (outcome === 'paused' || outcome === 'resumed') changed.add(row.region);
      } catch (error) {
        logger.warn('Around you source health not recorded', { region: row.region, source: row.source_id, error: error.message });
      }
    }
  };
  for (let i = 0; i < hosts.length; i += PROBE_PARALLEL_HOSTS) {
    await Promise.all(hosts.slice(i, i + PROBE_PARALLEL_HOSTS).map(work));
  }
  if (changed.size) await require('./geoResolver').touchRegions([...changed]);
  return summary;
}

/**
 * Marks every source on a government's own site as public record (civic_full) and every capitol outlet's feed as
 * brief-only (one marked open licence before December 3, 2026 included). Resolves to how many changed.
 */
async function rightsPass() {
  let changed = 0;
  // The rows already looked at are not asked for again: each page starts after the last id read.
  let after = null;
  for (;;) {
    let query = supabaseAdmin.from('seeder_sources').select('id, url, rights_tier')
      .in('rights_tier', ['commercial_brief', 'open_license']).not('url', 'is', null)
      .order('id', { ascending: true }).limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw error;
    const byTier = new Map();
    for (const row of data || []) {
      const tier = ruleTier(row);
      if (!tier) continue;
      if (!byTier.has(tier)) byTier.set(tier, []);
      byTier.get(tier).push(row.id);
    }
    for (const [tier, ids] of byTier) {
      const { error: updateError } = await supabaseAdmin.from('seeder_sources').update({ rights_tier: tier }).in('id', ids);
      if (updateError) throw updateError;
      changed += ids.length;
    }
    if (!data || data.length < PAGE) break;
    after = data[data.length - 1].id;
  }
  return changed;
}

/**
 * Pauses every active source on a site whose own terms forbid what Pantopus does with it (stateOutlets.js
 * TERMS_FORBID), whatever made it (the finder, the civic discovery, a rule), before anything reads it: inactive,
 * review_state 'paused', health.paused_by 'terms' with the reason. A row a person turned on on /app/admin/sources (with
 * the site's written permission) stays as they left it. Resolves to how many were paused.
 */
async function termsPass() {
  const { data, error } = await supabaseAdmin.from('seeder_sources').select(COLUMNS).eq('active', true)
    .or(Object.keys(TERMS_FORBID).map((site) => `url.ilike.*${site}*`).join(','));
  if (error) throw error;
  const now = new Date().toISOString();
  const regions = new Set();
  let paused = 0;
  for (const row of data || []) {
    const reason = termsForbid(row.url);
    if (!reason) continue;
    const note = parsedNote(row.check_note);
    if (row.auto_approved === false && note.reviewed_at) continue;
    const { error: updateError } = await supabaseAdmin.from('seeder_sources').update({
      active: false,
      review_state: 'paused',
      auto_approved: false,
      check_note: JSON.stringify({
        ...note, v: 1, status: 'paused',
        health: { ...(note.health || {}), paused_at: now, paused_by: 'terms', paused_reason: reason },
      }),
    }).eq('id', row.id).eq('active', true);
    if (updateError) throw updateError;
    paused += 1;
    regions.add(row.region);
    logger.info('Around you source paused by its terms', { region: row.region, source: row.source_id });
  }
  if (regions.size) await require('./geoResolver').touchRegions([...regions]);
  return paused;
}

// ── Readers' reports ────────────────────────────────────────────────────────

const REPORTS = new Set(['not_local', 'low_quality', 'broken_link']);
const reported = new Map(); // hash(reporter, source) -> when; in memory only, for a day

/**
 * A reader's report on a source (POST /api/around-you/sources/:storySourceId/feedback). `sourceId` and `region` name
 * the seeder_sources row (with no region, every row with that source id); `reporterKey` only tells reporters apart in
 * memory for a day and is never stored or logged. Resolves to { counted, quarantined }.
 */
async function flagSource({ sourceId, region = null, reason, reporterKey = null }) {
  if (!REPORTS.has(reason) || !sourceId) return { counted: false, quarantined: false };
  const key = createHash('sha256').update(`${reporterKey || 'anon'}|${sourceId}|${region || ''}`).digest('hex');
  const seen = reported.get(key);
  if (reporterKey && seen && Date.now() - seen < DAY_MS) return { counted: false, quarantined: false };
  reported.set(key, Date.now());
  if (reported.size > 50_000) {
    for (const [k, at] of reported) if (Date.now() - at >= DAY_MS) reported.delete(k);
  }
  let query = supabaseAdmin.from('seeder_sources').select(COLUMNS).eq('source_id', sourceId);
  if (region) query = query.eq('region', region);
  const { data: rows, error } = await query;
  if (error) throw error;
  if (!rows?.length) return { counted: false, quarantined: false };
  if (reason === 'broken_link') {
    // Read it again now; five failed reads in a row pause it. Never one paused by its own terms (stateOutlets.js).
    void probeSources({ only: rows.filter((row) => PROBED_TYPES.includes(row.source_type)
      && parsedNote(row.check_note).health?.paused_by !== 'terms') })
      .catch((err) => logger.warn('Around you source re-read failed', { error: err.message }));
    return { counted: true, quarantined: false };
  }
  let quarantined = false;
  for (const row of rows) {
    const flags = (row.user_flag_count || 0) + 1;
    // Each report lowers the source's health too (the admin page shows it), whatever the reads say.
    const update = {
      user_flag_count: flags,
      health_score: healthScore({ failures: row.consecutive_failures || 0, lastItemAt: row.last_item_at, flags }),
    };
    if (row.active && flags >= QUARANTINE_AT) {
      const note = parsedNote(row.check_note);
      Object.assign(update, {
        active: false,
        review_state: 'quarantined',
        check_note: JSON.stringify({
          ...note,
          health: { ...(note.health || {}), quarantined_at: new Date().toISOString(), quarantine_reason: `${flags} readers' reports` },
        }),
      });
      quarantined = true;
    }
    const { error: updateError } = await supabaseAdmin.from('seeder_sources').update(update).eq('id', row.id);
    if (updateError) throw updateError;
    if (update.review_state === 'quarantined') {
      logger.info('Around you source quarantined', { region: row.region, source: row.source_id, reports: flags });
    }
  }
  if (quarantined) await require('./geoResolver').touchRegions(rows.map((row) => row.region));
  return { counted: true, quarantined };
}

module.exports = {
  recordRead, probeSources, rightsPass, termsPass, flagSource, healthScore, rightsOf, probeCandidates,
  PAUSE_AFTER_FAILURES, STALE_DAYS, QUARANTINE_AT,
};
