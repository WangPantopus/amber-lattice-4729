'use strict';

/**
 * From "Ask Pantopus" to one filled card (docs/product/deal-agent/17-founder-review.md, 3.2; what the apps draw is in 19-short-sheet-contract.md,
 * section 3). "Find me a standing desk under $300 delivered Saturday" becomes the preview the sheet has (services/deals/instructions.js preview), with
 * what was understood and the whole permission. The model only passes on what they said, field by field; what nobody said is marked as Pantopus's
 * suggestion, and what is needed is asked. Nothing starts from the chat's words: the card's own button turns it on, and only what it shows. The level is
 * always "Assist me", whatever was said: more is chosen on the sheet.
 */

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const { isUuid, clip } = require('./assistantKit');
const { card, action, line } = require('./actionCards');
const { KINDS, kindMeant } = require('../../config/itemFacts');
const { LISTING_CONDITIONS } = require('../../constants/marketplace');
const { GIG_CATEGORIES } = require('../deals/categories');
const places = require('../deals/places');
const scope = require('../deals/scope');
const words = require('../deals/words');

const NOTE = 'One short sentence shown under the card, or null. Nothing starts until they tap: write about the card, never as if it were running.';
const SAID = 'null when they did not say it: never guess, and never fill in a usual value.';
const nullable = (type, description, more = {}) => ({ type: [type, 'null'], description: `${description} ${SAID}`, ...more });
const TIMES = { by_date: nullable('string', 'The last day it is good, as YYYY-MM-DD ("by Saturday", "delivered Saturday").'), by_time: nullable('string', 'The hour of that day as HH:MM (24 hours).') };

