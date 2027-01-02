/**
 * Limits on the chat assistant that hold across restarts and servers: an off
 * switch, a daily number of turns per person, and a daily number of turns for
 * everyone (the spending cap). Counts come from AIRequestLog, which every turn
 * already writes, so no new table.
 *
 *   AI_ASSISTANT=off              turns the assistant off (answers AI_DISABLED)
 *   AI_PERSON_DAILY_TURNS=120     turns one person may take in 24 hours
 *   AI_GLOBAL_DAILY_TURNS=4000    turns everyone together may take since midnight UTC
 *   AI_BUSINESS_DAILY_TURNS=300   turns a business's team together may take inside it in 24 hours
 *
 * A turn inside a business is logged as business:<its id>. It never uses up its person's own turns: what they ask inside
 * businesses has the same number for itself. It is taken before the model is asked and given back when no word of an answer came
 * (reserveBusinessTurn). Everyone's number, the spending cap, counts every one that reached the model's door.
 *
 * The kindness check a post composer runs when the person taps Post (postCheck.js, logged as
 * post_check) and the place picker's "Suggest places" (planPlaceSuggest.js, logged as plan_place)
 * count as turns too, and fall back to their plain rules, never refused, when these say no.
 *
 * A count that can't be read lets the turn through: the in-process rate limiter
 * still applies, and an outage of the log must not take the assistant down.
 *
 * Model calls nobody is waiting for (the morning brief, a nudge's draft or judgment,
 * lost-and-found matching) have their own caps, counted from their own endpoint
 * names (brief, nudge:<kind>, document, lostfound); see background.js:
 *
 *   AI_BACKGROUND_DAILY_CALLS=3000  background calls everyone together may make since midnight UTC
 *   6 background calls per person in 24 hours
 *
 * AI_ASSISTANT=off stops them too. A count that can't be read skips the call:
 * nobody is waiting for it, and the job sends its plain-text version or nothing.
 *
 * Drafts (a post, a listing, a task, a card note, a mail summary and the others in DRAFT_ENDPOINTS) are one model
 * call each, asked for by a person. They have their own ceilings, counted from their own endpoint names, so a day of
 * drafting never uses up chat's turns and chat never uses up drafts:
 *
 *   AI_PERSON_DAILY_DRAFTS=100    drafts one person may ask for in 24 hours
 *   AI_GLOBAL_DAILY_DRAFTS=3000   drafts everyone together may ask for since midnight UTC
 *
 * AI_ASSISTANT=off stops them too. A count that can't be read lets the draft through, as for chat.
 */
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const DISABLED = { error: 'AI_DISABLED', message: 'Pantopus AI is paused right now. Please try again later.' };
const PERSON_LIMIT = { error: 'AI_BUDGET', message: 'Pantopus AI has done a lot for you today. Try again tomorrow.' };
const GLOBAL_LIMIT = { error: 'AI_BUDGET', message: 'Pantopus AI has done a lot today. Try again tomorrow.' };
const businessLimit = (name) => ({ error: 'AI_BUDGET', message: `Pantopus AI has done a lot for ${name} today. Try again tomorrow.` });
const GLOBAL_MEMO_MS = 60_000;
// The endpoint names that count as turns.
// Ask the record (services/profilePage/ask.js, logged as profile_ask) and Pulse Ask the map
// (services/pulse/mapAsk.js, logged as pulse_map_ask) are turns too.
const TURN_ENDPOINTS = ['chat', 'post_check', 'plan_place', 'profile_ask', 'pulse_map_ask'];

let globalMemo = { count: 0, until: 0 };

function positiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function isDisabled() {
  const value = String(process.env.AI_ASSISTANT || '').trim().toLowerCase();
  return ['off', 'false', '0', 'disabled'].includes(value);
}

async function personTurns(userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await supabaseAdmin.from('AIRequestLog')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .in('endpoint', TURN_ENDPOINTS)
    .gte('created_at', since);
  if (error) throw new Error(error.message);
  return count || 0;
}

async function globalTurns() {
  if (globalMemo.until > Date.now()) return globalMemo.count;
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { count, error } = await supabaseAdmin.from('AIRequestLog')
    .select('id', { count: 'exact', head: true })
    .or(`endpoint.in.(${TURN_ENDPOINTS.join(',')}),endpoint.like."business:*"`)
    .gte('created_at', midnight.toISOString());
  if (error) throw new Error(error.message);
  globalMemo = { count: count || 0, until: Date.now() + GLOBAL_MEMO_MS };
  return globalMemo.count;
}

/**
 * Whether this person may start a chat turn of their own now.
 * @returns {Promise<null|{error: string, message: string}>} null to go ahead, else the error to send.
 */
async function checkChatBudget(userId) {
  if (isDisabled()) return DISABLED;
  try {
    const [mine, everyone] = await Promise.all([personTurns(userId), globalTurns()]);
    if (mine >= positiveInt(process.env.AI_PERSON_DAILY_TURNS, 120)) return PERSON_LIMIT;
    if (everyone >= positiveInt(process.env.AI_GLOBAL_DAILY_TURNS, 4000)) return GLOBAL_LIMIT;
  } catch (err) {
    logger.warn('AI budget check failed; letting the turn through', { userId, error: err.message });
  }
  return null;
}

/**
 * Takes one turn inside a business ({ id, name }) before it starts, so that several at once can't pass the limit together.
 * Its end is written over the row taken here (agentService.js logRequest `reservedId`), and only a turn of which words were shown stays counted.
 * @returns {Promise<{blocked?: {error: string, message: string}, id?: string|null}>} `blocked`, or the row; null when it couldn't be taken and the turn goes through.
 */
