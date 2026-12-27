/**
 * Around you's public news pages (AYM, December 2, 2026; CONTRACT.md §3.4): a story with a written Pantopus Brief is
 * public at https://pantopus.com/news/<state>/<city>/<slug>, and a place with at least three of them has a hub page
 * at /news/<state>/<city> ('statewide' for a state's stories). The web renders them from these answers; nothing here
 * reads a session or says anything about who reads.
 *
 * Only what is already public goes out: the story, its brief, its living timeline, its sources (outlets' own titles
 * and links) and its post's counts. A facts-only brief or a calendar listing is never a public page (no padded pages,
 * docs/seo/README.md).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const {
  storyCard, sourceDto, publicPath, briefIsWritten, httpUrl, safeAction, briefWithSources, timelineWithSources,
  storyPictures,
} = require('./storyDto');
const { storyTopicLabel, primaryTopic } = require('./topics');
const { stateName } = require('../../utils/usState');
const { STORY_COLUMNS, SOURCE_COLUMNS } = require('./clusterer');
const { leftOutSources } = require('./magazine');
const { TERMS_FORBID } = require('./stateOutlets');
const { forbiddenLink } = require('./sections');
const { reactionRows } = require('../pulse/reactionRows');
const { reactionSummary } = require('../../utils/postReaction');
const { chatPeopleFrom } = require('../chatPeople');
const { isOwnName } = require('../../serializers/identitySerializers');
const penName = require('../penName');

const PUBLIC_SITE = () => String(process.env.PUBLIC_WEB_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
const HUB_MINIMUM = 3;
const HUB_PAGE = 20;
const INDEXABLE_DAYS = 30;
const SITEMAP_STORIES = 5000;
// The newest stories carry their words in the list (headline, dek, place, topic, published_at) for the web's feeds,
// news sitemap and "latest" lists; the rest are a path and a date. With words on all 5000 the answer passes 2 MB, which
// the web's server cannot keep, so it would ask again on every page.
const SITEMAP_WORDED = 1000;
const PUBLIC_COMMENTS_LIMIT = 40;
const RELATED_STORIES_LIMIT = 4;
const GENERATED_USERNAME = /^user_[a-z0-9_-]+$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE = /^[a-z]{2}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,140}$/;
const CURSOR_PREFIX = 'p1.';
// Briefs no model wrote: the sources' own lines (facts-only), a calendar listing, a state's road-work record.
const UNWRITTEN = ['facts-only', 'calendar', 'official-data'];

// Ready briefs a model wrote: the only public stories. A calendar listing or a road project is never a public page:
// its facts are a record's, it is over in days, and a search engine would count thousands of them as one template.
function written(query) {
  return query.eq('brief_status', 'ready').not('brief_json->>model', 'in', `(${UNWRITTEN.join(',')})`)
    .not('cluster_key', 'like', 'event:%').not('cluster_key', 'like', 'road:%');
}

async function sourcesOf(ids) {
  const byStory = new Map();
  if (!ids.length) return byStory;
  const { data, error } = await supabaseAdmin.from('around_you_story_sources').select(SOURCE_COLUMNS)
    .in('story_id', ids).order('citation_index', { ascending: true });
  if (error) throw error;
  // A source readers' reports quarantined, or one paused by its site's own terms, is left out; a story it alone
  // reported has no public page.
  const leftOut = (data || []).length ? await leftOutSources(data.map((row) => row.source_id)) : new Set();
  for (const row of data || []) {
    // An item whose own link is on a site whose terms forbid our use (a GDELT row pointing at it) is left out too.
    if (leftOut.has(row.source_id) || forbiddenLink(row.original_url)) continue;
    if (!byStory.has(row.story_id)) byStory.set(row.story_id, []);
    byStory.get(row.story_id).push(row);
  }
  return byStory;
}

// The anchor posts' public counts (no viewer's reaction, save or hide). When `withReactions` is true (single story
// page), also attaches per-emoji public counts from `post_reaction_counts`.
async function countsOf(postIds, { withReactions = false } = {}) {
  const ids = [...new Set(postIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Post')
    .select('id, origin, like_count, comment_count, share_count, moderation_state, archived_at')
    .in('id', ids);
  if (error) throw error;
  const liveRows = (data || []).filter((row) => (row.moderation_state || 'live') === 'live' && !row.archived_at);
  const reactionsByPost = new Map();
  if (withReactions && liveRows.length) {
    try {
      const { data: rxRows, error: rxErr } = await reactionRows(liveRows.map((row) => row.id));
      if (rxErr) {
        logger.warn('Public news reaction counts unavailable', { error: rxErr.message });
      } else {
        const grouped = new Map();
        for (const row of rxRows || []) {
          if (!grouped.has(row.post_id)) grouped.set(row.post_id, []);
          grouped.get(row.post_id).push(row);
        }
        for (const [postId, list] of grouped) reactionsByPost.set(postId, reactionSummary(list));
      }
    } catch (err) {
      logger.warn('Public news reaction counts failed', { error: err.message });
    }
  }
  return new Map(liveRows.map((row) => [row.id, {
    id: row.id,
    like_count: Number(row.like_count) || 0,
    comment_count: Number(row.comment_count) || 0,
    share_count: Number(row.share_count) || 0,
    ...(withReactions ? { reactions: reactionsByPost.get(row.id) || [] } : {}),
    _origin: row.origin || null,
  }]));
}

function publicPostOf(entry) {
  if (!entry) return null;
  const { _origin, ...clean } = entry;
  return clean;
}

function publicCard(story, sources, counts) {
  return storyCard(story, sources, { post: publicPostOf(counts.get(story.post_id)) });
}

function safePublicAuthorName(rawName) {
  const name = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!name || name.includes('@') || GENERATED_USERNAME.test(name)) return 'Local member';
  return name;
}

/**
 * The name a reply's writer has on this page, which anyone can read and a search engine keeps. A business goes by its
 * name. A person goes by the name they chose to show others (their Local Profile's); someone who chose none goes by
 * their first name and the first letter of their last, never the account's whole name, which is private.
 */
