/**
 * Around you's topics (founder, November 24, 2026): the row of chips over the list (Events, Kids & schools, Sports,
 * Government, Business, Roads & safety), and which of them an item belongs to. Pure: no reads.
 *
 * An item's topics come, in this order, from where it shows (a calendar event is an event; an alert or a road project
 * is Roads & safety), from its source when the source is about one thing (seeder_sources.topic: an outlet's sports
 * feed), from the outlet's own labels for the story (seeder_content_queue.outlet_tags: "Schools", "Prep Sports",
 * "Vancouver City Council", read from the outlet's feed by services/aroundYou/feeds/outletTags.js), and only when the
 * outlet gave no label that says anything, from whole words in the headline (the summary's passing words misfile too
 * many stories). No model.
 */

const TOPICS = [
  { id: 'events', title: 'Events' },
  { id: 'kids', title: 'Kids & schools' },
  { id: 'sports', title: 'Sports' },
  { id: 'government', title: 'Government' },
  { id: 'business', title: 'Business' },
  { id: 'safety', title: 'Roads & safety' },
];
const TOPIC_IDS = TOPICS.map((topic) => topic.id);
// Two more lists the apps offer beside the topics: everything, and what people replied or reacted to.
const ALL = 'all';
const TALKED = 'talked';
const LISTS = [ALL, TALKED, ...TOPIC_IDS];
const MAX_TOPICS = 3;
// The sections whose items are stories: they stay listed after they leave the first page.
const STORY_SECTIONS = new Set(['headlines', 'around_town', 'across_state', 'more']);

const words = (list) => new RegExp(`\\b(${list.join('|')})\\b`, 'i');

// The outlet's own labels, one label at a time ("Prep Sports", "Battle Ground Public Schools").
const TAG_RULES = {
  sports: words(['sports?', 'prep', 'athletics?', 'football', 'basketball', 'baseball', 'softball', 'soccer',
    'volleyball', 'wrestling', 'golf', 'tennis', 'hockey', 'blazers', 'timbers', 'thorns', 'seahawks', 'mariners',
    'kraken', 'sounders', 'winterhawks', 'outdoors', 'fishing', 'hunting']),
  kids: words(['schools?', 'education', 'students?', 'teachers?', 'k-?12', 'kids', 'children', 'youth', 'famil(y|ies)',
    'parent(s|ing)?', 'child ?care']),
  government: words(['politics', 'elections?', 'government', 'council', 'commission(ers)?', 'legislature', 'ballot',
    'lev(y|ies)', 'mayor', 'city hall', 'public meetings?', 'taxes', 'budget']),
  business: words(['business(es)?', 'econom(y|ic)', 'real estate', 'housing', 'jobs?', 'employment', 'retail',
    'restaurants?', 'dining', 'food (&|and) drink', 'breweries', 'tourism', 'working']),
  safety: words(['traffic', 'roads?', 'transportation', 'transit', 'weather', 'wildfires?', 'emergenc(y|ies)',
    'outages?', 'construction', 'bridges?']),
};

