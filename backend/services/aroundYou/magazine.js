/**
 * Around you's Magazine (AYM, December 2, 2026; CONTRACT.md §3.2–3.3): the edition a place's stories make for the first
 * page of the four Around you routes (`magazine`), the story lists behind its chips (`stories` on a list page), one story
 * as the Story Reader opens it, and a person's muted topics.
 *
 * The part of an edition that is the same for everyone (its stories, ranked; its calendar; its alert) is built with the
 * region page and kept with it (services/aroundYouService.js); what a person sees of it — their mutes, their own
 * reactions and saves on each story's post, how far a mapped story is from where they read — is added for each read.
 * No model is called here.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { stateName } = require('../../utils/usState');
const {
  STORY_TOPICS, STORY_TOPIC_IDS, MUTABLE_TOPICS, LIST_TOPICS, ALL, TALKED, storyTopicLabel, primaryTopic,
} = require('./topics');
const {
  bucketOfRegion, stateBucket, storyCard, storyThumbnail, sourceDto, isEventStory, isRoadStory, isWeatherStory, placeOf,
  roadworkWhen, shortPlace, calendarTownOf, httpUrl, safeAction, briefWithSources, timelineWithSources, rowPictures,
  securePicture, forbiddenPicture,
} = require('./storyDto');
const { STORY_COLUMNS, SOURCE_COLUMNS, cleanPlace, roadName } = require('./clusterer');
const { leftOutSource, forbiddenLink } = require('./sections');
const { haversineM } = require('../seederProvisioningService');
const { ensureBrief } = require('./briefGenerator');

// The hourly batch writes briefs ahead of time for this many of a read place's front-page stories (and for every story
// several outlets carry), so the stories people are most likely to open open at once.
const EAGER_TOP = 12;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// The front page's stories: what happened or moved in the last three days.
const FRONT_WINDOW_MS = 72 * HOUR_MS;
// A state outlet writes about homes a few times a week: Across <State> looks back a week.
const STATE_WINDOW_MS = 7 * DAY_MS;
// The forecast a thin edition may show: the office's discussion of the last day and a half.
const WEATHER_WINDOW_MS = 30 * HOUR_MS;
const FRONT_STORIES = 12;
const ACROSS_STATE = 4;
// The Coming up shelf: about eight cards fit a phone's swipe without becoming a list.
const UPCOMING = 8;
const PAGE_SIZE = 20;
const TOPIC_WINDOW_MS = 30 * DAY_MS;
// A calendar listing stays on Coming up until three hours after it starts.
const EVENT_GRACE_MS = 3 * HOUR_MS;
const SURFACE = 'around_you';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{2,140}$/;
const CURSOR_PREFIX = 's1.';
const EVENT_CURSOR_PREFIX = 'e1.';
// An event already under way (a multi-day drive or exhibit that started before today) is listed until its last day,
// when that day is within this window, at most UNDER_WAY_SHELF of them on the shelf, after the week's new listings
// (coordinator, 2026-12-03).
const UNDER_WAY_DAYS_MS = 30 * 24 * HOUR_MS;
const UNDER_WAY_SHELF = 2;

function chunks(list, size = 100) {
  const out = [];
  for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------

/**
 * The sources whose items leave every story until a person approves them again (sections' leftOutSource): the ones
 * readers' reports quarantined (AYM-SOURCES' sourceHealth) and the ones paused because their site's own terms forbid
 * what Pantopus does with a feed (stateOutlets' TERMS_FORBID), where no region still carries them.
 */
async function leftOutSources(sourceIds) {
  const found = new Set();
  const ids = [...new Set(sourceIds.filter(Boolean))];
  for (const batch of chunks(ids, 100)) {
    const { data, error } = await supabaseAdmin.from('seeder_sources').select('source_id, region, active, review_state, url')
      .in('source_id', batch);
    if (error) throw error;
    const rows = data || [];
    const active = new Set(rows.filter((row) => row.active !== false).map((row) => row.source_id));
    // A paused row's note says whether its site's terms paused it; only those notes are read (one can run to kilobytes).
    const paused = rows.filter((row) => row.active === false && row.review_state === 'paused' && !active.has(row.source_id));
    if (paused.length) {
      const notes = await supabaseAdmin.from('seeder_sources').select('source_id, region, check_note')
        .in('source_id', [...new Set(paused.map((row) => row.source_id))]);
      if (notes.error) throw notes.error;
      const noteOf = new Map((notes.data || []).map((row) => [`${row.source_id}|${row.region}`, row.check_note]));
      for (const row of paused) row.check_note = noteOf.get(`${row.source_id}|${row.region}`) ?? null;
    }
    for (const row of rows) {
      if (!active.has(row.source_id) && leftOutSource(row)) found.add(row.source_id);
    }
  }
  return found;
}

/**
 * The sources of these stories, in citation order: story id → [source rows]. A left-out source's rows (quarantined,
 * or paused by its site's terms) are left out, so a story it alone reported has none (every reader leaves such a story
 * out) and a story others reported lists only theirs.
 */
async function sourcesOf(storyIds) {
  const byStory = new Map();
  const ids = [...new Set(storyIds.filter(Boolean))];
  const rows = [];
  for (const batch of chunks(ids, 100)) {
    const { data, error } = await supabaseAdmin.from('around_you_story_sources').select(SOURCE_COLUMNS)
      .in('story_id', batch).order('citation_index', { ascending: true });
    if (error) throw error;
    rows.push(...(data || []));
  }
  const leftOut = rows.length ? await leftOutSources(rows.map((row) => row.source_id)) : new Set();
  for (const row of rows) {
    // An item whose own link is on a site whose terms forbid our use (a GDELT row pointing at it) leaves the story too.
    if (leftOut.has(row.source_id) || forbiddenLink(row.original_url)) continue;
    if (!byStory.has(row.story_id)) byStory.set(row.story_id, []);
    byStory.get(row.story_id).push(row);
  }
  return byStory;
}

// ---------------------------------------------------------------------------------------------------------------
// Anchor posts' pictures (CONTRACT §7b; coordinator 2026-12-03: credit-safe)
// ---------------------------------------------------------------------------------------------------------------

// A story's anchor post is its first outlet's item as a curator post (aroundYouService's postRow; the source with
// citation 1). The store apps' Around you and Pulse draw a post's pictures under that outlet's name and link, with no
// credit of their own, so an anchor post carries only its own outlet's pictures: back-filled from its item when it has
// none, gone while that outlet is left out (quarantined, or paused by its site's terms) and whenever a picture sits on a
// site whose terms forbid our use. Another outlet's photo shows only where it is credited (the story's hero, thumbnail).
// Each post is looked at once per ANCHOR_RECHECK_MS per process; a page never waits for it.
const ANCHOR_RECHECK_MS = 10 * 60 * 1000;
const anchorLooks = new Map();

/** The anchor post's own pictures as they should be now, or null when they are right as they are. */
function anchorPicturesNow(post, anchor) {
  const media = Array.isArray(post.media_urls) ? post.media_urls : [];
  const types = Array.isArray(post.media_types) ? post.media_types : [];
  if (!anchor) return media.length ? { media_urls: [], media_types: [] } : null;
  const kept = media.map((link, index) => ({ link, type: types[index] || 'image' }))
    .filter(({ link }) => typeof link === 'string' && !forbiddenPicture(link));
  if (kept.length === media.length) return null;
  return { media_urls: kept.map(({ link }) => link), media_types: kept.map(({ type }) => type) };
}