function publicWriterName(user, profile, shown) {
  if (!user) return 'Local member';
  if (user.account_type === 'business') return safePublicAuthorName(shown);
  // The copy of the account's name is none they chose (utils/shownNames.js).
  const chosen = isOwnName(user, String(profile?.display_name || '').trim()) ? safePublicAuthorName(profile?.display_name) : 'Local member';
  if (chosen !== 'Local member') return chosen;
  const words = String(user.name || '').trim().split(/\s+/).filter(Boolean);
  const parts = user.first_name
    ? [user.first_name, user.last_name]
    : [words[0], words.length > 1 ? words[words.length - 1] : null];
  const first = safePublicAuthorName(parts[0]);
  if (first === 'Local member') return first;
  const initial = String(parts[1] || '').trim().charAt(0).toUpperCase();
  return initial && /\p{L}/u.test(initial) ? `${first} ${initial}.` : first;
}

/**
 * Public-safe local comments for an Around You curator story (strictly `Post.origin === 'curator'`, live-moderated,
 * non-deleted). Exposes only public display name (or made-up pen name), optional public avatar, comment body,
 * timestamp and upvote count — never email, phone, private address, raw user_id, or non-curator posts.
 */
async function publicCommentsOf(postId, postOrigin) {
  if (!postId || postOrigin !== 'curator') return [];
  try {
    const { data, error } = await supabaseAdmin.from('PostComment')
      .select(`id, parent_comment_id, user_id, comment, like_count, created_at, moderation_state,
        identity_context_type, identity_context_id,
        writer:user_id (id, username, name, first_name, middle_name, last_name, profile_picture_url, account_type,
          profile:LocalProfile (user_id, handle, display_name, avatar_url))`)
      .eq('post_id', postId)
      .eq('is_deleted', false)
      // Only replies moderation left up (as the app's own read of them, pulse/readAccess.onlyShownReplies): filtered
      // here, so a removed reply takes none of the page's room.
      .eq('moderation_state', 'live')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(60);
    if (error) {
      logger.warn('Public news comments unavailable', { postId, error: error.message });
      return [];
    }
    const rows = data || [];
    if (!rows.length) return [];
    const penRows = rows.filter(penName.isPenNameRow);
    const [penNames, allPenNamesHidden] = await Promise.all([
      penRows.length ? penName.names.rowsById(penRows.map((row) => row.identity_context_id)) : Promise.resolve(new Map()),
      penRows.length ? penName.gate.isHidden() : Promise.resolve(false),
    ]);
    const live = [];
    const users = new Map();
    const profiles = new Map();
    for (const stored of rows) {
      if ((stored.moderation_state || 'live') !== 'live') continue;
      const text = String(stored.comment || '').trim();
      if (!text) continue;
      const underPen = penName.isPenNameRow(stored);
      if (underPen && allPenNamesHidden) continue;
      live.push({ row: stored, text, underPen });
      if (!underPen && stored.writer && !users.has(stored.user_id)) {
        const { profile, ...user } = stored.writer;
        users.set(stored.user_id, user);
        const own = Array.isArray(profile) ? profile[0] : profile;
        if (own) profiles.set(stored.user_id, own);
      }
    }
    const people = chatPeopleFrom([...users.values()], [...profiles.values()]);
    const visibleIds = new Set(live.slice(0, PUBLIC_COMMENTS_LIMIT).map((entry) => entry.row.id));
    const parentLookup = new Map(rows.map((row) => [row.id, row.parent_comment_id || null]));
    const resolveParent = (startParent, selfId) => {
      let current = startParent || null;
      const visited = new Set([selfId]);
      while (current && !visibleIds.has(current)) {
        if (visited.has(current)) return null;
        visited.add(current);
        current = parentLookup.get(current) || null;
      }
      return current && visibleIds.has(current) ? current : null;
    };
    return live.slice(0, PUBLIC_COMMENTS_LIMIT).map(({ row, text, underPen }) => {
      const pen = underPen ? penNames.get(String(row.identity_context_id)) : null;
      const known = underPen ? null : people.get(String(row.user_id));
      return {
        id: row.id,
        parent_comment_id: resolveParent(row.parent_comment_id, row.id),
        comment: text,
        created_at: new Date(row.created_at).toISOString(),
        like_count: Math.max(0, Number(row.like_count) || 0),
        author_name: underPen
          ? safePublicAuthorName(pen?.display_name)
          : publicWriterName(users.get(row.user_id), profiles.get(row.user_id), known?.displayName),
        author_avatar_url: underPen ? (pen?.avatar_url || null) : (known?.avatarUrl || null),
        is_pen_name: underPen,
      };
    });
  } catch (err) {
    logger.warn('Public news comments failed', { postId, error: err.message });
    return [];
  }
}