// The headline, for a story whose outlet gave no telling label.
const WORD_RULES = {
  sports: words(['football', 'basketball', 'baseball', 'softball', 'soccer', 'volleyball', 'wrestling', 'lacrosse',
    'track and field', 'cross[- ]country', 'swim(ming)? (meet|team)', 'playoffs?', 'semifinals?', 'quarterfinals?',
    'state title', 'league title', 'varsity', 'scoreboard', 'prep (sports|roundup)', 'trail blazers', 'blazers',
    'timbers', 'thorns', 'seahawks', 'mariners', 'kraken', 'sounders', 'winterhawks', 'head coach', 'quarterback',
    'touchdowns?']),
  kids: words(['schools?', 'students?', 'teachers?', 'kindergarten', 'preschool', 'pre-k', 'child ?care', 'day ?care',
    'ptsa?', 'kids', 'children', 'toddlers?', 'teens?', 'youth', 'family[- ]friendly', 'storytime',
    'story time', 'playgrounds?', 'graduat(es?|ion)', 'superintendent', 'classrooms?']),
  government: words(['city council', 'county council', 'council (members?|votes?|approves?|meeting)', 'councilors?',
    'commissioners?', 'mayor', 'ordinance', 'ballot', 'elections?', 'voters?', 'lev(y|ies)', 'bond measure',
    'initiative', 'legislature', 'lawmakers?', 'legislators?', 'governor', 'state (senate|house|budget)', 'budget',
    'tax(es)?', 'public hearing', 'town hall', 'zoning', 'rezon(e|ing)', 'land use', 'moratorium', 'city manager',
    'county manager', 'port commission', 'annexation', 'permits?']),
  business: words(['business(es)?', 'restaurants?', 'brewer(y|ies)', 'brewpub', 'cafe', 'bakery', 'retail(ers?)?',
    'compan(y|ies)', 'jobs?', 'layoffs?', 'hiring', 'employers?', 'unemployment', 'econom(y|ic)', 'housing market',
    'home (prices|sales)', 'rents?', 'real estate', 'developers?', 'apartments?', 'subdivision', 'startup',
    'manufactur(er|ing)', 'chamber of commerce', 'dealerships?', 'storefronts?', 'grand opening', 'stores?',
    'shops?', 'boutique', 'closing after', 'going out of business', 'new location', 'expansion']),
  safety: words(['road ?work', 'closures?', 'detours?', 'lane (closures?|restrictions?)', 'traffic', 'crash(es)?',
    'collision', 'outages?', 'storms?', 'flood(ing|s)?', 'wildfires?', 'brush fire', 'house fire',
    'fire (crews|department|district)', 'evacuat(e|ed|ion|ions)', 'wind advisory', 'winter (storm|weather)', 'snow',
    'icy', 'ice storm', 'heat (wave|advisory)', 'smoke', 'air quality', 'burn ban', 'landslides?', 'boil[- ]water',
    'recalls?', 'scams?']),
};

// Labels that say a story is not one for this page, whatever else it is labelled.
const NOT_NEWS_TAG = /^\s*(legal notices?|public notices?|obituar(y|ies)|death notices?|opinions?|letters?( to the editor)?|editorials?|columns?|sponsored( content)?|classifieds?|advertorial|horoscopes?|comics|puzzles)\s*$/i;
// A wire story: labelled for the nation or the world and not for anywhere local.
const WIRE_TAG = /^\s*(nation( (&|and) world)?|national|world|u\.?s\.?( news)?|associated press|ap|wire)\s*$/i;
const LOCAL_TAG = /\b(local|county|city|neighbou?rhood|community)\b/i;

function cleanTags(tags) {
  return (Array.isArray(tags) ? tags : [])
    .filter((tag) => typeof tag === 'string')
    .map((tag) => tag.replace(/\s+/g, ' ').trim())
    .filter((tag) => tag && tag.length <= 80)
    .slice(0, 24);
}

/**
 * Whether the outlet's own labels keep a story off the page: a notice, an obituary or an opinion piece; or a wire
 * story (labelled for the nation or the world) with no label for anywhere local. `placeWords` are the region's own
 * (its city, its county), so "Clark County News" or "Camas" counts as local.
 */
function leftOutByTags(tags, placeWords = []) {
  const list = cleanTags(tags);
  if (!list.length) return false;
  if (list.some((tag) => NOT_NEWS_TAG.test(tag))) return true;
  if (!list.some((tag) => WIRE_TAG.test(tag))) return false;
  return !list.some((tag) => LOCAL_TAG.test(tag) || placeWords.some((word) => word.test(tag)));
}

function byRules(rules, text) {
  return TOPIC_IDS.filter((id) => rules[id] && rules[id].test(text));
}

/**
 * An item's topics, at most three, in the chips' order. `sectionId` is the section that took it, `kind` its source's
 * kind ('rss', 'ical', 'wildfire', …), `sourceTopic` its source row's topic, `tags` the outlet's labels.
 */
function topicsOf({ sectionId, kind, sourceTopic, tags, title }) {
  const found = new Set();
  if (sectionId === 'events' || kind === 'ical') found.add('events');
  if (sectionId === 'alerts' || sectionId === 'roads') found.add('safety');
  if (TOPIC_IDS.includes(sourceTopic)) found.add(sourceTopic);
  // A tip, a day in history and the On watch card are not about a topic.
  if (!STORY_SECTIONS.has(sectionId)) return TOPIC_IDS.filter((id) => found.has(id));
  const fromTags = new Set(cleanTags(tags).flatMap((tag) => byRules(TAG_RULES, tag)));
  const fromOutlet = fromTags.size ? fromTags : new Set(byRules(WORD_RULES, String(title || '')));
  for (const id of fromOutlet) found.add(id);
  return TOPIC_IDS.filter((id) => found.has(id)).slice(0, MAX_TOPICS);
}

