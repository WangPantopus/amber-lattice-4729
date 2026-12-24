/**
 * Around you: the second half of Today (founder decision 2026-11-14).
 *
 * Local headlines for the place Today shows, read straight from the list the content fetcher already fills every two
 * hours (`seeder_content_queue`): each item is the outlet's own headline, the outlet's name and a link to the story at
 * the outlet. Nothing is rewritten and no Claude call is made. While this is on, the curator
 * account's posts stay out of the Pulse list and map (services/feedService.js).
 *
 * Each item is also a real post (founder, the same evening: people react with emojis and reply in threads, as on
 * Pulse): the region's curator account posts the outlet's headline, with the outlet's name and the link in
 * post_metadata (source_name, source_url), and the apps draw it with the Pulse card. A post carries the story's own
 * pictures as the curator's Pulse posts did (founder, 2026-11-15): the links the fetcher kept from the outlet's feed,
 * shown from the outlet's own address, never copied; a post made before that gets them on the next read. These posts carry no Pulse
 * distribution target, so the Pulse list and map never read them, whatever the switch says; they show only here, on
 * their own post page and in a person's saved posts. A post's id is derived from its queue row's id, so two reads at
 * once make one post, and a post moderation removed stays removed.
 *
 * The everywhere layer (AROUNDFEEDS, 2026-11-24): the worker's feeds job (jobs/aroundYouFeeds.js) adds wildfires,
 * federal disaster notices, road projects and calendar events to the same list; the page rules (sections, the outlet's
 * own summary, subscription outlets, the newest day first with the region's own town first within it, Across <State>,
 * On watch) are in
 * services/aroundYou/sections.js. A status row (a fire, a project, a notice) keeps one post whose text follows the
 * row's title; every other post stays as it was made (changeFor says what little follows its item). A read that returns sections is counted (around_you_opened, at
 * most once an hour per person, counts only).
 *
 * Topics and scrolling back (founder, 2026-11-24): every item the rules let through becomes a post, not only the few
 * the first page has room for, and each post carries its region and its topics (post_metadata.around_you). The posts
 * are the history: the lists behind the first page (a topic's, "Talked about", Earlier) page back through them for as
 * long as there are any (services/aroundYou/lists.js), and the worker's hourly job keeps the history whole for regions
 * nobody opened (`archivePass`). The first page's answer keeps its shape for the apps already out, and adds `lists`
 * (the chips to offer) and, on each post with replies, `conversation` (who replied and the latest reply).
 *
 * Switch: AROUND_YOU ('1' on, '0' off). Unset, it is on for hosted staging (APP_ENV=staging) and off everywhere else.
 * Nothing is read or posted while it is off.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { aroundYouEnabled } = require('../utils/featureFlags');
const { haversineM, hasUsableCoordinates } = require('./seederProvisioningService');
const {
  FEED_POST_SELECT, normalizeFeedPostRow, enrichFeedPosts, getMuteAndHideFilters,
} = require('./feedService');
const {
  CATEGORIES, LONGEST_HOURS, buildSections, onWatch, publicItem,
} = require('./aroundYou/sections');
const { readChecked } = require('./aroundYou/checked');
const { TOPICS, ALL, TALKED, LISTS, STORY_LISTS } = require('./aroundYou/topics');
const {
  PAGE_SIZE, chunks, decodeCursor, archiveIds, talkedIds, listFacts, conversations,
} = require('./aroundYou/lists');
const { recordFunnelEvent } = require('./funnelEvents');
const { clusterSections, roadOf, eventEnd, eventPlace, eventTitle } = require('./aroundYou/clusterer');
const {
  editionFor, magazineFor, editionPostIds, frontIds, mutedFrom, listStories, readStory, topLocal, eagerCandidates,
  quakeMagnitude, quakeId, epicenterIn, QUAKE_PLACED_FROM,
} = require('./aroundYou/magazine');
const { pacedFetch } = require('./aroundYou/guardedFetch');
const { ensureBrief, onBriefSaved, writerReady, budget } = require('./aroundYou/briefGenerator');
const { storyCard, roadDates, laneImpact, LANE_WORDS, rowPictures } = require('./aroundYou/storyDto');
const geoResolver = require('./aroundYou/geoResolver');
const { lightenPictures } = require('./aroundYou/pictureSizes');

const { resolveAround, markRegionsOpened } = geoResolver;

const HOUR_MS = 3_600_000;
const CACHE_TTL_MS = 300_000;
// A page whose posts could not be made is tried again sooner; until then the apps draw its plain rows.
const RETRY_TTL_MS = 30_000;
const DEFAULT_RADIUS_M = 25_000;
// The nearest regions that cover the point; a place between two metros reads both.
const MAX_REGIONS = 2;
const MAX_ROWS = 400;
// The hourly history pass reads this many of the fetcher's rows at most, newest first.
const MAX_ARCHIVE_ROWS = 5000;
// The seeder keeps a quake for two days; the hourly job places the ones that could take the alert strip.
const QUAKE_KEPT_HOURS = 48;
const QUEUE_COLUMNS = 'id, source, source_url, raw_title, raw_body, region, category, fetched_at, created_at, scheduled_for, media_urls, media_types, outlet_tags, published_at, story_id, failure_reason, source_priority';
const SOURCE_COLUMNS = 'source_id, source_type, display_name, region, active, keep_hours, access, topic';
// AYM-SOURCES' seeder_sources.rights_tier (what Pantopus may show of a source), read once it exists.
const RIGHTS_PROBE_MS = 600_000;
let rightsProbe = { columns: null, expires: 0 };

async function sourceColumns() {
  if (rightsProbe.columns && Date.now() < rightsProbe.expires) return rightsProbe.columns;
  const { error } = await supabaseAdmin.from('seeder_sources').select('rights_tier, url, review_state').limit(1);
  const columns = error ? `${SOURCE_COLUMNS}, url` : `${SOURCE_COLUMNS}, url, rights_tier, review_state`;
  rightsProbe = { columns, expires: Date.now() + RIGHTS_PROBE_MS };
  return columns;
}
// What the fetcher's filter let through. An item the poster set aside for another reason than age stays out.
// Local crime and local/state politics the fetcher keeps for Around you only (the calm editorial policy) are skipped
// for the Pulse poster with failure_reason 'around_you_only:<topic>'.
const SHOWN_STATUSES = 'status.in.(queued,humanized,posted,failed),and(status.eq.skipped,failure_reason.eq.stale),'
  + 'and(status.eq.skipped,failure_reason.like.around_you_only*)';
// Rows whose post text follows the row: a fire's acres, a project's dates, a notice's help, a river's reading, the
// forecast office's newest discussion.
const STATUS_KINDS = new Set(['wildfire', 'fema', 'roadwork', 'rivers', 'forecast']);
// Around you is counted at most once an hour per person (per server process).
const OPEN_COUNT_MS = HOUR_MS;

const EMPTY = Object.freeze({ available: false, area: null, sections: [] });

let regionsCache = { rows: null, expires: 0 };
// The page for a set of regions is the same for everyone: region ids -> { page, expires }. What a viewer sees of its
// posts (their own reaction, a post they hid) is added for each read (withPosts).
const pageCache = new Map();
const pageBuilds = new Map(); // region ids -> the read in flight, so one process builds a page once
const lastCounted = new Map(); // user id -> when their open was last counted

// A region made, keyed, moved or switched on or off anywhere (AYM-SOURCES' writers bump seeder_config; each process
// notices within 30 seconds): the pages and the regions this process keeps are read again, not five minutes later.
if (typeof geoResolver.onRegionsChanged === 'function') {
  geoResolver.onRegionsChanged(() => {
    regionsCache = { rows: null, expires: 0 };
    pageCache.clear();
  });
}

async function activeRegions() {
  const now = Date.now();
  if (regionsCache.rows && now < regionsCache.expires) return regionsCache.rows;
  // A page at a time: with a region for every state and metro there are more than PostgREST's 1,000 rows a read.
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('seeder_config')
      .select('region, lat, lng, radius_meters, display_name, curator_user_id, timezone, state, county_name, county_fips, '
        + 'metro_code, provisioned_by, geo_tier, geo_key, last_opened_at')
      .eq('active', true)
      .order('region', { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  regionsCache = { rows, expires: now + CACHE_TTL_MS };
  return regionsCache.rows;
}

// The regions whose circle holds the point, nearest first.
function coveringRegions(regions, latitude, longitude) {
  return regions
    .map((region) => ({ region, meters: haversineM(latitude, longitude, Number(region.lat), Number(region.lng)) }))
    .filter(({ region, meters }) => Number.isFinite(meters) && meters <= (region.radius_meters || DEFAULT_RADIUS_M))
    .sort((a, b) => a.meters - b.meters)
    .slice(0, MAX_REGIONS)
    .map(({ region }) => region);
}

// The story's own pictures, as the fetcher kept them from the outlet's feed (media_urls, with media_types beside
// them): secure web links to images only, so every app can load them, and never one on a site whose terms forbid our
// use (storyDto's rowPictures; CONTRACT §7b).
function pictures(row) {
  return rowPictures(row);
}

// The post for a queue row: the same id for the same row on every server, so a post is made once (POST /api/posts'
// replies derive their ids the same way).
function postIdFor(itemId) {
  const hex = createHash('sha256').update(`pantopus:around-you-post:v1:${String(itemId).toLowerCase()}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// A post's text: the headline, and the outlet's own summary on the next line. Every app draws a post's text; the
// iPhone and Android cards draw a `title` on one line and the text in 2 lines beside a title or 3 without one, so the
// summary goes in the text after a single line break (a blank line would use up the third line), never in `title`.
function postText(item) {
  return item.summary ? `${item.title}\n${item.summary}` : item.title;
}

// What a post says about its item: the fetcher's row, the section that took it, its region and its topics, and
// whether it is a story (a story stays listed after it leaves the first page). The lists read posts by these.
function aroundFacts(item, sectionId, regionId) {
  return {
    item: item.id,
    section: sectionId,
    ...(regionId ? { region: regionId } : {}),
    topics: item._topics || [],
    ...(item._story ? { story: true } : {}),
  };
}

// An item as a post by its region's curator account: the outlet's headline as written, its name and link in the
// metadata, the story's pictures, no place. Visible to anyone signed in (visibility public), listed nowhere but here (no
// distribution target), and off the curator's profile. Its time is when the fetcher first saw the story.
function postRow(item, sectionId, curatorUserId, localProfileId, itemPictures = [], regionId = null) {
  return {
    id: item.post_id,
    user_id: curatorUserId,
    author_user_id: curatorUserId,
    identity_context_type: 'local',
    identity_context_id: localProfileId || null,
    title: null,
    content: postText(item),
    media_urls: itemPictures,
    media_types: itemPictures.map(() => 'image'),
    post_type: 'local_update',
    purpose: 'local_update',
    post_format: 'standard',
    post_as: 'personal',
    visibility: 'public',
    audience: 'nearby',
    distribution_targets: [],
    tags: [],
    show_on_profile: false,
    state: 'open',
    origin: 'curator',
    post_metadata: {
      ...(item.url ? { source_url: item.url } : {}),
      ...(item.source ? { source_name: item.source } : {}),
      around_you: aroundFacts(item, sectionId, regionId),
    },
    created_at: item.seen_at,
    updated_at: item.seen_at,
  };
}

// The posts already made for these rows: id → { id, content, post_metadata, media_urls }.
async function madePosts(ids) {
  const answers = await Promise.all(chunks(ids).map((batch) => supabaseAdmin.from('Post')
    .select('id, content, post_metadata, media_urls').in('id', batch)));
  const failed = answers.find((answer) => answer.error);
  if (failed) throw failed.error;
  return new Map(answers.flatMap((answer) => answer.data || []).map((post) => [post.id, post]));
}

function sameList(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);
}

// What a made post takes from its item where the item says something the post doesn't yet: a status row's text (a
// fire's acres, a project's dates); the outlet's summary for a story post made before posts carried one (its text is
// still the bare headline); the outlet's name and link when they changed (an outlet marked a subscription since, a
// fire's page moved); the region, topics and story mark for a post made before the lists; and its pictures for one
// made before posts carried them. Reactions and replies stay; nothing else about a post changes.
function changeFor(now, { post, status, headline }) {
  const change = {};
  if (status ? now.content !== post.content : (post.content !== headline && now.content === headline)) {
    change.content = post.content;
  }
  const metadata = { ...(now.post_metadata || {}) };
  let moved = false;
  for (const key of ['source_name', 'source_url']) {
    const value = post.post_metadata[key];
    if (value && metadata[key] && metadata[key] !== value) {
      metadata[key] = value;
      moved = true;
    }
  }
  const wanted = post.post_metadata.around_you;
  const kept = metadata.around_you || {};
  if (kept.region !== wanted.region || !sameList(kept.topics, wanted.topics) || Boolean(kept.story) !== Boolean(wanted.story)) {
    // The section a post was made under stays: it is where people first saw it.
    metadata.around_you = { ...wanted, item: kept.item || wanted.item, section: kept.section || wanted.section };
    moved = true;
  }
  if (moved) change.post_metadata = metadata;
  if (post.media_urls.length && !(now.media_urls || []).length) {
    change.media_urls = post.media_urls;
    change.media_types = post.media_types;
  }
  return Object.keys(change).length ? change : null;
}

// Makes the posts these sections' items don't have yet, and lets the ones they have follow their items (changeFor).
// Answers the posts that were made before (post id → { id, content, post_metadata, media_urls }).
// One that exists, or was removed by moderation, is otherwise left as it is.
async function makePosts(sections, regionOfItem, regions, picturesOfItem) {
  const curatorOf = new Map(regions.map((region) => [region.region, region.curator_user_id]));
  const curatorIds = [...new Set([...curatorOf.values()].filter(Boolean))];
  const { data: profiles } = curatorIds.length
    ? await supabaseAdmin.from('LocalProfile').select('id, user_id').in('user_id', curatorIds)
    : { data: [] };
  const profileOf = new Map((profiles || []).map((row) => [String(row.user_id), row.id]));
  const wanted = sections.flatMap((section) => section.items.flatMap((item) => {
    const regionId = regionOfItem.get(item.id);
    const curator = curatorOf.get(regionId);
    if (!curator) return [];
    const post = postRow(item, section.id, curator, profileOf.get(String(curator)), picturesOfItem.get(item.id), regionId);
    return [{ post, status: STATUS_KINDS.has(item._kind), headline: item.title }];
  }));
  if (!wanted.length) return new Map();
  const made = await madePosts(wanted.map(({ post }) => post.id));
  const missing = wanted.filter(({ post }) => !made.has(post.id)).map(({ post }) => post);
  for (const batch of chunks(missing, 200)) {
    const { error } = await supabaseAdmin.from('Post').upsert(batch, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
  }
  // A failure here leaves the change for the next read: a post without its newest words is still the post.
  const updates = wanted.flatMap((row) => {
    const now = made.get(row.post.id);
    const change = now && changeFor(now, row);
    return change ? [{ id: row.post.id, change }] : [];
  });
  for (const batch of chunks(updates, 20)) {
    const results = await Promise.all(batch.map(({ id, change }) => supabaseAdmin.from('Post')
      .update(change).eq('id', id).eq('origin', 'curator')));
    const failed = results.find((result) => result.error);
    if (failed) {
      logger.warn('Around you posts could not follow their items', { error: failed.error.message });
      return made;
    }
  }
  return made;
}

// The state outlet's stories the first page's rules leave out (not about homes): the magazine's Across <State> has
// them, so they get posts as well.
function stateExtras(storySections, pageSections) {
  const listed = new Set(pageSections.flatMap((section) => section.items.map((item) => item.id)));
  return storySections.filter((section) => section.id === 'across_state')
    .map((section) => ({ ...section, items: section.items.filter((item) => !listed.has(item.id)) }))
    .filter((section) => section.items.length);
}

// Each section's items with the id of the post each has or will have.
function withPostIds(sections) {
  return sections
    .map((section) => ({ ...section, items: section.items.map((item) => ({ ...item, post_id: postIdFor(item.id) })) }));
}

// The rows of sources these queue rows name that the regions read don't carry (a calendar AYM-SOURCES moved from a
// county to its town keeps its older rows in the county): their names and rules still apply to those rows.
async function movedSources(queueRows, sourceRows, columns) {
  const missing = [...new Set(queueRows.map((row) => row.source).filter((id) => id && !sourceRows.has(id)))];
  if (!missing.length) return sourceRows;
  const found = [];
  for (const batch of chunks(missing, 100)) {
    const { data, error } = await supabaseAdmin.from('seeder_sources').select(columns).in('source_id', batch);
    if (error) {
      logger.warn('Around you moved sources could not be read', { error: error.message });
      return sourceRows;
    }
    found.push(...(data || []));
  }
  const all = new Map(sourceRows);
  for (const row of found) {
    const before = all.get(row.source_id);
    // An active region's row speaks before a paused or quarantined one.
    if (!before || (before.active === false && row.active !== false)) all.set(row.source_id, row);
  }
  return all;
}

/**
 * A road project the feeds job lists as several days (Iowa writes US-34's work on Dec 4, Dec 7 and Dec 10 as three rows
 * with the same words) is one row with its whole window. The first of them in reading order stands for it (the one the
 * page shows, so its post and story stay), reading from the earliest start to the latest end of the days not over yet
 * (all of them when every one is over), with the most closed lanes any of those days reports, in the feeds job's words:
 * "Starts Dec 4; ends Dec 10, 2026. All lanes open." The rows themselves are never changed.
 */
