/**
 * Around you's Pantopus Briefs (AYM, December 2, 2026; CONTRACT.md §2, plan §4.3). A story's brief
 * (around_you_stories.brief_json) is written by Claude (claude-sonnet-5-5, structured JSON) from the story's sources:
 * when someone opens the story (once, however many open it at the same time: a promise per story in this process and a
 * 'generating' lease in the database across processes), or ahead of time, hourly, for the top stories of places people
 * read (eagerBriefs, under AROUND_YOU_BRIEF_DAILY_TOKEN_CAP).
 *
 * The rights rules are enforced here, in code, not only asked for in the prompt:
 * - A commercial outlet's story is written from its headline and its feed's own summary only: never its page, never
 *   past a paywall. An official (civic_full) or open-license source's page may be read in full, only where its
 *   robots.txt lets Pantopus's reader in (a robots.txt that can't be read counts as a no), through guardedFetch.
 * - At most three In 15 Seconds bullets; a commercial brief keeps to 180 words from one source and 260 from several.
 * - No run of more than 15 words copied from any source: the reply is checked against every source text; a brief that
 *   copies is written again once with the copied phrases named, and what still copies is cut.
 * - Every paragraph and bullet cites its sources as [n] (n = the source's citation_index); a citation to a source that
 *   isn't there is removed, and a paragraph left without one is dropped.
 * The brief may also place the story (a street, a landmark): it is looked up once with the backend's geocoder, near the
 * story's region, and kept on the story as its map hero; a figure that sums the story up becomes its stat hero.
 *
 * Until a brief can be written (no ANTHROPIC_API_KEY, the day's cap reached, Claude declined or failed twice), a story
 * never waits forever: its brief is the facts the sources give on their own ('facts-only': which outlets reported
 * what, and when, every line cited). Such a brief is ready in the reader but stays off the public pages, and is written
 * over as soon as a real brief can be.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getAnthropicClient, resolveModel } = require('../../config/anthropic');
const { complete, parseJsonObject } = require('../ai/llm');
// The hourly batch reads a site at most once a second (AYM-SOURCES' pacedFetch: per host, per process, callers queue);
// a reader's open never waits in that queue (guardedFetch).
const { guardedFetch, pacedFetch } = require('./guardedFetch');
const { robotsRules, robotsAllows } = require('./sourceFinder');
const { termsForbid } = require('./stateOutlets');
const { plainText, forbiddenLink } = require('./sections');
const {
  STORY_TOPIC_IDS, storyTopicLabel, primaryTopic, capTopics,
} = require('./topics');
const {
  dateParts, joinNames, isEventStory, rightsOfSource, hostOf, UNWRITTEN_MODELS, slugify, citationsIn,
} = require('./storyDto');

const FACTS_ONLY = 'facts-only';
const BRIEF_MODEL = resolveModel(process.env.AROUND_YOU_BRIEF_MODEL, 'claude-sonnet-5-5');
const DEFAULT_DAILY_CAP = 3_000_000;
// What one brief costs at most, counted before a call: the day's cap is never crossed by a call already under way.
const CALL_ESTIMATE = 12_000;
const MAX_TOKENS = 6000;
const CALL_DEADLINE_MS = 45_000;
// A 'generating' lease older than this was left by a process that stopped; another may take it.
const LEASE_MS = 120_000;
const WAIT_POLL_MS = 750;
const MAX_BULLETS = 3;
const COMMERCIAL_SINGLE_WORDS = 180;
const COMMERCIAL_MULTI_WORDS = 260;
const FULL_STORY_WORDS = 450;
const COPY_RUN = 16; // more than 15 consecutive words
const SUMMARY_CHARS = 700;
const FULL_TEXT_CHARS = 6000;
const FULL_TEXT_SOURCES = 2;
const ROBOTS_TTL_MS = 6 * 3_600_000;
const PIN_RANGE_M = 80_000;
const STATE_PIN_RANGE_M = 700_000;
const STORY_COLUMNS = 'id, post_id, cluster_key, geo_tier, geo_key, region, state_code, city_slug, place_label, slug, '
  + 'rights_tier, headline, dek, brief_status, brief_json, timeline_json, hero_kind, hero_json, topics, is_sensitive, '
  + 'source_count, importance_score, published_at, brief_updated_at, created_at, updated_at';

const inFlight = new Map(); // story id → the brief being made in this process
const listeners = new Set();
let spent = { day: '', tokens: 0 };
const robotsKept = new Map(); // host → { rules | null (refused), at }

/** Called with a story row each time a brief is saved (the page cache drops the story's region's pages). */
function onBriefSaved(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function saved(story) {
  for (const listener of listeners) {
    try { listener(story); } catch { /* a listener never fails a brief */ }
  }
  return story;
}

function dailyCap() {
  const value = Number(process.env.AROUND_YOU_BRIEF_DAILY_TOKEN_CAP);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_DAILY_CAP;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function underCap(estimate = CALL_ESTIMATE) {
  if (spent.day !== today()) spent = { day: today(), tokens: 0 };
  return spent.tokens + estimate <= dailyCap();
}

function spend(tokens) {
  if (spent.day !== today()) spent = { day: today(), tokens: 0 };
  spent.tokens += Math.max(0, Number(tokens) || 0);
}

/** Whether a brief can be written now: a Claude client and room under today's cap. */
function writerReady() {
  return Boolean(getAnthropicClient()) && underCap();
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Facts-only
// ---------------------------------------------------------------------------------------------------------------

/**
 * The facts-only brief of a story from its sources (in citation order): the outlets' own headlines as what each
 * reported, when it was first reported and last updated, and the topic. Quotes only headlines, each cited.
 */
function factsOnlyBrief(story, sources, { now = Date.now(), timeZone = null } = {}) {
  const ordered = [...sources].sort((a, b) => a.citation_index - b.citation_index);
  const outlets = [...new Set(ordered.map((source) => source.outlet_name).filter(Boolean))];
  const times = ordered.map((source) => Date.parse(source.published_at || source.added_at)).filter(Number.isFinite);
  const first = times.length ? Math.min(...times) : Date.parse(story.published_at);
  const last = times.length ? Math.max(...times) : first;
  const when = (at) => {
    const parts = dateParts(at, timeZone);
    return `${parts.day}, ${parts.time}`;
  };
  const byOutlet = new Map();
  for (const source of ordered) if (!byOutlet.has(source.outlet_name)) byOutlet.set(source.outlet_name, source);
  const bullets = [...byOutlet.values()].slice(0, MAX_BULLETS)
    .map((source) => `${source.outlet_name}: “${source.original_title}” [${source.citation_index}]`);
  const facts = [
    { label: 'Sources', value: plural(outlets.length || 1, 'outlet', 'outlets') },
    { label: 'First reported', value: when(first) },
  ];
  if (last - first >= 3_600_000) facts.push({ label: 'Latest update', value: when(last) });
  facts.push({ label: 'Topic', value: storyTopicLabel(primaryTopic(story.topics || [], story.headline)) || 'Local news' });
  return {
    in_15_seconds: bullets.length ? bullets : [`${story.headline}`],
    sections: [{
      heading: outlets.length > 1 ? 'What the outlets report' : `What ${outlets[0] || 'the outlet'} reports`,
      paragraphs: ordered.slice(0, 8).map((source) => {
        const at = Date.parse(source.published_at || source.added_at);
        return `${source.outlet_name} reported “${source.original_title}”${Number.isFinite(at) ? ` (${when(at)})` : ''} [${source.citation_index}].`;
      }),
    }],
    key_facts: facts,
    action_item: null,
    read_minutes: 1,
    model: FACTS_ONLY,
    generated_at: new Date(now).toISOString(),
  };
}

async function saveFactsOnly(story, sources, timeZone) {
  // A story whose brief Claude already wrote keeps it when a new one can't be written (a new source joined, then the
  // call failed or the day's budget ran out): its public page and its slug stay, and the next brief takes the source in.
  if (story.brief_json && !UNWRITTEN_MODELS.has(story.brief_json.model)) {
    const { data } = await supabaseAdmin.from('around_you_stories').update({ brief_status: 'ready' })
      .eq('id', story.id).neq('brief_status', 'ready').select(STORY_COLUMNS).maybeSingle();
    if (data) return saved(data);
    const again = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('id', story.id).maybeSingle();
    return again.data || { ...story, brief_status: 'ready' };
  }
  const brief = factsOnlyBrief(story, sources, { timeZone });
  const now = new Date().toISOString();
  // updated_at is when the story last gained a source (the clusterer's); a brief doesn't move it.
  const { data, error } = await supabaseAdmin.from('around_you_stories')
    .update({ brief_status: 'ready', brief_json: brief, brief_updated_at: now })
    .eq('id', story.id).neq('brief_status', 'ready')
    .select(STORY_COLUMNS)
    .maybeSingle();
  if (error) {
    logger.warn('Around you: a brief could not be kept', { story: story.id, error: error.message });
    return { ...story, brief_status: 'ready', brief_json: brief, brief_updated_at: now };
  }
  if (data) return saved(data);
  // Another reader's brief landed first.
  const again = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('id', story.id).maybeSingle();
  return again.data || { ...story, brief_status: 'ready', brief_json: brief, brief_updated_at: now };
}

// ---------------------------------------------------------------------------------------------------------------
// What the brief is written from
// ---------------------------------------------------------------------------------------------------------------

// robots.txt for Pantopus's reader, kept six hours per site. A robots.txt that answers 404 lets everyone in; one that
// can't be read at all (an error, a 5xx, a refusal) keeps us out, as RFC 9309 asks. A site whose own terms forbid
// what Pantopus does (stateOutlets' TERMS_FORBID) is never read at all, its robots.txt included.
// A site's robots.txt read in flight, so two briefs on one site at once read it once.
const robotsReads = new Map();
async function robotsLets(link, { paced = false } = {}) {
  if (termsForbid(link)) return false;
  let url;
  try { url = new URL(link); } catch { return false; }
  const key = url.host.toLowerCase();
  const kept = robotsKept.get(key);
  let rules = kept && Date.now() - kept.at < ROBOTS_TTL_MS ? kept.rules : undefined;
  if (rules === undefined) {
    if (!robotsReads.has(key)) {
      const read = (async () => {
        let found;
        try {
          const answer = await (paced ? pacedFetch : guardedFetch)(`https://${url.host}/robots.txt`,
            { accept: 'text/plain', maxBytes: 512 * 1024, timeoutMs: 8000 });
          if (answer.status === 200) found = robotsRules(answer.body.toString('utf8'));
          else if (answer.status >= 400 && answer.status < 500) found = [];
          else found = null;
        } catch {
          found = null;
        }
        if (robotsKept.size > 2000) robotsKept.clear();
        robotsKept.set(key, { rules: found, at: Date.now() });
        return found;
      })().finally(() => robotsReads.delete(key));
      robotsReads.set(key, read);
    }
    rules = await robotsReads.get(key);
  }
  return Array.isArray(rules) && robotsAllows(rules, url);
}

// The readable text of an official page: its main content, without scripts, menus, headers and footers. A page's own
// story ends where another article begins: a "Recent news" or "Related" block is other stories (gov.ca.gov nests three
// other releases' excerpts inside its own release's article, and a brief must never read their facts as this one's).
function pageText(html) {
  let text = String(html || '');
  const block = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(text);
  if (block) {
    text = block[2];
    if (block[1].toLowerCase() === 'main') {
      // Inside <main>, the page's story is its first article, from the end of that article's opening tag.
      const own = text.search(/<article\b/i);
      if (own >= 0) text = text.slice(text.indexOf('>', own) + 1);
    }
    const other = text.search(/<article\b/i);
    if (other >= 0) text = text.slice(0, other);
  }
  text = text
    .replace(/<(script|style|noscript|nav|header|footer|form|aside|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n');
  return plainText(text).slice(0, FULL_TEXT_CHARS);
}

async function fullTextOf(link, { paced = false } = {}) {
  // A site whose own terms forbid it is never read in full, however old the story that cites it.
  if (termsForbid(link) || !(await robotsLets(link, { paced }))) return null;
  try {
    const answer = await (paced ? pacedFetch : guardedFetch)(link, { accept: 'text/html', maxBytes: 2 * 1024 * 1024, timeoutMs: 12_000 });
    if (answer.status !== 200) return null;
    const text = pageText(answer.body.toString('utf8'));
    return text.length >= 200 ? text : null;
  } catch {
    return null;
  }
}

/**
 * The sources as the brief is written from them, in citation order: { n, outlet, access, rights, title, published_at,
 * summary, full_text? }. A summary is the outlet's own feed text (its queue row, while the fetcher keeps it); a full
 * text only for an official or open-license source whose robots.txt allows it.
 */
async function materialOf(story, sources, { paced = false } = {}) {
  const ordered = [...sources].sort((a, b) => a.citation_index - b.citation_index);
  const rowIds = ordered.map((source) => source.queue_row_id).filter(Boolean);
  const sourceIds = [...new Set(ordered.map((source) => source.source_id))];
  const [rows, feeds] = await Promise.all([
    rowIds.length ? supabaseAdmin.from('seeder_content_queue').select('id, raw_body').in('id', rowIds) : { data: [] },
    sourceIds.length ? supabaseAdmin.from('seeder_sources').select('*').in('source_id', sourceIds) : { data: [] },
  ]);
  const bodyOf = new Map((rows.data || []).map((row) => [row.id, row.raw_body]));
  const feedOf = new Map();
  for (const feed of feeds.data || []) {
    if (!feedOf.has(feed.source_id) || feed.region === story.region) feedOf.set(feed.source_id, feed);
  }
  let fullTexts = 0;
  const material = [];
  for (const source of ordered) {
    // An item whose own link is on a site whose terms forbid our use (a GDELT row pointing at it) is never written from.
    if (forbiddenLink(source.original_url)) continue;
    const feed = feedOf.get(source.source_id) || null;
    const rights = rightsOfSource(feed, source.original_url);
    const told = plainText(bodyOf.get(source.queue_row_id) || '')
      .replace(/\s*The post .{1,300}? appeared first on .{1,120}?\.?\s*$/i, '')
      .replace(/\s*(continue reading|read more)\b.*$/i, '')
      .slice(0, SUMMARY_CHARS);
    // A feed "summary" that is only a link's label ("Source", gov.ca.gov's; "Read more") or a word or two says nothing.
    const summary = told.split(/\s+/).filter(Boolean).length >= 4 ? told : null;
    const entry = {
      n: Number(source.citation_index),
      outlet: source.outlet_name,
      access: source.access,
      rights,
      title: source.original_title,
      published_at: source.published_at || null,
      summary,
    };
    if ((rights === 'civic_full' || rights === 'open_license') && fullTexts < FULL_TEXT_SOURCES) {
      const text = await fullTextOf(source.original_url, { paced });
      if (text) {
        entry.full_text = text;
        fullTexts += 1;
      }
    }
    material.push(entry);
  }
  return material;
}

// ---------------------------------------------------------------------------------------------------------------
// The Claude call
// ---------------------------------------------------------------------------------------------------------------

const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const BRIEF_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'dek', 'in_15_seconds', 'sections', 'key_facts', 'action_item', 'topics', 'is_sensitive',
    'location', 'hero_stat', 'timeline'],
  properties: {
    headline: { type: 'string', description: 'At most 12 words, your own words.' },
    dek: { type: 'string', description: 'One sentence, at most 28 words, your own words.' },
    in_15_seconds: { type: 'array', items: { type: 'string' }, description: 'Exactly 3 bullets, each ending with [n] citations.' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['heading', 'paragraphs'],
        properties: {
          heading: { type: 'string' },
          paragraphs: { type: 'array', items: { type: 'string' }, description: 'Each paragraph ends with [n] citations.' },
        },
      },
    },
    key_facts: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['label', 'value'], properties: { label: { type: 'string' }, value: { type: 'string' } } },
    },
    action_item: nullable({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'starts_at', 'ends_at', 'all_day', 'place_label', 'detail', 'url'],
      properties: {
        kind: { type: 'string', enum: ['event', 'hearing', 'deadline', 'closure'] },
        title: { type: 'string', description: 'What people can act on, in a few words: "Public hearing on the 2027 budget", "Broadway closed at 17th St". Never just the kind.' },
        starts_at: { type: 'string', description: 'ISO-8601 with the offset of the story\'s time zone.' },
        ends_at: nullable({ type: 'string' }),
        all_day: { type: 'boolean' },
        place_label: nullable({ type: 'string' }),
        detail: nullable({ type: 'string' }),
        url: nullable({ type: 'string' }),
      },
    }),
    topics: { type: 'array', items: { type: 'string', enum: STORY_TOPIC_IDS }, description: 'The story\'s main topic first.' },
    is_sensitive: { type: 'boolean' },
    location: nullable({
      type: 'object',
      additionalProperties: false,
      required: ['label', 'query', 'precision'],
      properties: {
        label: { type: 'string', description: 'How the place reads on a map pin: "Columbia Way & Grant St".' },
        query: { type: 'string', description: 'A geocoder query with town and state: "Broadway & 17th St, Vancouver, WA".' },
        precision: { type: 'string', enum: ['address', 'intersection', 'street', 'landmark', 'neighborhood', 'city'] },
      },
    }),
    hero_stat: nullable({
      type: 'object',
      additionalProperties: false,
      required: ['eyebrow', 'value', 'sub_value', 'chips', 'tile_value', 'tile_caption'],
      properties: {
        eyebrow: { type: 'string' },
        value: { type: 'string', description: 'The figure: "$8.4M", "6–1 vote", "9 PM – 5 AM".' },
        sub_value: nullable({ type: 'string', description: 'What the figure is, in at most 10 words of your own, never the headline: "more a year on a county tax bill".' }),
        chips: { type: 'array', items: { type: 'string' } },
        tile_value: { type: 'string', description: 'At most 6 characters: "$8.4M", "SR-14".' },
        tile_caption: { type: 'string', description: 'At most 12 characters.' },
      },
    }),
    timeline: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['citation_index', 'label', 'summary'],
        properties: { citation_index: { type: 'integer' }, label: { type: 'string' }, summary: { type: 'string' } },
      },
    },
  },
};