/** Up to 4 sibling written stories from the same town (backfilled from the same state) for the public right rail. */
async function relatedStoriesOf(story) {
  try {
    const stateCode = String(story.state_code || '').toUpperCase();
    if (!stateCode) return [];
    const seen = new Set([story.id]);
    const candidates = [];
    const samePlace = await written(supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS))
      .eq('state_code', stateCode).eq('city_slug', story.city_slug).neq('id', story.id)
      .order('published_at', { ascending: false }).limit(8);
    if (!samePlace.error) {
      for (const row of samePlace.data || []) {
        if (!seen.has(row.id) && publicPath(row)) { seen.add(row.id); candidates.push(row); }
      }
    }
    if (candidates.length < RELATED_STORIES_LIMIT) {
      const sameState = await written(supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS))
        .eq('state_code', stateCode).neq('id', story.id)
        .order('published_at', { ascending: false }).limit(12);
      if (!sameState.error) {
        for (const row of sameState.data || []) {
          if (!seen.has(row.id) && publicPath(row)) { seen.add(row.id); candidates.push(row); }
          if (candidates.length >= 10) break;
        }
      }
    }
    if (!candidates.length) return [];
    const [sources, counts] = await Promise.all([
      sourcesOf(candidates.map((row) => row.id)),
      countsOf(candidates.map((row) => row.post_id)),
    ]);
    return candidates
      .filter((row) => (!row.post_id || counts.has(row.post_id)) && (sources.get(row.id) || []).length)
      .slice(0, RELATED_STORIES_LIMIT)
      .map((row) => publicCard(row, sources.get(row.id) || [], counts));
  } catch (err) {
    logger.warn('Public news related stories failed', { storyId: story.id, error: err.message });
    return [];
  }
}

