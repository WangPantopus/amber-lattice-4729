'use strict';

/**
 * "Snap & Forget" goods in Pantopus AI (Track A spec §4, Sub-Wave 2C: Pantopus AI answers factual questions from
 * item_specs, surfaces valid offers for one-tap approval, and offers a quiet Demand Watch; the Wave 2 contract
 * addendum, "2C" 2C.13 and "ta-ai" 2C; QUESTIONS.md 13:58 T1–T4 and ta-goods' answer of 14:03).
 *
 * Four tools, each a thin caller of the goods service (`require('../dispatch/goods')`), offered under the same gate as
 * the other dispatch tools (dispatchTools.js, agentService):
 *   - find_items        their words ("a jogging stroller under $120") → goods.previewAsk, which writes nothing: the open
 *                       items near them that fit, by title, condition, price, area and about how far, never whose.
 *   - draft_item_watch  when nothing fits: a card whose tap makes the want and turns on its quiet heads-up.
 *   - show_item_offers  for an owner: the offers that stand on one of their items, each with Approve and Pass. Offers
 *                       under the owner's floor never exist (the goods policy turns them away), and the floor is never
 *                       read here.
 *   - get_item          the item's public facts (goods.publicFacts): the model answers only from them.
 * The price, the floor, who sees what and when the address opens are the goods service's rules, never the model's.
 */

const logger = require('../../utils/logger');
const { isUuid, clip, homesOf, OTHERS_WORDS } = require('./assistantKit');
const { card, action, line } = require('./actionCards');

const MAX_MATCHES = 5;
const MAX_OFFERS = 5;
const NOT_SAID = "The owner hasn't said. You can still make an offer.";
const goods = () => require('../dispatch/goods');
const userFor = (ctx) => ({ id: ctx.userId, role: ctx.user?.role || null });

const NOTE = 'One short sentence shown under the card, or null. Nothing happens until they tap: write about the card, never as if it were done.';
const MODE_WORDS = { item_sale: 'for sale', item_rent: 'to rent', item_borrow: 'to borrow', item_free: 'free' };