const SYSTEM_PROMPT = `You write Pantopus Local Briefs: short, calm, factual summaries of local news for the people who live in a place.

Write only what the sources say. No guesses, no opinions, no judging adjectives, no calls to action beyond what a source gives.

Your own words, always. Never copy more than 10 words in a row from any source, its headline included. Names, titles, figures and dates may be repeated exactly.

Cite every bullet and every paragraph: end it with the [n] markers of the sources it rests on, using only the numbers given in <sources>. A source's number never changes.

Tone for crime, crashes, fires and other harm: calm and plain. No graphic detail. Never name victims or minors. Keep attributions ("police said", "charged with"); never imply guilt.

When a source is an office's own announcement (a press release from a governor, an agency or a city), state what was announced, by whom and when. Leave out its praise of itself ("historic investment", "groundbreaking", "proud to announce") and any attack on others, and attribute its claims ("the governor's office said").

Never write "neighbor" or "neighborhood". Say locals, residents, people nearby, the area, or the place's name.

Never write how far anything is from the reader ("2 miles from you"): the brief is the same for everyone.

Shape:
- headline: at most 12 words. dek: one sentence, at most 28 words.
- in_15_seconds: exactly 3 bullets, each at most 22 words, each saying something in your own words: never an outlet's headline or your own headline again.
- sections: 1 to 3, each with a short heading and 1 or 2 short paragraphs.
- key_facts: 2 to 4 label/value pairs taken from the sources (dates, amounts, places, agencies, votes).
- action_item: only when a source gives a concrete date and time for a meeting, hearing, deadline, event or closure people can act on; otherwise null.
- location: the one spot the story is about, when the sources name it: an address with its number, an intersection ("Broadway & 17th St"), a landmark by its full name ("Vancouver City Hall", "Battle Ground High School") or a part of town ("Downtown"), as a geocoder query with the town and state, and precision saying which. null when the story is about a whole town, a whole road or highway, or no one place.
- hero_stat: only when the sources give one figure that sums the story up (a dollar amount, a vote, closure hours, a count), with sub_value saying what the figure is; otherwise null.
- topics: 1 to 3 of events, roads (roads and weather), politics (politics and government), kids (kids and schools), business (business and housing), crime (crime and public safety), sports; the story's main topic first.
- is_sensitive: true for injuries, deaths, violent crime and missing people.
- timeline: one entry per source, by its number, saying in at most 15 words what that report added.

Finish every line: no headline, bullet, paragraph or fact ends with "…" or in the middle of a phrase.

Keep to the word limit the request gives for the whole brief (bullets and paragraphs together).`;