/** Deterministic topic-aware conversation starter chips for the public Draft-First reply composer. */
function conversationStartersOf(story) {
  if (story.is_sensitive) {
    return [
      'Is the area clear right now?',
      'Any helpful safety updates nearby?',
      'Thinking of everyone affected',
    ];
  }
  const topic = primaryTopic(story.topics || [], story.headline);
  switch (topic) {
    case 'roads':
      return [
        'How are detours looking near you?',
        'Any alternate routes working well?',
        'How long are delays right now?',
      ];
    case 'events':
      return [
        'Planning to go?',
        'Any parking or timing tips?',
        'Good pick for families?',
      ];
    case 'business':
      return [
        'How will this affect downtown?',
        'What would you like to see here?',
        'Good news for the area?',
      ];
    case 'politics':
      return [
        'Planning to attend or submit a comment?',
        'What feels like the biggest local impact?',
        'Any details worth noting?',
      ];
    case 'kids':
      return [
        'How does this affect your school?',
        'Any helpful tips for local parents?',
        'Good change for students?',
      ];
    case 'sports':
      return [
        'Anyone heading to the game?',
        'Great momentum for the team',
        'Who stood out this season?',
      ];
    default:
      return [
        'How does this affect your part of town?',
        'Any local context to add?',
        'Helpful update — thanks for sharing',
      ];
  }
}

function canonicalOf(story) {
  const path = publicPath(story);
  return path ? `${PUBLIC_SITE()}${path}` : null;
}

/** Count words across the story's headline, dek and written brief (without [n] citation marks). */
function briefWordCount(story, brief) {
  const parts = [story.headline, story.dek];
  if (brief && typeof brief === 'object') {
    if (Array.isArray(brief.in_15_seconds)) parts.push(...brief.in_15_seconds);
    if (Array.isArray(brief.sections)) {
      for (const section of brief.sections) {
        if (section?.heading) parts.push(section.heading);
        if (Array.isArray(section?.paragraphs)) parts.push(...section.paragraphs);
      }
    }
  }
  const text = parts.filter(Boolean).join(' ').replace(/\[\d{1,3}\]/g, ' ').trim();
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/** Local search keywords built strictly from the story's place, state and topics. */
function storyKeywordsOf(story) {
  const place = String(story.place_label || '').trim();
  const town = place.split(',')[0].trim();
  const state = stateName(story.state_code);
  const topicIds = Array.isArray(story.topics) ? story.topics : [];
  const topicLabels = [
    storyTopicLabel(primaryTopic(topicIds, story.headline)),
    ...topicIds.map((id) => storyTopicLabel(id)),
  ].filter(Boolean);
  const list = [
    place,
    town && town !== place ? town : null,
    state && state !== place ? state : null,
    ...topicLabels,
    town ? `${town} local news` : null,
    'local news',
  ].filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
  return [...new Set(list)].slice(0, 8);
}

/**
 * schema.org NewsArticle for a story page, linked to the site's organization (the web's jsonLd ORGANIZATION_ID). Its
 * `image` is the story's pictures as the page shows them (the outlets' own addresses, CONTRACT §7b), when it has any.
 */
function jsonLdOf(story, sources, canonical, brief = null) {
  const site = PUBLIC_SITE();
  const hero = story.hero_json && story.hero_json.kind === 'map' ? story.hero_json : null;
  const images = storyPictures(sources).map((picture) => picture.url);
  const wordCount = briefWordCount(story, brief);
  const keywords = storyKeywordsOf(story);
  const dateline = String(story.place_label || '').trim().toUpperCase() || null;
  const genre = story.rights_tier === 'civic_full' ? 'Official civic brief' : 'Local news brief';
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: story.headline,
    ...(story.dek ? { description: story.dek } : {}),
    url: canonical,
    mainEntityOfPage: canonical,
    datePublished: new Date(story.published_at).toISOString(),
    dateModified: new Date(Date.parse(story.brief_updated_at) || Date.parse(story.updated_at) || Date.parse(story.published_at)).toISOString(),
    ...(images.length ? { image: images } : {}),
    articleSection: storyTopicLabel(primaryTopic(story.topics || [], story.headline)) || 'Local news',
    genre,
    ...(dateline ? { dateline } : {}),
    ...(wordCount > 0 ? { wordCount } : {}),
    ...(keywords.length ? { keywords } : {}),
    inLanguage: 'en-US',
    author: { '@type': 'Organization', name: 'Pantopus', url: site },
    publisher: { '@id': `${site}/#organization` },
    contentLocation: {
      '@type': 'Place',
      name: hero?.label ? `${hero.label}, ${story.place_label}` : story.place_label,
      ...(hero ? { geo: { '@type': 'GeoCoordinates', latitude: hero.lat, longitude: hero.lng } } : {}),
    },
    isBasedOn: sources.map((source) => httpUrl(source.original_url)).filter(Boolean),
    citation: sources.filter((source) => httpUrl(source.original_url)).map((source) => ({
      '@type': 'CreativeWork',
      name: source.original_title,
      url: source.original_url,
      publisher: { '@type': 'Organization', name: source.outlet_name },
      ...(source.published_at ? { datePublished: new Date(source.published_at).toISOString() } : {}),
    })),
  };
}

