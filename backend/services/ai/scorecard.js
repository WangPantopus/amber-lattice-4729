'use strict';

/**
 * How useful, safe and costly Pantopus AI is, in counts (V2.1 P33): for each product and each of the last twelve finished weeks. For Pantopus's
 * own admins (GET /api/admin/assistant/scorecard, the page /app/admin/assistant). It only reads what is kept anyway, and no model is asked.
 *
 * Where the numbers come from
 *  - AIRequestLog: every model call: its name, how it went, its tokens. A chat turn that led to a card counts as use of Ask Pantopus, and its
 *    tokens as the cost of that card's product, each turn once, so that the products' costs add up.
 *  - AgentStep: every card with a button (proposal) and what became of it; what a standing yes did (action).
 *  - AgentAttempt: what Pantopus booked or reserved by itself, and what was undone. GigIncident: the support cases about those tasks.
 * No text, title, card, name or id is read into the answer. How a deal goes has its own report (services/deals/measure.js).
 *
 * Small groups: a product's week that stands on fewer than LEAST different people says only that. Nor can it be worked out from a total, also not
 * by setting this Monday's page against the last one's: see `totals`. The week that is still going on isn't shown.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { K_ANON_MIN } = require('../place/densityReader');

/** The fewest different people a number may stand on, as in the business reports. */
const LEAST = Math.max(10, K_ANON_MIN);
const WEEKS = 12;
const ZONE = 'America/Los_Angeles';
const PAGE = 1000;
/** More than this in one week is counted in the database, not here. Said, never cut short. */
const MOST_A_WEEK = 40000;

/** Dollars for a million tokens, input and output, as Anthropic listed them on December 10, 2026. A model that isn't here has tokens but no dollars. */
const PRICES = { 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5-6': [2, 10], 'claude-opus-5-5': [4, 20], 'claude-opus-5-6': [4, 20], 'claude-haiku-5-5': [0.1, 0.5] };

/** Which product a model call (by its endpoint name) or a card (by its kind) belongs to. The first that fits; what fits none is "Everything else", never left out. */
const PRODUCTS = [
  { key: 'ask', label: 'Ask Pantopus and suggestions', calls: /^(chat|chat_blocked|brief|profile_ask|nudge:.*)$/, cards: /^(memory_|rule_|follow_up|notification_settings)/ },
  { key: 'home', label: 'Home and Place', calls: /^(place-brief|lookup_reading|document|draft\/(radon-result|pickup-schedule))$/, cards: /^(home_|pickup)/ },
  { key: 'plans', label: 'Plans', calls: /^plan_/, cards: /^(plan_|sports_)/ },
  { key: 'deals', label: 'Looking, buying, selling and hiring for somebody', calls: /^deal/, cards: /^deal_/ },
  { key: 'tasks', label: 'Tasks', calls: /^draft\/(gig|magic-task)$/, cards: /^(gig_|task_)/ },
  { key: 'market', label: 'Marketplace and items', calls: /^(draft\/listing|goods_)/, cards: /^dispatch_item_/ },
  { key: 'crew_day', label: 'Crew Day', calls: /^crew_day/, cards: /^(dispatch_crew_day|crew_day)/ },
  { key: 'services', label: 'Help from helpers and local businesses', calls: /^dispatch_/, cards: /^dispatch_/ },
  { key: 'pulse', label: 'Pulse', calls: /^(post_check|pulse_map_ask|field_card|lostfound|draft\/post)/, cards: /^post_/ },
  { key: 'mail', label: 'Mail and cards', calls: /^(summarize\/mail|draft\/(mail-opening|card-note))$/, cards: /^(mail_|card_)/ },
  { key: 'trains', label: 'Support trains', calls: /^draft\/(support_train|open_slots_nudge)$/, cards: /^support_train/ },
  { key: 'business', label: 'For businesses', calls: /^(business_enrich|catalog_import)$/, cards: /^visit_time$/ },
  { key: 'other', label: 'Everything else', calls: /./, cards: /./ },
];
const productOf = (kind, name) => PRODUCTS.find((one) => one[kind].test(String(name || '-'))).key;
const BY_ITSELF = { home_service: 'tasks', shopping: 'market' };

/** What a standing yes really did. Left out: what only looked or waited, and `deal_booked`, which is counted from AgentAttempt. */
const DID = new Set(['plan_create', 'pickup_reminder', 'deal_accepted', 'deal_said_yes', 'deal_sent', 'deal_repeated', 'deal_reserved', 'deal_offered', 'deal_questioned', 'deal_settled', 'deal_passed', 'deal_took_back']);
/** A deal as its sheet was filled in: not a card somebody was shown, and gone after a day. */
const PREVIEW = 'deal_save';
const VISIT = 'visit_time';

/** Buttons on a card that aren't a yes. */
const NO = ['decline', 'dismiss'];
const FEWER = require('./cardState').FEWER_ACTION;
const COUNTS = ['uses', 'input_tokens', 'output_tokens', 'dollars', 'unpriced_tokens', 'proposals', 'approved', 'actions', 'replaced', 'refused', 'unanswered', 'by_itself', 'undone',
  'failed', 'timed_out', 'unreadable', 'not_done', 'model_declined', 'paused', 'limit', 'halted', 'fewer', 'cases'];

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const empty = () => ({ people: new Set(), ...Object.fromEntries(COUNTS.map((key) => [key, 0])) });

/** The last twelve whole weeks, Monday to Sunday in Pacific time, the newest first. */
function weeksBefore(now) {
  const monday = DateTime.fromMillis(now, { zone: ZONE }).startOf('week');
  return Array.from({ length: WEEKS }, (_, i) => {
    const from = monday.minus({ weeks: i + 1 });
    return { week: from.toISODate(), from: from.toUTC().toISO(), to: from.plus({ weeks: 1 }).toUTC().toISO() };
  });
}

async function readWeek({ from, to }, table, columns, narrow = (query) => query) {
  const out = [];
  for (let after = null; ;) {
    let query = narrow(supabaseAdmin.from(table).select(`id, ${columns}`)).gte('created_at', from).lt('created_at', to);
    if (after) query = query.gt('id', after);
    const { data, error } = await query.order('id').limit(PAGE);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...data);
    if (data.length < PAGE) return out;
    if (out.length >= MOST_A_WEEK) throw fail(422, 'TOO_MUCH', 'There is too much in one week to count it on this page. Nothing is shown rather than a part of it.');
    after = data[data.length - 1].id;
  }
}

