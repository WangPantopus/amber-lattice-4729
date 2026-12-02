/**
 * Around you's Pantopus Briefs (AYM, December 2, 2026). A story's brief (around_you_stories.brief_json, CONTRACT.md §2)
 * is written when someone opens the story (once, however many open it at the same time) or ahead of time for the top
 * stories of places people read.
 *
 * Until a brief can be written, a story never waits forever: its brief is the facts the sources give on their own —
 * which outlets reported what, and when — with every line cited. Such a brief ('facts-only') is ready in the reader
 * but stays off the public pages, and is written over as soon as a real brief can be.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { dateParts, joinNames } = require('./storyDto');
const { storyTopicLabel, primaryTopic } = require('./topics');

const FACTS_ONLY = 'facts-only';

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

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
  const bullets = [...byOutlet.values()].slice(0, 3)
    .map((source) => `${source.outlet_name}: “${source.original_title}” [${source.citation_index}]`);
  const facts = [
    { label: 'Sources', value: plural(outlets.length || 1, 'outlet', 'outlets') },
    { label: 'First reported', value: when(first) },
  ];
  if (last - first >= 3_600_000) facts.push({ label: 'Latest update', value: when(last) });
  facts.push({ label: 'Topic', value: storyTopicLabel(primaryTopic(story.topics || [])) || 'Local news' });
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
    // Who reported it, for a reader that shows a credit line.
    credit: outlets.length ? `Reported by ${joinNames(outlets.slice(0, 3))}${outlets.length > 3 ? ` and ${plural(outlets.length - 3, 'other', 'others')}` : ''}` : null,
  };
}

/**
 * Makes sure a story has a brief: returns the story row with brief_status 'ready' (or 'failed'), writing the brief
 * when it has none. `sources` are its sources in citation order. A story that already has one is returned as it is.
 */
async function ensureBrief(story, sources, { timeZone = null } = {}) {
  if (!story || story.brief_status === 'ready') return story;
  const brief = factsOnlyBrief(story, sources, { timeZone });
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('around_you_stories')
    // updated_at is when the story last gained a source (the clusterer's); a brief doesn't move it.
    .update({ brief_status: 'ready', brief_json: brief, brief_updated_at: now })
    .eq('id', story.id).neq('brief_status', 'ready')
    .select('*')
    .maybeSingle();
  if (error) {
    logger.warn('Around you: a brief could not be kept', { story: story.id, error: error.message });
    return { ...story, brief_status: 'ready', brief_json: brief, brief_updated_at: now };
  }
  if (data) return data;
  // Another reader's brief landed first.
  const again = await supabaseAdmin.from('around_you_stories').select('*').eq('id', story.id).maybeSingle();
  return again.data || { ...story, brief_status: 'ready', brief_json: brief, brief_updated_at: now };
}

module.exports = { ensureBrief, factsOnlyBrief, FACTS_ONLY };
