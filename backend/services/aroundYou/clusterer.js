/**
 * Around you's story clusterer (AYM, December 2, 2026). The fetcher keeps every outlet's item about an event
 * (seeder_content_queue); this puts the items about one event into one story (around_you_stories), with every outlet's
 * item kept as one of its sources (around_you_story_sources, which outlive the queue's purges):
 *
 * - Items are filed by place: a state outlet's (rss:state_xx) under its state ('state:WA'), every other under its
 *   region's geo_key (a legacy region without one under 'region:<id>').
 * - Within a place, an item joins a story when its headline (and, for a close call, the outlet's summary) is about the
 *   same event as one of the story's items within 72 hours (services/aroundYou/storyMatch.js). A later item that
 *   updates a story within 7 days joins it too, under a stricter test, and adds a dated entry to its living timeline.
 * - A story keeps one anchor Post: the curator post of its earliest item (aroundYouService's postIdFor), so its
 *   reactions, replies and saves stay with it. An item whose post isn't made yet waits for the next pass.
 * - A calendar event is a story of its own (one per listing), ready at once: its brief is the listing's facts.
 * - A story that gains a source is marked for a new brief (brief_status 'pending'); its id, slug, post and thread stay.
 *
 * Runs where the posts are made: on a page build (services/aroundYouService.js readPage) and in the hourly history
 * pass (archivePass). Only items not yet clustered are looked at, so a quiet hour costs nothing. No model.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { featuresOf, weightsOf, sameEvent } = require('./storyMatch');
const { storyTopicsOf, capTopics } = require('./topics');
const { kindOf, webLink, plainText } = require('./sections');
const {
  uuidFrom, slugify, bucketOfRegion, stateBucket, hostOf, rightsOfSource, accessOf, storyRights, isEventStory,
  isRoadStory, dateParts, roadDates, routeName,
} = require('./storyDto');

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SAME_EVENT_MS = 72 * HOUR_MS;
const LIVING_MS = 7 * DAY_MS;
// A source this much later than the timeline's latest entry is a new entry; sooner, it joins that entry.
const TIMELINE_GAP_MS = 3 * HOUR_MS;
const MAX_SOURCES = 12;
const MAX_TIMELINE = 12;
const NEWS_SECTIONS = new Set(['headlines', 'around_town', 'across_state', 'more']);
// Not stories, whatever a page shows: a paper's vital statistics and death notices, readers' letters.
const NOT_A_STORY = /^\s*(vital statistics|death notices?|obituar(y|ies)|readers?'? respond|letters?( to the editor)?|in memoriam)\b/i;
const STORY_COLUMNS = 'id, post_id, cluster_key, geo_tier, geo_key, region, state_code, city_slug, place_label, slug, '
  + 'rights_tier, headline, dek, brief_status, brief_json, timeline_json, hero_kind, hero_json, topics, is_sensitive, '
  + 'source_count, importance_score, published_at, brief_updated_at, created_at, updated_at';
const SOURCE_COLUMNS = 'id, story_id, citation_index, queue_row_id, source_id, outlet_name, outlet_domain, access, '
  + 'original_title, original_url, thumbnail_url, published_at, added_at';

// One clustering of a place at a time in this process: the page build and the hourly pass may meet.
const running = new Map();

function chunks(list, size = 100) {
  const out = [];
  for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
  return out;
}

function sha1(text) {
  return createHash('sha1').update(String(text)).digest('hex');
}

// A link as the same story is known by, whatever tracking the feed added.
function normalLink(link) {
  try {
    const url = new URL(String(link));
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|cmpid|ref$|src$)/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.replace(/^www\./, '').toLowerCase();
    return url.toString().replace(/\/$/, '');
  } catch {
    return String(link || '');
  }
}

/** When the outlet published an item: its own time when the fetcher kept it, otherwise when the fetcher first saw it. */
function publishedAt(row, item) {
  const seen = Date.parse(item?.seen_at) || Date.parse(row?.created_at) || Date.parse(row?.fetched_at) || Date.now();
  const own = Date.parse(row?.published_at);
  // An outlet's time a month before the fetcher saw the item, or in the future, is a feed's mistake.
  if (Number.isFinite(own) && own <= seen + HOUR_MS && seen - own <= 30 * DAY_MS) return own;
  return seen;
}