/**
 * Brings the anchor posts of these stories (rows as read, before any were left out) in step with their own outlet's
 * pictures. `sources` is story id → the story's sources as read (left-out ones already gone). Returns how many posts
 * changed.
 */
async function followAnchorPictures(stories, sources, now = Date.now()) {
  const due = stories.filter((story) => story?.post_id && !((anchorLooks.get(story.post_id) || 0) > now - ANCHOR_RECHECK_MS));
  if (!due.length) return 0;
  if (anchorLooks.size > 20000) anchorLooks.clear();
  for (const story of due) anchorLooks.set(story.post_id, now);
  const posts = new Map();
  for (const batch of chunks([...new Set(due.map((story) => story.post_id))], 100)) {
    const { data, error } = await supabaseAdmin.from('Post').select('id, media_urls, media_types')
      .in('id', batch).eq('origin', 'curator');
    if (error) throw error;
    for (const row of data || []) posts.set(row.id, row);
  }
  const changes = new Map();
  const empty = [];
  for (const story of due) {
    const post = posts.get(story.post_id);
    if (!post || changes.has(post.id)) continue;
    const anchor = (sources.get(story.id) || []).find((row) => Number(row.citation_index) === 1) || null;
    const change = anchorPicturesNow(post, anchor);
    if (change) changes.set(post.id, change);
    else if (anchor && !(post.media_urls || []).length && anchor.queue_row_id && securePicture(anchor.thumbnail_url)) {
      empty.push({ postId: post.id, rowId: anchor.queue_row_id });
    }
  }
  // Back-fill: the pictures the anchor's own item had (its queue row), as a new post would take them.
  for (const batch of chunks(empty, 100)) {
    const { data, error } = await supabaseAdmin.from('seeder_content_queue').select('id, media_urls, media_types')
      .in('id', batch.map(({ rowId }) => rowId));
    if (error) throw error;
    const rowOf = new Map((data || []).map((row) => [row.id, row]));
    for (const { postId, rowId } of batch) {
      const found = rowPictures(rowOf.get(rowId));
      if (found.length) changes.set(postId, { media_urls: found, media_types: found.map(() => 'image') });
    }
  }
  for (const batch of chunks([...changes], 20)) {
    const results = await Promise.all(batch.map(([id, change]) => supabaseAdmin.from('Post').update(change)
      .eq('id', id).eq('origin', 'curator')));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
  return changes.size;
}

// followAnchorPictures after the read that has these stories has answered.
function followAnchorsLater(stories, sources) {
  if (!stories?.length) return;
  setImmediate(() => {
    followAnchorPictures(stories, sources).catch((err) => {
      logger.warn('Around you anchor posts could not follow their pictures', { error: err.message });
    });
  });
}

// A story some source still stands behind (one whose sources were all left out is no story to show).
const sourced = (sources) => (story) => (sources.get(story.id) || []).length > 0;

// One card per item, whichever tier holds it: a story filed twice (by a process that ran before towns, counties and
// metro areas were clustered together) shows once, the wider tier's copy (more people read it) or the fuller one.
const TIER_ORDER = { place: 0, county: 1, metro: 2, state: 3 };
function onePerKey(stories) {
  const best = new Map();
  for (const story of stories) {
    const kept = best.get(story.cluster_key);
    const wider = kept && ((TIER_ORDER[story.geo_tier] ?? -1) - (TIER_ORDER[kept.geo_tier] ?? -1)
      || (Number(story.source_count) || 0) - (Number(kept.source_count) || 0));
    if (!kept || wider > 0) best.set(story.cluster_key, story);
  }
  return stories.filter((story) => best.get(story.cluster_key) === story);
}

// When a story last moved: its newest source's time (a brief written later doesn't count).
function latestActivity(story, sources = []) {
  return Math.max(Date.parse(story.published_at) || 0,
    ...sources.map((source) => Date.parse(source.published_at || source.added_at) || 0));
}

// What a story does to people's days: a closure, a safety incident, a vote or a decision, schools, money.
const IMPACT = /\b(clos(ed|es|ing)|closures?|reopen\w*|detours?|lanes?|evacuat\w*|crash(es)?|fires?|shootings?|police|arrest\w*|votes?|voted|approv(e|ed|es)|rejects?|decides?|budgets?|tax(es)?|levy|levies|bond|rates?|fees?|strike|tentative (deal|agreement)|layoffs?|outages?|boil water|recalls?|sinkhole|school (closures?|boundar\w*)|lawsuit|settle\w*|charged|sentenced|wildfires?|floods?|storms?)\b/i;
// Notices, calls and features: they belong in the edition, not at its top.
const NOTICE = /\b(registration( is)? (now )?open|now open|auditions|seeks? (applicants|volunteers|nominations|input|comments?|members)|applications? (open|due|accepted)|apply (now|by)|accepting applications|reserve a table|call for (volunteers|entries|artists|applicants)|register now|sign[- ]?ups?|volunteers? needed|now hiring|meet the|tips? for|how to|things to do|what to do|get busy|guide to|recipes?|in pictures|column|letters?|opinion|readers? respond|q&a|podcast|newsletter)\b/i;

// The front page's order: how much a story matters (outlets, an official source, its own town, a living timeline),
// lifted by how fresh it is, by what it changes for people (a closure, a vote, money, safety) and by a written brief
// (it opens at once); a notice or a call for volunteers sinks below the news.
function frontScore(story, sources, now) {
  const hours = Math.max(0, (now - latestActivity(story, sources)) / HOUR_MS);
  const fresh = hours < 6 ? 2 : hours < 24 ? 1.2 : hours < 48 ? 0.6 : Math.max(0, 0.2 * ((72 - hours) / 24));
  // The nearer tier first: a town's own story over its county's, a county's over the metro area's.
  const tier = { place: 2.5, county: 2, metro: 0 }[story.geo_tier] || 0;
  const text = `${story.headline || ''} ${story.dek || ''}`;
  const impact = IMPACT.test(story.headline || '') ? 1 : 0;
  const notice = NOTICE.test(text) ? -1.5 : 0;
  const brief = story.brief_status === 'ready' ? (story.brief_json?.model === 'facts-only' ? 0.3 : 1) : 0;
  return (Number(story.importance_score) || 0) + fresh + tier + impact + notice + brief;
}

// The lead: the front page's first story with a written brief among its first five (it opens at once), else its first.
function withLead(list) {
  const index = list.slice(0, 5).findIndex((story) => story.brief_status === 'ready' && story.brief_json?.model !== 'facts-only');
  if (index <= 0) return list;
  return [list[index], ...list.slice(0, index), ...list.slice(index + 1)];
}

/**
 * The part of the edition that is the same for everyone, for a region page: `regions` nearest first, `sections` every
 * section the rules let through with their items (internal fields kept; the calendar comes from its Events),
 * `alertSections` the first page's (the alert strip shows what the first page does), `storyOfItem` item id → story id,
 * `sourceRows` source id → seeder_sources row (for which sources are topic feeds). Throws when it can't be read.
 */
async function editionFor({ regions, geo = null, sections, alertSections = null, storyOfItem, sourceRows, talked = false, epicenters = new Map(), now = Date.now() }) {
  const nearest = regions[0];
  const tierOf = (region) => region.tier || region.geo_tier;
  const localRegions = regions.filter((region) => tierOf(region) !== 'state');
  // A region's stories before it had a geo_key were filed under 'region:<id>'; both are its own.
  const localKeys = [...new Set(localRegions.flatMap((region) => [bucketOfRegion(region).geo_key, `region:${region.region}`]))];
  const stateRegion = regions.find((region) => tierOf(region) === 'state');
  const stateCode = String(geo?.state?.code || nearest?.state || stateRegion?.state || '').toUpperCase() || null;
  const stateKey = stateCode ? stateBucket(stateCode).geo_key : null;
  const since = new Date(now - FRONT_WINDOW_MS).toISOString();
  const recent = (keys, from = since) => supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
    .in('geo_key', keys)
    .or(`published_at.gte.${from},updated_at.gte.${from}`)
    .not('cluster_key', 'like', 'event:%')
    .order('published_at', { ascending: false })
    .limit(150);
  const eventIds = [...new Set((sections.find((section) => section.id === 'events')?.items || [])
    .map((item) => storyOfItem.get(item.id)).filter(Boolean))];
  const [local, state, events, topicRows, older] = await Promise.all([
    localKeys.length ? recent(localKeys) : { data: [] },
    stateKey ? recent([stateKey], new Date(now - STATE_WINDOW_MS).toISOString()) : { data: [] },
    eventIds.length ? supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).in('id', eventIds.slice(0, 200))
      : { data: [] },
    supabaseAdmin.from('around_you_stories').select('topics')
      .in('geo_key', [...localKeys, ...(stateKey ? [stateKey] : [])])
      .gte('published_at', new Date(now - TOPIC_WINDOW_MS).toISOString())
      .order('published_at', { ascending: false }).limit(1000),
    localKeys.length ? supabaseAdmin.from('around_you_stories').select('id').in('geo_key', localKeys)
      .lt('published_at', since).not('cluster_key', 'like', 'event:%').limit(1) : { data: [] },
  ]);
  const failed = [local, state, events, topicRows, older].find((answer) => answer.error);
  if (failed) throw failed.error;
  local.data = onePerKey(local.data || []);
  events.data = onePerKey(events.data || []);
  const all = [...local.data, ...(state.data || []), ...events.data];
  const sources = await sourcesOf(all.map((story) => story.id));
  followAnchorsLater(all, sources);
  // A story whose every source was left out (quarantined, or paused by its site's terms) leaves the edition; one with
  // others keeps them only.
  local.data = local.data.filter(sourced(sources));
  state.data = (state.data || []).filter(sourced(sources));
  events.data = events.data.filter(sourced(sources));
  const topicFeed = (sourceId) => {
    const row = sourceRows?.get?.(sourceId);
    return Boolean(row?.topic) && String(row?.source_type || 'rss') === 'rss';
  };
  // A topic feed's story (an outlet's sports feed, a district's news) is in its chip and under Earlier; the front page
  // is for stories some general source carried too.
  const frontEligible = (story) => (sources.get(story.id) || []).some((source) => !topicFeed(source.source_id));
  const rank = (list) => list
    .map((story) => ({ story, score: frontScore(story, sources.get(story.id) || [], now) }))
    .sort((a, b) => (b.score - a.score) || (Date.parse(b.story.published_at) - Date.parse(a.story.published_at)))
    .map(({ story }) => story);
  const eventById = new Map((events.data || []).map((story) => [story.id, story]));
  const upcoming = [];
  const listed = new Set();
  for (const item of sections.find((section) => section.id === 'events')?.items || []) {
    const story = eventById.get(storyOfItem.get(item.id));
    const action = story?.brief_json?.action_item;
    if (!story || listed.has(story.id) || !action?.starts_at || !listedNow(action, now)
      || !forThePublic(story, action)) continue;
    listed.add(story.id);
    upcoming.push({ story, action, item });
  }
  upcoming.sort((a, b) => Date.parse(a.action.starts_at) - Date.parse(b.action.starts_at));
  // A listing is the town's own when its calendar is the town region's (the Camas library's in a Camas edition).
  const homeRegion = regions.find((region) => tierOf(region) === 'place')?.region || null;
  const home = (entry) => Boolean(homeRegion) && (sources.get(entry.story.id) || [])
    .some((source) => sourceRows?.get?.(source.source_id)?.region === homeRegion);
  // The week's new listings, then up to two under way (the soonest to end first).
  const coming = [
    ...calendarMix(upcoming.filter((entry) => !underWay(entry.action, now)), sources, { home }),
    ...upcoming.filter((entry) => underWay(entry.action, now))
      .sort((a, b) => Date.parse(a.action.ends_at) - Date.parse(b.action.ends_at)).slice(0, UNDER_WAY_SHELF),
  ];
  const topics = new Set((topicRows.data || []).flatMap((row) => row.topics || []));
  // "Edition sources active": each tier that feeds this edition, named as people say it — the town, the county, the
  // metro area ("Portland area"), the state.
  const coverage = [];
  const covered = (tier, label) => {
    if (label && !coverage.some((entry) => entry.tier === tier)) coverage.push({ tier, label });
  };
  for (const region of localRegions) {
    const tier = ['place', 'county', 'metro'].includes(tierOf(region)) ? tierOf(region) : bucketOfRegion(region).geo_tier;
    if (tier === 'county') covered('county', geo?.county?.label || placeOf(region));
    else if (tier === 'metro') covered('metro', geo?.metro?.label || placeOf(region));
    else covered(tier, placeOf(region));
  }
  if (stateCode && ((state.data || []).length || stateRegion)) covered('state', stateName(stateCode) || stateCode);
  const placeRegion = localRegions.find((region) => tierOf(region) === 'place');
  const countyLabel = geo?.county?.label || null;
  return {
    // Named for the point's own town when a town region covers it, else its county (the person's own town, when the
    // route knows it, names it per read: magazineFor).
    placeLabel: placeRegion ? placeOf(placeRegion) : (countyLabel || placeOf(nearest)),
    countyLabel,
    stateCode,
    stateLabel: stateCode ? (stateName(stateCode) || stateCode) : null,
    timeZone: nearest?.timezone || 'America/Los_Angeles',
    localKeys,
    stateKey,
    local: rank((local.data || []).filter((story) => !isEventStory(story) && !isRoadStory(story) && !isWeatherStory(story))),
    // Road projects: the Roads chip and Earlier list them; the front page shows them only when the place's news is thin.
    roads: rank((local.data || []).filter((story) => isRoadStory(story))),
    // The forecast office's newest discussion: in Roads & weather and Earlier; on the front page only when the place's
    // news is thin (after its road projects).
    weather: (local.data || []).filter((story) => isWeatherStory(story) && Date.parse(story.published_at) >= now - WEATHER_WINDOW_MS)
      .sort((a, b) => Date.parse(b.updated_at || b.published_at) - Date.parse(a.updated_at || a.published_at)).slice(0, 1),
    eligible: new Set((local.data || []).filter(frontEligible).map((story) => story.id)),
    // A statewide road project is in the Roads chip, not Across <State>.
    state: rank((state.data || []).filter((story) => !isRoadStory(story) && !isWeatherStory(story))),
    upcoming: coming,
    sources,
    topics,
    talked,
    olderExists: Boolean((older.data || []).length),
    // The strip's choices; magazineFor picks the reader's (a quake only near enough to their point).
    alerts: alertChoices(alertSections || sections, nearest, epicenters),
    point: Number.isFinite(Number(nearest?.lat)) && Number.isFinite(Number(nearest?.lng))
      ? { latitude: Number(nearest.lat), longitude: Number(nearest.lng) } : null,
    coverage,
  };
}