/** What became of one card. `yes`: how many of its buttons were pressed that do something. */
function endOf(step, now) {
  const done = Array.isArray(step.done) ? step.done : [];
  const yes = done.filter((one) => one.action_id !== FEWER && !NO.includes(one.action_id)).length;
  const fewer = done.some((one) => one.action_id === FEWER);
  // A visit's new time inside a business keeps its own word for it (visitProposals.js).
  if (step.state === 'moved') return { end: 'approved', yes: 1, fewer };
  if (step.state === 'not_moved') return { end: 'approved', yes: 0, failed: true, fewer };
  if (step.state === 'set_aside') return { end: 'replaced', yes: 0, fewer };
  if (yes) return { end: 'approved', yes, fewer };
  if (step.status === 'dismissed' || done.some((one) => NO.includes(one.action_id))) return { end: 'refused', yes: 0, fewer };
  return { end: step.expires_at && Date.parse(step.expires_at) > now ? 'open' : 'unanswered', yes: 0, fewer };
}

const HOW = { refusal: 'model_declined', timeout: 'timed_out', schema_error: 'unreadable', invalid: 'unreadable', unreadable: 'unreadable', error: 'failed' };

/** One week, by product: what was counted, and who it stands on (`people`, which never leaves this file). */
async function countWeek(week, now) {
  const [calls, steps, attempts] = await Promise.all([
    readWeek(week, 'AIRequestLog', 'user_id, endpoint, model, status, error_message, input_tokens, output_tokens, agent_request_id', (query) => query.neq('model', 'none')),
    readWeek(week, 'AgentStep', 'user_id, request_id, seq, type, name, status, expires_at, done:result->done, state:result->>state, button:payload->actions->0->>id, row:payload->items->0->>id', (query) => query.in('type', ['proposal', 'action']).neq('name', PREVIEW)),
    readWeek(week, 'AgentAttempt', 'user_id, spend_category, events, gig_id:terms_snapshot->>gig_id', (query) => query.eq('provider_kind', 'pantopus_native')),
  ]);
  const cells = Object.fromEntries(PRODUCTS.map((one) => [one.key, empty()]));
  const nobody = { uses: 0, input_tokens: 0, output_tokens: 0 };
  const add = (product, userId, key, by = 1) => { const cell = cells[product]; cell.people.add(userId); cell[key] += by; };

  const cardOf = new Map();
  for (const step of steps) {
    if (step.type === 'action') {
      if (step.status !== 'done') add(productOf('cards', step.name), step.user_id, 'not_done');
      else if (DID.has(step.name)) add(productOf('cards', step.name), step.user_id, 'by_itself');
      continue;
    }
    // A card without a button asks nothing (a deal that waits until its task is posted).
    if (!step.button && !step.row && step.name !== VISIT) continue;
    const product = productOf('cards', step.name);
    const first = cardOf.get(step.request_id);
    if (!first || step.seq < first.seq) cardOf.set(step.request_id, { seq: step.seq, product });
    const { end, yes, failed, fewer } = endOf(step, now);
    add(product, step.user_id, 'proposals');
    if (end !== 'open') add(product, step.user_id, end);
    if (yes) add(product, step.user_id, 'actions', yes);
    if (failed) add(product, step.user_id, 'not_done');
    if (fewer) add(product, step.user_id, 'fewer');
  }

  for (const call of calls) {
    const own = productOf('calls', call.endpoint);
    const [input, output] = [call.input_tokens || 0, call.output_tokens || 0];
    // An account that is gone, or work for nobody in particular: no group can be counted for it.
    if (!call.user_id) { nobody.uses += 1; nobody.input_tokens += input; nobody.output_tokens += output; continue; }
    if (call.status === 'blocked') { add(own, call.user_id, call.error_message === 'AI_DISABLED' ? 'paused' : 'limit'); continue; }
    add(own, call.user_id, 'uses');
    if (HOW[call.status]) add(own, call.user_id, HOW[call.status]);
    if (!(input + output)) continue;
    const payer = cardOf.get(call.agent_request_id)?.product || own;
    add(payer, call.user_id, 'input_tokens', input);
    add(payer, call.user_id, 'output_tokens', output);
    const price = PRICES[call.model];
    if (price) add(payer, call.user_id, 'dollars', (input * price[0] + output * price[1]) / 1e6);
    else add(payer, call.user_id, 'unpriced_tokens', input + output);
  }

  const booked = new Map();
  for (const one of attempts) {
    const product = BY_ITSELF[one.spend_category] || 'other';
    const did = new Set((Array.isArray(one.events) ? one.events : []).map((event) => event?.did));
    // A card that was refused is an attempt too, and isn't counted.
    if (did.has(one.spend_category === 'shopping' ? 'held' : 'booked')) { add(product, one.user_id, 'by_itself'); if (one.gig_id) booked.set(one.gig_id, one); }
    if (did.has('undone') || (did.has('stopped') && (did.has('let_go') || did.has('given_back')))) add(product, one.user_id, 'undone');
    if (did.has('stopped') || did.has('person')) add(product, one.user_id, 'halted');
  }
  const ids = [...booked.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('GigIncident').select('gig_id').eq('type', 'support_case').in('gig_id', ids.slice(i, i + 100)).limit(PAGE);
    if (error) throw new Error(`GigIncident: ${error.message}`);
    for (const { gig_id: id } of data) add('tasks', booked.get(id).user_id, 'cases');
  }
  return { cells, nobody };
}