// "Toddler Storytime · Wednesday, Dec 2, 10:30 AM" → "Toddler Storytime".
function eventTitle(title) {
  return String(title || '').replace(/\s+·\s+(mon|tues|wednes|thurs|fri|satur|sun)day,\s.*$/i, '').trim() || title;
}

// "At Camas Public Library, 625 NE 4th Ave. From Camas Public Library." → the event's place (AYM-SOURCES' calendar rows).
function eventPlace(row) {
  const match = /^\s*At (.{2,400}?)\.\s+From\s/i.exec(String(row?.raw_body || ''));
  return match ? cleanPlace(match[1]) : null;
}

// A calendar's place as plain words: some calendars send HTML ("<p>Manor City Hall</p>") or a styled paragraph.
function cleanPlace(text) {
  const plain = plainText(text).replace(/\s+-\s+-\s+/g, ' - ').replace(/^[\s,–—-]+|[\s,–—-]+$/g, '');
  return plain && plain.length <= 140 && !/[<>{}]|font-|rgb\(/i.test(plain) ? plain : null;
}

function eventAction(item, row, region) {
  const start = Date.parse(row?.scheduled_for);
  if (!Number.isFinite(start)) return null;
  const allDay = !/\d{1,2}(:\d{2})?\s?(am|pm)\b/i.test(String(item.title || ''));
  return {
    kind: 'event',
    title: eventTitle(item.title),
    starts_at: new Date(start).toISOString(),
    ends_at: null,
    all_day: allDay,
    timezone: region?.timezone || 'America/Los_Angeles',
    place_label: eventPlace(row),
    detail: null,
    url: item.url || null,
  };
}

// A road project's name, dates and closure action, from its row: "014: Contract - XE3708 Cape Horn area" with
// "Started Nov 29; ends Dec 2, 2026." → "SR 14: Cape Horn area", Nov 29 – Dec 2.
function roadOf(item, row, region) {
  const title = String(item.title || '');
  const match = /^0*(\d{1,3}[A-Z]?):\s*(?:contract\s*-\s*\S+\s*)?(.*)$/i.exec(title);
  const route = match ? routeName(match[1], region?.state) : null;
  const where = match ? match[2].trim() : '';
  const name = route ? `${route}${where ? `: ${where}` : ' roadwork'}` : title;
  const zone = region?.timezone || 'America/Los_Angeles';
  const { start, end } = roadDates(item.summary || row.raw_body, zone);
  return {
    name,
    route,
    where: where || null,
    when: item.summary || null,
    action: start || end ? {
      kind: 'closure',
      title: `${name} roadwork`.replace(/ roadwork roadwork$/, ' roadwork'),
      starts_at: start || end,
      ends_at: start && end && end > start ? end : null,
      all_day: true,
      timezone: zone,
      place_label: where || null,
      detail: item.summary || null,
      url: item.url || null,
    } : null,
  };
}

/** The facts of a road project as a brief: where, when, who reports it. Ready at once; no model writes it. */
function roadBrief(road, outlet, now) {
  const host = outlet || 'The state transportation department';
  return {
    in_15_seconds: [
      `${road.name}: ${road.when || 'road work is listed'} [1]`.replace(/\.\s*\[1\]$/, ' [1]'),
      `${host} lists this work zone in the national work zone registry [1].`,
      'Check the department\'s traffic map before you drive.',
    ],
    sections: [{ heading: 'The work zone', paragraphs: [`${host} lists road work on ${road.name}. ${road.when || ''} [1]`.replace(/\s+\[1\]$/, ' [1]')] }],
    key_facts: [
      ...(road.route ? [{ label: 'Road', value: road.route }] : []),
      ...(road.where ? [{ label: 'Where', value: road.where }] : []),
      ...(road.when ? [{ label: 'When', value: road.when.replace(/\.$/, '') }] : []),
      { label: 'Listed by', value: host },
    ].slice(0, 4),
    action_item: road.action,
    read_minutes: 1,
    model: 'official-data',
    generated_at: new Date(now).toISOString(),
  };
}

/** The facts of a calendar listing as a brief: what, when, who lists it. Ready at once; no model writes it. */
function eventBrief(action, outlet, now) {
  const when = dateParts(action.starts_at, action.timezone);
  const at = action.all_day ? when.day : `${when.day}, ${when.time}`;
  const host = outlet || 'A local calendar';
  return {
    in_15_seconds: [
      `${action.title} is ${action.all_day ? 'on' : 'at'} ${at}.`,
      `${host} lists it on its public calendar [1].`,
      'Add it to your calendar, or open the listing for details.',
    ],
    sections: [{ heading: 'The listing', paragraphs: [`${host} lists ${action.title} on ${at} [1].`] }],
    key_facts: [{ label: 'When', value: at }, { label: 'Listed by', value: host }],
    action_item: action,
    read_minutes: 1,
    model: 'calendar',
    generated_at: new Date(now).toISOString(),
  };
}

function importanceOf(story) {
  if (isEventStory(story)) return 0.5;
  if (isRoadStory(story)) return 0.6;
  const outlets = new Set((story.sources || []).map((source) => source.outlet_name)).size || 1;
  const official = (story.sources || []).some((source) => source.access === 'official');
  const entries = Array.isArray(story.timeline_json) ? story.timeline_json.length : 0;
  return Math.round((outlets + (official ? 0.6 : 0) + (story.own ? 0.4 : 0) + (entries > 1 ? 0.2 : 0)
    + (story.topicFeedOnly ? -1 : 0)) * 100) / 100;
}

function relabel(timeline) {
  return timeline
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-MAX_TIMELINE)
    .map((entry, index) => ({ ...entry, label: index === 0 ? 'First reported' : (entry.label === 'First reported' ? 'Update' : entry.label) }));
}