// Listings that aren't for people to come to: a court's sessions, a closed or executive session, a staff-only or
// internal meeting, a cancelled or postponed one. Public hearings and council meetings stay.
const NOT_FOR_PUBLIC = /\b(municipal court|court (sessions?|day|docket|calendar|hearings?)|executive session|closed session|staff[- ]only|staff meeting|internal (meeting|training)|employees? only|cancel+ed|postponed)\b|^\s*court\b/i;
// What the shelf leads with: public hearings and the town's own events (a parade, a tree lighting, a market, a
// concert); then council meetings and other listings; then commissions', boards' and committees' meetings; a
// library's routine programs (storytimes, crafts, clubs, support groups) last.
const ROUTINE = /\b(story ?time|bab(y|ies)|toddlers?|preschool|lapsit|tweens?|teens?|book (sale|club)|knit\w*|crochet|crafts?|lego|drop[- ]in|support group|tutoring|homework|chess|coding|esl|conversation (club|group)|bingo|yoga|tai chi|exercise|fitness)\b/i;
const HEARING = /\bpublic hearing\b/i;
const COUNCIL = /\b(city|town|village|county) council\b|\bcouncil (regular |special |work )?(meeting|session)\b|\bboard of (county )?commissioners\b|\bschool board\b/i;
const MEETING = /\b(commission|board|committee|advisory|authority|corporation|district|task force|meeting)\b/i;
const COMMUNITY = /\b(festival|parade|tree lighting|lighting|lights|celebration|market|fair|concert|sings?|show|performance|fireworks|holiday|christmas|hanukkah|menorah|kwanzaa|new year|clean-?up|ribbon cutting|grand opening|open house|town hall|community)\b/i;
function shelfRank(entry) {
  const text = String(entry.action.title || entry.story.headline || '');
  if (ROUTINE.test(text)) return 3;
  if (HEARING.test(text)) return 0;
  if (COUNCIL.test(text)) return 1;
  if (MEETING.test(text)) return 2;
  return COMMUNITY.test(text) ? 0 : 1;
}

