'use strict';

/**
 * From "Ask Pantopus" to one filled card (docs/product/deal-agent/17-founder-review.md, 3.2; what the apps draw is in 19-short-sheet-contract.md,
 * section 3). "Find me a standing desk under $300 delivered Saturday" becomes the preview the sheet has (services/deals/instructions.js preview), with
 * what was understood, what they get and the whole permission. The model only passes on what they said, field by field; what it leaves out is
 * "Not said", and what is needed is asked. Nothing starts from the chat's words: the card's own button turns it on, and only what it shows. The level is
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
    name: 'draft_bid_help',
    description: 'Someone wants help choosing among the bids on a task they already posted ("compare the bids on my leaf cleanup, under $90"). gig_id comes from needs_you or the screen context. For a task that isn\'t posted yet, draft the task first (create_gig_draft) and say that Pantopus can compare its bids once it is up.',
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
  buyer: [['Must have', 'must'], ['Condition', 'condition'], [/ by$|^How$/, 'by', 'handoff'], ['Search within', 'radius_miles'], ['Max total', 'limit_cents'], ['What matters most', 'priority']],
  poster: [[/^(Total|Max)/, 'limit_cents'], ['What matters most', 'priority'], ['Compare until', 'until']], helper: [[/^Within|^Search within/, 'radius_miles'], ['Available', 'windows'], ['Minimum net rate', 'min_net_cents_per_hour']], seller: [[/^Minimum/, 'min_net_cents'], [/by$/, 'by']],
};
const USUAL = { radius_miles: true, until: true, windows: true, priority: true };
/** What was understood, row by row: their own words' values, "Not said", or what is usual and marked so. */
function understood(role, preview, given) {
  return preview.summary.map(({ label, value }) => {
    const row = ROWS[role].find(([name]) => (typeof name === 'string' ? name === label : name.test(label)));
    if (!row || row.slice(1).some((field) => field in given)) return line(label, value);
    return line(label, row.slice(1).some((field) => USUAL[field]) ? `${value} · usual` : 'Not said');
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
  const read = READ[name](args, home?.zone || ctx.timeZone || 'America/Los_Angeles');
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
  if (!preview.card_id) return { message: `One thing is missing before there can be a card. Ask only this, in one sentence: "${clip(preview.problems[0]?.line, 200)}" Then draft it again with everything they said.` };
  const draft = card('deal_start', { title: TITLE[read.role](preview), lines: [...understood(read.role, preview, read.terms), read.rest ? line('Not checked', `${read.rest}. No seller confirms that on a list, so look for it yourself.`) : null], actions: [], expiresAt: preview.expires_at });
  draft.actions.push(action('confirm', BUTTON[read.role], { method: 'POST', path: '/api/ai/rules', body: { card_id: preview.card_id } }, { label: read.role === 'poster' || read.role === 'seller' ? 'Comparing' : 'Looking', link: 'pantopus://deals/{{response.rule.id}}' }));
  draft.deal = {
    role: read.role, get: preview.get, allowed: preview.allowed, never: preview.never, others_see: preview.others_see, ends_line: preview.ends_line,
    adjust: { label: 'Adjust preferences', link: `pantopus://deals/new?role=${read.role}&card=${preview.card_id}` },
  };
  const note = typeof args.note === 'string' && args.note.trim() ? clip(args.note, 300) : null;
  return { draftType: 'action', draft: { ...draft, note }, valid: true, note, closing: `Tap ${BUTTON[read.role]} to begin.` };
}

module.exports = { dealToolDefinitions, DEAL_TOOL_NAMES, ITEM_DEAL_TOOLS, runDealTool, mustsFrom, when };