function topicTitle(id) {
  return TOPICS.find((topic) => topic.id === id)?.title || null;
}

/*
 * The magazine's topics (AYM, December 2, 2026). The chips of the redesigned Around you, in their order: Events,
 * Roads & weather, Politics & gov, Kids & schools, Business & housing, Crime & safety, Sports. The lists above (TOPICS)
 * stay what the apps from before the magazine read in `lists`; a story's topics are these. 'local' ("Local news") is
 * a story's topic only when none of the seven fits: never a chip, a list or a mute. Politics, Crime & safety and
 * Sports can be muted (PostMute, surface 'around_you').
 */
const STORY_TOPICS = [
  { id: 'events', label: 'Events' },
  { id: 'roads', label: 'Roads & weather' },
  { id: 'politics', label: 'Politics & gov' },
  { id: 'kids', label: 'Kids & schools' },
  { id: 'business', label: 'Business & housing' },
  { id: 'crime', label: 'Crime & safety' },
  { id: 'sports', label: 'Sports' },
];
const STORY_TOPIC_IDS = STORY_TOPICS.map((topic) => topic.id);
const LOCAL_TOPIC = { id: 'local', label: 'Local news' };
const MUTABLE_TOPICS = ['politics', 'crime', 'sports'];
// A story's own topic is the first of its topics in this order: what someone most needs to know it is.
const PRIMARY_ORDER = ['crime', 'roads', 'politics', 'kids', 'business', 'sports', 'events'];
// The lists the apps ask for by id: the magazine's topics, and the ids of the apps from before it.
const LIST_TOPICS = {
  ...Object.fromEntries(STORY_TOPIC_IDS.map((id) => [id, [id]])),
  government: ['politics'],
  safety: ['crime', 'roads'],
};
const STORY_LISTS = [ALL, TALKED, ...Object.keys(LIST_TOPICS)];

// Headline words for the two topics the old lists didn't have, and for what makes a story sensitive. Whole words.
// Someone missing, a shot fired, a charge filed: the words' crime sense only ("missing link", "flu shot", "charges
// customers", "search for a superintendent" are not).
const MISSING = "(reported|gone|still|remains?) missing|missing[- ](man|woman|persons?|people|child|children|boy|girl|teens?|hiker|climber|kayaker|swimmer|boater|senior|\\d+-year-old)";
const SHOT = '(was|were|been|fatally|man|woman|teens?|boy|girl|officer|deputy|person|people|\\d+) shot|shot (and killed|and wounded|dead|to death|by police|by a deputy)';
// What happened: an incident is Crime & safety whatever else a story is about.
const INCIDENT_WORDS = words(['arrest(s|ed)?', 'charged with', 'charges (filed|against|dropped)', 'faces? charges',
  'suspects?', 'shootings?', SHOT, 'stabb(ed|ing)', 'robber(y|ies)',
  'robbed', 'burglar(y|ies|s)?', 'thefts?', 'thie(f|ves)', 'stolen', 'steals?', 'homicides?', 'murder(ed|s)?',
  'assault(ed|s)?', 'crash(es)?', 'collisions?', MISSING,
  'search(es|ing)? for (a |an |the )?(missing|lost|suspects?|man|woman|child|boy|girl|teens?|hiker|climber|swimmer|boater|driver)',
  'rescued?', 'house fire',
  'brush fire', 'apartment fire', 'structure fire', 'firefighters?', 'evacuat(e|ed|ion|ions)', 'scams?', 'fraud',
  'sentenced', 'jail', 'prison', 'convicted', 'guilty', 'vandal(s|ism)?', 'break-?ins?', 'catalytic converters?',
  'gunfire', 'gunman', 'manhunt', 'lockdown', 'amber alert']);
// Who: a police or sheriff's story is Crime & safety unless it is about a council's budget, a levy or a contract
// ("Sheriff questions County Council's priorities if council approves budget cuts" is Politics & gov).
const AGENCY_WORDS = words(['police', 'sheriff', "sheriff'?s office", 'deputies', 'deputy', 'officers?', 'troopers?']);
const CIVIC_WORDS = words(['councils?', 'councilors?', 'commission(ers)?', 'budgets?', 'lev(y|ies)', 'tax(es)?',
  'ballot', 'elections?', 'mayor', 'ordinance', 'contracts?', 'unions?', 'pay', 'salar(y|ies)', 'hiring', 'staffing',
  'funding', 'priorities', 'chief named', 'new chief']);
