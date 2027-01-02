/**
 * "Finding things" for the assistant (docs/product/autopilot-v2/11-finding-things-contract.md, section 8): the one idea
 * POST /api/ideas gives, for a question in the person's own words ("lunch nearby?", "anything on tonight?").
 *
 * The model says what is wanted and passes the answer on. It never picks the place, the plan or the event, and has
 * nothing else to choose from, so nothing here can be made up. Looked for near the place Today shows them; when there is
 * none, the app's card asks where they are and fetches the answer itself (POST /api/ideas), so a place given for one
 * answer reaches neither the model nor the saved conversation.
 *
 * Apps that show the card list "idea" in `cards`; the others get the same facts in words. Offered only to people with the
 * switch `finding_things`.
 */
const logger = require('../../utils/logger');
const { oneIdea } = require('../ideas');

const NAME = 'find_idea';
const ORDER_NAME = 'find_order';
const OPENS = ['plan', 'post', 'task', 'business', 'assistant', 'start_plan'];

const ideaReadToolDefinitions = [
  {
    name: NAME,
    description: "One good idea near the person for right now, chosen by Pantopus from what is really there: a place to eat that is open by its listed hours (eat), something to do: a plan they can ask to join, a local event, a park in good weather, a library (do), a plan with friends or people nearby (friends), or a task on their home's list (done). One idea, never a list. Use it when they want something for now or the next hours: \"lunch nearby\", \"somewhere for dinner\", \"I'm bored\", \"what can I do this afternoon\", \"who's around tonight\". For another one, call it again with the ids already shown. For news, or plans and events on another day, use the other tools.",
    input_schema: {
      type: 'object',
      properties: {
        want: { type: 'string', enum: ['eat', 'do', 'friends', 'done'], description: 'What they want.' },
        shown: { type: ['array', 'null'], items: { type: 'string', maxLength: 120 }, description: 'The idea_id of every idea already shown in this conversation, to get a different one. Null for the first.' },
      },
      required: ['want', 'shown'],
      additionalProperties: false,
    },
  },
  {
    name: ORDER_NAME,
    description: "One thing they could order for pickup from a shop near them, right now or on a day in the next seven, chosen and priced by Pantopus from what shops there really sell and have in stock. Use it when they want to order, buy or pick something up: \"order me lunch\", \"a bowl under $15, no shellfish\", \"soup I can pick up by 12:30\", \"is there bread for Saturday?\". It only looks: nothing is ordered until they pay, or send it, in the checkout themselves. For a place to go and eat, use find_idea. For another one, call it again with the ids already shown and the same words.",
    input_schema: {
      type: 'object',
      properties: {
        words: { type: ['string', 'null'], maxLength: 80, description: 'Keep the item, size and shop name they gave, e.g. "large soup at the corner deli". End with the day when it is for later: "raspberry jam 32 oz on Saturday", "anything tomorrow", "bread this weekend" (a weekday is the next one). Do not include a private address. Null for anything to eat.' },
        by: { type: ['string', 'null'], description: 'The time by which they want to have it, today or on the day in `words`, as HH:MM in 24 hours where they are ("12:30"). Null when they gave none.' },
        most_cents: { type: ['integer', 'null'], description: 'The most it may cost with tax, in cents. Null when they gave none.' },
        avoid: { type: ['array', 'null'], items: { type: 'string', maxLength: 40 }, description: 'What they said they avoid or are allergic to, a word each: "shellfish". Up to five. Null when they named nothing.' },
        shown: { type: ['array', 'null'], items: { type: 'string', maxLength: 120 }, description: 'The order_id of every order already shown in this conversation. Null for the first.' },
      },
      required: ['words', 'by', 'most_cents', 'avoid', 'shown'],
      additionalProperties: false,
    },
  },
];
const IDEA_TOOL_NAMES = new Set([NAME, ORDER_NAME]);

const RULES = 'Say only what is here. Pantopus knows no travel times, prices, ratings or how busy a place is, and no free time in their calendar: never state or guess one, and never say they will be back by a time. Hours are listed hours, not a promise: pass on what the source line says.';

const forModel = (idea) => idea && {
  idea_id: idea.id, kind: idea.kind, title_text: idea.title, line_text: idea.line, facts_text: idea.facts, source_text: idea.source?.line || null,
};