function merge(cells) {
  const sum = empty();
  for (const cell of cells) {
    cell.people.forEach((id) => sum.people.add(id));
    for (const key of COUNTS) sum[key] += cell[key];
  }
  return sum;
}
const peopleOf = (cells) => merge(cells).people.size;
const few = (cell) => cell.people.size > 0 && cell.people.size < LEAST;
/** Nobody, or enough people that what they did together says nothing of one of them. */
const enough = (cells) => cells.length === 0 || peopleOf(cells) >= LEAST;

/** A cell as it may be seen. */
function seen(cell, open = !few(cell)) {
  if (!open) return { few: true };
  const { people, dollars, ...counts } = cell;
  const tokens = cell.input_tokens + cell.output_tokens;
  return {
    people: people.size, ...counts, dollars: Math.round(dollars * 100) / 100,
    tokens_per_action: cell.actions ? Math.round(tokens / cell.actions) : null,
    dollars_per_action: cell.actions && !cell.unpriced_tokens ? Math.round((dollars / cell.actions) * 10000) / 10000 : null,
  };
}

/**
 * The totals that may be shown.
 *  - A product over all weeks: the sum of its weeks that are shown (`of`: how many), which says nothing of the others. A sum with a hidden week in it
 *    would give that week away on the Monday it drops out of the twelve.
 *  - A week over all products: everything in it, if what is hidden in it stands on enough people together. Each hidden cell is in this one sum only.
 *  - All together: the sum of the weeks that are shown.
 */