function storyPayload(story, sources, counts, { comments = [], relatedStories = [] } = {}) {
  // Without citations, or timeline entries, whose source was left out (the in-app reader's open writes it again).
  const brief = briefWithSources(story.brief_json, sources);
  const canonical = canonicalOf(story);
  return {
    story: publicCard(story, sources, counts),
    brief: {
      in_15_seconds: Array.isArray(brief.in_15_seconds) ? brief.in_15_seconds : [],
      sections: Array.isArray(brief.sections) ? brief.sections : [],
      key_facts: Array.isArray(brief.key_facts) ? brief.key_facts : [],
      action_item: safeAction(brief.action_item),
      read_minutes: Number(brief.read_minutes) || 1,
    },
    timeline: timelineWithSources(story.timeline_json, sources).map((entry) => ({
      at: entry.at, label: entry.label, summary: entry.summary, citation_indexes: entry.citation_indexes || [],
    })),
    sources: sources.map(sourceDto).filter(Boolean),
    comments,
    related_stories: relatedStories,
    conversation_starters: conversationStartersOf(story),
    canonical_url: canonical,
    json_ld: jsonLdOf(story, sources, canonical, brief),
  };
}

async function publicStory(story) {
  if (!story || !briefIsWritten(story) || !publicPath(story)) return null;
  const [sources, counts] = await Promise.all([
    sourcesOf([story.id]),
    countsOf([story.post_id], { withReactions: true }),
  ]);
  // A story whose post moderation removed is not public either; nor one whose every source was quarantined.
  if (story.post_id && !counts.has(story.post_id)) return null;
  if (!(sources.get(story.id) || []).length) return null;
  const postEntry = story.post_id ? counts.get(story.post_id) : null;
  const [comments, relatedStories] = await Promise.all([
    publicCommentsOf(story.post_id, postEntry?._origin || null),
    relatedStoriesOf(story),
  ]);
  return storyPayload(story, sources.get(story.id) || [], counts, { comments, relatedStories });
}

/** GET /api/public/news/story/:state/:city/:slug — the story page's answer, or null (404). */
async function storyAt(state, city, slug) {
  const st = String(state || '').toLowerCase();
  if (!STATE.test(st) || !SLUG.test(String(city || '')) || !SLUG.test(String(slug || ''))) return null;
  const { data, error } = await written(supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS))
    .eq('state_code', st.toUpperCase()).eq('city_slug', city).eq('slug', slug).maybeSingle();
  if (error) throw error;
  return publicStory(data);
}

/**
 * GET /api/public/news/by-post/:postId — the story page's answer for a post: the story's anchor post or another
 * outlet's post in it (AYM-WEB's /posts/[id] canonicalizes to the story page). null (404) when there is no written one.
 */
async function storyByPost(postId) {
  const id = String(postId || '').toLowerCase();
  if (!UUID.test(id)) return null;
  const anchor = await written(supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS)).eq('post_id', id).maybeSingle();
  if (anchor.error) throw anchor.error;
  if (anchor.data) return publicStory(anchor.data);
  const { data: post } = await supabaseAdmin.from('Post').select('id, origin, post_metadata').eq('id', id).maybeSingle();
  const itemId = post?.origin === 'curator' ? post?.post_metadata?.around_you?.item : null;
  if (!itemId || !UUID.test(String(itemId))) return null;
  const { data: source } = await supabaseAdmin.from('around_you_story_sources').select('story_id')
    .eq('queue_row_id', itemId).limit(1).maybeSingle();
  if (!source?.story_id) return null;
  const { data, error } = await written(supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS))
    .eq('id', source.story_id).maybeSingle();
  if (error) throw error;
  return publicStory(data);
}

function encodeCursor(story) {
  return `${CURSOR_PREFIX}${Buffer.from(JSON.stringify([story.published_at, story.id])).toString('base64url')}`;
}