// A source joins the timeline: with the entry it is within three hours of, or as a new dated entry.
function addToTimeline(timeline, at, summary, citation) {
  const entries = Array.isArray(timeline) ? timeline.map((entry) => ({ ...entry, citation_indexes: [...(entry.citation_indexes || [])] })) : [];
  const near = entries.find((entry) => Math.abs(Date.parse(entry.at) - at) < TIMELINE_GAP_MS);
  if (near) {
    if (!near.citation_indexes.includes(citation)) near.citation_indexes.push(citation);
    if (at < Date.parse(near.at)) near.at = new Date(at).toISOString();
    return relabel(entries);
  }
  entries.push({ at: new Date(at).toISOString(), label: 'Update', summary, citation_indexes: [citation] });
  return relabel(entries);
}

// 'around_you_only:crime' → ['crime'], 'around_you_only:politics' → ['government'] (the old lists' id for politics).
function calmTopic(row) {
  const match = /^around_you_only:(crime|politics)$/.exec(String(row?.failure_reason || ''));
  if (!match) return [];
  return [match[1] === 'politics' ? 'government' : 'crime'];
}

// An item as the clusterer weighs it.
function entryOf(item, sectionId, row, region, sourceRow, now) {
  const kind = kindOf(row);
  const link = webLink(row.source_url) || item.url;
  const isEvent = sectionId === 'events';
  // A state road project (the feeds job's work-zone rows): a story of its own, from public DOT data.
  const isRoad = sectionId === 'roads' && kind === 'roadwork';
  const bucket = String(row.source || '').startsWith('rss:state_') && region?.state
    ? stateBucket(region.state) : bucketOfRegion(region);
  const rights = isRoad ? 'civic_full' : rightsOfSource(sourceRow, link);
  return {
    itemId: item.id,
    postId: item.post_id,
    title: item.title,
    summary: item.summary || null,
    url: link,
    urlKey: normalLink(link),
    sourceId: row.source,
    outlet: item._outlet || String(item.source || '').replace(/\s+\(subscription\)$/, '') || hostOf(link) || 'Local outlet',
    access: isRoad ? 'official' : accessOf(sourceRow, rights),
    rights,
    // The fetcher's calm-policy reason names the topic it kept the item for ('around_you_only:crime').
    legacyTopics: [...(item._topics || []), ...calmTopic(row)],
    topicFeed: Boolean(sourceRow?.topic) && kind === 'rss',
    own: Boolean(item._own),
    thumbnail: Array.isArray(row.media_urls) ? (row.media_urls.find((link2) => /^https:\/\//.test(String(link2))) || null) : null,
    at: publishedAt(row, item),
    isEvent,
    isRoad,
    road: isRoad ? roadOf(item, row, region) : null,
    action: isEvent ? eventAction(item, row, region) : null,
    bucket,
    region,
    features: featuresOf({ title: item.title, summary: item.summary }),
    now,
  };
}

function sourceRowOf(story, entry, citation) {
  return {
    story_id: story.id,
    citation_index: citation,
    queue_row_id: entry.itemId,
    source_id: entry.sourceId,
    outlet_name: entry.outlet,
    outlet_domain: hostOf(entry.url),
    access: entry.access,
    original_title: entry.title,
    original_url: entry.url,
    thumbnail_url: entry.thumbnail,
    published_at: new Date(entry.at).toISOString(),
  };
}

function newStory(entry) {
  const { bucket } = entry;
  // Road projects share their state's map link, so a project is known by its source and title.
  const clusterKey = entry.isRoad ? `road:${sha1(`${entry.sourceId}|${entry.title}`)}`
    : `${entry.isEvent ? 'event' : 'news'}:${sha1(entry.isEvent
      ? `${entry.urlKey}|${entry.action?.starts_at || ''}|${entry.title}` : entry.urlKey || entry.itemId)}`;
  const id = uuidFrom(`pantopus:around-you-story:v1:${bucket.geo_key}:${clusterKey}`);
  const headline = entry.isRoad ? entry.road.name
    : entry.isEvent ? (entry.action?.title || eventTitle(entry.title)) : entry.title;
  const { topics: found, isSensitive } = storyTopicsOf({
    legacyTopics: entry.legacyTopics, titles: [entry.title], kind: entry.isEvent ? 'event' : null,
  });
  const topics = entry.isRoad ? ['roads'] : found;
  const story = {
    id,
    post_id: entry.postId,
    cluster_key: clusterKey,
    geo_tier: bucket.geo_tier,
    geo_key: bucket.geo_key,
    region: entry.region?.region || null,
    state_code: bucket.state_code,
    city_slug: bucket.city_slug,
    place_label: bucket.place_label,
    slug: `${slugify(headline) || 'story'}-${id.slice(0, 8)}`,
    rights_tier: storyRights([entry.rights]),
    headline,
    dek: entry.isEvent ? null : (entry.isRoad ? entry.road.when : entry.summary),
    brief_status: 'pending',
    brief_json: null,
    timeline_json: entry.isEvent || entry.isRoad ? [] : [{
      at: new Date(entry.at).toISOString(), label: 'First reported', summary: entry.title, citation_indexes: [1],
    }],
    hero_kind: 'typography',
    hero_json: null,
    topics,
    is_sensitive: isSensitive,
    source_count: 1,
    published_at: new Date(entry.at).toISOString(),
    // In memory only.
    isNew: true,
    own: entry.own,
    topicFeedOnly: entry.topicFeed,
    sources: [],
    members: [{ at: entry.at, sourceId: entry.sourceId, features: entry.features, title: entry.title }],
    newSources: [],
    rowIds: [entry.itemId],
  };
  if (entry.isEvent && entry.action) {
    story.brief_status = 'ready';
    story.brief_json = eventBrief(entry.action, entry.outlet, entry.now);
    story.brief_updated_at = new Date(entry.now).toISOString();
    story.hero_kind = 'stat';
  }
  if (entry.isRoad) {
    story.brief_status = 'ready';
    story.brief_json = roadBrief(entry.road, entry.outlet, entry.now);
    story.brief_updated_at = new Date(entry.now).toISOString();
    story.hero_kind = 'stat';
  }
  const source = sourceRowOf(story, entry, 1);
  story.sources.push(source);
  story.newSources.push(source);
  story.importance_score = importanceOf(story);
  return story;
}

function joinStory(story, entry) {
  story.rowIds.push(entry.itemId);
  if (story.sources.some((source) => normalLink(source.original_url) === entry.urlKey)) return;
  story.members.push({ at: entry.at, sourceId: entry.sourceId, features: entry.features, title: entry.title });
  if (story.sources.length >= MAX_SOURCES) return;
  const citation = story.sources.reduce((max, source) => Math.max(max, Number(source.citation_index) || 0), 0) + 1;
  const source = sourceRowOf(story, entry, citation);
  story.sources.push(source);
  story.newSources.push(source);
  story.source_count = story.sources.length;
  story.timeline_json = addToTimeline(story.timeline_json, entry.at, entry.title, citation);
  if (entry.at < Date.parse(story.published_at)) story.published_at = new Date(entry.at).toISOString();
  // The newest report names the story until a brief does: a strike's "tentative deal" over its first "talks go on".
  const newest = story.members.every((member) => member.at <= entry.at);
  if (newest) {
    story.headline = entry.title;
    if (entry.summary) story.dek = entry.summary;
  }
  const { topics, isSensitive } = storyTopicsOf({
    legacyTopics: entry.legacyTopics, titles: story.members.map((member) => member.title),
  });
  story.topics = capTopics([...(story.topics || []), ...topics]);
  story.is_sensitive = Boolean(story.is_sensitive || isSensitive);
  // The story's rights are its sources' together: an official story stays official only while every source is.
  story.rights_tier = storyRights([story.rights_tier, entry.rights]);
  story.own = story.own || entry.own;
  story.topicFeedOnly = story.topicFeedOnly && entry.topicFeed;
  story.importance_score = importanceOf(story);
  // A brief that doesn't cite this source is due again; reactions, replies, the slug and the post stay.
  if (story.brief_status !== 'generating') story.brief_status = 'pending';
  story.changed = true;
}

// The stories of a place that items from `since` on can still join, with their sources and their items' features.
async function readPlace(geoKey, since) {
  const { data: stories, error } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)
    .eq('geo_key', geoKey).gte('published_at', new Date(since).toISOString())
    .order('published_at', { ascending: true }).limit(1000);
  if (error) throw error;
  const sources = [];
  for (const batch of chunks((stories || []).map((story) => story.id), 100)) {
    const answer = await supabaseAdmin.from('around_you_story_sources').select(SOURCE_COLUMNS).in('story_id', batch)
      .order('citation_index', { ascending: true });
    if (answer.error) throw answer.error;
    sources.push(...(answer.data || []));
  }
  const byStory = new Map();
  for (const source of sources) {
    if (!byStory.has(source.story_id)) byStory.set(source.story_id, []);
    byStory.get(source.story_id).push(source);
  }
  return (stories || []).map((story) => {
    const own = byStory.get(story.id) || [];
    return {
      ...story,
      sources: own,
      members: own.map((source) => ({
        at: Date.parse(source.published_at || source.added_at),
        sourceId: source.source_id,
        features: featuresOf({ title: source.original_title }),
        title: source.original_title,
      })),
      newSources: [],
      rowIds: [],
      topicFeedOnly: false,
    };
  });
}

// Links already kept as a source of one of this place's stories (an item the fetcher saw again under a new row).
async function storiesByLink(geoKey, links) {
  const found = new Map();
  // Links are long: a few at a time keeps each read's address short.
  for (const batch of chunks([...new Set(links.filter(Boolean))], 15)) {
    const { data, error } = await supabaseAdmin.from('around_you_story_sources')
      .select('story_id, original_url, story:around_you_stories!inner(geo_key)')
      .in('original_url', batch).eq('story.geo_key', geoKey);
    if (error) throw error;
    for (const row of data || []) found.set(normalLink(row.original_url), row.story_id);
  }
  return found;
}

// The anchor posts that exist: a story is made only once its item's post is.
async function existingPosts(ids) {
  const found = new Set();
  for (const batch of chunks([...new Set(ids.filter(Boolean))], 100)) {
    const { data, error } = await supabaseAdmin.from('Post').select('id').in('id', batch);
    if (error) throw error;
    for (const row of data || []) found.add(row.id);
  }
  return found;
}

// A story's updated_at is when it last moved: its newest source's time, never when a pass happened to run (the first
// pass over a week of items would otherwise make every story look new).
function activityOf(story) {
  const times = (story.sources || []).map((source) => Date.parse(source.published_at || source.added_at))
    .concat(Date.parse(story.published_at)).filter(Number.isFinite);
  return new Date(times.length ? Math.max(...times) : Date.now()).toISOString();
}

function storyRow(story) {
  return {
    id: story.id,
    post_id: story.post_id,
    cluster_key: story.cluster_key,
    geo_tier: story.geo_tier,
    geo_key: story.geo_key,
    region: story.region,
    state_code: story.state_code,
    city_slug: story.city_slug,
    place_label: story.place_label,
    slug: story.slug,
    rights_tier: story.rights_tier,
    headline: story.headline,
    dek: story.dek,
    brief_status: story.brief_status,
    brief_json: story.brief_json,
    timeline_json: story.timeline_json,
    hero_kind: story.hero_kind,
    hero_json: story.hero_json,
    topics: story.topics,
    is_sensitive: story.is_sensitive,
    source_count: story.source_count,
    importance_score: story.importance_score,
    published_at: story.published_at,
    brief_updated_at: story.brief_updated_at || null,
    updated_at: activityOf(story),
  };
}

async function writePlace(stories, assigned) {
  const created = stories.filter((story) => story.isNew);
  for (const batch of chunks(created.map(storyRow), 100)) {
    const { error } = await supabaseAdmin.from('around_you_stories').upsert(batch, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
  }
  const sourceRows = stories.flatMap((story) => story.newSources);
  for (const batch of chunks(sourceRows, 200)) {
    const { error } = await supabaseAdmin.from('around_you_story_sources')
      .upsert(batch, { onConflict: 'story_id,original_url', ignoreDuplicates: true });
    if (error) throw error;
  }
  const changed = stories.filter((story) => !story.isNew && story.changed);
  for (const batch of chunks(changed, 20)) {
    const results = await Promise.all(batch.map((story) => supabaseAdmin.from('around_you_stories').update({
      headline: story.headline,
      dek: story.dek,
      source_count: story.source_count,
      importance_score: story.importance_score,
      timeline_json: story.timeline_json,
      topics: story.topics,
      is_sensitive: story.is_sensitive,
      rights_tier: story.rights_tier,
      published_at: story.published_at,
      brief_status: story.brief_status,
      updated_at: activityOf(story),
    }).eq('id', story.id)));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
  const byStory = new Map();
  for (const [rowId, storyId] of assigned) {
    if (!byStory.has(storyId)) byStory.set(storyId, []);
    byStory.get(storyId).push(rowId);
  }
  for (const batch of chunks([...byStory.entries()], 20)) {
    const results = await Promise.all(batch.map(([storyId, rowIds]) => supabaseAdmin.from('seeder_content_queue')
      .update({ story_id: storyId }).in('id', rowIds)));
    const failed = results.find((result) => result.error);
    if (failed) throw failed.error;
  }
}

async function clusterPlace(geoKey, entries) {
  const oldest = Math.min(...entries.map((entry) => entry.at));
  const stories = await readPlace(geoKey, oldest - LIVING_MS);
  const byLink = await storiesByLink(geoKey, entries.map((entry) => entry.urlKey).concat(entries.map((entry) => entry.url)));
  const posts = await existingPosts(entries.map((entry) => entry.postId));
  const weights = weightsOf([
    ...entries.map((entry) => entry.features),
    ...stories.flatMap((story) => story.members.map((member) => member.features)),
  ]);
  const assigned = new Map();
  const storyById = new Map(stories.map((story) => [story.id, story]));
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const known = byLink.get(entry.urlKey) || byLink.get(normalLink(entry.url));
    if (known) {
      assigned.set(entry.itemId, known);
      continue;
    }
    let best = null;
    if (!entry.isEvent && !entry.isRoad) {
      for (const story of storyById.values()) {
        if (isEventStory(story) || isRoadStory(story) || entry.at - Date.parse(story.published_at) > LIVING_MS) continue;
        for (const member of story.members) {
          const gap = Math.abs(entry.at - member.at);
          if (gap > LIVING_MS) continue;
          const strict = gap > SAME_EVENT_MS || member.sourceId === entry.sourceId;
          const match = sameEvent(entry.features, member.features, weights, { strict });
          if (match.same && (!best || match.score > best.score)) best = { story, score: match.score };
        }
      }
    }
    if (best) {
      joinStory(best.story, entry);
      assigned.set(entry.itemId, best.story.id);
      continue;
    }
    // A new story needs its anchor post; without it the item waits for the next pass.
    if (!posts.has(entry.postId)) continue;
    if (entry.isEvent && !entry.action) continue;
    const story = newStory(entry);
    if (storyById.has(story.id)) {
      // Made by another pass already (the same anchor link): this item is that story's.
      assigned.set(entry.itemId, story.id);
      continue;
    }
    storyById.set(story.id, story);
    assigned.set(entry.itemId, story.id);
  }
  await writePlace([...storyById.values()], assigned);
  return assigned;
}

// A region that gained a geo_key (AYM-SOURCES' tiers) takes its stories filed under 'region:<id>' along, once per
// process: a story keeps its id, slug, post and thread.
const refiled = new Set();
async function refile(region) {
  if (!region?.geo_key || region.geo_tier === 'state' || refiled.has(region.region)) return;
  const bucket = bucketOfRegion(region);
  const { error } = await supabaseAdmin.from('around_you_stories')
    .update({ geo_key: bucket.geo_key, geo_tier: bucket.geo_tier })
    .eq('geo_key', `region:${region.region}`);
  if (error) throw error;
  refiled.add(region.region);
}

/**
 * Clusters the items of these sections that aren't in a story yet. `sections` are a page's or the history pass's
 * sections with post ids (their items keep the internal fields buildSections gives them), `rowsById` the queue rows
 * behind them, `regionOfItem` an item id → region id map, `regions` the seeder_config rows and `sourceRows` the
 * seeder_sources rows by source id (region-aware where the caller has them). Returns item id → story id for every item
 * that is in a story, the ones clustered before included. A place that fails is logged and left for the next pass.
 */
async function clusterSections({ sections, rowsById, regionOfItem, regions, sourceRows, now = Date.now() }) {
  const regionById = new Map(regions.map((region) => [region.region, region]));
  await Promise.all(regions.map((region) => refile(region).catch((err) => {
    logger.warn('Around you stories could not be refiled', { region: region.region, error: err.message });
  })));
  const result = new Map();
  const byPlace = new Map();
  for (const section of sections) {
    if (!NEWS_SECTIONS.has(section.id) && section.id !== 'events' && section.id !== 'roads') continue;
    for (const item of section.items) {
      const row = rowsById.get(item.id);
      if (!row || !item.post_id) continue;
      if (row.story_id) {
        result.set(item.id, row.story_id);
        continue;
      }
      if (NOT_A_STORY.test(String(item.title || ''))) continue;
      const region = regionById.get(regionOfItem.get(item.id) || row.region);
      if (!region) continue;
      const sourceRow = sourceRows instanceof Map ? sourceRows.get(row.source) : null;
      const entry = entryOf(item, section.id, row, region, sourceRow, now);
      if (!entry.url) continue;
      if (!byPlace.has(entry.bucket.geo_key)) byPlace.set(entry.bucket.geo_key, []);
      byPlace.get(entry.bucket.geo_key).push(entry);
    }
  }
  for (const [geoKey, entries] of byPlace) {
    const previous = running.get(geoKey) || Promise.resolve();
    const work = previous.catch(() => {}).then(() => clusterPlace(geoKey, entries));
    running.set(geoKey, work);
    try {
      const assigned = await work;
      for (const [itemId, storyId] of assigned) result.set(itemId, storyId);
    } catch (err) {
      logger.warn('Around you stories could not be clustered for a place', { geo_key: geoKey, error: err.message });
    } finally {
      if (running.get(geoKey) === work) running.delete(geoKey);
    }
  }
  return result;
}

module.exports = {
  cleanPlace,
  clusterSections, eventTitle, eventBrief, normalLink, publishedAt, addToTimeline, STORY_COLUMNS, SOURCE_COLUMNS,
  NOT_A_STORY,
};