const itemToolDefinitions = [
  {
    name: 'find_items',
    description: 'Look for a household item people near them offer to sell, rent, lend or give away ("a jogging stroller under $120", "borrow a pressure washer"). Pass their words. Answers the open items that fit, nearest first, with title, condition, price, area and about how far; never who offers them. Nothing is saved.',
    input_schema: {
      type: 'object',
      properties: {
        request: { type: 'string', description: 'What they are looking for, in their words, with any price or "borrow" / "rent" / "free" they said (up to 200 characters).' },
        home_id: { type: ['string', 'null'], description: 'Their home to search near, from get_user_context; null for their main home.' },
      },
      required: ['request', 'home_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_item_watch',
    description: 'Draft a quiet heads-up for when an item they are looking for comes up near them (after find_items found nothing that fits). Nobody sees that they are looking. Nothing is saved until they tap.',
    input_schema: {
      type: 'object',
      properties: {
        request: { type: 'string', description: 'What they are looking for, in their words (up to 200 characters).' },
        max_price_dollars: { type: ['number', 'null'], description: 'The most they said they would pay, or null.' },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['request', 'max_price_dollars', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_item_offers',
    description: 'Show the offers waiting on one of their own items, each with Approve and Pass, for them to answer with one tap. The item id comes from needs_you or the screen context.',
    input_schema: {
      type: 'object',
      properties: {
        dispatch_id: { type: 'string', description: 'Their item, from needs_you or the screen context.' },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['dispatch_id', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_item',
    description: "An item's own facts as its owner wrote them (what it is, condition, size, what's included, the price), for answering a question about it. Answer only from these facts.",
    input_schema: {
      type: 'object',
      properties: { dispatch_id: { type: 'string', description: 'The item, from find_items, needs_you or the screen context.' } },
      required: ['dispatch_id'],
      additionalProperties: false,
    },
  },
];

const ITEM_TOOL_NAMES = new Set(itemToolDefinitions.map((tool) => tool.name));

// A street address, a phone number, an email or a link never goes into a want (the goods service refuses them too).
// (A number that is a size or a count is no house number: "512 GB solid state drive", goods/policy.js NOT_A_MEASURE.)
const CONTACT = new RegExp(`\\b\\d{1,6}[a-z]?\\s+${require('../dispatch/goods/policy').NOT_A_MEASURE}(?:[a-z0-9.'-]+\\s+){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way)\\b|[\\w.+-]+@[\\w-]+\\.[\\w.]+|(?:\\+?1[\\s.-]?)?\\(?\\d{3}\\)?[\\s.-]?\\d{3}[\\s.-]?\\d{4}|https?:\\/\\/`, 'i');

const WORDS = {
  NOT_FOUND: "That item isn't one they can see, or it's no longer offered.",
  VERIFIED_HOME_REQUIRED: 'Items between people here need a verified home. Say so, and point them to verifying their home on the Place tab.',
  ADULTS_ONLY: 'Items between people are for adults only. Say so in a sentence.',
  ADULT_CONFIRM_NEEDED: 'They have not said yet that they are 18 or older. Say in a sentence that "Sell, lend or give away" and "Find something nearby" ask them once.',
  WATCH_LIMIT: 'They already have the most heads-ups Pantopus keeps at once (5). Say so; they can stop one on its screen.',
  CONTACT_DETAILS_NOT_ALLOWED: 'Leave contact details out of what they are looking for, and draft it again.',
  ITEM_NOT_ALLOWED: "That kind of item can't be exchanged through Pantopus. Say so in a sentence.",
};

function refusal(err) {
  if (err?.code === 'VALIDATION') return { error: `That didn't fit (${clip(err.message, 120) || 'check the words'}).` };
  return { error: WORDS[err?.code] || "That couldn't be checked just now. Say so and offer to try again in a moment." };
}

function finished(draft, note, closing) {
  const text = typeof note === 'string' && note.trim() ? clip(note, 300) : null;
  return { draftType: 'action', draft: { ...draft, note: text }, valid: true, note: text, closing };
}

async function namedHome(ctx, homeId) {
  if (homeId == null) return { homeId: null };
  if (!isUuid(homeId)) return { error: 'home_id must come from get_user_context, or be null.' };
  const { homes } = await homesOf(ctx.userId);
  return homes.some((home) => home.id === homeId) ? { homeId } : { error: "That home isn't one of theirs. Use get_user_context." };
}

/** One open item as the model may read it: never whose, never the owner's home, never the floor or the comps. */
function itemCard(match) {
  return {
    dispatch_id: match.dispatch_id,
    title_text: clip(match.title, 120),
    what: MODE_WORDS[match.route_mode] || null,
    condition: match.condition || null,
    price: match.price_text || null,
    deposit: match.deposit_text || null,
    area: clip(match.area_label, 60),
    distance: clip(match.distance_text, 30),
  };
}

// ─── find_items ────────────────────────────────────────────────────────────

async function findItems(args, ctx) {
  const words = clip(args.request, 200);
  if (!words || words.length < 2) return { error: 'Say what they are looking for in a few words.' };
  if (CONTACT.test(words)) return refusal({ code: 'CONTACT_DETAILS_NOT_ALLOWED' });
  const home = await namedHome(ctx, args.home_id);
  if (home.error) return { error: home.error };
  const found = await goods().previewAsk({ user: userFor(ctx), prompt: words, homeId: home.homeId });
  if (found?.side === 'offer') {
    return { message: 'They want to sell, rent out, lend or give something away, not find one. Say that the item is put up from its photos in the app ("Sell or lend something"); you can answer questions about how it works. Draft no card.' };
  }
  const matches = (Array.isArray(found?.matches) ? found.matches : []).filter((m) => isUuid(m?.dispatch_id)).slice(0, MAX_MATCHES);
  if (!matches.length) {
    // D2-INV-4: never an empty list; the quiet heads-up instead.
    return {
      message: 'Nothing like that is offered near them right now. Say so in one sentence, without counting anything, and offer a quiet heads-up for when one comes up (draft_item_watch); watch_sentence is how the app words that offer.',
      watch_sentence: clip(found?.watch_offer?.sentence, 160),
    };
  }
  return {
    note: `Open items near them that fit, nearest first. ${OTHERS_WORDS} Name the best one to three briefly (what it is, its price and how far); never guess who offers it or where exactly. ${ctx.links ? 'End with a button for each you name: [[button: dispatch, <dispatch_id>]] (at most two).' : 'Say they can open it from Today or the request\'s notice.'} Making an offer happens on the item's screen.`,
    items: matches.map(itemCard),
  };
}

// ─── draft_item_watch ──────────────────────────────────────────────────────

async function draftItemWatch(args, ctx) {
  const words = clip(args.request, 200);
  if (!words || words.length < 2) return { error: 'Say what they are looking for in a few words.' };
  if (CONTACT.test(words)) return refusal({ code: 'CONTACT_DETAILS_NOT_ALLOWED' });
  const dollars = Number(args.max_price_dollars);
  const maxCents = Number.isFinite(dollars) && dollars > 0 ? Math.min(Math.round(dollars * 100), 10_000_000) : null;
  // The same reading the want will get (adult, verified home, words that fit), so the card never offers a refused tap.
  const found = await goods().previewAsk({ user: userFor(ctx), prompt: words, homeId: null });
  if (found?.side === 'offer') return { error: 'That reads as something they want to offer, not find. Ask what they are looking for.' };
  const draft = card('dispatch_item_watch', {
    title: `Heads-up: ${clip(words, 60)}`,
    lines: [
      line('Looking for', words),
      maxCents ? line('Up to', `$${(maxCents / 100).toFixed(maxCents % 100 ? 2 : 0)}`) : null,
      line('How', 'A quiet notice when one comes up near you, for 30 days'),
    ],
    warnings: ['Nobody sees that you are looking. Nothing is saved until you tap.'],
    actions: [],
  });
  draft.actions.push(action('confirm', 'Turn on the heads-up', {
    method: 'POST', path: '/api/dispatch/goods/wants',
    body: { prompt: words, client_request_id: draft.id, ...(maxCents ? { max_price_cents: maxCents } : {}) },
  }, { label: 'Watching', link: 'pantopus://dispatch/{{response.dispatch.id}}' }, {
    then: { request: { method: 'POST', path: '/api/dispatch/goods/wants/{{response.dispatch.id}}/watch', body: maxCents ? { max_price_cents: maxCents } : {} } },
  }));
  return finished(draft, args.note, 'Tap to turn on the heads-up.');
}

// ─── show_item_offers ──────────────────────────────────────────────────────

async function showItemOffers(args, ctx) {
  if (!isUuid(args.dispatch_id)) return { error: 'dispatch_id must come from needs_you or the screen context.' };
  const found = await goods().offersForOwner({ user: userFor(ctx), dispatchId: args.dispatch_id });
  const open = (Array.isArray(found?.offers) ? found.offers : []).filter((o) => isUuid(o?.id) && o.can?.approve && o.terms_digest).slice(0, MAX_OFFERS);
  if (!open.length) return { message: 'No offer is waiting on that item right now. Say so in a sentence; draft no card.' };
  const base = `/api/dispatch/goods/${found.dispatch_id}/offers`;
  const items = open.map((o) => ({
    id: o.id,
    title: Number(o.amount_cents) > 0 ? o.amount_text : 'No charge',
    lines: [
      line('Deposit', o.deposit_cents ? o.deposit_text : null),
      line('Pickup', o.window?.label || null),
      line('From', [o.from?.verified_resident ? 'A verified resident' : 'Someone nearby', clip(o.from?.distance_text, 30)].filter(Boolean).join(', ')),
    ].filter(Boolean),
    actions: [
      action('approve', 'Approve', { method: 'POST', path: `${base}/${o.id}/approve`, body: { terms_digest: o.terms_digest } }, { label: 'Approved', link: `pantopus://dispatch/${found.dispatch_id}` }),
      action('decline', 'Pass', { method: 'POST', path: `${base}/${o.id}/decline`, body: {} }, { label: 'Passed' }, { style: 'secondary' }),
    ],
  }));
  const draft = card('dispatch_item_offers', {
    title: `Offers on "${clip(found.title, 50) || 'your item'}"`,
    lines: [],
    warnings: ['Approving one closes the others kindly. Your address opens to that person only once it is booked, inside the pickup window; add an access note on the item\'s screen.'],
    actions: [],
    items,
  });
  return finished(draft, args.note, open.length === 1 ? 'One offer is waiting.' : `${open.length} offers are waiting.`);
}

// ─── get_item ──────────────────────────────────────────────────────────────

async function getItem(args, ctx) {
  if (!isUuid(args.dispatch_id)) return { error: 'dispatch_id must come from find_items, needs_you or the screen context.' };
  const facts = await goods().publicFacts(args.dispatch_id, userFor(ctx));
  if (!facts) return refusal({ code: 'NOT_FOUND' });
  return {
    note: `The item's facts as its owner wrote them. ${OTHERS_WORDS} Answer only from them; when they don't say, answer: "${NOT_SAID}" Never guess, and never say who owns it or where it is beyond the area.`,
    item: {
      title_text: clip(facts.title, 120),
      category: facts.category || null,
      condition: facts.condition || null,
      description_text: clip(facts.description, 1000),
      brand_text: clip(facts.brand, 80),
      model_text: clip(facts.model, 80),
      dimensions: facts.dimensions || null,
      facts_text: (Array.isArray(facts.facts) ? facts.facts : []).slice(0, 12).map((f) => ({ label: clip(f?.label, 40), value: clip(f?.value, 120) })),
      // What it costs, in the item's own words (goods.publicFacts answers texts: "$90.00", "$12.00 a day", "Free").
      what: MODE_WORDS[facts.route_mode] || null,
      price: facts.price_text || null,
      deposit: facts.deposit_text || null,
      max_days: facts.max_days ?? null,
      area: clip(facts.area_label, 60),
    },
  };
}

// ─── Dispatch ──────────────────────────────────────────────────────────────

const EXECUTORS = { find_items: findItems, draft_item_watch: draftItemWatch, show_item_offers: showItemOffers, get_item: getItem };

/** Runs one of the item tools, or null for any other name. The caller has checked the person's flag. */
async function runItemTool(name, args, ctx) {
  const executor = EXECUTORS[name];
  if (!executor) return null;
  try {
    return await executor(args || {}, ctx);
  } catch (err) {
    if (err?.code) return refusal(err);
    logger.warn('assistant item tool failed', { tool: name, userId: ctx.userId, error: err?.message });
    return { error: "That couldn't be checked just now. Say so and offer to try again in a moment." };
  }
}

module.exports = { itemToolDefinitions, ITEM_TOOL_NAMES, runItemTool };