function joinRoadDays(rows, regions, now = Date.now()) {
  const zoneOf = new Map((regions || []).map((region) => [region.region, region.timezone]));
  const projects = new Map();
  for (const row of rows) {
    if (!String(row.source || '').startsWith('roadwork:')) continue;
    const key = `${row.source}\n${String(row.raw_title || '').replace(/\s+/g, ' ').trim().toLowerCase()}`;
    if (!projects.has(key)) projects.set(key, []);
    projects.get(key).push(row);
  }
  const joined = new Map();
  for (const days of projects.values()) {
    if (days.length < 2 || days.every((row) => row.raw_body === days[0].raw_body)) continue;
    const read = days.map((row) => ({
      row,
      ...roadDates(row.raw_body, zoneOf.get(row.region) || 'America/Los_Angeles', now),
      lanes: laneImpact(row.raw_body),
    }));
    // A day is over once its end day (or its start day, when it gives no end) has passed in the region's time.
    const open = read.filter((day) => {
      const last = Date.parse(day.end || day.start);
      return !Number.isFinite(last) || last + 86_400_000 > now;
    });
    const window = open.length ? open : read;
    const first = (list, pick, better) => list.filter(pick).sort(better)[0] || null;
    const from = first(window, (day) => day.start, (a, b) => Date.parse(a.start) - Date.parse(b.start));
    const to = first(window, (day) => day.end, (a, b) => Date.parse(b.end) - Date.parse(a.end));
    const starts = from && /\bstart(?:s|ed)?\s+[A-Za-z]{3,9}\.?\s+\d{1,2}(?:,\s*\d{4})?/i.exec(from.row.raw_body)?.[0];
    const ends = to && /\bends?\s+[A-Za-z]{3,9}\.?\s+\d{1,2}(?:,\s*\d{4})?/i.exec(to.row.raw_body)?.[0];
    if (!starts && !ends) continue;
    const lanes = LANE_WORDS.find((words) => window.some((day) => day.lanes === words)) || null;
    const said = [starts, ends].filter(Boolean).join('; ');
    const body = `${said.charAt(0).toUpperCase()}${said.slice(1)}.${lanes ? ` ${lanes}.` : ''}`;
    if (body !== days[0].raw_body) joined.set(days[0].id, body);
  }
  return joined.size ? rows.map((row) => (joined.has(row.id) ? { ...row, raw_body: joined.get(row.id) } : row)) : rows;
}