function forThePublic(story, action = story?.brief_json?.action_item) {
  return !NOT_FOR_PUBLIC.test(String(action?.title || story?.headline || ''));
}

/** Whether a listing is an event under way now: started before the grace window, its last day not over and near. */
function underWay(action, now) {
  const start = Date.parse(action?.starts_at);
  const end = Date.parse(action?.ends_at);
  return Number.isFinite(start) && Number.isFinite(end) && start < now - EVENT_GRACE_MS && end >= now
    && end <= now + UNDER_WAY_DAYS_MS;
}

/** Whether a listing belongs on the shelf and in Events now: starting soon (or just started), or under way. */
function listedNow(action, now) {
  const start = Date.parse(action?.starts_at);
  return (Number.isFinite(start) && start >= now - EVENT_GRACE_MS) || underWay(action, now);
}

// Coming up: hearings, meetings and the town's events before routine programs (official calendars first among
// equals, then soonest), one listing per recurring event (its next date), at most three from one calendar, eight in
// all; shown soonest first.
const PER_CALENDAR = 3;
function calendarMix(upcoming, sources, { home = () => false } = {}) {
  const seen = new Set();
  const perCalendar = new Map();
  const official = (entry) => (sources.get(entry.story.id) || []).some((source) => source.access === 'official');
  const ranked = [...upcoming].sort((a, b) => (shelfRank(a) - shelfRank(b))
    || (Number(official(b)) - Number(official(a))) || (Date.parse(a.action.starts_at) - Date.parse(b.action.starts_at)));
  const kept = [];
  for (const entry of ranked) {
    if (kept.length >= UPCOMING) break;
    const calendar = entry.item?.source || (sources.get(entry.story.id) || [])[0]?.source_id || '';
    const name = String(entry.action.title || entry.story.headline || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(`${calendar}|${name}`)) continue;
    seen.add(`${calendar}|${name}`);
    const count = perCalendar.get(calendar) || 0;
    if (count >= PER_CALENDAR) continue;
    perCalendar.set(calendar, count + 1);
    kept.push(entry);
  }
  // The edition's own town keeps a place on its shelf: when none of the eight is its, its best listing takes the last.
  if (kept.length >= UPCOMING && !kept.some(home)) {
    const own = ranked.find((entry) => home(entry) && !kept.includes(entry));
    if (own) kept[kept.length - 1] = own;
  }
  return kept.sort((a, b) => Date.parse(a.action.starts_at) - Date.parse(b.action.starts_at));
}

// A river gauge's row (AYM-SOURCES' feeds/rivers.js): "<gauge>: minor flooding (12.3 ft), major flooding forecast",
// "<gauge>: near flood stage (11.2 ft)", "<gauge>: moderate flooding forecast". Flooding now is the first case.
const RIVER_FLOODING_NOW = /^[^:]{2,}:\s*(minor|moderate|major) flooding\b(?!\s+forecast)/i;
const RIVER_NEAR = /^[^:]{2,}:\s*near flood stage\b/i;

// How urgent an alert is, most urgent first: a river flooding now, a wildfire or a federal disaster notice; an
// earthquake; a river near flood stage or forecast to flood; a recall naming the place's state. A recall that only
// reaches the place as one of the whole country's (most are sold online) stays in the Alerts list, off the strip.
function alertRank(item) {
  if (item._kind === 'rivers') return RIVER_FLOODING_NOW.test(item.title || '') ? 0 : 2;
  if (item._kind === 'wildfire' || item._kind === 'fema') return 0;
  if (item._kind === 'recalls') return item._priority === 1 ? 3 : null;
  return 1;
}

// An earthquake on the strip (coordinator, 2026-12-03): one people at the reader's point would feel or want to know of
// now. M6 or more anywhere the feed reads (the seeder looks 200 km out), M4.5 or more within 100 km, M3.5 or more within
// 25 km. Its epicenter is the one the seeder wrote into the quake's row from USGS's own feed ("Epicenter 29.105° N,
// 97.768° W."), else the one the hourly job stored on its post (aroundYouService's placeQuakes); a quake with neither
// yet, or one USGS couldn't place, takes the strip from M5.5 and otherwise stays in the Alerts list until its epicenter
// lands. A page never waits on USGS.
const QUAKE_STRIP = [{ magnitude: 6, km: Infinity }, { magnitude: 4.5, km: 100 }, { magnitude: 3.5, km: 25 }];
const QUAKE_UNPLACED = 5.5;
// A smaller quake never takes the strip, so its place is never looked up.
const QUAKE_PLACED_FROM = 3.5;

// "M3.2 light earthquake — 18 km S of Nixon, Texas" (the seeder's USGS rows) → 3.2.
function quakeMagnitude(title) {
  const found = /^M\s?(\d+(?:\.\d+)?)\b/.exec(String(title || ''));
  return found ? Number(found[1]) : null;
}