function totals(grid) {
  const shownOnly = (cells, open = cells.map((cell) => !few(cell))) => { const list = cells.filter((_, i) => open[i]); const sum = merge(list); return { sum, open: sum.people.size > 0 ? !few(sum) : !cells.some(few), of: list.length }; };
  const weeks = grid.map((week) => { const sum = merge(Object.values(week)); return { sum, open: !few(sum) && enough(Object.values(week).filter(few)) }; });
  return {
    products: Object.fromEntries(PRODUCTS.map(({ key }) => [key, shownOnly(grid.map((week) => week[key]))])),
    weeks, all: weeks.some((one) => one.open) ? shownOnly(weeks.map((one) => one.sum), weeks.map((one) => one.open)) : { sum: empty(), open: false, of: 0 },
  };
}

/** What nothing that is kept can answer, and what would be needed for it. */
const NOT_MEASURED = [
  { what: 'If somebody changed a card before they said yes', why: 'The card keeps which button was pressed, not what was different. Only a visit’s new time that a later one replaced is known, and is counted as replaced.' },
  { what: 'If somebody undid what a card did', why: 'A task that is deleted or a plan that is called off later doesn’t say that a card made it. Undone counts only bookings and reservations Pantopus made by itself and that weren’t allowed.' },
  { what: 'What was approved on the screen where a deal is set up', why: 'What was typed there is deleted after a day. Deals that were started from a card in the chat are counted. How deals go has its own numbers.' },
  { what: 'If an answer in the chat was right or helped', why: 'There is no button to say so, and nobody reads the chats.' },
  { what: 'If a need was met in the end, and the time it saved', why: 'Nothing links a question to what happened days later, and nobody has timed the same work by hand.' },
  { what: 'Complaints about Pantopus AI itself', why: 'A report or an email isn’t marked as being about it. Counted are “Fewer like this” and support cases about tasks it booked by itself.' },
  { what: 'If it acted for the wrong person', why: 'No count can see that. Somebody has to tell us.' },
  { what: 'The whole cost', why: 'How much the models read and wrote is kept, dollars aren’t: they are worked out from list prices, as if nothing had come from a cache, which is cheaper, or been written to one, which is dearer. Messages, notifications, maps, property data, warming up the chat, reading public event pages and support time aren’t in it.' },
  { what: 'How often a switch stopped something', why: 'Only chat turns that were held back are kept. A draft or a job that a switch or a daily limit stopped leaves no line.' },
];

async function read({ now = Date.now() } = {}) {
  const weeks = weeksBefore(now);
  const found = [];
  // Three weeks at a time: fast enough for a page, and no burden for the database.
  for (let i = 0; i < weeks.length; i += 3) found.push(...await Promise.all(weeks.slice(i, i + 3).map((week) => countWeek(week, now))));
  const sums = totals(found.map((one) => one.cells));
  const nobody = found.reduce((sum, one) => ({ uses: sum.uses + one.nobody.uses, input_tokens: sum.input_tokens + one.nobody.input_tokens, output_tokens: sum.output_tokens + one.nobody.output_tokens }), { uses: 0, input_tokens: 0, output_tokens: 0 });
  return {
    min_distinct_people: LEAST, time_zone: ZONE, weeks: weeks.map((one) => one.week),
    all: { total: seen(sums.all.sum, sums.all.open), total_of: sums.all.of, weeks: sums.weeks.map((one) => seen(one.sum, one.open)) },
    products: PRODUCTS.map(({ key, label }) => ({ key, label, total: seen(sums.products[key].sum, sums.products[key].open), total_of: sums.products[key].of, weeks: found.map((one) => seen(one.cells[key])) })),
    without_account: nobody, prices_from: '2026-12-10', not_measured: NOT_MEASURED,
  };
}

module.exports = { read, totals, empty, LEAST, PRODUCTS };