const ORDER_RULES = "Say only what is here. Pantopus knows no travel times: never say when they will be back, or that they will make it by a time. Never say a thing is free of something, or safe for an allergy: Pantopus can't check ingredients, so pass on the line that says so. Nothing is ordered, held or paid for yet: never say it is.";

const orderForModel = ({ order, ...idea }) => ({
  order_id: idea.id, title_text: idea.title, line_text: idea.line, price_text: order.total_text, price_note_text: order.total_note, ready_text: order.ready_line,
  place_text: order.location.name === order.business.name ? null : [order.location.name, order.location.address].filter(Boolean).join(', '),
  answer_text: order.answer_line, cancel_text: order.cancel_line, pay_text: order.pay_line, allergy_text: order.care_line, time_text: order.by_line, nothing_text: order.nothing_line,
});

/** What the model asked for, held to what the route accepts; the rest is left out. */
function wantedOrder({ words, by, most_cents: most, avoid }) {
  const text = (value, least, longest) => { const said = typeof value === 'string' ? value.trim() : ''; return said.length >= least ? said.slice(0, longest) : null; };
  return {
    words: text(words, 2, 80), by: /^([01]\d|2[0-3]):[0-5]\d$/.test(by || '') ? by : null, most_cents: Number.isSafeInteger(most) && most > 0 ? most : null,
    avoid: (Array.isArray(avoid) ? avoid : []).map((one) => text(one, 2, 40)).filter(Boolean).slice(0, 5),
  };
}

async function runOrder(args, ctx) {
  if (!ctx.ordersEnabled) return { error: "This isn't available to them yet." };
  const leftOut = Array.isArray(args.avoid) && args.avoid.length > 5 ? { avoid_note: `Only these were left out: ${wantedOrder(args).avoid.join(', ')}. Say so, and that they should ask the shop about the rest.` } : {};
  const answer = await oneIdea({ user: ctx.user, want: 'order', shown: (args.shown || []).slice(0, 20), deviceZone: ctx.timeZone || null, order: wantedOrder(args) });
  const told = {
    state: answer.state, near: answer.near?.label || null, order: answer.idea ? orderForModel(answer.idea) : null, place_to_eat: forModel(answer.nearest),
    says: answer.message ? [answer.message.title, answer.message.line].filter(Boolean).map((text) => (/[.?!]$/.test(text) ? text : `${text}.`)).join(' ') : null, rules: ORDER_RULES, ...leftOut,
  };
  if (answer.state === 'unavailable') return { ...told, next: "It couldn't be checked just now. Say so; never say there is nothing." };
  // Nothing to order: a way to look for themselves, by town and day.
  const look = !answer.idea && answer.state === 'nothing' && ctx.pickupSearch ? ' Then end with [[button: pickup_search]], where they can look by town and day.' : '';
  if (ctx.orderCard) return { ...told, next: `They see it as a card. Write one short sentence, without repeating the card.${look}`, draftType: 'order', draft: answer, valid: true };
  if (answer.state === 'where') return { ...told, next: "They have no home or saved place in Pantopus, so there is nowhere to look near. Say so, and that adding their home on Place, or saving a place, fixes it. Don't ask for their address." };
  if (!answer.idea) return { ...told, next: 'Say what `says` says, plainly, and the place to eat if there is one. Offer nothing that is not here.' + look };
  return { ...told, next: `Say it in two or three short sentences: what, where (and which of its places), the price, when it is ready, until when it can be ordered or the shop is open, and the allergy line. Then say they can order it on the shop's page: ${webPage(answer.idea.order.business.username)}` };
}

const webPage = (username) => `${(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '')}/b/${username}`;

// A saved suggestion is not current inventory. On reopening a conversation
// reprice only its latest pickup suggestion, using the same read as the live
// tool. Never swap in a different shop or choice, or extend the original time.
// A place entered for a single answer belongs to the app, never to history.
async function currentOrderCard(userId, call, result) {
  const saved = result?.draft;
  const old = saved?.idea;
  const expires = Date.parse(old?.hide_after);
  if (!userId || result?.draftType !== 'order' || !result.valid || saved?.want !== 'order'
    || old?.kind !== 'order' || !old.order || !old.link || !(expires > Date.now())) return null;
  const user = { id: userId };
  const [ideas, orders] = await Promise.all([
    require('../featureFlagService').isFeatureEnabled('finding_things', userId),
    require('../ideas/orders').ordersOn(user),
  ]);
  if (!ideas || !orders) return null;
  const shown = Array.isArray(call.input?.shown) ? call.input.shown.slice(0, 20) : [];
  const answer = await oneIdea({ user, want: 'order', shown, order: wantedOrder(saved.asked || {}) });
  const fresh = answer.idea;
  if (answer.state !== 'idea' || fresh?.kind !== 'order' || !fresh.order
    || fresh.id !== old.id || fresh.link !== old.link
    || fresh.order.business.id !== old.order.business.id || fresh.order.location.id !== old.order.location.id
    || fresh.order.total_cents !== old.order.total_cents || fresh.starts_at !== old.starts_at) return null;
  const until = Math.min(expires, Date.parse(fresh.hide_after));
  if (!(until > Date.now())) return null;
  return { ...answer, idea: { ...fresh, hide_after: new Date(until).toISOString() } };
}