// USGS's event id in a quake's link ("https://earthquake.usgs.gov/earthquakes/eventpage/tx2026xqjqjd").
function quakeId(link) {
  const found = /^https:\/\/earthquake\.usgs\.gov\/earthquakes\/eventpage\/([a-z0-9]{4,24})\/?(?:[?#].*)?$/i.exec(String(link || ''));
  return found ? found[1].toLowerCase() : null;
}

// The epicenter the seeder writes into a quake's row from USGS's feed: "… Epicenter 29.105° N, 97.768° W." → { lat, lng }.
function epicenterIn(text) {
  const found = /\bEpicenter:?\s*(\d{1,2}(?:\.\d+)?)°\s*([NS]),\s*(\d{1,3}(?:\.\d+)?)°\s*([EW])\b/.exec(String(text || ''));
  if (!found) return null;
  const lat = Number(found[1]) * (found[2] === 'S' ? -1 : 1);
  const lng = Number(found[3]) * (found[4] === 'W' ? -1 : 1);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

// Whether a quake ({ magnitude, epicenter: { lat, lng } | { unplaced: true } | null }) goes on the strip for someone at
// `point` ({ latitude, longitude }). With no epicenter yet it is a quake no one could place.
function quakeOnStrip(quake, point) {
  const { magnitude, epicenter } = quake || {};
  if (!Number.isFinite(magnitude)) return false;
  if (!epicenter) return magnitude >= QUAKE_UNPLACED;
  const lat = Number(epicenter.lat);
  const lng = Number(epicenter.lng);
  if (epicenter.unplaced || !Number.isFinite(lat) || !Number.isFinite(lng)
    || !point || !Number.isFinite(Number(point.latitude)) || !Number.isFinite(Number(point.longitude))) {
    return magnitude >= QUAKE_UNPLACED;
  }
  const km = haversineM(Number(point.latitude), Number(point.longitude), lat, lng) / 1000;
  return QUAKE_STRIP.some((rule) => magnitude >= rule.magnitude && km <= rule.km);
}

// The alert strip's choices, most urgent first, each { alert, quake }: the ranked alerts (a quake with its magnitude
// and its stored epicenter, item id → epicenter in `epicenters`, for quakeOnStrip), then the first road project. Not a
// story.
function alertChoices(sections, region, epicenters = new Map()) {
  const alerts = (sections.find((section) => section.id === 'alerts')?.items || [])
    .map((item, index) => ({ item, index, rank: alertRank(item) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map(({ item }) => item);
  const roads = sections.find((section) => section.id === 'roads')?.items || [];
  return [...alerts, ...roads.slice(0, 1)].map((item) => ({
    alert: alertOf(item, region),
    quake: item._kind === 'usgs_earthquakes' ? { magnitude: quakeMagnitude(item.title), epicenter: epicenters.get(item.id) || null } : null,
  }));
}

// The strip for someone at `point`: the most urgent choice that is theirs (a quake only where quakeOnStrip says so).
function alertFor(choices, point) {
  return (choices || []).find((choice) => !choice.quake || quakeOnStrip(choice.quake, point))?.alert || null;
}

// One alert as the strip says it.
function alertOf(pick, region) {
  const kind = pick._kind === 'roadwork' ? 'roadwork'
    : pick._kind === 'wildfire' ? 'wildfire' : pick._kind === 'fema' ? 'fema' : pick._kind === 'recalls' ? 'recall' : 'weather';
  const tone = kind === 'roadwork' || kind === 'recall' ? 'amber' : (kind === 'wildfire' ? 'red' : 'amber');
  let title = String(pick.title || '');
  let eyebrow = kind === 'roadwork' ? 'Roadwork' : kind === 'wildfire' ? 'Wildfire nearby'
    : kind === 'fema' ? 'Federal disaster notice' : kind === 'recall' ? 'Recall' : 'Alert';
  if (pick._kind === 'rivers') {
    // A river is a weather alert (the kinds every app knows): red while it floods, amber near flood stage or when
    // flooding is forecast; the eyebrow says which and when the gauge read it ("River flooding · Wed 3:40 PM").
    const now = RIVER_FLOODING_NOW.test(title);
    const read = /\bReading [\d.]+ \w+ at ([^.]+?)\./.exec(String(pick.summary || ''))?.[1];
    eyebrow = `${now ? 'River flooding' : (RIVER_NEAR.test(title) ? 'River near flood stage' : 'River flooding forecast')}${read ? ` · ${read}` : ''}`;
    return { id: String(pick.id), kind: 'weather', tone: now ? 'red' : 'amber', eyebrow, title, story_id: null, url: httpUrl(pick.url) };
  }
  if (kind === 'roadwork') {
    // The project's story's own name ("014: Contract - XE3708 Cape Horn area" → "SR 14: Cape Horn area", Iowa's
    // 338-character record → "US 34 construction near Creston"); its dates go in the eyebrow.
    title = roadName(pick, region) || title;
    if (pick.summary) eyebrow = roadworkWhen(pick.summary, region?.timezone);
  } else if (pick.summary) {
    eyebrow = `${eyebrow} · ${pick.summary.split(/[.;]/)[0].slice(0, 60)}`;
  }
  return { id: String(pick.id), kind, tone, eyebrow, title, story_id: null, url: httpUrl(pick.url) };
}

function dateLabel(now, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(now));
  } catch {
    return new Date(now).toDateString().slice(0, 10);
  }
}

/** The topics a person muted in Around you (PostMute, surface 'around_you'), from feedService's filters when given. */
function mutedFrom(filters) {
  const set = filters?.mutedTopicsBySurface?.get?.(SURFACE);
  return new Set([...(set || [])].filter((topic) => MUTABLE_TOPICS.includes(topic)));
}

function visible(story, muted) {
  return !(story.topics || []).some((topic) => muted.has(topic));
}

function topicChips(edition, muted) {
  const chips = [{ id: ALL, label: 'All', mutable: false, muted: false }];
  if (edition.talked) chips.push({ id: TALKED, label: 'Talked about', mutable: false, muted: false });
  for (const topic of STORY_TOPICS) {
    if (!edition.topics.has(topic.id) && !(topic.id === 'events' && edition.upcoming.length)) continue;
    chips.push({ id: topic.id, label: topic.label, mutable: MUTABLE_TOPICS.includes(topic.id), muted: muted.has(topic.id) });
  }
  return chips;
}

/** The ids of the posts the edition's cards carry for a person with these mutes (to read with the page's posts). */
// The person's own town as a whole word ("Camas" of "Camas, WA").
function townWord(town) {
  const name = String(town || '').split(',')[0].trim();
  if (name.length < 3) return null;
  return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
}

// The front page's local stories in order for this person: the edition's ranking, with stories about their own town
// moved up (a story's rank only moves within reach: it is a lift, not a sort key).
function localOrder(edition, muted, town, shown = (story) => visible(story, muted)) {
  const list = edition.local.filter((story) => edition.eligible.has(story.id) && shown(story));
  const word = townWord(town);
  if (!word) return withLead(list);
  const lift = (story) => (word.test(`${story.headline} ${story.dek || ''}`) ? 3 : 0);
  return withLead(list.map((story, index) => ({ story, at: index - lift(story) }))
    .sort((a, b) => a.at - b.at).map(({ story }) => story));
}

// Fewer local stories than this and the front page fills its lead and rows from the place's road projects, then from
// its state's stories (a rural county outside any metro is covered by its state, CONTRACT §0).
const MIN_LOCAL = 3;

/**
 * The front page for this person: { main, across } — `main` the lead and the rows (local news first; road projects,
 * the day's forecast and then state stories when the news is thin), `across` the Across <State> shelf (state stories
 * `main` didn't use).
 */
function frontPage(edition, muted, town, shown = (story) => visible(story, muted)) {
  const local = localOrder(edition, muted, town, shown);
  // A local outlet that runs the state outlet's article ("Crying wolf: WA Emergency Management…") puts the same
  // headline on the front page: Across <State> leaves it out.
  const fold = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const headlines = new Set(local.slice(0, FRONT_STORIES + 1).map((story) => fold(story.headline)));
  const state = edition.state.filter((story) => shown(story) && !headlines.has(fold(story.headline)));
  if (local.length >= MIN_LOCAL) {
    return { main: local.slice(0, FRONT_STORIES + 1), across: state.slice(0, ACROSS_STATE) };
  }
  const roads = (edition.roads || []).filter(shown);
  const weather = (edition.weather || []).filter(shown);
  const fill = [...local, ...roads, ...weather];
  const needed = Math.max(0, MIN_LOCAL - fill.length);
  const main = [...fill, ...state.slice(0, needed)].slice(0, FRONT_STORIES + 1);
  const used = new Set(main.map((story) => story.id));
  return { main, across: state.filter((story) => !used.has(story.id)).slice(0, ACROSS_STATE) };
}

/**
 * The edition's top local stories for Today's briefing rows ("Top local briefs around you", CONTRACT §3.5): the front
 * page's first `count`, without muted topics or posts the person hid. [{ story_id, post_id, headline, topic_label,
 * source_count, link, thumbnail }] (`thumbnail` the story's first picture, { url, credit } or null: CONTRACT §7b).
 */
function topLocal(edition, { muted = new Set(), town = null, hiddenPostIds = new Set(), count = 2 } = {}) {
  if (!edition) return [];
  return frontPage(edition, muted, town, (story) => visible(story, muted) && !hiddenPostIds.has(story.post_id)).main
    .slice(0, count)
    .map((story) => ({
      story_id: story.id,
      post_id: story.post_id || null,
      headline: story.headline,
      topic_label: storyTopicLabel(primaryTopic(story.topics || [], story.headline)) || 'Local news',
      source_count: Math.max(Number(story.source_count) || 0, (edition.sources.get(story.id) || []).length, 1),
      link: `/app/today/around/${story.id}`,
      thumbnail: storyThumbnail(edition.sources.get(story.id) || []),
    }));
}

function editionPostIds(edition, muted, town = null) {
  if (!edition) return [];
  const { main, across } = frontPage(edition, muted, town);
  return [...main, ...across, ...edition.upcoming.slice(0, UPCOMING).map(({ story }) => story)]
    .map((story) => story.post_id).filter(Boolean);
}

/**
 * The `magazine` object (CONTRACT §3.2) for one read: `muted` the person's muted topics, `postsById` the cards' posts
 * as they see them (a story whose post they can't see — hidden, removed — is left out; with `postsOk` false nothing
 * is left out and cards carry no post), `viewerPoint` where they read from (for a map's distance).
 */
function magazineFor(edition, { muted = new Set(), postsById = new Map(), postsOk = true, viewerPoint = null, town = null, now = Date.now() }) {
  const card = (story) => storyCard(story, edition.sources.get(story.id) || [], {
    post: postsById.get(story.post_id) || null, viewerPoint, timeZone: edition.timeZone,
  });
  const shown = (story) => visible(story, muted) && (!postsOk || postsById.has(story.post_id));
  const { main, across } = frontPage(edition, muted, town, shown);
  // The person's own town names the edition ("Camas, WA Edition"); without one, the edition's place does.
  const placeLabel = town || edition.placeLabel;
  const lead = main[0] || null;
  const rows = main.slice(1, FRONT_STORIES + 1);
  const upcoming = edition.upcoming.filter(({ story }) => !postsOk || postsById.has(story.post_id)).slice(0, UPCOMING)
    .map(({ story, action, item }) => ({
      id: story.id,
      story_id: story.id,
      post_id: story.post_id || null,
      title: action.title || story.headline,
      // The venue as a card says it ("Papa Pete's Pizza, Ridgefield"); the calendar entry keeps the whole LOCATION.
      place_label: shortPlace(action.place_label ? cleanPlace(action.place_label) : null, {
        homeTown: String(placeLabel || '').split(',')[0].trim() || null,
        calendarTown: calendarTownOf(item.source || (edition.sources.get(story.id) || [])[0]?.outlet_name),
      }),
      // The whole LOCATION, as the story's action item has it, for "+ Cal" (CONTRACT §3.2, coordinator 2026-12-03).
      location: action.place_label || null,
      starts_at: action.starts_at,
      ends_at: action.ends_at || null,
      all_day: Boolean(action.all_day),
      timezone: action.timezone || edition.timeZone,
      source_name: String(item.source || (edition.sources.get(story.id) || [])[0]?.outlet_name || ''),
      url: httpUrl(action.url) || httpUrl(item.url),
      // The listing's story's first picture, as its card has it (CONTRACT §7b), or null.
      thumbnail: storyThumbnail(edition.sources.get(story.id) || []),
    }));
  const total = edition.local.filter((story) => visible(story, muted)).length + edition.state.filter((story) => visible(story, muted)).length
    + (edition.roads || []).filter((story) => visible(story, muted)).length
    + (edition.weather || []).filter((story) => visible(story, muted)).length;
  const onFront = (lead ? 1 : 0) + rows.length + across.length;
  return {
    edition_label: `${placeLabel} Edition`,
    place_label: placeLabel,
    date_label: dateLabel(now, edition.timeZone),
    state_code: edition.stateCode,
    state_label: edition.stateLabel,
    topics: topicChips(edition, muted),
    muted_topics: STORY_TOPIC_IDS.filter((id) => muted.has(id)),
    alert: alertFor(edition.alerts, viewerPoint || edition.point),
    lead: lead ? card(lead) : null,
    stories: rows.map(card),
    upcoming,
    across_state: across.map(card),
    coverage: edition.coverage,
    next: total > onFront || edition.olderExists ? CURSOR_PREFIX : null,
  };
}

/** The ids of the stories on the front page for these mutes (Earlier leaves them out). */
function frontIds(edition, muted, postsById = null, town = null) {
  const shown = (story) => visible(story, muted) && (!postsById || postsById.has(story.post_id));
  const { main, across } = frontPage(edition, muted, town, shown);
  return new Set([...main, ...across].map((story) => story.id));
}

// ---------------------------------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------------------------------

function encodeCursor(story) {
  return `${CURSOR_PREFIX}${Buffer.from(JSON.stringify([story.published_at, story.id])).toString('base64url')}`;
}

function decodeCursor(text) {
  if (typeof text !== 'string' || !text.startsWith(CURSOR_PREFIX) || text.length > 240) return null;
  if (text === CURSOR_PREFIX) return null;
  try {
    const [at, id] = JSON.parse(Buffer.from(text.slice(CURSOR_PREFIX.length), 'base64url').toString('utf8'));
    return Number.isFinite(Date.parse(at)) && UUID.test(id) ? { at: new Date(at).toISOString(), id } : null;
  } catch {
    return null;
  }
}

/**
 * One page of a list behind the first page, as stories: { stories: [story rows], next, sources }. `list` is 'all'
 * (Earlier: every story not on the front page, newest first), 'talked' (`talkedPostIds`, in their order), 'events'
 * (coming listings, soonest first) or a topic (new or old id; its stories, newest first). Muted topics are left out;
 * a list of only muted topics is empty.
 */
async function listStories(edition, { list, before = null, muted = new Set(), excludeIds = new Set(), talkedPostIds = [], now = Date.now() }) {
  const keys = [...edition.localKeys, ...(edition.stateKey ? [edition.stateKey] : [])];
  if (!keys.length) return { stories: [], next: null, sources: new Map() };
  const mutedList = [...muted];
  if (list === TALKED) {
    if (!talkedPostIds.length) return { stories: [], next: null, sources: new Map() };
    const { data, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
      .in('post_id', talkedPostIds.slice(0, 100));
    if (error) throw error;
    const order = new Map(talkedPostIds.map((id, index) => [id, index]));
    const shown = (data || []).filter((story) => visible(story, muted))
      .sort((a, b) => order.get(a.post_id) - order.get(b.post_id));
    const sources = await sourcesOf(shown.map((story) => story.id));
    followAnchorsLater(shown, sources);
    return { stories: shown.filter(sourced(sources)), next: null, sources };
  }
  if (list === 'events') {
    const from = typeof before === 'string' && before.startsWith(EVENT_CURSOR_PREFIX)
      ? Math.max(0, Number.parseInt(before.slice(EVENT_CURSOR_PREFIX.length), 10) || 0) : 0;
    const { data, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
      .in('geo_key', keys).like('cluster_key', 'event:%')
      .gte('published_at', new Date(now - TOPIC_WINDOW_MS).toISOString())
      .order('published_at', { ascending: false }).limit(500);
    if (error) throw error;
    // One card per recurring listing, at its next date, as on the Coming up shelf: a library's weekly storytime or a
    // four-day book sale is one listing, not four cards with the same name. Two towns' "City Council Meeting" are two
    // listings (their places differ).
    const once = new Set();
    const fold = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    // Soonest first; events under way after the new ones, the soonest to end first.
    const when = (story) => {
      const action = story.brief_json.action_item;
      return underWay(action, now) ? [1, Date.parse(action.ends_at)] : [0, Date.parse(action.starts_at)];
    };
    const coming = onePerKey(data || [])
      .filter((story) => listedNow(story.brief_json?.action_item, now) && forThePublic(story))
      .sort((a, b) => (when(a)[0] - when(b)[0]) || (when(a)[1] - when(b)[1]))
      .filter((story) => {
        const action = story.brief_json.action_item;
        const key = `${story.geo_key}|${fold(action.title || story.headline)}|${fold(action.place_label)}`;
        if (once.has(key)) return false;
        once.add(key);
        return true;
      });
    const slice = coming.slice(from, from + PAGE_SIZE);
    const sources = await sourcesOf(slice.map((story) => story.id));
    followAnchorsLater(slice, sources);
    return {
      stories: slice.filter(sourced(sources)),
      next: from + PAGE_SIZE < coming.length ? `${EVENT_CURSOR_PREFIX}${from + PAGE_SIZE}` : null,
      sources,
    };
  }
  const topics = list === ALL ? null : (LIST_TOPICS[list] || []).filter((topic) => !muted.has(topic));
  if (topics && !topics.length) return { stories: [], next: null, sources: new Map() };
  const cursor = decodeCursor(before);
  const exclude = [...excludeIds].slice(0, 60);
  let query = supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
    .in('geo_key', keys).not('cluster_key', 'like', 'event:%');
  if (topics) query = query.overlaps('topics', topics);
  if (mutedList.length) query = query.not('topics', 'ov', `{${mutedList.join(',')}}`);
  if (cursor) query = query.or(`published_at.lt.${cursor.at},and(published_at.eq.${cursor.at},id.lt.${cursor.id})`);
  if (exclude.length) query = query.not('id', 'in', `(${exclude.join(',')})`);
  const { data, error } = await query.order('published_at', { ascending: false }).order('id', { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (error) throw error;
  const rows = data || [];
  const page = rows.slice(0, PAGE_SIZE);
  const sources = await sourcesOf(page.map((story) => story.id));
  followAnchorsLater(page, sources);
  return {
    stories: onePerKey(page).filter(sourced(sources)),
    next: rows.length > PAGE_SIZE && page.length ? encodeCursor(page[page.length - 1]) : null,
    sources,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// One story
// ---------------------------------------------------------------------------------------------------------------

/** A story by its id, its anchor post's id, one of its items' post ids, or its slug. */
async function findStory(key) {
  const text = String(key || '').trim();
  if (UUID.test(text)) {
    const id = text.toLowerCase();
    const [byId, byPost] = await Promise.all([
      supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('id', id).maybeSingle(),
      supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('post_id', id).maybeSingle(),
    ]);
    if (byId.error) throw byId.error;
    if (byPost.error) throw byPost.error;
    if (byId.data || byPost.data) return byId.data || byPost.data;
    // Another outlet's post about the same story (one item of the cluster): its item's row names the story.
    const { data: post } = await supabaseAdmin.from('Post').select('id, origin, post_metadata').eq('id', id).maybeSingle();
    const itemId = post?.origin === 'curator' ? post?.post_metadata?.around_you?.item : null;
    if (!itemId || !UUID.test(String(itemId))) return null;
    const [queue, source] = await Promise.all([
      supabaseAdmin.from('seeder_content_queue').select('story_id').eq('id', itemId).maybeSingle(),
      supabaseAdmin.from('around_you_story_sources').select('story_id').eq('queue_row_id', itemId).limit(1).maybeSingle(),
    ]);
    const storyId = queue.data?.story_id || source.data?.story_id;
    if (!storyId) return null;
    const { data, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('id', storyId).maybeSingle();
    if (error) throw error;
    return data || null;
  }
  if (SLUG.test(text)) {
    const { data, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('slug', text).maybeSingle();
    if (error) throw error;
    return data || null;
  }
  return null;
}

// The next story either way among the same place's, for a story opened from a link: newer is previous, older next.
async function neighbours(story) {
  const event = isEventStory(story);
  const base = () => {
    let query = supabaseAdmin.from('around_you_stories').select('id, headline, published_at').eq('geo_key', story.geo_key);
    query = event ? query.like('cluster_key', 'event:%') : query.not('cluster_key', 'like', 'event:%');
    return query;
  };
  const [newer, older] = await Promise.all([
    base().or(`published_at.gt.${story.published_at},and(published_at.eq.${story.published_at},id.gt.${story.id})`)
      .order('published_at', { ascending: true }).order('id', { ascending: true }).limit(1),
    base().or(`published_at.lt.${story.published_at},and(published_at.eq.${story.published_at},id.lt.${story.id})`)
      .order('published_at', { ascending: false }).order('id', { ascending: false }).limit(1),
  ]);
  const pick = (answer) => {
    const row = (answer.data || [])[0];
    return row ? { id: row.id, headline: row.headline } : null;
  };
  return { prev_story: pick(newer), next_story: pick(older) };
}

// The brief as the reader gets it; with the story's listed `sources`, without citations whose source was left out.
function briefOut(story, sources = null) {
  if (story.brief_status !== 'ready' || !story.brief_json) return null;
  const brief = sources ? briefWithSources(story.brief_json, sources) : story.brief_json;
  return {
    in_15_seconds: Array.isArray(brief.in_15_seconds) ? brief.in_15_seconds : [],
    sections: Array.isArray(brief.sections) ? brief.sections.map((section) => ({
      heading: String(section.heading || ''), paragraphs: Array.isArray(section.paragraphs) ? section.paragraphs : [],
    })) : [],
    key_facts: Array.isArray(brief.key_facts) ? brief.key_facts : [],
    action_item: safeAction(brief.action_item),
    read_minutes: Number(brief.read_minutes) || 1,
  };
}

/**
 * One story for the Story Reader (CONTRACT §3.3): { story, brief, timeline, sources, prev_story, next_story }, or
 * null when there is none for `key`. `readPost(postId)` returns the anchor post as the viewer sees it (or null).
 * A story without a brief gets one now (services/aroundYou/briefGenerator.js).
 */
// `waitMs`: how long a reader waits for a brief being written (?wait=1).
async function readStory(key, { readPost = async () => null, waitMs = 0 } = {}) {
  let story = await findStory(key);
  if (!story) return null;
  const sourcesById = await sourcesOf([story.id]);
  const sources = sourcesById.get(story.id) || [];
  followAnchorsLater([story], sourcesById);
  // Every source behind it was left out: there is no story to open until one is approved again.
  if (!sources.length) return null;
  if (story.brief_status !== 'ready') {
    // Opening a story starts its brief (once, however many open it); ?wait=1 holds the answer up to `waitMs` for it,
    // otherwise the reader gets the story as it is and asks again.
    const opened = story;
    const making = ensureBrief(opened, sources, { waitMs }).catch((err) => {
      logger.warn('Around you: a brief could not be made', { story: opened.id, error: err.message });
      return opened;
    });
    if (waitMs > 0) {
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
      const made = await Promise.race([making, late]);
      clearTimeout(timer);
      if (made) story = made;
    }
  } else {
    // A ready brief that is only the facts (written before a brief could be) is written over in the background.
    ensureBrief(story, sources).catch(() => {});
  }
  const [post, around] = await Promise.all([
    story.post_id ? readPost(story.post_id).catch(() => null) : null,
    neighbours(story).catch(() => ({ prev_story: null, next_story: null })),
  ]);
  // A left-out source's entries leave the timeline, and its citations the brief, until the brief is written again.
  const timeline = timelineWithSources(story.timeline_json, sources).map((entry) => ({
    at: entry.at, label: entry.label, summary: entry.summary, citation_indexes: entry.citation_indexes || [],
  }));
  return {
    story: storyCard(story, sources, { post }),
    brief: briefOut(story, sources),
    timeline,
    sources: sources.map(sourceDto).filter(Boolean),
    ...around,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Mutes
// ---------------------------------------------------------------------------------------------------------------

function preferencesOf(muted) {
  return {
    muted_topics: STORY_TOPIC_IDS.filter((id) => muted.has(id)),
    topics: STORY_TOPICS.map((topic) => ({ id: topic.id, label: topic.label, mutable: MUTABLE_TOPICS.includes(topic.id) })),
  };
}

async function readMutedTopics(userId) {
  const { data, error } = await supabaseAdmin.from('PostMute').select('muted_entity_id')
    .eq('user_id', userId).eq('muted_entity_type', 'topic').eq('surface', SURFACE);
  if (error) throw error;
  return new Set((data || []).map((row) => row.muted_entity_id).filter((topic) => MUTABLE_TOPICS.includes(topic)));
}

/** Replaces a person's Around you topic mutes with `topics` (only mutable topics count). Returns the new set. */
async function writeMutedTopics(userId, topics) {
  const wanted = new Set((topics || []).filter((topic) => MUTABLE_TOPICS.includes(topic)));
  const now = await readMutedTopics(userId);
  const add = [...wanted].filter((topic) => !now.has(topic));
  const remove = [...now].filter((topic) => !wanted.has(topic));
  if (remove.length) {
    const { error } = await supabaseAdmin.from('PostMute').delete()
      .eq('user_id', userId).eq('muted_entity_type', 'topic').eq('surface', SURFACE).in('muted_entity_id', remove);
    if (error) throw error;
  }
  if (add.length) {
    const { error } = await supabaseAdmin.from('PostMute').insert(add.map((topic) => ({
      user_id: userId, muted_entity_type: 'topic', muted_entity_id: topic, surface: SURFACE,
    })));
    // A second device muting the same topic at the same moment is the same mute.
    if (error && error.code !== '23505') throw error;
  }
  return readMutedTopics(userId);
}

// ---------------------------------------------------------------------------------------------------------------
// Briefs ahead of time
// ---------------------------------------------------------------------------------------------------------------

/**
 * The stories whose briefs the hourly batch writes for a region someone read in the last week: its front page's top
 * stories and every story several outlets carry, still without a written brief. [{ story, sources }], most important
 * first.
 */
async function eagerCandidates(region, now = Date.now()) {
  const bucket = bucketOfRegion(region);
  const keys = [...new Set([bucket.geo_key, `region:${region.region}`])];
  const since = new Date(now - FRONT_WINDOW_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
    .in('geo_key', keys)
    .or(`published_at.gte.${since},updated_at.gte.${since}`)
    .not('cluster_key', 'like', 'event:%')
    .order('published_at', { ascending: false })
    .limit(150);
  if (error) throw error;
  const stories = data || [];
  const [sources, feeds] = await Promise.all([
    sourcesOf(stories.map((story) => story.id)),
    supabaseAdmin.from('seeder_sources').select('source_id, topic, source_type').eq('region', region.region),
  ]);
  // The front page leaves out stories only a topic feed carried; so does its batch.
  const topicFeeds = new Set((feeds.data || []).filter((row) => row.topic && String(row.source_type || 'rss') === 'rss')
    .map((row) => row.source_id));
  const eligible = (story) => (sources.get(story.id) || []).some((source) => !topicFeeds.has(source.source_id));
  const ranked = withLead(stories.filter(eligible)
    .map((story) => ({ story, score: frontScore(story, sources.get(story.id) || [], now) }))
    .sort((a, b) => b.score - a.score)
    .map(({ story }) => story));
  const unwritten = (story) => story.brief_status !== 'ready' || story.brief_json?.model === 'facts-only';
  const chosen = new Map();
  // In front-page order: the lead and the first rows first, so what people see first is written first.
  ranked.slice(0, EAGER_TOP).forEach((story, rank) => { if (unwritten(story)) chosen.set(story.id, { story, rank }); });
  stories.forEach((story) => {
    if (Number(story.source_count) >= 2 && unwritten(story) && !chosen.has(story.id) && (sources.get(story.id) || []).length) {
      chosen.set(story.id, { story, rank: EAGER_TOP });
    }
  });
  return [...chosen.values()].map(({ story, rank }) => ({ story, rank, sources: sources.get(story.id) || [] }));
}

module.exports = {
  topLocal,
  leftOutSources,
  quakeMagnitude,
  quakeId,
  epicenterIn,
  QUAKE_PLACED_FROM,
  roadworkWhen,
  eagerCandidates,
  SURFACE,
  CURSOR_PREFIX,
  editionFor,
  magazineFor,
  editionPostIds,
  frontIds,
  mutedFrom,
  listStories,
  findStory,
  readStory,
  sourcesOf,
  followAnchorPictures,
  preferencesOf,
  readMutedTopics,
  writeMutedTopics,
  storyTopicLabel,
};