function decodeCursor(text) {
  if (typeof text !== 'string' || !text.startsWith(CURSOR_PREFIX) || text.length > 240) return null;
  try {
    const [at, id] = JSON.parse(Buffer.from(text.slice(CURSOR_PREFIX.length), 'base64url').toString('utf8'));
    return Number.isFinite(Date.parse(at)) && UUID.test(id) ? { at: new Date(at).toISOString(), id } : null;
  } catch {
    return null;
  }
}

/**
 * GET /api/public/news/:state/:city — a place's hub: { place_label, stories, next, indexable }, newest first; null
 * (404) when the place has fewer than three written stories. `indexable` when three of them are from the last month.
 */
async function hubAt(state, city, { before = null } = {}) {
  const st = String(state || '').toLowerCase();
  if (!STATE.test(st) || !SLUG.test(String(city || ''))) return null;
  // A cursor this server didn't give out is an error, not page one (the web answers it with a 404).
  if (before !== null && before !== undefined && !decodeCursor(before)) {
    throw Object.assign(new Error('This page of the place\'s news does not exist'), { status: 400, code: 'BAD_CURSOR' });
  }
  const base = () => written(supabaseAdmin.from('around_you_stories').select('id', { count: 'exact', head: true }))
    .eq('state_code', st.toUpperCase()).eq('city_slug', city);
  const since = new Date(Date.now() - INDEXABLE_DAYS * 86_400_000).toISOString();
  const [all, recent] = await Promise.all([base(), base().gte('published_at', since)]);
  if (all.error) throw all.error;
  if ((all.count || 0) < HUB_MINIMUM) return null;
  const cursor = decodeCursor(before);
  let query = written(supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS))
    .eq('state_code', st.toUpperCase()).eq('city_slug', city);
  if (cursor) query = query.or(`published_at.lt.${cursor.at},and(published_at.eq.${cursor.at},id.lt.${cursor.id})`);
  const { data, error } = await query.order('published_at', { ascending: false }).order('id', { ascending: false })
    .limit(HUB_PAGE + 1);
  if (error) throw error;
  const rows = data || [];
  const page = rows.slice(0, HUB_PAGE);
  const [sources, counts] = await Promise.all([sourcesOf(page.map((story) => story.id)), countsOf(page.map((story) => story.post_id))]);
  const shown = page.filter((story) => (!story.post_id || counts.has(story.post_id)) && (sources.get(story.id) || []).length);
  return {
    place_label: page[0]?.place_label || null,
    stories: shown.map((story) => publicCard(story, sources.get(story.id) || [], counts)),
    next: rows.length > HUB_PAGE && page.length ? encodeCursor(page[page.length - 1]) : null,
    indexable: (recent.count || 0) >= HUB_MINIMUM,
  };
}

// The stories with no source left to show: every one quarantined, paused by its site's own terms, or an item linking to a
// site whose terms forbid our use. Their pages answer 404, so the sitemap lists neither them nor a hub only they would
// fill. Few sources are ever left out: a few small reads.
async function unsourcedStories() {
  const inactive = () => supabaseAdmin.from('seeder_sources').select('source_id').eq('active', false).limit(5000);
  const reads = await Promise.all([
    inactive().eq('review_state', 'quarantined'),
    inactive().eq('review_state', 'paused').ilike('check_note', '%paused_by%terms%'),
    inactive().eq('review_state', 'paused').or(Object.keys(TERMS_FORBID).map((site) => `url.ilike.*${site}*`).join(',')),
  ]);
  const failed = reads.find((read) => read.error);
  if (failed) throw failed.error;
  const left = await leftOutSources(reads.flatMap((read) => (read.data || []).map((row) => row.source_id)));
  const cited = new Set();
  for (const batch of chunks([...left], 100)) {
    const { data, error } = await supabaseAdmin.from('around_you_story_sources').select('story_id').in('source_id', batch).limit(10000);
    if (error) throw error;
    for (const row of data || []) cited.add(row.story_id);
  }
  // And the stories citing an item whose own link is on a site whose terms forbid our use (a GDELT row pointing at it).
  const forbidden = await supabaseAdmin.from('around_you_story_sources').select('story_id')
    .or(Object.keys(TERMS_FORBID).map((site) => `original_url.ilike.*${site}*`).join(',')).limit(10000);
  if (forbidden.error) throw forbidden.error;
  for (const row of forbidden.data || []) cited.add(row.story_id);
  if (!cited.size) return new Set();
  const kept = new Set();
  for (const batch of chunks([...cited], 100)) {
    const { data, error } = await supabaseAdmin.from('around_you_story_sources').select('story_id, source_id, original_url')
      .in('story_id', batch);
    if (error) throw error;
    for (const row of data || []) if (!left.has(row.source_id) && !forbiddenLink(row.original_url)) kept.add(row.story_id);
  }
  return new Set([...cited].filter((id) => !kept.has(id)));
}