// The check notes of the paused sources among these rows (the page reads no notes: one can run to kilobytes), so the
// sections can tell a source paused by its site's own terms, whose items leave every page and story, from one paused
// for going quiet. Without the notes, a paused source on a site TERMS_FORBID names is still left out.
async function withPauseNotes(sourceRows) {
  const paused = [...sourceRows.values()].filter((row) => row.active === false && row.review_state === 'paused');
  if (!paused.length) return sourceRows;
  const { data, error } = await supabaseAdmin.from('seeder_sources').select('source_id, region, check_note')
    .in('source_id', [...new Set(paused.map((row) => row.source_id))]);
  if (error) {
    logger.warn('Around you paused sources could not be read', { error: error.message });
    return sourceRows;
  }
  const notes = new Map((data || []).map((row) => [`${row.source_id}|${row.region}`, row.check_note]));
  const all = new Map(sourceRows);
  for (const row of paused) all.set(row.source_id, { ...row, check_note: notes.get(`${row.source_id}|${row.region}`) ?? null });
  return all;
}

// A source's row by its id: the nearer region's row speaks where two regions carry the same source.
function sourcesById(rows, regionIds) {
  const kept = new Map();
  for (const row of rows || []) {
    const before = kept.get(row.source_id);
    if (!before || regionIds.indexOf(row.region) < regionIds.indexOf(before.region)) kept.set(row.source_id, row);
  }
  return kept;
}