function crimeIn(text) {
  return INCIDENT_WORDS.test(text) || (AGENCY_WORDS.test(text) && !CIVIC_WORDS.test(text));
}
const SENSITIVE_WORDS = words(['killed', 'kills?', 'killing', 'dead', 'dies', 'died', 'death', 'deaths', 'fatal(ly)?',
  'fatalit(y|ies)', 'injur(ed|ies|y)', 'hurt', 'shootings?', SHOT, 'stabb(ed|ing)', 'assault(ed|s)?',
  'homicides?', 'murder(ed|s)?', MISSING, 'drown(ed|ing|s)?', 'overdoses?', 'victims?', 'body found',
  'remains found', 'tributes?', 'mourn(s|ing)?', 'memorial', 'sexual']);
// Homes being built, zoned or sold are Business & housing, even when an outlet files them under transportation.
const HOUSING_WORDS = words(['housing', 'homes? (built|planned|proposed)', 'apartment (complex|building|project|development|units)s?',
  'new apartments', 'condos?', 'townhomes?',
  'developments?', 'developers?', 'subdivisions?', 'zoning', 'rezon(e|es|ing)', 'middle housing', 'flex ?plex',
  'duplex(es)?', 'triplex(es)?', 'plex', 'affordable units?', 'housing units?', 'rents?', 'landlords?', 'tenants?',
  'real estate', 'home prices?', 'mortgages?']);
// What makes a story about the roads or the weather for certain (not just filed near them).
const ROAD_FACT_WORDS = words(['closures?', 'closed', 'detours?', 'lanes?', 'traffic', 'road ?work', 'paving',
  'potholes?', 'i-\\d+', 'sr[- ]?\\d+', 'highway', 'freeway', 'bridge', 'storms?', 'snow', 'flood(s|ing)?',
  'wind(s)?', 'power outages?', 'sinkhole']);
// Roads & weather: the roads, getting around and the weather. "Closed" and "closure" count only with a road in sight
// (a school's or a bank's closure is not a road story); "ICE", "heat pumps" and "winds down" are not weather.
const ROADS_WORDS = words(['roads?', 'road ?work', 'detours?', 'lanes?', 'traffic', 'bridges?',
  'highways?', 'freeway', 'interstate', 'i-\\d+', 'sr[- ]?\\d+', 'potholes?', 'paving', 'transit', 'buses', 'c-tran',
  'trimet', 'max line', 'streetcar', 'transportation', 'odot', 'wsdot', 'txdot', 'intersections?',
  'red[- ]light cameras?', 'weather', 'storms?', 'thunderstorms?', 'snow(fall|pack|storms?)?', 'ice storms?',
  'black ice', 'icy', 'rain(fall|y|s|storms?)?', 'showers?', 'drizzle', 'downpours?', 'sleet', 'hail',
  'freez(e|es|ing)', 'frost', 'temperatures?', 'forecasts?', '(wettest|driest|warmest|coldest|hottest)',
  '(cold|warm) fronts?', 'atmospheric rivers?', 'high winds?', 'winds? (advisory|warning|gusts?)', 'windy',
  'wind ?storms?', 'gusts?', 'flood(s|ing)?', 'fog', 'heat waves?', 'heat (advisory|warning|dome)',
  '(extreme|excessive) heat', 'king tides?', 'power outages?', 'outages?', 'air quality', 'avalanches?',
  'tornado(es)?', 'hurricanes?', 'drought']);
const CLOSURE_WORDS = words(['closures?', 'closed', 'closing']);
const ROAD_CONTEXT = words(['roads?', 'streets?', 'lanes?', 'bridges?', 'highways?', 'freeway', 'interstate',
  'i-\\d+', 'sr[- ]?\\d+', 'us[- ]?\\d+', 'hwy', 'ramps?', 'exits?', 'intersections?', 'traffic', 'detours?',
  'drivers?', 'commut(e|ers?|ing)', 'trails?', 'ferry', 'crossings?', 'overpass', 'tunnel', 'boulevard', 'avenue',
  'parkway', 'route \\d+']);