async function reserveBusinessTurn({ userId, business, model, promptVersion }) {
  if (isDisabled()) return { blocked: DISABLED };
  try {
    if (await globalTurns() >= positiveInt(process.env.AI_GLOBAL_DAILY_TURNS, 4000)) return { blocked: GLOBAL_LIMIT };
    const { data, error } = await supabaseAdmin.rpc('reserve_business_ask_turn', {
      p_user_id: userId, p_business_id: business.id, p_model: model, p_prompt_version: promptVersion,
      p_person_limit: positiveInt(process.env.AI_PERSON_DAILY_TURNS, 120), p_business_limit: positiveInt(process.env.AI_BUSINESS_DAILY_TURNS, 300),
    });
    if (error) throw new Error(error.message);
    if (data?.over) return { blocked: data.over === 'business' ? businessLimit(business.name) : PERSON_LIMIT };
    return { id: data?.id || null };
  } catch (err) {
    logger.warn('AI business budget check failed; letting the turn through', { userId, businessId: business.id, error: err.message });
    return { id: null };
  }
}

// ─── Background calls ───────────────────────────────────────────────────────

const BACKGROUND_PERSON_DAILY_CALLS = 6;
// The endpoint names background calls log under; nudges log as nudge:<kind>.
const BACKGROUND_ENDPOINTS = ['brief', 'document', 'lostfound'];
const backgroundCalls = (query) => query.or(`endpoint.in.(${BACKGROUND_ENDPOINTS.join(',')}),endpoint.like."nudge:*"`);

let backgroundMemo = { count: 0, until: 0 };

async function personBackgroundCalls(userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await backgroundCalls(supabaseAdmin.from('AIRequestLog')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', since));
  if (error) throw new Error(error.message);
  return count || 0;
}

async function globalBackgroundCalls() {
  if (backgroundMemo.until > Date.now()) return backgroundMemo.count;
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { count, error } = await backgroundCalls(supabaseAdmin.from('AIRequestLog')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', midnight.toISOString()));
  if (error) throw new Error(error.message);
  backgroundMemo = { count: count || 0, until: Date.now() + GLOBAL_MEMO_MS };
  return backgroundMemo.count;
}

/**
 * Whether a background model call for this person (or for no one in particular) may run now.
 * @param {string|null} userId
 * @returns {Promise<null|{reason: 'off'|'budget'}>} null to go ahead.
 */
async function checkBackgroundBudget(userId) {
  if (isDisabled()) return { reason: 'off' };
  try {
    const [mine, everyone] = await Promise.all([userId ? personBackgroundCalls(userId) : 0, globalBackgroundCalls()]);
    if (mine >= BACKGROUND_PERSON_DAILY_CALLS) return { reason: 'budget' };
    if (everyone >= positiveInt(process.env.AI_BACKGROUND_DAILY_CALLS, 3000)) return { reason: 'budget' };
  } catch (err) {
    logger.warn('AI background budget check failed; skipping the call', { userId, error: err.message });
    return { reason: 'budget' };
  }
  return null;
}

// ─── Drafts ─────────────────────────────────────────────────────────────

// The endpoint names drafts log under (agentService.js, supportTrainDraftService.js, routes/magicTask.js).
const DRAFT_ENDPOINTS = [
  'draft/gig', 'draft/listing', 'draft/listing-vision', 'draft/post', 'draft/post-suggestion', 'draft/pickup-schedule',
  'draft/radon-result', 'draft/mail-opening', 'draft/card-note', 'draft/support_train', 'draft/open_slots_nudge',
  'draft/magic-task', 'summarize/mail', 'place-brief',
];

let draftMemo = { count: 0, until: 0 };

// An answer served from a cache made no model call and isn't counted.
async function personDrafts(userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await supabaseAdmin.from('AIRequestLog')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .in('endpoint', DRAFT_ENDPOINTS)
    .eq('cache_hit', false)
    .gte('created_at', since);
  if (error) throw new Error(error.message);
  return count || 0;
}

async function globalDrafts() {
  if (draftMemo.until > Date.now()) return draftMemo.count;
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { count, error } = await supabaseAdmin.from('AIRequestLog')
    .select('id', { count: 'exact', head: true })
    .in('endpoint', DRAFT_ENDPOINTS)
    .eq('cache_hit', false)
    .gte('created_at', midnight.toISOString());
  if (error) throw new Error(error.message);
  draftMemo = { count: count || 0, until: Date.now() + GLOBAL_MEMO_MS };
  return draftMemo.count;
}

/**
 * Whether this person may ask for a draft now.
 * @returns {Promise<null|{error: string, message: string}>} null to go ahead, else the error to send.
 */
async function checkDraftBudget(userId) {
  if (isDisabled()) return DISABLED;
  try {
    const [mine, everyone] = await Promise.all([personDrafts(userId), globalDrafts()]);
    if (mine >= positiveInt(process.env.AI_PERSON_DAILY_DRAFTS, 100)) return PERSON_LIMIT;
    if (everyone >= positiveInt(process.env.AI_GLOBAL_DAILY_DRAFTS, 3000)) return GLOBAL_LIMIT;
  } catch (err) {
    logger.warn('AI draft budget check failed; letting the draft through', { userId, error: err.message });
  }
  return null;
}

/** For tests: forget the cached global counts. */
function resetBudgetMemo() {
  globalMemo = { count: 0, until: 0 };
  backgroundMemo = { count: 0, until: 0 };
  draftMemo = { count: 0, until: 0 };
}

module.exports = {
  checkChatBudget, reserveBusinessTurn, checkBackgroundBudget, checkDraftBudget, isAssistantOff: isDisabled, resetBudgetMemo,
  BACKGROUND_ENDPOINTS, DRAFT_ENDPOINTS,
};
