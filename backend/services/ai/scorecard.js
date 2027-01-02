'use strict';

/**
 * How useful, safe and costly Pantopus AI is, in counts (V2.1 P33): for each product and each of the last twelve finished weeks. For Pantopus's
 * own admins (GET /api/admin/assistant/scorecard, the page /app/admin/assistant). It only reads what is kept anyway, and no model is asked.
 *
 * Where the numbers come from (counted in the database by ai_scorecard_week, migration 20261231130772)
 *  - AIRequestLog: every model call: its name, how it went, its tokens. A chat turn that led to a card counts as use of Ask Pantopus, and its
 *    tokens as the cost of that card's product, each turn once, so that the products' costs add up.
 *  - AgentStep: every card with a button (proposal) and what became of it; what a standing yes did (action). If a card that can be changed was, before
 *    the yes (`result.edited`, services/deals/cardEdits.js): only that it was. And the same card, word for word, shown to somebody again in that week.
 *  - AgentAttempt: what Pantopus booked or reserved by itself, and what was undone. GigIncident: the support cases about those tasks.
 *  - Notification: the types that come only from what Pantopus suggests, repeats, watches for and reminds of by itself (NOTICES).
 * No text, title, card, name or id leaves the database. How a deal goes has its own report (services/deals/measure.js).
 *
 * Each week is counted once, the first time the page is opened after it ended, and kept as it may be seen (ExternalFeedCache, which already keeps
 * server-only data past its feed). It never changes after that: somebody who closes their account between two looks at the page doesn't show in the
 * difference. What happens later to a card of that week isn't in it either. A week that can't be counted or kept is left out alone, and tried again.
 *
 * Small groups: a product's week that stands on fewer than LEAST different people is kept, and said, as only that. Nor can it be worked out from a
 * week's total: that shows only when what is hidden in it stands on enough people together. A total over weeks adds up what is shown and nothing else.
 * The week that is still going on isn't shown. Notices have a group of their own, the people who were told, with the same rule.
 *
 * Weeks that were kept before something was counted don't have it: it is null there ("not counted"), never 0, and a total says over how many weeks it goes.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { K_ANON_MIN } = require('../place/densityReader');
const { CHAT_CARD } = require('../deals/cardEdits');

/** The fewest different people a number may stand on, as in the business reports. */
const LEAST = Math.max(10, K_ANON_MIN);
const WEEKS = 12;
const ZONE = 'America/Los_Angeles';
const KEPT = 'AI_SCORECARD';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Dollars for a million tokens, input and output, as Anthropic listed them on December 10, 2026. A model that isn't here has tokens but no dollars. */
const PRICES = { 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5-6': [2, 10], 'claude-opus-5-5': [4, 20], 'claude-opus-5-6': [4, 20], 'claude-haiku-5-5': [0.1, 0.5] };

/** Which product a model call (by its endpoint name) or a card (by its kind) belongs to. The first that fits; what fits none is "Everything else", never left out. The database reads these patterns too. */
const PRODUCTS = [
  { key: 'ask', label: 'Ask Pantopus and suggestions', calls: /^(chat|chat_blocked|brief|profile_ask|nudge:.*)$/, cards: /^(memory_|rule_|follow_up|notification_settings)/, notices: /^assistant_(brief|memory_review|nudge:follow_up)$/ },
  { key: 'home', label: 'Home and Place', calls: /^(place-brief|lookup_reading|document|draft\/(radon-result|pickup-schedule))$/, cards: /^(home_|pickup)/, notices: /^assistant_(nudge:(home|radon)_|rule:pickup_)/ },
  { key: 'plans', label: 'Plans', calls: /^plan_/, cards: /^(plan_|sports_)/, notices: /^assistant_(nudge|rule):plan_/ },
  { key: 'deals', label: 'Looking, buying, selling and hiring for somebody', calls: /^deal/, cards: /^deal_/, notices: /^assistant_rule:(deal|negotiation)_/ },
  { key: 'tasks', label: 'Tasks', calls: /^draft\/(gig|magic-task)$/, cards: /^(gig_|task_)/ },
  { key: 'market', label: 'Marketplace and items', calls: /^(draft\/listing|goods_)/, cards: /^dispatch_item_/, notices: /^(saved_search_match|dispatch_item_match)$/ },
  { key: 'crew_day', label: 'Crew Day', calls: /^crew_day/, cards: /^(dispatch_crew_day|crew_day)/ },
  { key: 'services', label: 'Help from helpers and local businesses', calls: /^dispatch_/, cards: /^dispatch_/ },
  { key: 'pulse', label: 'Pulse', calls: /^(post_check|pulse_map_ask|field_card|lostfound|draft\/post)/, cards: /^post_/, notices: /^assistant_nudge:(lost_found_match|question_answered)$/ },
  { key: 'mail', label: 'Mail and cards', calls: /^(summarize\/mail|draft\/(mail-opening|card-note))$/, cards: /^(mail_|card_)/ },
  { key: 'trains', label: 'Support trains', calls: /^draft\/(support_train|open_slots_nudge)$/, cards: /^support_train/ },
  { key: 'business', label: 'For businesses', calls: /^(business_enrich|catalog_import)$/, cards: /^visit_time$/ },
  { key: 'other', label: 'Everything else', calls: /./, cards: /./, notices: /./ },
];
/** Notices that only come from these: suggestions and the brief, standing rules and deals, watches, "Remind me to order this again". Others, as about a bid or a visit, come without Pantopus AI too. */
const NOTICES = ['assistant_brief', 'assistant_nudge', 'assistant_memory_review', 'assistant_rule', 'saved_search_match', 'dispatch_item_match', 'order_reminder'];
const BY_ITSELF = { home_service: 'tasks', shopping: 'market' };

/** What a standing yes really did. Left out: what only looked or waited, and `deal_booked`, which is counted from AgentAttempt. */
const DID = ['plan_create', 'pickup_reminder', 'deal_accepted', 'deal_said_yes', 'deal_sent', 'deal_repeated', 'deal_reserved', 'deal_offered', 'deal_questioned', 'deal_settled', 'deal_passed', 'deal_took_back'];
/** A deal as its sheet was filled in: not a card somebody was shown, and gone after a day. */
const PREVIEW = 'deal_save';
const VISIT = 'visit_time';

/** Buttons on a card that aren't a yes. */
const NO = ['decline', 'dismiss'];
const RULES = { no: NO, did: DID, left_out: PREVIEW, visit: VISIT, item: BY_ITSELF, changeable: [CHAT_CARD], notices: NOTICES };
const COUNTS = ['uses', 'input_tokens', 'output_tokens', 'dollars', 'unpriced_tokens', 'proposals', 'approved', 'actions', 'replaced', 'refused', 'unanswered', 'by_itself', 'undone',
  'failed', 'timed_out', 'unreadable', 'not_done', 'model_declined', 'paused', 'limit', 'halted', 'fewer', 'cases'];
/** Counted since 20261231130772. Null where a week was counted without them. */
const SINCE = ['edited', 'as_shown', 'edit_unknown', 'shown_again'];

const empty = () => ({ people: 0, ...Object.fromEntries(COUNTS.map((key) => [key, 0])) });
const FEW = Object.freeze({ few: true });

/** The last twelve whole weeks, Monday to Sunday in Pacific time, the newest first. */
function weeksBefore(now) {
  const monday = DateTime.fromMillis(now, { zone: ZONE }).startOf('week');
  return Array.from({ length: WEEKS }, (_, i) => {
    const from = monday.minus({ weeks: i + 1 });
    return { week: from.toISODate(), from: from.toUTC().toISO(), to: from.plus({ weeks: 1 }).toUTC().toISO() };
  });
}

/** The sum of what was counted, or null when nothing was. */
function addKnown(values) {
  const known = values.filter((value) => Number.isFinite(value));
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

function addUp(cells) {
  const sum = empty();
  for (const cell of cells) for (const key of ['people', ...COUNTS]) sum[key] += cell[key];
  for (const key of SINCE) sum[key] = addKnown(cells.map((cell) => cell[key]));
  return sum;
}

/** Whether a sum may be seen: on enough people, or on nobody, and what is hidden in it too. */
const open = ({ people, hidden_people: hidden }) => (people === 0 || people >= LEAST) && (hidden === 0 || hidden >= LEAST);

/** The notices of a week, as they may be seen: { all, products: { key: number | { few } } }. */
function noticesSeen(counted) {
  const products = Object.fromEntries(PRODUCTS.map(({ key }) => { const { n, people } = counted.products[key] || { n: 0, people: 0 }; return [key, people > 0 && people < LEAST ? FEW : n]; }));
  return { all: open(counted) ? Object.values(counted.products).reduce((sum, { n }) => sum + n, 0) : FEW, products };
}

/** A week as the database counted it, as it may be seen and kept: { all, products: { key: counts | { few } }, notices }. */
function asSeen(counted) {
  // A database from before 20261231130772 answers without these.
  const since = counted.notices ? Object.fromEntries(SINCE.map((key) => [key, 0])) : {};
  const cells = Object.fromEntries(PRODUCTS.map(({ key }) => [key, { ...empty(), ...since, ...counted.products[key] }]));
  for (const { product, model, input, output } of counted.models) {
    const price = PRICES[model];
    if (price) cells[product].dollars += (input * price[0] + output * price[1]) / 1e6;
    else cells[product].unpriced_tokens += input + output;
  }
  // All products together: everything in it, if what is hidden in it stands on enough people together.
  return { all: open(counted) ? { ...addUp(Object.values(cells)), people: counted.people } : FEW,
    products: Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell.people > 0 && cell.people < LEAST ? FEW : cell])),
    ...(counted.notices ? { notices: noticesSeen(counted.notices) } : {}) };
}

