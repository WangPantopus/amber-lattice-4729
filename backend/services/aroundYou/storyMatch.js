/**
 * Around you's story matching (AYM, December 2, 2026): whether two outlets' items are about the same local event, by
 * their headlines and, for a close call, the outlets' own summaries. Pure, no model: words are folded to a light stem,
 * weighted by how rare they are among the items being compared (a city's own name says little, "sinkhole" says a lot),
 * and compared as a weighted overlap. Road numbers ("I-205", "SR 14", "Highway 14") and dollar amounts are kept as one
 * word each; two different game scores or "boys" against "girls" keep two games apart.
 *
 * services/aroundYou/clusterer.js uses this to put the items of one event into one story.
 */

const STOP = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'as', 'is',
  'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'will', 'would', 'could',
  'should', 'can', 'may', 'might', 'must', 'has', 'have', 'had', 'do', 'does', 'did', 'after', 'before', 'over', 'under',
  'into', 'onto', 'about', 'up', 'down', 'out', 'off', 'than', 'then', 'just', 'what', 'who', 'whom', 'why', 'how',
  'when', 'where', 'which', 'their', 'his', 'her', 'hers', 'they', 'them', 'he', 'she', 'we', 'you', 'your', 'our',
  'us', 'not', 'no', 'if', 'so', 'too', 'very', 'via', 'per', 'vs', 'amid', 'says', 'say', 'said', 'here', 'there',
  'now', 'also', 'still', 'more', 'most', 'some', 'any', 'all', 'each', 'other', 'others', 'such', 'only', 'own', 'same',
  'new', 'news', 'video', 'photos', 'watch', 'live', 'update', 'updated', 'report', 'reports', 'story', 'today',
  'tonight', 'yesterday', 'tomorrow', 'week', 'weeks', 'weekend', 'year', 'years', 'day', 'days', 'local', 'area',
  'get', 'gets', 'got', 'make', 'makes', 'made', 'take', 'takes', 'took', 'one', 'like', 'way', 'back', 'set',
]);

// Words that tell two near-identical headlines apart: a boys' game and a girls' game the same night.
const SIDES = [['boy', 'girl'], ['men', 'women'], ['man', 'woman'], ['north', 'south'], ['east', 'west'],
  ['eastbound', 'westbound'], ['northbound', 'southbound'], ['approv', 'reject'], ['open', 'clos'],
  ['daytim', 'nighttim'], ['daytim', 'overnight']];
// Dates say which day's edition a recurring column is ("Scoreboard … Nov. 28" against "… Dec. 1"); they are not words.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'];
const MONTH_WORDS = new Set([...MONTHS, 'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september',
  'october', 'november', 'december']);
const WEEKDAYS = new Set(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'mon', 'tue',
  'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun']);
const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/gi;
// A recurring column's name before its colon ("OPB's First Look: …", "Weather Eye: …", "Get Busy: …").
const SERIES = /^\s*([^:]{2,40}):\s+(.+)$/;
// Rare shared words count for this much (weights are about 2 for a town's own name and 5 for a word two items share).
const RARE_SHARED = 10;

const ROAD = /\b(?:interstate|i|state\s+route|sr|highway|hwy|us|u\.s\.|route|rte)[\s-]*(\d{1,3}[a-z]?)\b/gi;
const MONEY = /\$\s?(\d+(?:[.,]\d+)?)\s*(billion|million|thousand|[bmk])?\b/gi;
const SCORE = /\b(\d{1,3})\s?[-–]\s?(\d{1,3})\b/g;