function roadsIn(text) {
  return ROADS_WORDS.test(text) || (CLOSURE_WORDS.test(text) && ROAD_CONTEXT.test(text));
}

/**
 * A story's topics and whether it is sensitive, from its items: `legacyTopics` are the topics the items carry
 * (topicsOf above), `titles` their headlines, `kind` 'event' for a calendar event. Returns { topics, topic, isSensitive }:
 * `topics` in the chips' order (at most three), `topic` the story's own topic ('local' when none fits).
 */
function storyTopicsOf({ legacyTopics = [], titles = [], kind = null }) {
  const text = titles.filter(Boolean).join(' \n ');
  const found = new Set();
  if (kind === 'event') found.add('events');
  for (const id of legacyTopics) {
    if (id === 'government') found.add('politics');
    else if (id === 'safety') {
      // The old "Roads & safety": an incident is Crime & safety, a road or the weather is Roads & weather; neither
      // (a fire district's toy drive, a bank's closure) is neither.
      if (crimeIn(text)) found.add('crime');
      if (roadsIn(text)) found.add('roads');
    } else if (STORY_TOPIC_IDS.includes(id)) found.add(id);
  }
  if (kind !== 'event' && crimeIn(text)) found.add('crime');
  if (kind !== 'event' && HOUSING_WORDS.test(text)) {
    found.add('business');
    // A housing project filed under transportation is a housing story, unless it really is about a road.
    if (!ROAD_FACT_WORDS.test(text)) found.delete('roads');
  }
  const isSensitive = kind !== 'event' && SENSITIVE_WORDS.test(text);
  const topics = PRIMARY_ORDER.filter((id) => found.has(id)).slice(0, MAX_TOPICS);
  const ordered = STORY_TOPIC_IDS.filter((id) => topics.includes(id));
  return { topics: ordered, topic: topics[0] || LOCAL_TOPIC.id, isSensitive };
}

function storyTopicLabel(id) {
  return STORY_TOPICS.find((topic) => topic.id === id)?.label || (id === LOCAL_TOPIC.id ? LOCAL_TOPIC.label : null);
}

/** A story's topics, at most three (the most telling ones), in the chips' order. */
function capTopics(list = []) {
  const kept = PRIMARY_ORDER.filter((id) => list.includes(id)).slice(0, MAX_TOPICS);
  return STORY_TOPIC_IDS.filter((id) => kept.includes(id));
}

// What a headline itself speaks to, topic by topic (whole words).
const HEADLINE_SAYS = {
  crime: crimeIn,
  roads: roadsIn,
  politics: (text) => WORD_RULES.government.test(text) || /\b(council|commission(ers)?|legislat\w*|lawmakers?|governor|mayor|politic\w*)\b/i.test(text),
  kids: (text) => WORD_RULES.kids.test(text),
  business: (text) => WORD_RULES.business.test(text) || HOUSING_WORDS.test(text),
  sports: (text) => WORD_RULES.sports.test(text),
  events: (text) => /\b(festival|parade|concert|market|fair|celebration|tree lighting|fireworks|open house)\b/i.test(text),
};

/**
 * A story's own topic: of its stored topics, the first in PRIMARY_ORDER that its headline speaks to, else the first
 * in PRIMARY_ORDER, else 'local'. A county budget story that a sheriff's comment joined is Politics & gov, not Crime &
 * safety; a story whose headline names no topic keeps the order (an incident first).
 */
function primaryTopic(topics = [], headline = null) {
  const list = Array.isArray(topics) ? topics : [];
  if (headline) {
    const said = PRIMARY_ORDER.find((id) => list.includes(id) && HEADLINE_SAYS[id]?.(String(headline)));
    if (said) return said;
  }
  return PRIMARY_ORDER.find((id) => list.includes(id)) || LOCAL_TOPIC.id;
}

module.exports = {
  TOPICS, TOPIC_IDS, ALL, TALKED, LISTS, STORY_SECTIONS, topicsOf, topicTitle, leftOutByTags, cleanTags,
  STORY_TOPICS, STORY_TOPIC_IDS, LOCAL_TOPIC, MUTABLE_TOPICS, LIST_TOPICS, STORY_LISTS, storyTopicsOf,
  storyTopicLabel, primaryTopic, capTopics, crimeIn, roadsIn,
};
