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
];
const IDEA_TOOL_NAMES = new Set([NAME]);

const RULES = 'Say only what is here. Pantopus knows no travel times, prices, ratings or how busy a place is, and no free time in their calendar: never state or guess one, and never say they will be back by a time. Hours are listed hours, not a promise: pass on what the source line says.';

const forModel = (idea) => idea && {
  idea_id: idea.id, kind: idea.kind, title_text: idea.title, line_text: idea.line, facts_text: idea.facts, source_text: idea.source?.line || null,
};

async function runIdeaReadTool(name, args, ctx) {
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

module.exports = { ideaReadToolDefinitions, runIdeaReadTool, IDEA_TOOL_NAMES };