async function readPage(regions, geo = null) {
  const regionIds = regions.map((region) => region.region);
  const since = new Date(Date.now() - LONGEST_HOURS * HOUR_MS).toISOString();
  const columns = await sourceColumns();
  // Each region's newest rows: a state's or a metro's busy feeds never crowd a county's own out of the page.
  const [queues, sources, checked] = await Promise.all([
    Promise.all(regionIds.map((regionId) => supabaseAdmin
      .from('seeder_content_queue')
      .select(QUEUE_COLUMNS)
      .eq('region', regionId)
      .in('category', CATEGORIES)
      .eq('scope', 'local')
      .or(SHOWN_STATUSES)
      .gte('fetched_at', since)
      // One feeds-job run gives all its rows the same time: the newest first, then a fixed order, so a page reads its
      // rows the same way every time (not in whatever order the table last stored them).
      .order('fetched_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(MAX_ROWS))),
    supabaseAdmin.from('seeder_sources').select(columns).in('region', regionIds),
    readChecked(),
  ]);
  const failedQueue = queues.find((answer) => answer.error);
  if (failedQueue) throw failedQueue.error;
  const queue = { data: queues.flatMap((answer) => answer.data || []) };
  if (sources.error) logger.warn('Around you sources could not be read', { error: sources.error.message });
  // A source's name, keep window, access and topic are niceties: without the table's answer an item is named for
  // its site.
  const sourceRows = await withPauseNotes(await movedSources(queue.data || [], sourcesById(sources.data, regionIds), columns));
  // The nearest region's items first, newest first within a region: a place between two metros reads its own news
  // before the next one's.
  const order = new Map(regionIds.map((id, index) => [id, index]));
  const rows = joinRoadDays((queue.data || [])
    .map((row, index) => ({ row, index }))
    .sort((x, y) => (order.get(x.row.region) - order.get(y.row.region))
      || (Date.parse(y.row.fetched_at) - Date.parse(x.row.fetched_at)) || (x.index - y.index))
    .map(({ row }) => row), regions);
  const now = Date.now();
  const built = buildSections(rows, sourceRows, regions, now);
  // Everything the rules let through, not only what the first page has room for: each becomes a post, so a topic's
  // list and Earlier have it.
  const everything = buildSections(rows, sourceRows, regions, now, { everything: true });
  const watch = onWatch(built, regions, new Map((sources.data || []).map((row) => [`${row.region}|${row.source_id}`, row])),
    checked);
  if (watch) {
    built.push(watch);
    everything.push(watch);
  }
  const sections = withPostIds(built);
  if (!sections.length) return EMPTY;
  const all = withPostIds(everything);
  const regionOfItem = new Map(rows.map((row) => [row.id, row.region]));
  if (watch) regionOfItem.set(watch.items[0].id, regions[0].region);
  // The magazine's stories read every story the state outlet runs (Across <State> is not only about homes); their
  // items get posts too, so each can anchor a story.
  const echoes = withPostIds(buildSections(rows, sourceRows, regions, now, { everything: true, echoes: true, stateNews: true }));
  let postsReady = true;
  let made = new Map();
  try {
    made = await makePosts([...all, ...stateExtras(echoes, all)], regionOfItem, regions, new Map(rows.map((row) => [row.id, pictures(row)])));
  } catch (err) {
    postsReady = false;
    logger.warn('Around you posts could not be made', { error: err.message });
  }
  // The lists behind the first page are the nearest region's own: a place between two metros reads its own county's
  // history, not the next city's interleaved with it (the first page still fills up from the next region).
  const listRegionIds = regionIds.slice(0, 1);
  // What the chips can offer: the topics of what is listed now and of the last month's stories.
  const facts = postsReady
    ? await listFacts(listRegionIds, regionIds, now).catch((err) => {
      logger.warn('Around you lists could not be read', { error: err.message });
      return { topics: new Set(), talked: false };
    })
    : { topics: new Set(), talked: false };
  const topicsNow = new Set([...facts.topics, ...all.flatMap((section) => section.items
    .flatMap((item) => (item._region === 0 || section.id === 'events' ? item._topics || [] : [])))]);
  // The Magazine (AYM): the items in stories (once their posts are made), and the edition they make. A failure leaves
  // the page as it was; the apps from before the magazine never read it.
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  // Which towns, counties and metro areas are one family (a town's item may join its county's story): every active
  // region, as the hourly pass reads them.
  const tierRegions = postsReady ? await activeRegions().catch(() => regions) : regions;
  const storyOfItem = postsReady
    ? await clusterSections({ sections: echoes, rowsById, regionOfItem, regions, tierRegions, sourceRows, now }).catch((err) => {
      logger.warn('Around you stories could not be clustered', { error: err.message });
      return new Map(rows.filter((row) => row.story_id).map((row) => [row.id, row.story_id]));
    })
    : new Map(rows.filter((row) => row.story_id).map((row) => [row.id, row.story_id]));
  // The quakes' epicenters: the one the seeder wrote into the row from USGS's feed, else the one the hourly job stored
  // on the post (placeQuakes). The alert strip weighs a quake by them and never waits for one.
  const epicenters = new Map(sections.filter((section) => section.id === 'alerts').flatMap((section) => section.items)
    .flatMap((item) => {
      const stored = made.get(item.post_id)?.post_metadata?.epicenter;
      const epicenter = epicenterIn(rowsById.get(item.id)?.raw_body) || (stored && typeof stored === 'object' ? stored : null);
      return epicenter ? [[item.id, epicenter]] : [];
    }));
  const edition = await editionFor({
    regions, geo, sections: all, alertSections: sections, storyOfItem, sourceRows, talked: facts.talked, epicenters, now,
  }).catch((err) => {
    logger.warn('Around you edition could not be read', { error: err.message });
    return null;
  });
  return {
    available: true,
    area: regions[0].display_name || null,
    sections: sections.map((section) => ({ ...section, items: section.items.map(publicItem) })),
    postsReady,
    handMade: regions[0].provisioned_by === 'manual',
    regionIds,
    listRegionIds,
    // The posts on the first page (Earlier leaves them out) and the coming events, soonest first.
    shownIds: sections.flatMap((section) => section.items.map((item) => item.post_id)),
    eventIds: (all.find((section) => section.id === 'events')?.items || []).map((item) => item.post_id),
    briefItems: briefItemsOf(all, rowsById, regions, storyOfItem),
    edition,
    lists: [
      { id: ALL, title: 'All' },
      ...(facts.talked ? [{ id: TALKED, title: 'Talked about' }] : []),
      ...TOPICS.filter((topic) => topicsNow.has(topic.id)),
    ],
  };
}

// ── Today's brief (founder, December 4, 2026) ──────────────────────────────────────────────────────────────────
// What the long brief on Today's At home reads from a place's page (services/context/dayBrief.js): its calendar events
// with their place and the calendar's own description, road work, alerts, and the school districts' own stories (a
// source with the topic 'kids'). Each keeps its link. Read from the same cached page; never sent to the apps as is.
const BRIEF_STORY_SECTIONS = new Set(['headlines', 'around_town', 'more']);
// "Top local briefs around you": read one more than Today shows, so one the brief already lists can be left out.
const TODAY_LOCAL_BRIEFS = 3;
const MAX_BRIEF_ITEMS = 60;

// The calendar's description: the row body's second paragraph (feeds/ical.js), as plain text.
function eventDescription(row) {
  const parts = String(row?.raw_body || '').split(/\n\s*\n/);
  const text = parts.slice(1).join(' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text || null;
}

function briefItemsOf(sections, rowsById, regions, storyOfItem = new Map()) {
  const out = [];
  for (const section of sections) {
    for (const item of section.items) {
      const row = rowsById.get(item.id);
      if (!row || !item.url) continue;
      const region = regions[item._region] || regions[0];
      const base = {
        id: item.id,
        post_id: item.post_id || null,
        section: section.id,
        kind: item._kind || null,
        url: item.url,
        source: item._outlet || item.source || null,
        topics: item._topics || [],
        seen_at: item.seen_at || null,
        // When its source last had it (`seen_at`: when it was first seen).
        last_seen_at: row.fetched_at || null,
        time_zone: region?.timezone || null,
        // How near its source is: 'place', 'county', 'metro' or 'state'.
        tier: region?.tier || null,
        // The town, county, metro or state its source is for: not always the one the page is named after.
        area: region?.display_name || region?.county_name || null,
        // The story it belongs to: "Top local briefs around you" leaves out a story the brief already lists.
        story_id: storyOfItem.get(item.id) || null,
      };
      if (section.id === 'events') {
        out.push({
          ...base,
          name: eventTitle(item._title || item.title),
          // The row's title says the time ("… · Friday, Dec 4, 5:15 PM"); a day without one is an all-day event.
          all_day: !/\d(?::\d\d)?\s?[AP]M\b/i.test(String(item._title || item.title).split(' · ').slice(-1)[0] || ''),
          starts_at: Number.isFinite(item._starts) ? new Date(item._starts).toISOString() : null,
          ends_at: eventEnd(row, region?.timezone || 'America/Los_Angeles'),
          under_way: Boolean(item._underWay),
          place: eventPlace(row),
          description: eventDescription(row),
        });
      } else if (section.id === 'roads') {
        const road = roadOf(item, row, region);
        out.push({
          ...base,
          name: road.name,
          route: road.route || null,
          impact: road.impact || null,
          window: road.window || null,
          starts_at: road.action?.starts_at || null,
          ends_at: road.action?.ends_at || null,
        });
      } else if (section.id === 'alerts') {
        out.push({ ...base, name: item._title || item.title, summary: item.summary || null });
      } else if (BRIEF_STORY_SECTIONS.has(section.id) && item._sourceTopic === 'kids') {
        out.push({ ...base, name: item._title || item.title, published_at: row.published_at || item.seen_at || null });
      }
      if (out.length >= MAX_BRIEF_ITEMS) return out;
    }
  }
  return out;
}

// The page for these regions, from the cache or read once however many ask at the same time.
function regionPage(regions, geo = null) {
  // The edition names the point's own county and metro, so two counties read through the same regions keep two pages.
  const key = `${regions.map((region) => region.region).join('|')}#${geo?.county?.fips || ''}`;
  const kept = pageCache.get(key);
  if (kept && Date.now() < kept.expires) return Promise.resolve(kept.page);
  if (pageBuilds.has(key)) return pageBuilds.get(key);
  const build = readPage(regions, geo).then((page) => {
    if (pageCache.size > 500) pageCache.clear();
    const ttl = page.available && !page.postsReady ? RETRY_TTL_MS : CACHE_TTL_MS;
    pageCache.set(key, { page, expires: Date.now() + ttl });
    return page;
  }).finally(() => pageBuilds.delete(key));
  pageBuilds.set(key, build);
  return build;
}

// Without its posts the page is the first build's rows, which every app still draws; the magazine's cards then carry
// no post.
function rowsOnly(page, viewer = {}) {
  const answer = { available: true, area: page.area, sections: page.sections };
  if (page.edition) {
    answer.magazine = magazineFor(page.edition, {
      muted: viewer.muted || new Set(), postsOk: false, viewerPoint: viewer.point, town: viewer.town,
    });
  }
  return answer;
}

// The viewer's filters (mutes, hides, blocks), read once a request for the page's posts and their Around you mutes.
async function viewerFilters(viewerId) {
  return viewerId ? getMuteAndHideFilters(viewerId).catch(() => null) : null;
}

// These posts in the feed's shape, as `viewerId` sees them, by id: their own reaction and saves, the counts as they
// are now, the reply preview, and none they hid or whose author they blocked. A post removed by moderation is left out.
async function readPosts(ids, viewerId, knownFilters = undefined) {
  if (!ids.length) return new Map();
  const [answers, filters] = await Promise.all([
    Promise.all(chunks(ids).map((batch) => supabaseAdmin.from('Post').select(FEED_POST_SELECT).in('id', batch)
      .eq('moderation_state', 'live').is('archived_at', null).not('is_story', 'is', true))),
    knownFilters !== undefined ? knownFilters : (viewerId ? getMuteAndHideFilters(viewerId).catch(() => null) : null),
  ]);
  const failed = answers.find((answer) => answer.error);
  if (failed) throw failed.error;
  const shown = answers.flatMap((answer) => answer.data || []).map((row) => normalizeFeedPostRow(row))
    .filter((post) => !filters || (!filters.hiddenPostIds.has(post.id) && !filters.blockedUserIds.has(post.user_id)));
  // People this viewer blocked or muted, and the made-up names they did (services/penName): a reply under a made-up
  // name is keyed by that name, never by the account it is stored under.
  const hiddenPeople = new Set([...(filters?.blockedUserIds || []), ...(filters?.mutedUserIds || []),
    ...(filters?.hiddenPenNameIds || [])]);
  const [posts, talk] = await Promise.all([
    enrichFeedPosts(shown, viewerId),
    // A card without its preview is still the card.
    conversations(shown, hiddenPeople).catch((err) => {
      logger.warn('Around you reply previews could not be read', { error: err.message });
      return new Map();
    }),
  ]);
  return new Map(posts.map((post) => [post.id, talk.has(post.id) ? { ...post, conversation: talk.get(post.id) } : post]));
}

// The first page with each section's posts, the lists the chips offer, and the magazine (AYM): its cards' posts are
// read with the sections' in one read.
async function withPosts(page, viewerId, viewerPoint = null, town = null) {
  const filters = await viewerFilters(viewerId);
  const muted = mutedFrom(filters);
  if (!page.postsReady) return rowsOnly(page, { muted, point: viewerPoint, town });
  try {
    const magazineIds = editionPostIds(page.edition, muted, town);
    const byId = await readPosts([...new Set([...page.shownIds, ...magazineIds])], viewerId, filters);
    const answer = {
      available: true,
      area: page.area,
      sections: page.sections.map((section) => ({
        ...section,
        posts: section.items.map((item) => byId.get(item.post_id)).filter(Boolean),
      })),
      lists: page.lists,
    };
    if (page.edition) answer.magazine = magazineFor(page.edition, { muted, postsById: byId, viewerPoint, town });
    return answer;
  } catch (err) {
    logger.warn('Around you posts could not be read', { error: err.message });
    return rowsOnly(page, { muted, point: viewerPoint, town });
  }
}

// One page of a list behind the first page: { available, area, lists, list, posts, next }. `next` continues it
// (null at its end). Earlier ('all') is every story that is not on the first page, newest first; a topic's list is
// its stories, newest first (Events: what is coming, soonest first); 'talked' is what people replied or reacted to.
async function listPage(page, { list, before, viewerId, viewerPoint = null, town = null }) {
  const answer = { available: true, area: page.area, lists: page.lists || [], list, posts: [], next: null };
  if (page.edition) {
    answer.stories = [];
    if (!page.postsReady) return answer;
    return storyListPage(page, answer, { list, before, viewerId, viewerPoint, town });
  }
  if (!page.postsReady) return answer;
  let ids = [];
  if (list === 'events') {
    const from = Math.max(0, Number.parseInt(String(before || '0'), 10) || 0);
    ids = page.eventIds.slice(from, from + PAGE_SIZE);
    if (from + PAGE_SIZE < page.eventIds.length) answer.next = String(from + PAGE_SIZE);
  } else if (list === TALKED) {
    // What people are talking about is the whole page's: an alert from the next region counts.
    ids = await talkedIds({ regionIds: page.regionIds });
  } else {
    const found = await archiveIds({
      regionIds: page.listRegionIds,
      want: list === ALL ? { story: true } : { topics: [list] },
      before: decodeCursor(before),
      excludeIds: list === ALL ? page.shownIds : [],
    });
    ids = found.ids;
    answer.next = found.next;
  }
  const byId = await readPosts(ids, viewerId);
  answer.posts = ids.map((id) => byId.get(id)).filter(Boolean);
  return answer;
}

// A list as stories (AYM): `stories` are the list's stories and `posts` their posts, in the same order, so the apps
// from before the magazine keep reading `posts`. Muted topics are left out; Earlier leaves out the front page.
async function storyListPage(page, answer, { list, before, viewerId, viewerPoint, town }) {
  const filters = await viewerFilters(viewerId);
  const muted = mutedFrom(filters);
  const storyList = LISTS.includes(list) || STORY_LISTS.includes(list) ? list : ALL;
  const talkedPostIds = storyList === TALKED ? await talkedIds({ regionIds: page.regionIds }) : [];
  const excludeIds = storyList === ALL ? frontIds(page.edition, muted, null, town) : new Set();
  const found = await listStories(page.edition, { list: storyList, before, muted, excludeIds, talkedPostIds });
  const byId = await readPosts(found.stories.map((story) => story.post_id).filter(Boolean), viewerId, filters);
  const shown = found.stories.filter((story) => byId.has(story.post_id));
  answer.posts = shown.map((story) => byId.get(story.post_id));
  answer.stories = shown.map((story) => storyCard(story, found.sources.get(story.id) || [], {
    post: byId.get(story.post_id), viewerPoint, timeZone: page.edition.timeZone,
  }));
  answer.next = found.next;
  return answer;
}

// Counts an open of Around you that returned sections: at most once an hour per person in this process (a restart may
// count one open twice in that hour), counts only (no place, no item). Fire-and-forget: the read never waits on it.
function countOpen(userId, page) {
  if (!userId) return;
  const now = Date.now();
  if (now - (lastCounted.get(userId) || 0) < OPEN_COUNT_MS) return;
  if (lastCounted.size > 20_000) lastCounted.clear();
  lastCounted.set(userId, now);
  recordFunnelEvent('around_you_opened', {
    userId,
    meta: {
      sections: page.sections.length,
      rows: page.sections.reduce((count, section) => count + section.items.length, 0),
      hand_made: Boolean(page.handMade),
    },
  });
}

/**
 * The Around you page for a point, as `userId` sees it: { available, area, sections: [{ id, title, items: [{ id,
 * title, source, url, seen_at, summary?, post_id }], posts: [feed post] }], lists: [{ id, title }] }. `items` are the
 * first build's rows (apps from before the posts read only them); `posts` holds the same items as posts in the feed's
 * shape (GET /api/posts/feed), in the same order, and is left out when the posts could not be made or read, so the
 * apps draw the rows instead. A post people replied to carries `conversation` ({ people, latest }). `lists` are the
 * chips to offer over the page ('all' first; a topic only where the region has stories for it), each read by asking
 * again with `list` set: { available, area, lists, list, posts: [feed post], next }, where `next` goes back as
 * `before` for the page after (null at the list's end). `available` is false (and the apps show no switch) while the
 * feature is off, where no content region covers the point, and when the region has nothing to show. A failed read
 * answers the same way: Today's first half never waits on this.
 */
// The person's own town for a read that didn't name one: their saved address's city (GET /api/hub/today/around on a
// saved place), a viewing location named "Bozeman, MT", else the city around the point, as POST /area/today names it:
// the same reverse lookup, kept the same way (five minutes in memory, routes/savedPlaces.js; Mapbox's temporary
// geocoding is never stored), so a point's edition has one name whichever route reads it ("Astor, FL Edition" on the
// web's Today and in the apps' area read alike, not the county on one of them). A lookup made by a person opening
// Around you; nothing is logged.
const AREA_LOOKUP_TTL_MS = 300_000;
async function areaAround(latitude, longitude) {
  const { geoCache } = require('../utils/geoCache');
  const key = `area:${Number(latitude).toFixed(2)}:${Number(longitude).toFixed(2)}`;
  const kept = geoCache.get(key);
  if (kept) return kept;
  try {
    const found = await require('./geo').reverseGeocode(Number(Number(latitude).toFixed(2)), Number(Number(longitude).toFixed(2)));
    const area = { city: (found?.city || '').trim() || null, state: (found?.state || '').trim() || null };
    geoCache.set(key, area, AREA_LOOKUP_TTL_MS);
    return area;
  } catch (err) {
    if (/No address found/.test(err.message || '')) geoCache.set(key, { city: null, state: null }, AREA_LOOKUP_TTL_MS);
    return { city: null, state: null };
  }
}
const savedTowns = new Map(); // saved place id → { town, at }
async function townFor({ town, savedPlaceId, label, source, latitude, longitude }) {
  if (typeof town === 'string' && town.trim()) return town.trim();
  if (typeof savedPlaceId === 'string' && /^[0-9a-f-]{36}$/i.test(savedPlaceId)) {
    const kept = savedTowns.get(savedPlaceId);
    if (kept && Date.now() - kept.at < 600_000) return kept.town;
    const { data } = await supabaseAdmin.from('SavedPlace').select('city, state').eq('id', savedPlaceId).maybeSingle();
    const named = data?.city && data?.state ? `${data.city}, ${data.state}` : null;
    if (savedTowns.size > 5000) savedTowns.clear();
    savedTowns.set(savedPlaceId, { town: named, at: Date.now() });
    if (named) return named;
  }
  if (typeof source === 'string' && source.startsWith('viewing') && typeof label === 'string'
    && /^[A-Za-z .'-]{2,40}, [A-Z]{2}$/.test(label.trim())) return label.trim();
  try {
    const area = await areaAround(latitude, longitude);
    if (area?.city) {
      const { STATE_CODES } = require('../utils/usState');
      const state = String(area.state || '').toUpperCase();
      return STATE_CODES.has(state) ? `${area.city}, ${state}` : area.city;
    }
  } catch { /* no town: the county names the edition */ }
  return null;
}

async function aroundYou({
  latitude, longitude, userId = null, list = null, before = null, town = null, savedPlaceId = null, label = null,
  source = null,
}) {
  // A list's answer keeps its shape when there is nothing to give (off, no region, a failed read): no posts, no next.
  const nothing = list ? { ...EMPTY, lists: [], list, posts: [], next: null } : EMPTY;
  if (!aroundYouEnabled()) return nothing;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!hasUsableCoordinates(lat, lng)) return nothing;
  try {
    // The person's own town ("Camas, WA": their Home's or saved place's; else the city around the point), for the
    // edition's name, looked up while the page is read; never logged.
    const naming = townFor({ town, savedPlaceId, label, source, latitude: lat, longitude: lng }).catch(() => null);
    // The point's place, county, metro and state regions (services/aroundYou/geoResolver.js); a failure there reads the
    // circles that hold the point, as before the tiers.
    const around = await resolveAround({ latitude: lat, longitude: lng }).catch(async (err) => {
      logger.warn('Around you tiers could not be resolved', { error: err.message });
      return { geo: null, regions: coveringRegions(await activeRegions(), lat, lng) };
    });
    const { regions } = around;
    if (!regions.length) return nothing;
    const page = await regionPage(regions, around.geo);
    if (!page.available) return nothing;
    // Where the person reads from, for a mapped story's distance (rounded, never kept or logged).
    const viewerPoint = { latitude: Math.round(lat * 100) / 100, longitude: Math.round(lng * 100) / 100 };
    const named = await naming;
    const ownTown = typeof named === 'string' && named.length >= 2 && named.length <= 80 ? named : null;
    if (list) {
      return await listPage(page, {
        list: STORY_LISTS.includes(list) ? list : ALL, before, viewerId: userId, viewerPoint, town: ownTown,
      });
    }
    countOpen(userId, page);
    // How recently each place was read decides which places get briefs ahead of time (last_opened_at, hourly at most).
    markRegionsOpened(page.regionIds).catch(() => {});
    return await withPosts(page, userId, viewerPoint, ownTown);
  } catch (err) {
    // The point stays out of the log.
    logger.warn('Around you could not be read', { error: err.message });
    return nothing;
  }
}

/**
 * Today's "Top local briefs around you" (CONTRACT §3.5): the first one or two stories of the person's Around you
 * edition for a point, without their muted topics or hidden posts: [{ story_id, post_id, headline, topic_label,
 * source_count, link }]. Read from the same cached page as Around you (no posts are read, no Claude call); [] whenever
 * Around you has nothing for the point or can't be read.
 */
async function localBriefs({ latitude, longitude, userId = null, town = null, count = 2 }) {
  if (!aroundYouEnabled()) return [];
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!hasUsableCoordinates(lat, lng)) return [];
  try {
    const around = await resolveAround({ latitude: lat, longitude: lng }).catch(async () => ({
      geo: null, regions: coveringRegions(await activeRegions(), lat, lng),
    }));
    if (!around.regions.length) return [];
    const page = await regionPage(around.regions, around.geo);
    if (!page.available || !page.edition) return [];
    const filters = await viewerFilters(userId);
    return topLocal(page.edition, {
      muted: mutedFrom(filters),
      town: typeof town === 'string' ? town : null,
      hiddenPostIds: filters?.hiddenPostIds || new Set(),
      count,
    });
  } catch (err) {
    logger.warn('Around you local briefs could not be read', { error: err.message });
    return [];
  }
}

// The brief's items for a page and a viewer's filters: hidden posts left out, and Legistar meetings when Politics is muted.
function briefItemsFor(page, filters) {
  const muted = mutedFrom(filters);
  const hidden = filters?.hiddenPostIds || new Set();
  return (page.briefItems || []).filter((item) => !(item.post_id && hidden.has(item.post_id))
    && !(item.kind === 'legistar' && muted.has('politics')));
}

// The place's page and the viewer's filters for a point, read once: null when Around you is off or has no region there.
// `strict`: what the person hid couldn't be read is an error, not "nothing hidden". `keep` false: the point isn't
// remembered, not even in this process.
async function pageFor({ latitude, longitude, userId, strict = false, keep = true }) {
  if (!aroundYouEnabled()) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!hasUsableCoordinates(lat, lng)) return null;
  const around = await resolveAround({ latitude: lat, longitude: lng, keep }).catch(async () => ({
    geo: null, regions: coveringRegions(await activeRegions(), lat, lng),
  }));
  if (!around.regions.length) return null;
  const [page, filters] = await Promise.all([
    regionPage(around.regions, around.geo), strict && userId ? getMuteAndHideFilters(userId) : viewerFilters(userId),
  ]);
  return page.available ? { page, filters } : null;
}

/**
 * Today's brief's facts from Around you for a point (services/context/dayBrief.js): { area, items }. null when Around
 * you is off, has no region for the point or can't be read; with `orThrow`, what can't be read throws. `keep` as pageFor's.
 */
async function dayItems({ latitude, longitude, userId = null, orThrow = false, keep = true }) {
  try {
    const read = await pageFor({ latitude, longitude, userId, strict: orThrow, keep });
    return read ? { area: read.page.area, items: briefItemsFor(read.page, read.filters) } : null;
  } catch (err) {
    if (orThrow) throw err;
    logger.warn('Around you facts for the brief could not be read', { error: err.message });
    return null;
  }
}

/**
 * What GET /api/hub/today reads from Around you, in one read of the place, its page and the viewer's filters:
 * { localBriefs: "Top local briefs around you" (as localBriefs), dayItems: the long brief's facts (as dayItems) }.
 */
async function todayAround({ latitude, longitude, userId = null, town = null }) {
  try {
    const read = await pageFor({ latitude, longitude, userId });
    if (!read) return { localBriefs: [], dayItems: null };
    const { page, filters } = read;
    const localBriefs = page.edition ? topLocal(page.edition, {
      muted: mutedFrom(filters),
      town: typeof town === 'string' ? town : null,
      hiddenPostIds: filters?.hiddenPostIds || new Set(),
      count: TODAY_LOCAL_BRIEFS,
    }) : [];
    return { localBriefs, dayItems: { area: page.area, items: briefItemsFor(page, filters) } };
  } catch (err) {
    logger.warn('Around you could not be read for Today', { error: err.message });
    return { localBriefs: [], dayItems: null };
  }
}

/**
 * What a route passes on from its request: which list (`list`) and where it continues (`before`), from the query of
 * a GET or the body of the area's POST. Anything else is the first page.
 */
function listQuery(input) {
  const list = typeof input?.list === 'string' && STORY_LISTS.includes(input.list) ? input.list : null;
  const before = typeof input?.before === 'string' && input.before.length <= 240 ? input.before : null;
  return list ? { list, before } : {};
}

/**
 * The history kept whole (the worker's hourly job, jobs/aroundYouFeeds.js): a post for every story the fetcher saw
 * in the last `sinceHours` in every active region, whether or not anyone opened Around you there while the story was
 * on the first page, and the region and topics on the posts made before the lists. Only stories: an alert, a road
 * project or an event is made when a page shows it. Then the items' stories (the clusterer) and, for places read in
 * the last week, their briefs ahead of time (eagerBriefs). Returns how many regions and stories it looked at.
 */
async function archivePass({ sinceHours = 3 } = {}) {
  if (!aroundYouEnabled()) return { skipped: 'off' };
  // The recent quakes' epicenters, for the alert strip (pages never read USGS).
  const quakes = await placeQuakes().catch((err) => {
    logger.warn('Around you quakes could not be placed', { error: err.message });
    return null;
  });
  const regions = await activeRegions();
  if (!regions.length) return { regions: 0, stories: 0, quakes };
  const since = new Date(Date.now() - sinceHours * HOUR_MS).toISOString();
  const rows = [];
  for (let from = 0; from < MAX_ARCHIVE_ROWS; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('seeder_content_queue')
      .select(QUEUE_COLUMNS)
      .in('category', CATEGORIES)
      .eq('scope', 'local')
      .or(SHOWN_STATUSES)
      .gte('fetched_at', since)
      .order('fetched_at', { ascending: false })
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  // Stories a page build made since the last run still get their lighter pictures in an hour with no new rows.
  if (!rows.length) return { regions: regions.length, stories: 0, quakes, pictures: await lighterPictures() };
  const byRegion = new Map();
  for (const row of rows) {
    if (!byRegion.has(row.region)) byRegion.set(row.region, []);
    byRegion.get(row.region).push(row);
  }
  // The sources of the regions that have stories, a hundred regions a read (a place made for one home has a handful).
  const columns = await sourceColumns();
  const sourceAnswers = await Promise.all(chunks([...byRegion.keys()])
    .map((batch) => supabaseAdmin.from('seeder_sources').select(columns).in('region', batch).limit(5000)));
  const sourcesFailed = sourceAnswers.find((answer) => answer.error);
  if (sourcesFailed) throw sourcesFailed.error;
  const sources = sourceAnswers.flatMap((answer) => answer.data || []);
  let stories = 0;
  for (const region of regions) {
    if (!byRegion.has(region.region)) continue;
    const regionRows = joinRoadDays(byRegion.get(region.region), [region]);
    const sourceRows = await withPauseNotes(await movedSources(regionRows,
      sourcesById(sources.filter((row) => row.region === region.region), [region.region]), columns));
    const sections = withPostIds(buildSections(regionRows, sourceRows, [region], Date.now(), { everything: true, anyAge: true }));
    stories += sections.reduce((count, section) => count + section.items.length, 0);
    try {
      const regionOfItem = new Map(regionRows.map((row) => [row.id, row.region]));
      const storySections = withPostIds(buildSections(regionRows, sourceRows, [region], Date.now(),
        { everything: true, anyAge: true, echoes: true, stateNews: true }));
      await makePosts([...sections, ...stateExtras(storySections, sections)], regionOfItem, [region],
        new Map(regionRows.map((row) => [row.id, pictures(row)])));
      // The stories these items make (AYM), whether or not anyone opened the place.
      await clusterSections({
        sections: storySections,
        rowsById: new Map(regionRows.map((row) => [row.id, row])), regionOfItem, regions: [region], tierRegions: regions,
        sourceRows,
      });
    } catch (err) {
      logger.warn('Around you history could not be kept for a region', { region: region.region, error: err.message });
    }
  }
  const lighter = await lighterPictures();
  // Briefs ahead of time for the places people read (AYM): after the history, so new items are already in stories.
  const briefs = await eagerBriefs().catch((err) => {
    logger.warn('Around you briefs ahead of time failed', { error: err.message });
    return null;
  });
  return { regions: byRegion.size, stories, briefs, quakes, pictures: lighter };
}

// The outlets' own lighter copies of big feed pictures, for the stories made since the last run
// (services/aroundYou/pictureSizes.js: head metadata only, robots.txt, paced, once per source). Never fails the run.
function lighterPictures() {
  return lightenPictures().catch((err) => {
    logger.warn('Around you lighter pictures failed', { error: err.message });
    return null;
  });
}

/**
 * Where each recent quake that could take the alert strip was (M3.5 or more, the last two days), for a row the seeder
 * wrote without its epicenter (a seeder from before it wrote one): USGS's own record of it (public domain), read here in
 * the hourly job through the fetch guard's pacing and kept on the quake's post as post_metadata.epicenter ({ lat, lng },
 * or { unplaced: true } when USGS has no place for it) for the strip (magazine's quakeOnStrip). A quake whose post no
 * page has made yet waits for the next run, as does one whose read failed. A page never reads USGS. Answers how many
 * quakes it placed.
 */
async function placeQuakes({ now = Date.now(), from = QUAKE_PLACED_FROM } = {}) {
  const { data, error } = await supabaseAdmin.from('seeder_content_queue').select('id, raw_title, raw_body, source_url')
    .like('source', 'usgs_earthquakes:%')
    .or(SHOWN_STATUSES)
    .gte('fetched_at', new Date(now - QUAKE_KEPT_HOURS * HOUR_MS).toISOString())
    .limit(1000);
  if (error) throw error;
  // A row the seeder wrote with its epicenter (from USGS's own feed) needs no read.
  const quakes = (data || []).filter((row) => quakeMagnitude(row.raw_title) >= from && quakeId(row.source_url)
    && !epicenterIn(row.raw_body));
  if (!quakes.length) return 0;
  const posts = await madePosts(quakes.map((row) => postIdFor(row.id)));
  const read = new Map();
  let placed = 0;
  for (const row of quakes) {
    const post = posts.get(postIdFor(row.id));
    if (!post || post.post_metadata?.epicenter) continue;
    const id = quakeId(row.source_url);
    if (!read.has(id)) read.set(id, await epicenterOf(id));
    const epicenter = read.get(id);
    if (!epicenter) continue;
    const answer = await supabaseAdmin.from('Post').update({ post_metadata: { ...(post.post_metadata || {}), epicenter } })
      .eq('id', post.id).eq('origin', 'curator');
    if (answer.error) {
      logger.warn('Around you quake could not be placed', { error: answer.error.message });
      continue;
    }
    placed += 1;
  }
  return placed;
}

// USGS's record of a quake by its event id: { lat, lng }; { unplaced: true } when USGS has no place for it; null when
// it couldn't be read (tried again next run).
async function epicenterOf(id) {
  try {
    const answer = await pacedFetch(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/${id}.geojson`,
      { accept: 'application/json', maxBytes: 2 * 1024 * 1024, timeoutMs: 10_000 });
    if (answer.status === 404) return { unplaced: true };
    if (answer.status !== 200) return null;
    const [lng, lat] = JSON.parse(answer.body.toString('utf8'))?.geometry?.coordinates || [];
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { lat: Math.round(lat * 10_000) / 10_000, lng: Math.round(lng * 10_000) / 10_000 } : { unplaced: true };
  } catch {
    return null;
  }
}

/**
 * One story for the Story Reader (GET /api/around-you/stories/:key): { story, brief, timeline, sources, prev_story,
 * next_story }, or null. `key` is a story id, its post's id (or another outlet's post in it) or its slug.
 */
async function storyDetail(key, viewerId, { waitMs = 0 } = {}) {
  return readStory(key, {
    waitMs,
    readPost: async (postId) => (await readPosts([postId], viewerId)).get(postId) || null,
  });
}

// A brief saved (written, or the facts-only one) shows on the next read of the pages that list its story, not five
// minutes later: those pages are dropped from the cache (a state story's are every page in the cache).
onBriefSaved((story) => {
  for (const key of [...pageCache.keys()]) {
    if (story.geo_tier === 'state' || !story.region || key.split('#')[0].split('|').includes(story.region)) pageCache.delete(key);
  }
});

const EAGER_OPENED_MS = 7 * 24 * HOUR_MS;
// The lead and the first six rows of every read edition come first in the batch.
const EAGER_FIRST = 7;
// Two briefs at a time: the batch never floods the API, and stops at the day's token cap.
const EAGER_PARALLEL = 2;

/**
 * Briefs ahead of time (the hourly job, after the history pass): for every region someone read in the last week
 * (seeder_config.last_opened_at), its front page's top stories and its several-outlet stories get their briefs written
 * now, so they open at once. Stops at AROUND_YOU_BRIEF_DAILY_TOKEN_CAP. Returns { regions, written, skipped }.
 */
async function eagerBriefs({ now = Date.now() } = {}) {
  if (!aroundYouEnabled()) return { skipped: 'off' };
  if (!writerReady()) return { skipped: 'no writer or over the cap', ...budget() };
  const regions = (await activeRegions())
    .filter((region) => Date.parse(region.last_opened_at) >= now - EAGER_OPENED_MS);
  const seen = new Set();
  const queue = [];
  for (const region of regions) {
    const candidates = await eagerCandidates(region, now).catch((err) => {
      logger.warn('Around you: brief candidates could not be read', { region: region.region, error: err.message });
      return [];
    });
    for (const candidate of candidates) {
      if (seen.has(candidate.story.id)) continue;
      seen.add(candidate.story.id);
      queue.push({ ...candidate, timeZone: region.timezone || null });
    }
  }
  // Every read edition's lead and first six rows before anyone's later rows: what people see first is written first.
  queue.sort((a, b) => (Math.min(a.rank, EAGER_FIRST) - Math.min(b.rank, EAGER_FIRST)) || (a.rank - b.rank));
  let written = 0;
  let stopped = false;
  const worker = async () => {
    while (queue.length && !stopped) {
      if (!writerReady()) {
        stopped = true;
        break;
      }
      const { story, sources, timeZone } = queue.shift();
      const result = await ensureBrief(story, sources, { eager: true, timeZone }).catch(() => null);
      if (result?.brief_status === 'ready' && result.brief_json?.model !== 'facts-only') written += 1;
    }
  };
  await Promise.all(Array.from({ length: EAGER_PARALLEL }, worker));
  return { regions: regions.length, written, left: queue.length, ...budget() };
}

function resetAroundYouCache() {
  regionsCache = { rows: null, expires: 0 };
  pageCache.clear();
  lastCounted.clear();
}

module.exports = {
  aroundYou, archivePass, listQuery, resetAroundYouCache, buildSections, coveringRegions, postIdFor, pictures, EMPTY,
  storyDetail, readPosts, localBriefs, dayItems, todayAround, eagerBriefs, placeQuakes,
};