/** A word folded to a light stem: "closures", "closed" and "closing" all become "clos"; "agencies" "agency". */
function stem(word) {
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (/(ches|shes|xes|zes)$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 5 && w.endsWith('ure')) w = w.slice(0, -3);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  // "stopp" (stopped) and "stop" are one word.
  if (w.length > 4 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
  return w;
}

function moneyWord(amount, unit) {
  const value = Number(String(amount).replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  const scale = { billion: 'b', b: 'b', million: 'm', m: 'm', thousand: 'k', k: 'k' }[String(unit || '').toLowerCase()] || '';
  return `usd${value}${scale}`;
}

/**
 * The words of a text: { words: Set, roads: Set, money: Set, scores: Set, sides: Set }. `words` holds every folded
 * word, including the road and money words, so they count toward overlap like any other word.
 */
function wordsOf(text) {
  const raw = String(text || '').replace(/[’‘`]/g, "'");
  const words = new Set();
  const roads = new Set();
  const money = new Set();
  const scores = new Set();
  let rest = raw.replace(ROAD, (_, number) => {
    const word = `road${number.toLowerCase()}`;
    roads.add(word);
    words.add(word);
    return ' ';
  });
  rest = rest.replace(MONEY, (_, amount, unit) => {
    const word = moneyWord(amount, unit);
    if (word) {
      money.add(word);
      words.add(word);
    }
    return ' ';
  });
  const dates = new Set();
  rest = rest.replace(MONTH_DAY, (_, month, day) => {
    dates.add(`${month.toLowerCase().slice(0, 3)}${Number(day)}`);
    return ' ';
  });
  rest = rest.replace(SCORE, (match, a, b) => {
    // A date range ("Dec. 1-3") is not a score: only pairs where both sides look like points.
    if (Number(a) >= 10 || Number(b) >= 10) scores.add(`${a}-${b}`);
    return ' ';
  });
  for (const token of rest.toLowerCase().replace(/'s\b/g, '').split(/[^a-z0-9]+/)) {
    if (!token || STOP.has(token) || /^\d{1,2}$/.test(token) || MONTH_WORDS.has(token) || WEEKDAYS.has(token)) continue;
    words.add(stem(token));
  }
  const sides = new Set();
  for (const pair of SIDES) for (const side of pair) if (words.has(side)) sides.add(side);
  return { words, roads, money, scores, sides, dates };
}

/** An item's features: its headline's words and, for close calls, the headline with the outlet's summary. */
function featuresOf({ title, summary }) {
  const series = SERIES.exec(String(title || ''));
  const head = wordsOf(title);
  const body = summary ? wordsOf(`${title} ${summary}`) : head;
  return {
    head,
    body,
    // A recurring column is matched by what follows its name.
    series: series ? series[1].toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : null,
    rest: series ? wordsOf(series[2]) : null,
  };
}

/** How rare each word is among these features' headlines and summaries: word → weight (≥ 1). */
function weightsOf(featureList) {
  const count = new Map();
  for (const features of featureList) {
    for (const word of features.body.words) count.set(word, (count.get(word) || 0) + 1);
  }
  const total = featureList.length;
  const weights = new Map();
  for (const [word, seen] of count) weights.set(word, 1 + Math.log((1 + total) / (1 + seen)));
  // How many items each word is in: a word in three items or fewer is a rare one (a street, a name, "sinkhole").
  weights.seen = count;
  return weights;
}

const RARE_AT_MOST = 3;
function rareOf(words, weights) {
  return words.filter((word) => (weights.seen?.get(word) ?? 1) <= RARE_AT_MOST && !/^\d+$/.test(word));
}

function weighted(words, weights) {
  let sum = 0;
  for (const word of words) sum += weights.get(word) ?? 1 + Math.log(2);
  return sum;
}

/** Weighted overlap of two word sets: { shared, jaccard, overlap }. */
function overlapOf(a, b, weights) {
  const shared = [...a].filter((word) => b.has(word));
  const both = weighted(shared, weights);
  const left = weighted(a, weights);
  const right = weighted(b, weights);
  const union = left + right - both;
  return {
    shared,
    jaccard: union > 0 ? both / union : 0,
    overlap: Math.min(left, right) > 0 ? both / Math.min(left, right) : 0,
  };
}

function conflict(a, b) {
  // Two days' editions of one column.
  if (a.dates.size && b.dates.size && ![...a.dates].some((date) => b.dates.has(date))) return true;
  // Two different scores are two games.
  if (a.scores.size && b.scores.size && ![...a.scores].some((score) => b.scores.has(score))) return true;
  // Two different roads are two road jobs.
  if (a.roads.size && b.roads.size && ![...a.roads].some((road) => b.roads.has(road))) return true;
  // Two different dollar figures in two headlines are usually two decisions.
  if (a.money.size && b.money.size && ![...a.money].some((amount) => b.money.has(amount))) return true;
  for (const [x, y] of SIDES) {
    if ((a.sides.has(x) && !a.sides.has(y) && b.sides.has(y) && !b.sides.has(x))
      || (a.sides.has(y) && !a.sides.has(x) && b.sides.has(x) && !b.sides.has(y))) return true;
  }
  return false;
}

/**
 * Whether two items' features describe the same event: { same, score }. `strict` asks for more (a follow-up days
 * later, or two items from the same outlet).
 */
function sameEvent(a, b, weights, { strict = false } = {}) {
  if (conflict(a.head, b.head)) return { same: false, score: 0 };
  // Two pieces of one recurring column are the same event only if what follows the column's name is.
  if (a.series && a.series === b.series) {
    return sameEvent({ head: a.rest, body: a.rest }, { head: b.rest, body: b.rest }, weights, { strict });
  }
  const head = overlapOf(a.head.words, b.head.words, weights);
  const sharedRoad = head.shared.some((word) => word.startsWith('road'));
  const lift = strict ? 1.35 : 1;
  if (head.shared.length < 2) return { same: false, score: head.jaccard };
  if (head.jaccard >= 0.42 * lift) return { same: true, score: head.jaccard };
  if (head.overlap >= 0.62 * lift && head.jaccard >= 0.28 * lift && head.shared.length >= 3) {
    return { same: true, score: head.jaccard };
  }
  if (sharedRoad && head.shared.length >= 3 && head.jaccard >= 0.22 * lift) return { same: true, score: head.jaccard };
  // A few rare words in common (two names, a place and what happened there).
  if (head.jaccard >= 0.25 * lift && weighted(head.shared, weights) >= RARE_SHARED * lift) {
    return { same: true, score: head.jaccard };
  }
  // A close call: the headlines share a few rare words; the summaries settle it.
  if (head.jaccard >= 0.15 && (a.body !== a.head || b.body !== b.head)) {
    const body = overlapOf(a.body.words, b.body.words, weights);
    if (body.shared.length >= 4 && body.jaccard >= 0.3 * lift) return { same: true, score: (head.jaccard + body.jaccard) / 2 };
    // The same rare place or name in both headlines, and more rare words in common once the summaries are read
    // ("Broadway … closed" and "Broadway closed due to sinkhole", whose summaries both say sinkhole).
    const rareHead = rareOf(head.shared, weights);
    const rareBody = rareOf(body.shared, weights);
    if (rareHead.length >= 1 && rareBody.length >= (strict ? 3 : 2) && body.jaccard >= 0.12) {
      return { same: true, score: (head.jaccard + body.jaccard) / 2 };
    }
  }
  return { same: false, score: head.jaccard };
}

module.exports = { stem, wordsOf, featuresOf, weightsOf, overlapOf, sameEvent, conflict };