const dealToolDefinitions = [
  {
    name: 'draft_item_search',
    description: 'Someone wants to buy one thing near them ("find me a standing desk under $300 delivered Saturday"). Makes one card with what you understood; they tap Start looking. Pass only what they said. If it answers with a question, ask them just that.',
    input_schema: {
      type: 'object',
      properties: {
        what: { type: 'string', description: 'The thing alone, in their words: "standing desk", without price, day or distance (up to 80 characters).' },
        must_have: nullable('string', 'What it must have or be, in their words: "electric, everything works".'), max_total_dollars: nullable('number', 'The most they pay in all. "Under $300 delivered" is the whole total, delivery included.'),
        handoff: nullable('string', 'delivery, pickup, or either when they said either is fine.', { enum: ['delivery', 'pickup', 'either', null] }), ...TIMES, miles: nullable('number', 'How far, in miles.'),
        condition: nullable('string', 'The least condition that will do.', { enum: [...LISTING_CONDITIONS, null] }), priority: nullable('string', 'Only when they said what counts most.', { enum: ['best_value', 'soonest', 'lowest_cost', null] }), note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['what', 'must_have', 'max_total_dollars', 'handoff', 'by_date', 'by_time', 'miles', 'condition', 'priority', 'note'], additionalProperties: false,
    },
  },
  {
    name: 'draft_help_wanted',
    description: 'Someone needs paid help and has not posted a task for it ("I need someone for my leaves this Saturday morning, under $90"). Makes one card with the task and what Pantopus will do once it is posted; they review and post the task themselves. Pass only what they said. If it answers with a question, ask them just that.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The job in a few words: "Leaf cleanup" (up to 60 characters).' }, description: { type: 'string', description: 'One or two plain sentences of what they said has to be done.' }, category: { type: 'string', enum: GIG_CATEGORIES },
        date: nullable('string', 'The day, as YYYY-MM-DD.'), from_time: nullable('string', 'From, as HH:MM: "morning" is 09:00.'), to_time: nullable('string', 'Until, as HH:MM: "morning" ends at 12:00.'), hours: nullable('number', 'How long it takes, in hours.'),
        max_total_dollars: nullable('number', 'The most they pay in all, with fees.'), no_limit_yet: { type: 'boolean', description: 'True only when they were asked for the most they would pay and said there is no limit yet.' }, note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['title', 'description', 'category', 'date', 'from_time', 'to_time', 'hours', 'max_total_dollars', 'no_limit_yet', 'note'], additionalProperties: false,
    },
  },
  {
    name: 'draft_bid_help',
    description: 'Someone wants help choosing among the bids on a task they already posted ("compare the bids on my leaf cleanup, under $90"). gig_id comes from needs_you or the screen context. For a task that isn\'t posted yet, use draft_help_wanted.',
    input_schema: {
      type: 'object',
      properties: { gig_id: { type: 'string', description: 'Their own posted task.' }, max_total_dollars: nullable('number', 'The most they pay in all, with fees.'), ...TIMES, priority: nullable('string', 'Only when they said what counts most.', { enum: ['best_value', 'soonest', 'lowest_cost', null] }), note: { type: ['string', 'null'], description: NOTE } },
      required: ['gig_id', 'max_total_dollars', 'by_date', 'by_time', 'priority', 'note'], additionalProperties: false,
    },
  },
  {
    name: 'draft_work_search',
    description: 'Someone looks for paid work near them ("yard work on Saturdays within 10 miles, at least $35 an hour"). Makes one card; they tap Start looking. Pass only what they said.',
    input_schema: {
      type: 'object',
      properties: {
        kinds: { type: 'array', maxItems: 8, items: { type: 'string', enum: GIG_CATEGORIES }, description: 'The kinds of work they named; empty when they named none.' }, miles: nullable('number', 'How far, in miles.'),
        days: { type: 'array', maxItems: 7, items: { type: 'integer', minimum: 1, maximum: 7 }, description: 'Days they can work, Monday = 1 to Sunday = 7; empty when they did not say.' }, from_time: nullable('string', 'From, as HH:MM.'), to_time: nullable('string', 'Until, as HH:MM.'),
        min_dollars_per_hour: nullable('number', 'The least they want to be left with for an hour.'), note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['kinds', 'miles', 'days', 'from_time', 'to_time', 'min_dollars_per_hour', 'note'], additionalProperties: false,
    },
  },
  {
    name: 'draft_offer_help',
    description: 'Someone wants help with the offers on something they already list for sale ("compare the offers on my sofa, I need at least $300 after fees"). listing_id comes from needs_you or the screen context.',
    input_schema: {
      type: 'object',
      properties: { listing_id: { type: 'string', description: 'Their own listing.' }, min_after_fees_dollars: nullable('number', 'The least they want to be left with after fees.'), ...TIMES, note: { type: ['string', 'null'], description: NOTE } },
      required: ['listing_id', 'min_after_fees_dollars', 'by_date', 'by_time', 'note'], additionalProperties: false,
    },
  },
];
const DEAL_TOOL_NAMES = new Set(dealToolDefinitions.map((tool) => tool.name));
// Which of the two parts of the deal agent a tool belongs to: work, or things.
const ITEM_DEAL_TOOLS = new Set(['draft_item_search', 'draft_offer_help']);