async function runIdeaReadTool(name, args, ctx) {
  if (name === ORDER_NAME) {
    return runOrder(args, ctx).catch((err) => {
      logger.warn('assistant read tool failed', { tool: name, userId: ctx.userId, error: err?.message });
      return { error: `That couldn't be read just now (${name}).` };
    });
  }
  if (name !== NAME) return null;
  // The switch decides whether the tool exists (agentService.js); a call from an older conversation is told the same.
  if (!ctx.ideasEnabled) return { error: "This isn't available to them yet." };
  try {
    const answer = await oneIdea({
      user: ctx.user, want: args.want, shown: (args.shown || []).slice(0, 20), opens: ctx.ideaCard ? OPENS : null, deviceZone: ctx.timeZone || null,
    });
    const told = {
      state: answer.state, near: answer.near?.label || null, idea: forModel(answer.idea), nearest: forModel(answer.nearest),
      says: answer.message ? [answer.message.title, answer.message.line].filter(Boolean).map((text) => (/[.?!]$/.test(text) ? text : `${text}.`)).join(' ') : null, rules: RULES,
    };
    if (answer.state === 'unavailable') return { ...told, next: "It couldn't be checked just now. Say so; never say there is nothing." };
    if (answer.state === 'where') {
      return ctx.ideaCard
        ? { ...told, next: 'The card asks where they are and shows the answer. Write one short sentence and nothing about a place.', draftType: 'idea', draft: answer, valid: true }
        : { ...told, next: "They have no home or saved place in Pantopus, so there is nowhere to look near. Say so, and that adding their home on Place, or saving a place, fixes it. Don't ask for their address." };
    }
    if (!ctx.ideaCard) {
      return { ...told, next: answer.state === 'idea' ? 'Give the one idea in two or three short sentences, with its source line. No list.'
        : 'Say what `says` says, plainly, and the nearest one if there is one. Offer nothing that is not here.' };
    }
    return { ...told, next: 'They see it as a card. Write one short sentence, without repeating the card.', draftType: 'idea', draft: answer, valid: true };
  } catch (err) {
    logger.warn('assistant read tool failed', { tool: name, userId: ctx.userId, error: err?.message });
    return { error: `That couldn't be read just now (${name}).` };
  }
}

// "We can't check ingredients", however the reply puts it, in English or Spanish.
const SAYS_IT = /(?:can.?t|cannot|can not|unable|not able|no pod|no pued)[^.!?]{0,60}ingredient/i;

/**
 * The line that Pantopus can't check ingredients, when a reply suggested a dish without a card and left it out; else null. An allergy
 * never rests on what the model remembers to say: the server adds the line (agentService.js). A card has it already.
 * @param {{ name: string, result: object }[]} calls  This turn's tools.
 * @param {object[]} messages  The turn's messages; the last thing the assistant wrote is the reply.
 */
function careLineLeftOut(calls, messages, { orderCard = false } = {}) {
  const line = calls.filter((call) => call?.name === ORDER_NAME).pop()?.result?.order?.allergy_text;
  if (!line || orderCard) return null;
  const texts = (messages || []).filter((one) => one.role === 'assistant')
    .map(({ content }) => (typeof content === 'string' ? content : (content || []).filter((block) => block.type === 'text').map((block) => block.text).join(' '))).filter((text) => text.trim());
  return texts.length && SAYS_IT.test(texts[texts.length - 1]) ? null : line;
}

module.exports = { ideaReadToolDefinitions, runIdeaReadTool, currentOrderCard, careLineLeftOut, IDEA_TOOL_NAMES, ORDER_TOOL_NAME: ORDER_NAME };