const keptWeeks = (weeks) => supabaseAdmin.from('ExternalFeedCache').select('place_key, payload').eq('provider', KEPT).in('place_key', weeks);

/** Counts one week and keeps it. Two servers at once: the first stands, and both show that one. Null when it couldn't be counted or kept: then it isn't shown. */
async function countWeek({ week, from, to }) {
  try {
    const patterns = PRODUCTS.map(({ key, calls, cards, notices }) => ({ key, calls: calls.source, cards: cards.source, ...(notices ? { notices: notices.source } : {}) }));
    const counted = await supabaseAdmin.rpc('ai_scorecard_week', { p_from: from, p_to: to, p_products: patterns, p_rules: RULES, p_least: LEAST });
    if (counted.error) throw new Error(counted.error.message);
    const { error } = await supabaseAdmin.from('ExternalFeedCache').upsert({ provider: KEPT, place_key: week, payload: asSeen(counted.data), expires_at: new Date(Date.parse(to) + (WEEKS + 1) * 7 * DAY).toISOString() },
      { onConflict: 'provider,place_key', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    const kept = await keptWeeks([week]);
    if (kept.error || !kept.data.length) throw new Error(kept.error?.message || 'not kept');
    return kept.data[0].payload;
  } catch (err) {
    logger.error('ai.scorecard.week_not_counted', { week, error: err.message });
    return null;
  }
}

/** With what is worked out from it. */
function shown(cell) {
  if (cell.few) return FEW;
  const tokens = cell.input_tokens + cell.output_tokens;
  return {
    ...cell, ...Object.fromEntries(SINCE.map((key) => [key, cell[key] ?? null])), dollars: Math.round(cell.dollars * 100) / 100,
    tokens_per_action: cell.actions ? Math.round(tokens / cell.actions) : null,
    dollars_per_action: cell.actions && !cell.unpriced_tokens ? Math.round((cell.dollars / cell.actions) * 10000) / 10000 : null,
  };
}

/** Over weeks: the sum of those that are shown (`total_of`: how many). Different people can't be added up, so there are none in it. */
function row(cells) {
  const open = cells.filter((cell) => cell && !cell.few);
  const nothing = !open.some((cell) => cell.people > 0);
  const total = nothing && cells.some((cell) => cell?.few) ? FEW : { ...shown(addUp(open)), people: nothing ? 0 : null };
  const since = open.filter((cell) => Number.isFinite(cell.shown_again)).length;
  return { total, total_of: open.length, since_of: since, weeks: cells.map((cell) => (cell ? shown(cell) : { unread: true })) };
}

/** Notices over weeks, as `row`: a number, { few }, or null for a week they weren't counted in. */
function noticeRow(weeks) {
  const open = weeks.filter((one) => Number.isFinite(one));
  const sum = addKnown(open);
  return { total: !sum && weeks.some((one) => one?.few) ? FEW : sum, total_of: open.length, weeks };
}

/** What nothing that is kept can answer, and what would be needed for it. */
const NOT_MEASURED = [
  { what: 'What somebody changed in a draft', why: 'A draft of a task, a post, a listing, a letter or a card opens in its own form, and what is sent from there doesn’t say what was different. Of the cards with a button only those that start a search or a comparison can be changed, and only that they were is kept, not what. A comparison of offers on something they sell can’t be followed from its card into the sheet: changed there first, its card counts as not answered.' },
  { what: 'If something was suggested again in other words, or tried again', why: 'Shown again counts only the same card, word for word, to the same person in one week. A button that is pressed once more after it didn’t work isn’t reported to us.' },
  { what: 'Notices that come without Pantopus AI too', why: 'A notice about a bid, a negotiation, a booking, a payment or a visit doesn’t say if Pantopus or a person caused it. Counted are those that only come from suggestions, standing rules, watches, saved searches and reminders.' },
  { what: 'If somebody undid what a card did', why: 'A task that is deleted or a plan that is called off later doesn’t say that a card made it. Undone counts only bookings and reservations Pantopus made by itself and that weren’t allowed.' },
  { what: 'What was approved on the screen where a deal is set up', why: 'What was typed there is deleted after a day. Deals that were started from a card in the chat are counted. How deals go has its own numbers.' },
  { what: 'If an answer in the chat was right or helped', why: 'There is no button to say so, and nobody reads the chats.' },
  { what: 'If a need was met in the end, and the time it saved', why: 'Nothing links a question to what happened days later, and nobody has timed the same work by hand.' },
  { what: 'Complaints about Pantopus AI itself', why: 'A report or an email isn’t marked as being about it. Counted are “Fewer like this” and support cases about tasks it booked by itself.' },
  { what: 'If it acted for the wrong person', why: 'No count can see that. Somebody has to tell us.' },
  { what: 'The whole cost', why: 'How much the models read and wrote is kept, dollars aren’t: they are worked out from list prices, as if nothing had come from a cache, which is cheaper, or been written to one, which is dearer. Notices are counted, but not what sending them cost. Messages, maps, property data, warming up the chat, reading public event pages and support time aren’t in it.' },
  { what: 'How often a switch stopped something', why: 'Only chat turns that were held back are kept. A draft or a job that a switch or a daily limit stopped leaves no line.' },
];

async function count(weeks) {
  const { data, error } = await keptWeeks(weeks.map((one) => one.week));
  if (error) throw new Error(error.message);
  const kept = new Map(data.map((one) => [one.place_key, one.payload]));
  // One at a time, so that the first opening is no burden for the database. After that there is one new week each Monday.
  for (const one of weeks) if (!kept.has(one.week)) kept.set(one.week, await countWeek(one));
  const found = weeks.map((one) => kept.get(one.week));
  return {
    whole: found.every(Boolean),
    answer: {
      min_distinct_people: LEAST, time_zone: ZONE, weeks: weeks.map((one) => one.week), all: row(found.map((one) => one && one.all)),
      products: PRODUCTS.map(({ key, label }) => ({ key, label, ...row(found.map((one) => one && (one.products[key] || empty()))) })),
      notices: { all: noticeRow(found.map((one) => one?.notices?.all ?? null)),
        products: PRODUCTS.map(({ key, label }) => ({ key, label, ...noticeRow(found.map((one) => one?.notices?.products[key] ?? null)) })) },
      prices_from: '2026-12-10', not_measured: NOT_MEASURED,
    },
  };
}

/** The last answer: for an hour, or a minute when a week is missing in it. Opened twice at once, it is counted once. */
let last = null;
async function read({ now = Date.now() } = {}) {
  const weeks = weeksBefore(now);
  if (!last || last.week !== weeks[0].week || last.until <= now) {
    const mine = { week: weeks[0].week, until: now + HOUR, counting: count(weeks) };
    last = mine;
    mine.counting.then(({ whole }) => { if (!whole) mine.until = now + HOUR / 60; }, () => { if (last === mine) last = null; });
  }
  return (await last.counting).answer;
}

module.exports = { read, LEAST, PRODUCTS };