// Pantopus's own words never say "neighbor" or "neighborhood" (founder rule): "area", "nearby", "people nearby".
const NEIGHBOR_WORDS = /\bneighbou?r(s|hood|hoods|ing)?\b/i;
const NEIGHBOR_SWAPS = [
  [/\bneighbou?rhoods\b/gi, 'areas'],
  [/\bneighbou?rhood\b/gi, 'area'],
  [/\bneighbou?ring\b/gi, 'nearby'],
  [/\bneighbou?rs\b/gi, 'people nearby'],
  [/\bneighbou?r\b/gi, 'local'],
];
function withoutNeighbor(text) {
  let out = String(text || '');
  for (const [pattern, word] of NEIGHBOR_SWAPS) {
    // "Neighbors can comment" → "People nearby can comment": a capital stays a capital.
    out = out.replace(pattern, (match) => (match[0] === match[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word));
  }
  return out;
}

function wordCount(text) {
  return String(text || '').replace(/\[\d+\]/g, ' ').split(/\s+/).filter(Boolean).length;
}

function wordLimit(story, material) {
  const commercial = material.some((source) => source.rights !== 'civic_full' && source.rights !== 'open_license');
  if (!commercial) return FULL_STORY_WORDS;
  return material.length > 1 ? COMMERCIAL_MULTI_WORDS : COMMERCIAL_SINGLE_WORDS;
}

function requestText(story, material, { timeZone, limit, problems = [] }) {
  const parts = dateParts(Date.now(), timeZone);
  const payload = {
    place_label: story.place_label,
    time_zone: timeZone || 'America/Los_Angeles',
    today: parts.day,
    topic_label: storyTopicLabel(primaryTopic(story.topics || [], story.headline)) || 'Local news',
    topics: story.topics || [],
    headline: story.headline,
    sources: material.map((source) => ({
      n: source.n,
      outlet: source.outlet,
      access: source.access,
      title: source.title,
      published_at: source.published_at,
      summary: source.summary,
      ...(source.full_text ? { full_text: source.full_text } : {}),
    })),
  };
  const lines = [
    `Write the Pantopus Local Brief for this story from ${story.place_label || 'this place'}.`,
    `The whole brief (bullets and paragraphs) is at most ${limit} words.`,
  ];
  if (problems.length) {
    lines.push('', 'Your last draft broke these rules; write it again without them:', ...problems.slice(0, 8).map((problem) => `- ${problem}`));
  }
  lines.push('', `<sources>${JSON.stringify(payload)}</sources>`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// The rights guard
// ---------------------------------------------------------------------------------------------------------------

function normalWords(text) {
  return String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\[\d+\]/g, ' ')
    .replace(/[^a-z0-9'$%.]+/g, ' ').split(' ').map((word) => word.replace(/^[.']+|[.']+$/g, '')).filter(Boolean);
}

/** Every run of COPY_RUN words in the sources' text, to find a copied stretch in the brief. */
function runsOf(material) {
  const runs = new Set();
  for (const source of material) {
    for (const text of [source.title, source.summary, source.full_text]) {
      const list = normalWords(text);
      for (let index = 0; index + COPY_RUN <= list.length; index += 1) runs.add(list.slice(index, index + COPY_RUN).join(' '));
    }
  }
  return runs;
}

/** The first copied stretch (more than 15 words in a row from a source) in a text, or null. */
function copiedIn(text, runs) {
  const list = normalWords(text);
  for (let index = 0; index + COPY_RUN <= list.length; index += 1) {
    const run = list.slice(index, index + COPY_RUN).join(' ');
    if (runs.has(run)) return run;
  }
  return null;
}

// Keeps only citations to sources the story has; true when at least one is left.
function cleanCitations(text, valid) {
  const kept = String(text || '').replace(/\[(\d+)\]/g, (match, n) => (valid.has(Number(n)) ? match : ''))
    .replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  return { text: kept, cited: /\[\d+\]/.test(kept) };
}

function cleanString(value, max = 400) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// A line that trails off ("… mitigation strategies… [1].", a feed's "… led the bump, as […] [1]."), its citations and
// final stop aside.
function trailsOff(text) {
  return /(…|\.\.\.)\]?$/.test(String(text || '').replace(/(\s*\[\d+\])+\s*[.!?]?\s*$/, '').trim());
}

// A headline that stops mid-phrase ("… a woman took a seat on Austin No", "… Coalition to"): it ends on a word that
// always leads somewhere, or on a short form.
const DANGLING_WORD = /\b(a|an|the|of|to|for|with|and|or|at|by|from|as|into|onto|than|its|their|his|her|our|your|these|those)$/i;
const DANGLING_SHORT_FORM = /\b(No|St|Mt|Dr|Ave|Gov|Rep|Sen)\.?$/;
function dangles(text) {
  const plain = String(text || '').trim().replace(/[,;:–—-]+$/, '').trim();
  return DANGLING_WORD.test(plain) || DANGLING_SHORT_FORM.test(plain);
}

// An office's praise of its own announcement ("a historic investment", "groundbreaking", "proud to announce"): a brief
// says what was announced, never the release's self-praise (the coordinator's condition for the governors' newsrooms,
// December 3, 2026). Phrases, not words: "historic district", "a city landmark" and "record heat" are facts.
const SELF_PRAISE = new RegExp([
  '\\b(historic|landmark)\\s+(investments?|agreements?|deals?|legislation|laws?|bills?|steps?|day|milestones?|achievements?|funding|budgets?|wins?|victor(y|ies)|partnerships?|expansions?|announcements?|commitments?|moments?|packages?|plans?|efforts?|actions?|progress)\\b',
  '\\b(groundbreaking|unprecedented|transformative|game[- ]changing|world[- ]class|momentous|visionary|nation[- ]leading|first[- ]in[- ]the[- ]nation|unparalleled)\\b',
  '\\bbold\\s+(plans?|actions?|steps?|vision|investments?|moves?|agenda|leadership)\\b',
  '\\b(proud|thrilled|delighted|excited|honou?red|pleased)\\s+to\\s+(announce|share|sign|welcome|celebrate|unveil|support|stand\\s+(with|alongside|behind)|partner\\s+with|work\\s+with)\\b',
  '\\b(an?|this|another|marks?\\s+an?|marking\\s+an?)\\s+(major|significant|important|historic|key|huge|monumental)\\s+milestones?\\b',
].join('|'), 'i');
// Said as the office's own words ("the governor's office called it a historic investment"): attributed, so it stays.
const ATTRIBUTED = /\b(called|calls|describ(ed|es)|termed|terms|said|says|according to|in (its|their|his|her) words)\b/i;
function echoesPraise(text) {
  const plain = String(text || '');
  return SELF_PRAISE.test(plain) && !ATTRIBUTED.test(plain);
}

// A line that only repeats a headline (the brief's own or an outlet's): five or more of its words, word for word.
function restates(text, headlines) {
  const words = normalWords(text);
  const line = ` ${words.join(' ')} `;
  return headlines.some((title) => {
    const own = normalWords(title);
    if (own.length < 5) return false;
    const head = ` ${own.join(' ')} `;
    return line.includes(head) || (words.length >= 5 && head.includes(line));
  });
}

function sameWords(a, b) {
  const left = normalWords(a).join(' ');
  return Boolean(left) && left === normalWords(b).join(' ');
}

/**
 * The model's reply as a brief, with the rules applied: { brief, problems }. `problems` lists what broke a rule (to ask
 * for a rewrite); with `trim` the offending parts are cut instead and what is left is returned.
 */
function guard(reply, story, material, { limit, trim = false }) {
  const problems = [];
  const valid = new Set(material.map((source) => source.n));
  const runs = runsOf(material);
  const single = material.length === 1 ? material[0].n : null;
  const cite = (text) => {
    let { text: kept, cited } = cleanCitations(text, valid);
    // One source: a line without a marker rests on it.
    if (!cited && single && kept) {
      kept = `${kept.replace(/[.\s]+$/, '')} [${single}].`;
      cited = true;
    }
    return { kept, cited };
  };
  const copyCheck = (text, where) => {
    const run = copiedIn(text, runs);
    if (run) problems.push(`${where} copies a source word for word: "${run.split(' ').slice(0, 10).join(' ')} …"`);
    return !run;
  };
  const headline = cleanString(reply?.headline, 160);
  const dek = cleanString(reply?.dek, 280);
  if (!headline) problems.push('the headline is missing');
  // A long headline is written again by the model, never cut: what follows a colon is usually the news.
  const headlineWords = wordCount(headline);
  if (headlineWords > 16) problems.push(`the headline has ${headlineWords} words; write one of at most 12`);
  // A headline that trails off reads as cut from someone else's: it is written again, whole.
  if (/(…|\.\.\.)\s*$/.test(headline)) problems.push('the headline ends with an ellipsis; write a complete one of at most 12 words');
  // An outlet's headline cut short ("… Coalition to Strengthen Lago Vista's" of "… Lago Vista's Voice at the Capitol")
  // stops mid-phrase as surely as one ending on "to".
  const headlineWordList = normalWords(headline);
  const cutFromTitle = headlineWordList.length >= 3 && material.some((source) => {
    const title = normalWords(source.title);
    return headlineWordList.length < title.length && title.slice(0, headlineWordList.length).join(' ') === headlineWordList.join(' ');
  });
  const headlineDangles = dangles(headline) || cutFromTitle;
  if (headlineDangles) problems.push('the headline ends mid-phrase or is an outlet\'s headline cut short; write a complete one of your own, at most 12 words');
  if (trailsOff(dek)) problems.push('the dek trails off with "…"; finish it');
  // An office's own announcement that praises itself: the brief may not repeat the praise as its own words.
  const officialPraise = material.some((source) => source.rights === 'civic_full'
    && SELF_PRAISE.test(`${source.title || ''} ${source.summary || ''} ${source.full_text || ''}`));
  const praises = (text) => officialPraise && echoesPraise(text);
  const praiseProblem = 'it repeats an office\'s praise of its own announcement ("historic", "groundbreaking", "proud to announce"); say what was announced, by whom and when, and attribute any claim';
  const headlinePraises = praises(headline);
  const dekPraises = praises(dek);
  if (headlinePraises || dekPraises) problems.push(praiseProblem);
  // What a bullet or the figure's line must not just repeat: the brief's headline, the story's, an outlet's.
  const headlines = [headline, story.headline, ...material.map((source) => source.title)].filter(Boolean);
  const wordRule = [headline, dek, ...(reply?.in_15_seconds || []),
    ...(reply?.sections || []).flatMap((section) => [section?.heading, ...(section?.paragraphs || [])])]
    .some((text) => NEIGHBOR_WORDS.test(String(text || '')));
  if (wordRule) problems.push('it says "neighbor" or "neighborhood"; say area, nearby, residents or the place\'s name');
  const headlineOk = copyCheck(headline, 'The headline');
  const dekOk = copyCheck(dek, 'The dek');
  const bullets = [];
  for (const raw of (Array.isArray(reply?.in_15_seconds) ? reply.in_15_seconds : []).slice(0, MAX_BULLETS + 2)) {
    const { kept, cited } = cite(cleanString(raw, 300));
    if (!kept) continue;
    if (!cited) { problems.push('a bullet has no [n] citation'); if (trim) continue; }
    if (!copyCheck(kept, 'A bullet') && trim) continue;
    // In 15 Seconds says what happened; a headline over again tells the reader nothing new.
    if (restates(kept, headlines)) {
      problems.push('a bullet repeats a headline word for word; say what happened in your own words');
      if (trim) continue;
    }
    if (trailsOff(kept)) { problems.push('a bullet trails off with "…"; finish it'); if (trim) continue; }
    if (praises(kept)) { problems.push(praiseProblem); if (trim) continue; }
    bullets.push(kept);
  }
  if ((reply?.in_15_seconds || []).length > MAX_BULLETS) problems.push(`there are more than ${MAX_BULLETS} bullets`);
  const sections = [];
  for (const section of (Array.isArray(reply?.sections) ? reply.sections : []).slice(0, 4)) {
    const paragraphs = [];
    for (const raw of (Array.isArray(section?.paragraphs) ? section.paragraphs : []).slice(0, 4)) {
      const { kept, cited } = cite(cleanString(raw, 1400));
      if (!kept) continue;
      if (!cited) { problems.push('a paragraph has no [n] citation'); if (trim) continue; }
      if (!copyCheck(kept, 'A paragraph') && trim) continue;
      if (trailsOff(kept)) { problems.push('a paragraph trails off with "…"; finish it'); if (trim) continue; }
      if (praises(kept)) { problems.push(praiseProblem); if (trim) continue; }
      paragraphs.push(kept);
    }
    if (paragraphs.length) sections.push({ heading: cleanString(section?.heading, 80) || 'What happened', paragraphs });
  }
  let words = bullets.reduce((sum, text) => sum + wordCount(text), 0)
    + sections.reduce((sum, section) => sum + section.paragraphs.reduce((count, text) => count + wordCount(text), 0), 0);
  if (words > limit) {
    problems.push(`the brief has ${words} words; the limit is ${limit}`);
    if (trim) {
      // Last paragraphs go first; the bullets stay.
      while (words > limit && sections.length) {
        const last = sections[sections.length - 1];
        const dropped = last.paragraphs.pop();
        words -= wordCount(dropped);
        if (!last.paragraphs.length) sections.pop();
      }
    }
  }
  if (!sections.length) problems.push('there is no cited paragraph');
  const keyFacts = (Array.isArray(reply?.key_facts) ? reply.key_facts : []).slice(0, 4)
    .map((fact) => ({ label: cleanString(fact?.label, 40), value: cleanString(fact?.value, 80) }))
    .filter((fact) => fact.label && fact.value && !copiedIn(fact.value, runs) && !trailsOff(fact.value));
  // A figure says what it is: its line is the brief's own words, not the headline again ("$30" under the headline
  // alone says nothing).
  let heroStat = reply?.hero_stat && typeof reply.hero_stat === 'object' ? reply.hero_stat : null;
  if (heroStat && cleanString(heroStat.value, 40)) {
    const line = cleanString(heroStat.sub_value, 120);
    if (!line || restates(line, headlines) || headlines.some((title) => sameWords(line, title)) || trailsOff(line)) {
      problems.push('hero_stat.sub_value must say what the figure is in your own words, never the headline');
      if (trim) heroStat = null;
    }
  }
  // An office's label on a title ("News Release: …") is not a headline's (sections.js strips it from titles too).
  const finalHeadline = headlineOk && headline && headlineWords <= 16 && !/(…|\.\.\.)\s*$/.test(headline) && !headlineDangles
    && !headlinePraises
    ? withoutNeighbor(headline.replace(/^\s*((news|press|media) release|for immediate release)\s*[:–—-]\s*/i, '').trim() || headline) : null;
  const brief = {
    in_15_seconds: bullets.slice(0, MAX_BULLETS).map(withoutNeighbor),
    sections: sections.map((section) => ({
      heading: withoutNeighbor(section.heading), paragraphs: section.paragraphs.map(withoutNeighbor),
    })),
    key_facts: keyFacts.map((fact) => ({ label: withoutNeighbor(fact.label), value: withoutNeighbor(fact.value) })),
    action_item: actionOf(reply?.action_item, story, { fallbackTitle: finalHeadline || story.headline }),
    read_minutes: Math.max(1, Math.round(words / 200)),
  };
  return {
    brief,
    // A headline still too long, trailing off or ending mid-phrase after the rewrite is dropped, never cut: the
    // outlet's own stays.
    headline: finalHeadline,
    dek: dekOk && dek && !trailsOff(dek) && !dekPraises ? withoutNeighbor(dek) : null,
    topics: capTopics((Array.isArray(reply?.topics) ? reply.topics : []).filter((topic) => STORY_TOPIC_IDS.includes(topic))),
    isSensitive: reply?.is_sensitive === true,
    location: reply?.location && typeof reply.location === 'object' ? reply.location : null,
    heroStat,
    timeline: Array.isArray(reply?.timeline) ? reply.timeline : [],
    problems: [...new Set(problems)],
    // A copied headline falls back to the outlet's own (attributed) one; the body must stand on its own.
    usable: sections.length > 0 && bullets.length > 0,
  };
}

// An action's title that only names its kind ("Closure", "Deadline"): every card already says the kind above it.
const KIND_ONLY = /^(event|hearing|public hearing|meeting|deadline|closure|road closure|closed)$/i;

function actionOf(raw, story, { fallbackTitle = null } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const start = Date.parse(raw.starts_at);
  if (!['event', 'hearing', 'deadline', 'closure'].includes(raw.kind) || !Number.isFinite(start)) return null;
  const end = Date.parse(raw.ends_at);
  let url = null;
  try {
    const parsed = new URL(String(raw.url || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') url = parsed.toString();
  } catch { /* no link */ }
  return {
    kind: raw.kind,
    title: (() => {
      const given = cleanString(raw.title, 140);
      return given && !KIND_ONLY.test(given) ? given : (fallbackTitle || story.headline);
    })(),
    starts_at: new Date(start).toISOString(),
    ends_at: Number.isFinite(end) && end >= start ? new Date(end).toISOString() : null,
    all_day: raw.all_day === true,
    timezone: story.timezone || 'America/Los_Angeles',
    place_label: cleanString(raw.place_label, 140) || null,
    detail: cleanString(raw.detail, 280) || null,
    url,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Heroes
// ---------------------------------------------------------------------------------------------------------------

function metersBetween(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// Words a landmark's name may add or leave out ("Burnt Bridge Creek Elementary School").
const GENERIC_PLACE_WORDS = new Set(['the', 'of', 'and', 'at', 'a', 'school', 'building', 'center', 'centre', 'campus',
  'complex', 'office', 'offices', 'facility']);
const PIN_DEADLINE_MS = 6000;
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

function placeWords(text) {
  return String(text || '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter(Boolean);
}

// The box a pin must fall in: the story's region and as far around it as its stories reach.
function boxAround(centre, rangeM) {
  const dLat = rangeM / 111_320;
  const dLng = rangeM / (111_320 * Math.max(0.2, Math.cos((centre.lat * Math.PI) / 180)));
  const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
  return [clamp(centre.lng - dLng, 180), clamp(centre.lat - dLat, 90), clamp(centre.lng + dLng, 180), clamp(centre.lat + dLat, 90)]
    .map((value) => value.toFixed(5));
}

/**
 * Mapbox's own match for a place (not a type-ahead guess), biased to the story's region and inside it:
 * [{ kind, text, line, relevance, number, center, extentM }], best first.
 */
async function geocodePlace(query, { types, centre, rangeM }) {
  const { GEO_SERVER_TOKEN } = require('../../config/geo');
  if (!GEO_SERVER_TOKEN) return [];
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json`
    + `?access_token=${encodeURIComponent(GEO_SERVER_TOKEN)}&autocomplete=false&limit=3&country=us`
    + `&types=${encodeURIComponent(types)}&proximity=${centre.lng},${centre.lat}&bbox=${boxAround(centre, rangeM).join(',')}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`Mapbox geocoding answered ${res.status}`);
  const data = await res.json();
  return (data.features || []).map((feature) => ({
    kind: (feature.place_type || [])[0] || null,
    text: String(feature.text || ''),
    line: String(feature.place_name || '').split(',')[0].trim(),
    relevance: Number(feature.relevance) || 0,
    number: feature.address ? String(feature.address) : null,
    center: Array.isArray(feature.center) ? { lat: Number(feature.center[1]), lng: Number(feature.center[0]) } : null,
    extentM: Array.isArray(feature.bbox)
      ? metersBetween({ lat: feature.bbox[1], lng: feature.bbox[0] }, { lat: feature.bbox[3], lng: feature.bbox[2] }) : 0,
  })).filter((feature) => feature.center && Number.isFinite(feature.center.lat) && Number.isFinite(feature.center.lng));
}

// A landmark (a city hall, a school, a park) from the venues around the town the query names: only one whose name is
// the landmark's (the town's name and words like "school" may differ). Mapbox has no landmarks: asked for "Vancouver
// City Hall" it answers a street called Vancouver Way, or the middle of a part of town. The venues are the place-tag
// picker's (services/geo/venues.js): Pantopus' own monthly index built from Geofabrik's OpenStreetMap extracts and
// read from this repo's `places-index` release (VENUES_INDEX_URL), with no public OpenStreetMap service asked; looked
// up only when a brief is written, and kept on the story.
async function landmarkPin(query, centre, rangeM) {
  const parts = query.split(',').map((part) => part.trim()).filter(Boolean);
  const name = parts[0] || '';
  let around = centre;
  let townWords = [];
  if (parts.length > 1) {
    const [town] = await geocodePlace(parts.slice(1).join(', '), { types: 'place', centre, rangeM });
    if (town && town.relevance >= 0.9) {
      around = town.center;
      townWords = placeWords(town.text);
    }
  }
  const core = (text) => placeWords(text).filter((word) => !GENERIC_PLACE_WORDS.has(word) && !townWords.includes(word));
  const wanted = core(name);
  if (!wanted.length) return null;
  const venues = require('../geo/venues');
  for (const q of [...new Set([name, wanted.join(' ')])]) {
    const { places } = await venues.searchVenues({ q, latitude: around.lat, longitude: around.lng, limit: 5 });
    const match = (places || []).find((place) => {
      const have = core(place.name);
      return have.length && wanted.every((word) => have.includes(word)) && have.every((word) => wanted.includes(word));
    });
    if (match) return { point: match.center, label: match.name, radiusM: 150, source: 'osm' };
  }
  return null;
}

async function lookupPin(location, label, centre, rangeM) {
  const query = cleanString(location.query, 200);
  const first = query.split(',')[0];
  if (location.precision === 'landmark') return landmarkPin(query, centre, rangeM);
  if (location.precision === 'neighborhood') {
    // A part of town by its own name, drawn as the area it covers.
    const [found] = await geocodePlace(query, { types: 'neighborhood,locality', centre, rangeM });
    const asked = placeWords(first);
    if (!found || found.relevance < 0.9 || !placeWords(found.text).every((word) => asked.includes(word))) return null;
    return {
      point: found.center, label: found.text, radiusM: Math.min(3000, Math.max(500, Math.round(found.extentM / 2) || 900)), source: 'mapbox',
    };
  }
  // An address or a crossing, matched as a whole. A street alone is no pin: Mapbox's point for it is somewhere along
  // its length (Fourth Plain Boulevard runs for miles), so the story's hero is its figure or its headline instead.
  const [found] = await geocodePlace(query, { types: 'address', centre, rangeM });
  if (!found || found.relevance < 0.9) return null;
  if (found.number && new RegExp(`(^|\\s)${found.number.replace(/[^0-9a-z-]/gi, '')}(\\s|$)`, 'i').test(first)) {
    return { point: found.center, label: label || found.line, radiusM: 120, source: 'mapbox' };
  }
  if (/ and /i.test(found.line)) return { point: found.center, label: label || found.line, radiusM: 200, source: 'mapbox' };
  return null;
}

/**
 * The story's map pin from the brief's place: an address, an intersection, a landmark or a part of town, each looked
 * up where it is (never a street's or a town's middle under a landmark's name), inside the story's region. Null when
 * the place can't be found as itself; the hero is then the source's picture, the figure or the headline.
 */
async function pinFor(location, story, centre) {
  if (!location || !centre || !['address', 'intersection', 'street', 'landmark', 'neighborhood'].includes(location.precision)) {
    return null;
  }
  if (!cleanString(location.query, 200)) return null;
  const label = withoutNeighbor(cleanString(location.label, 80));
  const rangeM = story.geo_tier === 'state' ? STATE_PIN_RANGE_M : PIN_RANGE_M;
  let found = null;
  try {
    found = await Promise.race([
      lookupPin(location, label, centre, rangeM),
      new Promise((resolve) => { setTimeout(resolve, PIN_DEADLINE_MS, null).unref?.(); }),
    ]);
  } catch (err) {
    logger.info('Around you: a story place was not found', { story: story.id, error: err.message });
    return null;
  }
  if (!found || !Number.isFinite(found.point?.lat) || !Number.isFinite(found.point?.lng)) return null;
  if (metersBetween(centre, found.point) > rangeM) return null;
  return {
    kind: 'map',
    lat: Math.round(found.point.lat * 1e5) / 1e5,
    lng: Math.round(found.point.lng * 1e5) / 1e5,
    label: withoutNeighbor(cleanString(found.label, 80)) || story.place_label,
    radius_m: found.radiusM,
    // Where the point came from: a landmark from OpenStreetMap's data (ODbL) carries the credit the map shows under
    // it wherever the tiles don't already give it (Android draws Google's).
    source: found.source,
    ...(found.source === 'osm' ? { attribution: OSM_ATTRIBUTION } : {}),
  };
}

function statHero(raw, story) {
  if (!raw) return null;
  const value = cleanString(raw.value, 40);
  if (!value) return null;
  return {
    kind: 'stat',
    eyebrow: withoutNeighbor(cleanString(raw.eyebrow, 60)).toUpperCase()
      || (storyTopicLabel(primaryTopic(story.topics, story.headline)) || 'Local news').toUpperCase(),
    value,
    sub_value: withoutNeighbor(cleanString(raw.sub_value, 120)) || null,
    // A chip never says how far the reader is ("3.8 mi from your area"): the story is the same for everyone (a map
    // hero's distance is added per read, never stored), and public pages have no reader.
    chips: (Array.isArray(raw.chips) ? raw.chips : []).map((chip) => withoutNeighbor(cleanString(chip, 40)))
      .filter((chip) => chip && !/\b(mi|miles?|km|minutes?|min) (from|away)\b|\byour (area|home|place)\b|\bfrom you\b/i.test(chip))
      .slice(0, 3),
    tile_value: cleanString(raw.tile_value, 8) || value.split(' ')[0].slice(0, 8),
    tile_caption: cleanString(raw.tile_caption, 14) || '',
  };
}

// A hero's colour is its story's own topic's (a budget story that a sheriff's comment joined is not red).
function heroTone(story, primary) {
  if (story.is_sensitive || primary === 'crime') return 'red';
  if (primary === 'roads') return 'amber';
  return 'primary';
}

function accentOf(story, primary) {
  if (story.is_sensitive || primary === 'crime') return 'red';
  if (primary === 'roads') return 'amber';
  if (primary === 'business' || primary === 'kids') return 'emerald';
  return 'primary';
}

async function regionCentre(story) {
  if (!story.region) return null;
  const { data } = await supabaseAdmin.from('seeder_config').select('lat, lng, timezone').eq('region', story.region).maybeSingle();
  if (!data || !Number.isFinite(Number(data.lat)) || !Number.isFinite(Number(data.lng))) return null;
  return { lat: Number(data.lat), lng: Number(data.lng), timezone: data.timezone || null };
}

// ---------------------------------------------------------------------------------------------------------------
// Writing one brief
// ---------------------------------------------------------------------------------------------------------------

/**
 * Writes a story's brief with Claude: { brief_json, headline, dek, topics, is_sensitive, hero_kind, hero_json,
 * timeline_json }, or throws. `eager` (the hourly batch) thinks a little longer than a reader's open.
 */
async function writeBrief(story, sources, { timeZone = null, eager = false } = {}) {
  const client = getAnthropicClient();
  if (!client) throw Object.assign(new Error('No Claude client'), { code: 'NO_CLIENT' });
  if (!underCap()) throw Object.assign(new Error('Daily brief budget reached'), { code: 'OVER_CAP' });
  // The hourly batch is paced per site; a reader's open is not.
  const material = await materialOf(story, sources, { paced: eager });
  if (!material.length) throw Object.assign(new Error('No sources'), { code: 'NO_SOURCES' });
  const centre = await regionCentre(story);
  const zone = timeZone || centre?.timezone || 'America/Los_Angeles';
  const limit = wordLimit(story, material);
  const zoned = { ...story, timezone: zone };
  let problems = [];
  let reply = null;
  let checked = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && !underCap()) break;
    const answer = await complete({
      client,
      model: BRIEF_MODEL,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: requestText(story, material, { timeZone: zone, limit, problems }) }],
      effort: eager ? 'medium' : 'low',
      schema: BRIEF_SCHEMA,
      maxTokens: MAX_TOKENS,
      timeoutMs: CALL_DEADLINE_MS,
    });
    spend(answer.inputTokens + answer.outputTokens);
    reply = parseJsonObject(answer.text);
    checked = guard(reply, zoned, material, { limit });
    if (!checked.problems.length) break;
    problems = checked.problems;
  }
  // What still breaks a rule after one rewrite is cut, not asked about again.
  if (checked && checked.problems.length) checked = guard(reply, zoned, material, { limit, trim: true });
  if (!checked || !checked.usable) throw Object.assign(new Error('The brief did not pass the rules'), { code: 'UNUSABLE' });
  const topics = isEventStory(story) ? (story.topics || []) : (checked.topics.length ? checked.topics : story.topics || []);
  const sensitive = Boolean(story.is_sensitive || checked.isSensitive);
  const headline = checked.headline || story.headline;
  const primary = primaryTopic(topics, headline);
  const pin = await pinFor(checked.location, story, centre);
  // The stored hero: a map of the place, else the brief's figure. A story's pictures come from its sources on every read
  // and win over either (CONTRACT §7b); the stored one stays for when no picture is left.
  let hero = null;
  const stat = !pin && checked.heroStat ? statHero(checked.heroStat, { ...story, topics, headline }) : null;
  if (pin) hero = { ...pin, tone: heroTone({ is_sensitive: sensitive }, primary) };
  else if (stat) hero = { ...stat, accent: accentOf({ is_sensitive: sensitive }, primary) };
  const runs = runsOf(material);
  // The living timeline keeps its dates and citations; the brief may say better what each report added.
  const said = new Map();
  for (const entry of checked.timeline) {
    const n = Number(entry?.citation_index);
    const summary = cleanString(entry?.summary, 160);
    if (Number.isFinite(n) && summary && !copiedIn(summary, runs) && !trailsOff(summary) && !said.has(n)) {
      said.set(n, { label: withoutNeighbor(cleanString(entry?.label, 40)), summary: withoutNeighbor(summary) });
    }
  }
  // The whole timeline stays stored (a left-out source's entries are only hidden where it is read, so they come back
  // if the source is approved again).
  const timeline = (Array.isArray(story.timeline_json) ? story.timeline_json : []).map((entry, index) => {
    const better = (entry.citation_indexes || []).map((n) => said.get(n)).find(Boolean);
    if (!better) return entry;
    return { ...entry, summary: better.summary, label: index === 0 ? 'First reported' : (better.label || entry.label) };
  });
  return {
    brief_json: { ...checked.brief, model: BRIEF_MODEL, generated_at: new Date().toISOString() },
    headline,
    dek: checked.dek || story.dek,
    topics,
    is_sensitive: sensitive,
    // A brief that finds no hero of its own stores none (the read draws the source's picture, a figure or the
    // headline): an older brief's map is never kept under a place this brief doesn't confirm.
    hero_kind: hero?.kind || 'typography',
    hero_json: hero || null,
    timeline_json: timeline,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Single flight
// ---------------------------------------------------------------------------------------------------------------

async function readStoryRow(id) {
  const { data } = await supabaseAdmin.from('around_you_stories').select(STORY_COLUMNS).eq('id', id).maybeSingle();
  return data || null;
}

// The database lease: this process writes the brief unless another one is (and its lease is fresh).
async function takeLease(story) {
  const now = new Date();
  const stale = new Date(now.getTime() - LEASE_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('around_you_stories')
    .update({ brief_status: 'generating', brief_updated_at: now.toISOString() })
    .eq('id', story.id)
    .or(`brief_status.in.(pending,failed),and(brief_status.eq.generating,brief_updated_at.lt.${stale})`)
    .select(STORY_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function waitForOther(id, waitMs) {
  const until = Date.now() + Math.max(waitMs, WAIT_POLL_MS);
  let row = await readStoryRow(id);
  while (row && row.brief_status === 'generating' && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
    row = await readStoryRow(id);
  }
  return row;
}

async function saveWritten(leased, written, { upgrade = false, over = null } = {}) {
  // A story's first written brief names its public page: until now it had none (only written briefs are public), so
  // no one holds a link to it, and the slug follows the headline people will see ("clark-county-council-adopts-…",
  // not the first outlet's "sheriff-questions-…"). Once public, the slug never changes: a written brief is never
  // replaced by a facts-only one (saveFactsOnly), so a story that was public always arrives here with its written brief.
  const firstWritten = !leased.brief_json || UNWRITTEN_MODELS.has(leased.brief_json.model);
  const slug = firstWritten && written.headline && !isEventStory(leased)
    ? `${slugify(written.headline) || 'story'}-${String(leased.id).slice(0, 8)}` : null;
  let query = supabaseAdmin.from('around_you_stories').update({
    ...(slug && slug !== leased.slug ? { slug } : {}),
    brief_status: 'ready',
    brief_json: written.brief_json,
    brief_updated_at: new Date().toISOString(),
    headline: written.headline,
    dek: written.dek,
    topics: written.topics,
    is_sensitive: written.is_sensitive,
    hero_kind: written.hero_kind,
    hero_json: written.hero_json,
    timeline_json: written.timeline_json,
  }).eq('id', leased.id);
  // A lease's brief lands only while the lease is still ours; an upgrade only over the facts-only brief it replaces; a
  // rewrite only over the very brief it was written to replace.
  if (over) query = query.eq('brief_status', 'ready').eq('brief_json->>generated_at', String(over.brief_json?.generated_at || ''));
  else query = upgrade ? query.eq('brief_status', 'ready').eq('brief_json->>model', FACTS_ONLY) : query.eq('brief_status', 'generating');
  const { data, error } = await query.select(STORY_COLUMNS).maybeSingle();
  if (error) throw error;
  return data ? saved(data) : readStoryRow(leased.id);
}

function upgradeable(story) {
  return story?.brief_status === 'ready' && story.brief_json?.model === FACTS_ONLY && !isEventStory(story);
}

// A written brief that cites a source no longer listed under its story (`sources`: the story's sources once the left-out
// ones are gone: quarantined, paused by its site's terms, on a site whose terms forbid our use). It is written again
// from the sources left on its next open; its slug stays, and it stays as it is until the new one lands.
function citesLeftOut(story, sources) {
  if (story?.brief_status !== 'ready' || !story.brief_json || UNWRITTEN_MODELS.has(story.brief_json.model) || isEventStory(story)) {
    return false;
  }
  const kept = new Set((sources || []).map((source) => Number(source.citation_index)));
  return kept.size > 0 && [...citationsIn(story.brief_json)].some((n) => !kept.has(n));
}

/**
 * Makes sure a story has a brief: returns the story row as it is once a brief is ready (or, for a facts-only brief
 * waiting for a real one, at once). Writes it with Claude when it can (one call per story, however many ask), the
 * facts-only brief when it can't. `sources` are the story's sources in citation order.
 */
async function ensureBrief(story, sources, { timeZone = null, eager = false, waitMs = 0 } = {}) {
  if (!story) return story;
  if (story.brief_status === 'ready') {
    // A facts-only brief, or a written one that cites a source since left out, is written over in the background when
    // a writer is ready; the reader keeps it meanwhile (without the citations that lead nowhere). A failed rewrite
    // leaves the written brief as it is: never downgraded.
    const rewrite = citesLeftOut(story, sources);
    if ((upgradeable(story) || rewrite) && writerReady() && !inFlight.has(story.id)) {
      const upgrade = writeBrief(story, sources, { timeZone, eager })
        .then((written) => saveWritten(story, written, rewrite ? { over: story } : { upgrade: true }))
        .catch((err) => {
          logger.info(`Around you: a ${rewrite ? 'brief citing a left-out source was not rewritten' : 'facts-only brief was not upgraded'}`,
            { story: story.id, error: err.message });
          return story;
        })
        .finally(() => inFlight.delete(story.id));
      inFlight.set(story.id, upgrade);
      if (eager) return upgrade;
    }
    return story;
  }
  if (inFlight.has(story.id)) return inFlight.get(story.id);
  const work = (async () => {
    if (!writerReady()) return saveFactsOnly(story, sources, timeZone);
    const leased = await takeLease(story);
    if (!leased) return waitForOther(story.id, waitMs || 25_000);
    try {
      return await saveWritten(leased, await writeBrief(leased, sources, { timeZone, eager }));
    } catch (err) {
      logger.warn('Around you: a brief could not be written', { story: story.id, code: err.code || null, status: err.status || null, error: err.message });
      // The reader gets the facts the sources give rather than a brief that never comes.
      const { data } = await supabaseAdmin.from('around_you_stories').update({ brief_status: 'pending' })
        .eq('id', story.id).eq('brief_status', 'generating').select(STORY_COLUMNS).maybeSingle();
      return saveFactsOnly(data || leased, sources, timeZone);
    }
  })().finally(() => inFlight.delete(story.id));
  inFlight.set(story.id, work);
  return work;
}

/** Briefs written today in this process and the day's cap: { tokens, cap }. */
function budget() {
  if (spent.day !== today()) spent = { day: today(), tokens: 0 };
  return { tokens: spent.tokens, cap: dailyCap() };
}

module.exports = {
  ensureBrief,
  factsOnlyBrief,
  writeBrief,
  writerReady,
  onBriefSaved,
  budget,
  guard,
  runsOf,
  copiedIn,
  materialOf,
  FACTS_ONLY,
  BRIEF_MODEL,
  BRIEF_SCHEMA,
  STORY_COLUMNS,
  UNWRITTEN_MODELS,
  hostOf,
  joinNames,
  // A site's robots.txt for Pantopus's reader (also the picture-size step's: services/aroundYou/pictureSizes.js).
  robotsLets,
  // The map pin of a brief's place (also for re-checking stored pins).
  pinFor,
  regionCentre,
};