function chunks(list, size) {
  const out = [];
  for (let at = 0; at < list.length; at += size) out.push(list.slice(at, at + size));
  return out;
}

/**
 * GET /api/public/news/sitemap — every public story page and every hub with at least three written stories:
 * { stories: [{ path, updated_at, published_at, headline, dek, place_label, topic_label }],
 *   hubs: [{ path, place_label, updated_at, indexable, story_count }] }, newest first. Only the newest SITEMAP_WORDED
 * stories carry more than their path and updated_at.
 * Also excludes stories whose anchor post moderation removed or archived (matching publicStory, so the sitemap never
 * lists 404 URLs), and marks each hub `indexable` when at least HUB_MINIMUM stories are from the last INDEXABLE_DAYS
 * (matching hubAt, so the XML sitemap omits noindex hubs while /news still lists every active hub).
 */
async function sitemap() {
  const rows = [];
  for (let from = 0; from < SITEMAP_STORIES; from += 1000) {
    const { data, error } = await written(supabaseAdmin.from('around_you_stories')
      .select('id, post_id, slug, state_code, city_slug, place_label, headline, dek, topics, brief_status, brief_json->>model, published_at, brief_updated_at, updated_at, cluster_key'))
      .order('published_at', { ascending: false }).range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  const gone = rows.length ? await unsourcedStories() : new Set();
  // Verify anchor posts are live in batches so removed/archived stories stay out of the sitemap (no 404 submissions).
  const livePostIds = new Set();
  const postIds = [...new Set(rows.map((row) => row.post_id).filter(Boolean))];
  // 100 ids a read, as everywhere else: more make the request line too long for the database's web front.
  for (const batch of chunks(postIds, 100)) {
    const { data, error } = await supabaseAdmin.from('Post')
      .select('id, moderation_state, archived_at')
      .in('id', batch);
    if (error) throw error;
    for (const row of data || []) {
      if ((row.moderation_state || 'live') === 'live' && !row.archived_at) livePostIds.add(row.id);
    }
  }
  const recentCutoff = Date.now() - INDEXABLE_DAYS * 86_400_000;
  const stories = [];
  const hubs = new Map();
  for (const row of rows) {
    if (gone.has(row.id)) continue;
    if (row.post_id && !livePostIds.has(row.post_id)) continue;
    const story = { ...row, brief_json: { model: row.model } };
    const path = publicPath(story);
    if (!path) continue;
    const publishedMs = Date.parse(row.published_at) || 0;
    const published = publishedMs ? new Date(publishedMs).toISOString() : new Date().toISOString();
    const updated = new Date(Math.max(Date.parse(row.brief_updated_at) || 0, publishedMs)).toISOString();
    const topicLabel = storyTopicLabel(primaryTopic(row.topics || [], row.headline)) || 'Local news';
    stories.push(stories.length < SITEMAP_WORDED ? {
      path,
      updated_at: updated,
      published_at: published,
      ...(row.headline ? { headline: row.headline } : {}),
      ...(row.dek ? { dek: row.dek } : {}),
      ...(row.place_label ? { place_label: row.place_label } : {}),
      topic_label: topicLabel,
    } : { path, updated_at: updated });
    const hub = `/news/${String(row.state_code).toLowerCase()}/${row.city_slug}`;
    const kept = hubs.get(hub) || {
      path: hub,
      place_label: row.place_label || null,
      updated_at: updated,
      count: 0,
      recent_count: 0,
    };
    kept.count += 1;
    if (publishedMs >= recentCutoff) kept.recent_count += 1;
    if (updated > kept.updated_at) kept.updated_at = updated;
    hubs.set(hub, kept);
  }
  return {
    stories,
    hubs: [...hubs.values()].filter((hub) => hub.count >= HUB_MINIMUM)
      .map(({ path, place_label, updated_at, count, recent_count }) => ({
        path,
        place_label,
        updated_at,
        indexable: recent_count >= HUB_MINIMUM,
        story_count: count,
      })),
  };
}

module.exports = { storyAt, storyByPost, hubAt, sitemap, jsonLdOf, HUB_MINIMUM };