const cents = (dollars) => (Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A day they named, by the clock at their home: 5 PM where they named no hour, and the card shows it. */
function when(day, hour, zone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return null;
  const at = DateTime.fromISO(`${day}T${HHMM.test(hour || '') ? hour : '17:00'}`, { zone });
  return at.isValid ? at.toUTC().toISO() : null;
}
/** Only rows of the kind's own list can be a must. What else they asked for stays in their words, and the card says that it isn't checked. */
function mustsFrom(kind, text) {
  if (!kind || !text) return { must: [], rest: text || null };
  const parts = text.split(/,|;|\band\b/i).map((part) => part.trim()).filter(Boolean);
  const must = new Map();
  const rest = parts.filter((part) => {
    const row = KINDS[kind].facts.find((fact) => fact.type === 'yes_no' && fact.want && (fact.says?.test(part) || part.toLowerCase().includes(fact.want.label.toLowerCase())));
    if (row && !row.denies?.test(part)) must.set(row.key, { key: row.key, value: row.want.answer });
    return !row || row.denies?.test(part);
  });
  return { must: [...must.values()].slice(0, 6), rest: rest.join(', ') || null };
}

/** The terms of each, from what was said alone: { role, subject, terms, said, extra }. */
const READ = {
  draft_item_search(args, zone) {
    const what = clip(args.what, 80);
    const kind = kindMeant(what);
    const { must, rest } = mustsFrom(kind, clip(args.must_have, 200));
    const terms = {
      query: what, ...(kind ? { kind } : {}), ...(must.length ? { must } : {}), ...(cents(args.max_total_dollars) ? { limit_cents: cents(args.max_total_dollars) } : {}), ...(args.handoff ? { handoff: args.handoff } : {}), ...(when(args.by_date, args.by_time, zone) ? { by: when(args.by_date, args.by_time, zone) } : {}),
      ...(Number.isFinite(args.miles) ? { radius_miles: Math.min(50, Math.max(1, Math.round(args.miles))) } : {}), ...(args.condition ? { condition: args.condition } : {}), ...(args.priority ? { priority: args.priority } : {}),
    };
    return { role: 'buyer', subject: null, terms, rest };
  },
  draft_help_wanted(args, zone, home, own) {
    const text = [args.title, args.description].join('. ');
    const named = (words) => scope.catalogue(args.category, words).items.filter((item) => item.picked);
    // Read out of what the assistant wrote for them, and not out of their own words: the card says so.
    const mine = own ? new Set(named(own).map(({ key }) => key)) : null;
    const added = mine ? named(text).filter(({ key }) => !mine.has(key)) : [];
    const at = (hour) => (/^\d{4}-\d{2}-\d{2}$/.test(args.date || '') && HHMM.test(hour || '') ? when(args.date, hour, zone) : null);
    const [from, to] = [at(args.from_time), at(args.to_time)];
    const day = from || when(args.date, '09:00', zone);
    const task = {
      title: clip(args.title, 60), category: args.category, requirements: named(text).map(({ key }) => ({ key })), estimated_duration: Number.isFinite(args.hours) && args.hours > 0 ? Math.min(240, args.hours) : null,
      schedule_type: day ? 'scheduled' : 'flexible', scheduled_start: day, time_window_start: from, time_window_end: to && from && to > from ? to : null, engagement_mode: 'quotes', pay_type: 'offers',
    };
    // Its place only picks the clock and the typical price here. Where it really is, they say on Review task.
    return { role: 'poster', subject: { type: 'draft', ...task, ...(home ? { location: { latitude: home.latitude, longitude: home.longitude } } : {}) }, terms: cents(args.max_total_dollars) ? { limit_cents: cents(args.max_total_dollars) } : {}, task: { ...task, description: clip(args.description, 500) }, added };
  },
  draft_bid_help: (args, zone) => ({ role: 'poster', subject: { type: 'gig', id: args.gig_id }, terms: { ...(cents(args.max_total_dollars) ? { limit_cents: cents(args.max_total_dollars) } : {}), ...(when(args.by_date, args.by_time, zone) ? { until: when(args.by_date, args.by_time, zone) } : {}), ...(args.priority ? { priority: args.priority } : {}) } }),
  draft_work_search(args) {
    const hours = args.days?.length || (HHMM.test(args.from_time || '') && HHMM.test(args.to_time || ''));
    return { role: 'helper', subject: null, terms: {
      ...(args.kinds?.length ? { categories: [...new Set(args.kinds)] } : {}), ...(Number.isFinite(args.miles) ? { radius_miles: Math.min(50, Math.max(1, Math.round(args.miles))) } : {}), ...(cents(args.min_dollars_per_hour) ? { min_net_cents_per_hour: cents(args.min_dollars_per_hour) } : {}),
      ...(hours ? { windows: [{ days: args.days?.length ? [...new Set(args.days)].sort() : [1, 2, 3, 4, 5, 6, 7], from: HHMM.test(args.from_time || '') ? args.from_time : '09:00', to: HHMM.test(args.to_time || '') ? args.to_time : '17:00' }] } : {}),
    } };
  },
  draft_offer_help: (args, zone) => ({ role: 'seller', subject: { type: 'listing', id: args.listing_id }, terms: { ...(cents(args.min_after_fees_dollars) ? { min_net_cents: cents(args.min_after_fees_dollars) } : {}), ...(when(args.by_date, args.by_time, zone) ? { by: when(args.by_date, args.by_time, zone) } : {}) } }),
};
// The row of the summary that a term stands in. Not said, the card says so instead of showing what is usual as if they had asked for it.
const ROWS = {
  buyer: [['Must have', 'must'], ['Condition', 'condition'], [/ by$|^How$/, 'by', 'handoff'], ['Search within', 'radius_miles'], ['Max total', 'limit_cents'], ['Stop looking', 'until'], ['What matters most', 'priority']],
  poster: [[/^(Total|Max)/, 'limit_cents'], ['What matters most', 'priority'], ['Compare until', 'until']], helper: [['Categories', 'categories'], [/^Within|^Search within/, 'radius_miles'], ['Available', 'windows'], ['Minimum net rate', 'min_net_cents_per_hour'], ['Round-trip time allowance', 'trip_minutes'], ['Cost per mile', 'cents_per_mile'], ['Time between jobs', 'buffer_minutes'], ['Search ends', 'until']],
  seller: [[/^Minimum/, 'min_net_cents'], [/by$/, 'by'], ['Loading', 'loading'], ['What matters most', 'strategy'], ['Compare until', 'until']],
};
const USUAL = { radius_miles: true, until: true, windows: true, priority: true, trip_minutes: true, cents_per_mile: true, buffer_minutes: true, loading: true, strategy: true };
// Nothing is there to suggest: it stays "Not said".
const NOTHING = ['Not said', 'None', 'None yet', 'No day', '$0.00'];
/** What was understood, row by row: their own words' values, "Not said", or what is usual and marked so. `added`: what a task must include by the assistant alone. */
function understood(role, preview, given, { added = [], requirements = [] } = {}) {
  return preview.summary.flatMap(({ label, value }) => {
    if (label === 'Must include' && added.length) {
      const text = require('../deals/terms').mustText;
      const own = requirements.filter(({ key }) => !added.some((item) => item.key === key));
      return [own.length ? line(label, text(own)) : null, line(own.length ? 'Also' : label, `${text(added)}, my suggestion`)].filter(Boolean);
    }
    const row = ROWS[role].find(([name]) => (typeof name === 'string' ? name === label : name.test(label)));
    if (!row || row.slice(1).some((field) => field in given)) return line(label, value);
    return line(label, row.slice(1).some((field) => USUAL[field]) && !NOTHING.includes(value) ? `${value}, my suggestion` : 'Not said');
  });
}

const BUTTON = { buyer: 'Start looking', helper: 'Start looking', poster: 'Use these instructions', seller: 'Use these instructions' };
const TITLE = { buyer: (preview) => `Find ${words.lower(preview.title.replace(/^One /, 'a '))}`.replace(/^Find a ([aeiou])/i, 'Find an $1'), helper: () => 'Find work for me', poster: (preview) => `Compare bids: ${preview.title}`, seller: (preview) => `Compare offers: ${preview.title}` };

/** Answers a chat tool's result, or null when it isn't one of these. */
async function runDealTool(name, args, ctx) {
  if (!DEAL_TOOL_NAMES.has(name)) return null;
  if (!ctx.dealCards || !(ITEM_DEAL_TOOLS.has(name) ? ctx.itemDealsEnabled : ctx.dealsEnabled)) return { error: "That isn't available for this person." };
  for (const key of ['gig_id', 'listing_id']) if (key in args && !isUuid(args[key])) return { error: `${key} must come from needs_you or the screen context.` };
  const user = { id: ctx.userId, role: ctx.user?.role || null };
  const home = await places.homeOf(user.id);
  const zone = home?.zone || ctx.timeZone || 'America/Los_Angeles';
  const read = READ[name](args, zone, home, ctx.said);
  // What a helper charges can't be weighed without it, and it is asked once: "no limit yet" is an answer.
  if (read.task && !read.terms.limit_cents && !args.no_limit_yet) return { message: 'One thing is missing before there can be a card. Ask only this, in one sentence: "What’s the most you’d pay in total? No helper sees this." They can also say that there is no limit yet. Then draft it again with everything they said.' };
  if (read.role === 'buyer' && (!read.terms.query || read.terms.query.length < 2)) return { error: 'Say what they are looking for in a few words.' };
  const said = Object.keys(read.terms);
  let preview;
  try {
    preview = await require('../deals/instructions').preview(user, { role: read.role, subject: read.subject, terms: { ...read.terms, level: 'assist' }, said, device_time_zone: ctx.timeZone || null });
  } catch (err) {
    if (err.status && err.status < 500) return { message: `This can't be set up as it is: "${clip(err.message, 200)}" Say that in a sentence; draft no card.` };
    logger.warn('deals.chat_card_failed', { tool: name, error: err.message });
    return { error: "That couldn't be prepared just now. Say so and offer to try again in a moment." };
  }
  // One thing at a time, in the server's own words.
  if (!preview.card_id && !(read.task && !preview.problems.length)) return { message: `One thing is missing before there can be a card. Ask only this, in one sentence: "${clip(preview.problems[0]?.line, 200)}" Then draft it again with everything they said.` };
  const times = read.task && read.task.scheduled_start ? line('When', words.taskWhen(read.task, zone, words.at(Date.now(), zone))) : null;
  const draft = card('deal_start', { title: read.task ? preview.title : TITLE[read.role](preview), lines: [times, ...understood(read.role, preview, read.terms, { added: read.added, requirements: read.task ? scope.asked(read.task) : [] }), read.rest ? line('Not checked', `${read.rest}. No seller confirms that on a list, so look for it yourself.`) : null], actions: [], expiresAt: preview.expires_at });
  if (!read.task) draft.actions.push(action('confirm', BUTTON[read.role], { method: 'POST', path: '/api/ai/rules', body: { card_id: preview.card_id } }, { label: read.role === 'poster' || read.role === 'seller' ? 'Comparing' : 'Looking', link: 'pantopus://deals/{{response.rule.id}}' }));
  draft.deal = {
    role: read.role, lead: read.task ? 'Here’s what I’ll do once your task is posted.' : 'Here’s what I’ll do.', allowed: preview.allowed, never: preview.never, others_see: preview.others_see, private_line: preview.private_line || null, ends_line: preview.ends_line,
    adjust: { label: 'Adjust preferences', link: read.task ? null : `pantopus://deals/new?role=${read.role}&card=${preview.card_id}` },
    // Not posted yet: nothing is kept on the server, so the card has what the composer and the sheet start from.
    ...(read.task ? { review: { label: 'Review task', link: 'pantopus://gigs/new' }, task: read.task, terms: preview.terms, said } : {}),
  };
  const note = typeof args.note === 'string' && args.note.trim() ? clip(args.note, 300) : null;
  return { draftType: 'action', draft: { ...draft, note }, valid: true, note, closing: read.task ? 'Look it over and post the task yourself. I begin once it is up.' : `Tap ${BUTTON[read.role]} to begin.` };
}

module.exports = { dealToolDefinitions, DEAL_TOOL_NAMES, ITEM_DEAL_TOOLS, runDealTool, mustsFrom, when };
