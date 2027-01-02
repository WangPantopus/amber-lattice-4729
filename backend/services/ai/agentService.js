/**
 * AI Agent Service — core orchestrator for all AI features.
 *
 * Uses the Claude Messages API (Sonnet 5.5) with:
 *   - Streaming for the chat agent
 *   - Tool use for data retrieval and draft creation
 *   - Structured outputs for single-turn drafts
 *   - A stored transcript (AIConversation.messages) for multi-turn state: the
 *     Messages API is stateless, so each turn is sent the conversation so far
 *
 * Handles:
 *   1. streamChat()        — Multi-turn chat agent with SSE streaming
 *   2. draftListing()      — Single-turn listing draft
 *   3. draftPost()         — Single-turn post draft
 *      suggestPost()       — The composer's AI assist: the whole post from photos, place and notes
 *   4. summarizeMail()     — Mail summarization with action extraction
 *   5. generatePlaceBrief() — Place brief from external data
 */
const { getAnthropicClient, resolveEffort, CHAT_MODEL, DRAFT_MODEL } = require('../../config/anthropic');
const { clinicalDirectoryMessage } = require('../../utils/clinicalDirectory');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { toolDefinitions, executeTool, closingForDrafts } = require('./tools');
const prompts = require('./prompts');
const schemas = require('./schemas');
const {
  AIRefusalError, complete, emptyUsage, imageBlock, isDocumentError, isImageError, isTimeoutError, systemBlocks,
  supportsSystemMessages, describeNow, todayLine,
} = require('./llm');
const { runAgentTurn, sanitizeHistory, compactForStorage } = require('./agentLoop');
const { buildChatContext, lastContextText, userTimeZone, CONTEXT_HEADER } = require('./chatContext');
const { photoBlocks } = require('./photos');
const { refreshPickupDraft, editorFields } = require('./pickupDraft');
const radonReport = require('./radonReport');
const postSuggestion = require('./postSuggestion');
const cardNote = require('./cardNote');
const holidayCards = require('../holidayCards');
const { getAuthorizedMail } = require('./mailAccess');
const { nameMailSender } = require('../../utils/mailSenderView');
const noaa = require('../external/noaa');
const { isLaunchFeatureEnabled, aroundYouEnabled } = require('../../utils/featureFlags');
const { isFeatureEnabled } = require('../featureFlagService');
const { readToolDefinitions, playdateReadToolDefinitions, PLAN_TOOLS } = require('./readTools');
const { actionCardDefinitions, playdateCardDefinitions, PLAN_CARD_TOOLS, draftPlanDefinition } = require('./actionCards');
const {
  appGuide, buttonRule, buttonLink, needsDefaultHome, replyWithoutButtons, splitButtonLines, VERIFY_LINK, VERIFIED_SCREEN_URLS,
} = require('./appGuide');
const { homesOf, isUuid } = require('./assistantKit');
const { screenContextText, screenName } = require('./screenContext');
const { checkChatBudget, reserveBusinessTurn } = require('./assistantBudget');
const crewDay = require('./readToolsCrewDay');
const businessAsk = require('./businessAsk');
const reviewReply = require('./reviewReply');
const visitMoves = require('./visitMoves');
const { noteChatPrompt } = require('./warmup');
const memory = require('./memory');
const followUps = require('./followUps');
const rules = require('./rules');
const { dealsOn, itemDealsOn } = require('../deals/switches');
const agentRecord = require('./agentRecord');
const cardState = require('./cardState');
const scope = require('./scope');
const { MAIL_TOOL_NAMES } = require('./readToolsMail');
const { CHAT_TOOL_NAMES } = require('./readToolsChats');
const { MOMENT_TOOL_NAMES } = require('./readToolsMoments');
const { AROUND_TOOL_NAMES } = require('./readToolsAround');
const { homeNameFor } = require('../../utils/homeMailAccess');
const { IDEA_TOOL_NAMES, ORDER_TOOL_NAME, currentOrderCard, careLineLeftOut } = require('./readToolsIdeas');
const { ordersOn } = require('../ideas/orders');
const { COMPOSE_TOOL_NAMES, COMPOSE_DRAFT_TYPES, composeToolOffered, cardsOn } = require('./composeDrafts');
const { WALLET_TOOL_NAMES } = require('./readToolsWallet');
const { DISPATCH_TOOL_NAMES, DISPATCH_FLAG } = require('./dispatchTools');
const { notEndedYet } = require('../../utils/homeAccessPolicy');
const { DEAL_TOOL_NAMES, ITEM_DEAL_TOOLS } = require('./dealTools');
const { SHOP_TOOL_NAMES } = require('./shopTools');

// Reading chats (find_chats, read_chat) happens only in a person's own chat turn, when they ask about
// a chat: these tools exist nowhere else (not in briefs, nudges or any background call).
// AI_CHAT_READING=off leaves them out.
function chatReading() {
  return !['off', 'false', '0', 'disabled'].includes(String(process.env.AI_CHAT_READING || '').trim().toLowerCase());
}

const READ_TOOL_NAMES = new Set(readToolDefinitions.map((tool) => tool.name));
const CARD_TOOL_NAMES = new Set(actionCardDefinitions.map((tool) => tool.name));
// The plan tools with playdates among their kinds, for people with plans_playdates.
const PLAYDATE_TOOLS = new Map([...playdateReadToolDefinitions, ...playdateCardDefinitions].map((tool) => [tool.name, tool]));

// Launch cuts #3 (Marketplace) and #4 (Open Gigs): while they are hidden, the
// chat assistant neither offers nor drafts listings or open tasks (their
// drafts would lead to hidden composers). The drafting code itself stays.
// Launch cut #10 (Mailbox): it doesn't read or summarize mail either.
// Gift funds (cut #9) aren't offered as a Support Train kind of help.
// Cards go only to apps that say they can show them (`cards`): the pickup days,
// action cards ("action") and link buttons ("link"). Plans tools need the
// person's `plans` flag, and playdates among their kinds `plans_playdates`.
// The read tools answer in words, so every app gets them. The exception is what the phones keep behind
// their identity check (Face ID or the passcode: Mail, the Wallet and Payments, since November 6): those
// lookups go only to an app that says the check has passed (`cards` lists "identity"), so asking the
// assistant is never a way around it. The web's Mail and Wallet open with the sign-in, and it says so.
// An app that asks for that check in the thread (`cards` lists "identity_ask", with "link") is offered those lookups
// either way: one called before the check has passed reads nothing and says so (tools.js), and the reply gets a
// "Verify it's me" button, so the person is asked only when a question really needs their Mail or their Wallet.
function launchScopedChatTools({
  pickupSchedule = false, actionCards = false, links = false, plans = false, playdates = false, remembers = false, checksBack = false,
  crewSurface = null, standingRules = false, sports = false, identity = false, moments = false, momentDrafts = false, letterDrafts = false,
  cardDrafts = false, dispatch = false, ideas = false, orders = false, deals = false, itemDeals = false, dealCards = false,
} = {}) {
  // A Crew Day question has no draft, watch or payment tool.
  if (crewSurface) return identity ? [crewDay.crewDayDefinition(crewSurface)] : [];
  const giftFunds = isLaunchFeatureEnabled('gift_funds');
  return toolDefinitions
    .filter((tool) => {
      if (['find_games', 'find_teams', 'draft_sports_teams'].includes(tool.name)) return plans && sports && (tool.name !== 'draft_sports_teams' || actionCards);
      if (tool.name === 'draft_pickup_schedule') return pickupSchedule;
      // Real-world dispatch (Track A): only for a person whose real_world_dispatch is on, in an app that shows its
      // cards (`cards` lists "dispatch" with "action"); for anyone else the tools do not exist.
      if (DISPATCH_TOOL_NAMES.has(tool.name)) return dispatch;
      // The deal agent's filled card: for whoever has that part of it, in an app that draws the card (`cards` lists "deal_card" with "action").
      if (DEAL_TOOL_NAMES.has(tool.name)) return dealCards && (ITEM_DEAL_TOOLS.has(tool.name) ? itemDeals : deals);
      // Phase 3 memory (`cards` lists "memory"): its cards also need "action", and plan alerts Plans.
      if (memory.MEMORY_TOOL_NAMES.has(tool.name)) {
        if (!memory.MEMORY_CARD_TOOLS.has(tool.name)) return remembers;
        return remembers && actionCards && (plans || tool.name !== 'draft_plan_alert');
      }
      // Follow-ups (`cards` lists "follow_up"): its cards also need "action".
      if (followUps.FOLLOW_UP_TOOL_NAMES.has(tool.name)) return checksBack && (actionCards || !followUps.FOLLOW_UP_CARD_TOOLS.has(tool.name));
      // Standing rules (`cards` lists "rules"): its cards also need "action".
      if (rules.RULE_TOOL_NAMES.has(tool.name)) return standingRules && (actionCards || !rules.RULE_CARD_TOOLS.has(tool.name));
      if (CARD_TOOL_NAMES.has(tool.name)) return actionCards && (plans || !PLAN_CARD_TOOLS.has(tool.name));
      if (READ_TOOL_NAMES.has(tool.name)) return plans || !PLAN_TOOLS.has(tool.name);
      // A link button is the reply's own last line since November 14 (appGuide.js "Buttons"), not a tool call.
      // The tool still runs when a conversation from before leads the model to call it (streamChat).
      if (tool.name === 'show_link') return false;
      // Pantopus only (scope.js): every app gets it, since its answer is a line of text.
      if (tool.name === scope.OUT_OF_SCOPE) return scope.pantopusOnly();
      if (tool.name === 'create_gig_draft') return isLaunchFeatureEnabled('open_gigs');
      if (tool.name === 'create_listing_draft') return isLaunchFeatureEnabled('marketplace');
      if (MAIL_TOOL_NAMES.has(tool.name)) return isLaunchFeatureEnabled('mailbox') && identity;
      if (CHAT_TOOL_NAMES.has(tool.name)) return chatReading();
      // Moments follow the person's `moments` flag, as the Moments tab does.
      if (MOMENT_TOOL_NAMES.has(tool.name)) return moments;
      // Around you follows the backend's AROUND_YOU switch, as Today's second half does.
      if (AROUND_TOOL_NAMES.has(tool.name)) return aroundYouEnabled();
      // One good idea for right now follows the person's `finding_things` switch.
      // One order to look at is another switch's, `suggest_orders`, beside it.
      if (tool.name === ORDER_TOOL_NAME) return ideas && orders;
      if (tool.name === 'my_shop_orders') return identity && links && ideas && orders;
      // Their cards are check-backs (`cards` lists "follow_up"). Who reminds of a pickup also reads their orders, and is taken back on the rules' page.
      if (SHOP_TOOL_NAMES.has(tool.name)) return actionCards && checksBack && ideas && orders && (tool.name === 'draft_shop_watch' || (identity && links && standingRules));
      if (IDEA_TOOL_NAMES.has(tool.name)) return ideas;
      // A Moment, a letter and a Christmas card go to apps whose composers open them (`cards` lists "moment",
      // "letter", "christmas_card"), with the lookups they need (composeDrafts.js).
      if (COMPOSE_TOOL_NAMES.has(tool.name)) return composeToolOffered(tool.name, { momentDrafts, letterDrafts, cardDrafts, moments });
      // The Wallet is behind the same identity check as Mail.
      if (WALLET_TOOL_NAMES.has(tool.name)) return identity;
      // The summary card also serves a paper letter they photograph, so it needs no identity check.
      if (tool.name === 'summarize_mail_item') return isLaunchFeatureEnabled('mailbox');
      return true;
    })
    .map((tool) => (tool.name === 'draft_support_train_from_story' && !giftFunds ? withoutGiftFunds(tool) : tool))
    .map((tool) => (playdates && PLAYDATE_TOOLS.get(tool.name)) || tool)
    .map((tool) => tool.name === 'draft_plan' ? draftPlanDefinition({ playdates, sports: plans && sports }) : tool)
    .map((tool) => {
      if (tool.name !== 'draft_plan_alert' || (plans && sports)) return tool;
      const { teams: _teams, ...properties } = tool.input_schema.properties;
      return { ...tool, input_schema: { ...tool.input_schema, properties } };
    });
}

function withoutGiftFunds(tool) {
  const modes = tool.input_schema.properties.support_modes_requested;
  return {
    ...tool,
    input_schema: {
      ...tool.input_schema,
      properties: {
        ...tool.input_schema.properties,
        support_modes_requested: { ...modes, items: { ...modes.items, enum: modes.items.enum.filter((mode) => mode !== 'gift_funds') } },
      },
    },
  };
}

function launchScopedChatInstructions({
  pickupSchedule = false, actionCards = false, links = false, plans = false, playdates = false, remembers = false, checksBack = false,
  standingRules = false, sports = false, identity = false, identityAsk = false, moments = false, momentDrafts = false,
  letterDrafts = false, cardDrafts = false, dispatch = false, newMenu = false, reinvented = false, cardSheet = false, askBar = false, pickupSearch = false,
  ideas = false, orders = false, deals = false, itemDeals = false, dealCards = false,
} = {}) {
  const draftsFor = {
    momentDrafts: composeToolOffered('draft_moment', { momentDrafts, moments }),
    letterDrafts: composeToolOffered('draft_letter', { letterDrafts }),
    cardDrafts: composeToolOffered('draft_christmas_card', { cardDrafts }),
  };
  return prompts.chatAgentSystem({
    openGigs: isLaunchFeatureEnabled('open_gigs'),
    marketplace: isLaunchFeatureEnabled('marketplace'),
    mailbox: isLaunchFeatureEnabled('mailbox'),
    pickupSchedule,
    actionCards,
    links,
    plans,
    sports: plans && sports,
    remembers: remembers && actionCards,
    checksBack: checksBack && actionCards,
    standingRules: standingRules && actionCards,
    pantopusOnly: scope.pantopusOnly(),
    identity,
    identityAsk,
    chats: chatReading(),
    moments,
    around: aroundYouEnabled(),
    cards: cardsOn(),
    dispatch,
    ideas,
    orders: ideas && orders,
    ...draftsFor,
    buttons: links ? buttonRule({ pickupSearch, plansEnabled: plans, momentsEnabled: moments, memory: remembers, rules: standingRules, dispatchEnabled: dispatch, dealsEnabled: deals, itemDealsEnabled: itemDeals, cardSheet }) : '',
    guide: appGuide({
      identity, chats: chatReading(), moments, ...draftsFor, newMenu, reinvented, cardSheet, askBar, deals, itemDeals, dealCards,
      plans, playdates, sports: plans && sports, suggestions: actionCards, actionCards, links, pickupSchedule, remembers: remembers && actionCards, standingRules: standingRules && actionCards,
    }),
  });
}

/**
 * The apps show replies as plain text, so bold markers (**like this**) would show as
 * asterisks. Claude is told not to use them; this removes any that slip through, holding
 * a trailing "*" until the next piece arrives in case a pair is split across two.
 */
function plainTextStream(write) {
  let held = '';
  return {
    push(delta) {
      let text = held + delta;
      held = '';
      if (text.endsWith('*')) {
        held = '*';
        text = text.slice(0, -1);
      }
      text = text.replace(/\*\*/g, '');
      if (text) write(text);
    },
    flush() {
      if (held) write(held);
      held = '';
    },
  };
}

// What the person sees while a tool runs (SSE `status`; older apps ignore the event).
const TOOL_STATUS = {
  create_post_draft: 'Drafting your post…',
  create_gig_draft: 'Drafting your task…',
  create_listing_draft: 'Drafting your listing…',
  draft_support_train_from_story: 'Drafting your Support Train…',
  draft_pickup_schedule: 'Drafting your pickup days…',
  draft_dispatch: 'Finding businesses that can help…',
  rebook_dispatch: 'Looking up who you paid last time…',
  route_dispatch: 'Getting your request ready…',
  find_items: 'Looking for one nearby…',
  draft_item_watch: 'Setting up your heads-up…',
  draft_item_search: 'Reading what you’re looking for…',
  draft_work_search: 'Reading what you’re looking for…',
  draft_bid_help: 'Reading your task…',
  draft_help_wanted: 'Reading what you need…',
  draft_offer_help: 'Reading your listing…',
  show_item_offers: 'Looking at the offers…',
  get_item: 'Looking at the item…',
  get_place_alerts: 'Checking alerts near your place…',
  get_user_context: 'Looking at your places…',
  [crewDay.name]: 'Checking this Crew Day…',
  list_user_support_trains: 'Looking up your Support Trains…',
  get_support_train_summary: 'Looking up that Support Train…',
  find_support_trains_nearby: 'Looking at Support Trains near you…',
  draft_moment: 'Drafting your Moment…',
  find_recipients: 'Looking for who it’s to…',
  find_cards: 'Looking through the cards…',
  draft_letter: 'Writing your letter…',
  draft_christmas_card: 'Putting your card together…',
  find_mail: 'Looking through your mail…',
  find_moments: 'Looking at Moments…',
  get_moment: 'Looking at the Moment…',
  get_wallet: 'Checking your Wallet…',
  my_shop_orders: 'Checking your orders…',
  draft_shop_watch: 'Looking for it in the shops…',
  draft_pickup_reminder: 'Checking your orders…',
  find_payments: 'Looking at your payments…',
  find_chats: 'Looking at your chats…',
  read_chat: 'Reading the chat…',
  get_mail_item: 'Reading your mail…',
  summarize_mail_item: 'Summarizing your mail…',
  find_plans: 'Looking at plans…',
  get_plan: 'Looking at the plan…',
  find_posts: 'Reading posts on Pulse…',
  get_post: 'Reading the post…',
  catch_up_nearby: 'Catching up on Pulse…',
  find_recommendations: 'Looking at what people near you recommend…',
  find_around_you: 'Looking at what’s around you…',
  find_idea: 'Looking nearby…',
  find_order: 'Looking nearby…',
  get_place_facts: 'Checking your home…',
  get_saved_place_facts: 'Checking your saved place…',
  get_today: 'Checking today…',
  get_schedule: 'Looking at the days ahead…',
  list_home_tasks: 'Looking at your tasks…',
  get_household: 'Looking at your household…',
  get_notification_settings: 'Checking your settings…',
  get_home_verification: 'Checking your claim and postcard…',
  draft_plan: 'Drafting your plan…',
  draft_plan_from_event: 'Drafting your plan…',
  draft_plan_change: 'Drafting the change…',
  draft_plan_cancel: 'Getting the plan ready to cancel…',
  show_plan_requests: 'Looking at who asked…',
  draft_plan_ask: 'Drafting your ask…',
  draft_plan_message: 'Drafting your message…',
  draft_post_reply: 'Drafting your reply…',
  draft_post_solve: 'Getting it ready to mark solved…',
  draft_home_task: 'Drafting the task…',
  draft_home_task_update: 'Getting the task ready…',
  draft_home_year: 'Planning your year…',
  draft_home_system: 'Getting your home\'s record ready…',
  draft_home_asset: 'Getting your home\'s record ready…',
  draft_notification_settings: 'Drafting your settings…',
  show_link: 'Finding the screen…',
  draft_memory: 'Getting it ready to remember…',
  draft_plan_alert: 'Setting up the alert…',
  recall_memory: 'Checking what you asked me to remember…',
  needs_you: 'Checking what needs you…',
  draft_follow_up: 'Getting the check-back ready…',
  draft_follow_up_cancel: 'Getting it ready to cancel…',
  list_follow_ups: 'Looking at your check-backs…',
  draft_rule: 'Getting the rule ready…',
  draft_rule_change: 'Getting the change ready…',
  list_rules: 'Looking at what I do for you…',
  [scope.OUT_OF_SCOPE]: 'One moment…',
};

// A draft Claude declined to write: not an outage, so not "try again later".
const DECLINED = {
  error: 'AI_DECLINED',
  message: "Pantopus AI can't help with this one. You can still write it yourself.",
  fallback: true,
};

// Effort sets how long Claude thinks before it answers. `low` keeps time to
// first token down (the default, `high`, is far slower) and suits chat and
// extraction; raise a tier here only with a measured quality gain.
const CHAT_EFFORT = resolveEffort(process.env.ANTHROPIC_CHAT_EFFORT, 'low');
const DRAFT_EFFORT = resolveEffort(process.env.ANTHROPIC_DRAFT_EFFORT, 'low');
// max_tokens covers the model's thinking as well as the reply; it is only a
// ceiling (billing follows what is generated), so leave generous room.
const CHAT_MAX_TOKENS = 4096;
const DRAFT_MAX_TOKENS = 4096;
const MAX_TOOL_ROUNDS = 8;         // Maximum tool-call → response rounds (look up, then draft)
const AGENT_TIMEOUT_MS = 45000;    // 45s for a whole turn: a few reads and a card
const DRAFT_TIMEOUT_MS = 30000;    // 30s for single-turn drafts
// The composer's AI assist answers inside the Android app's 30 s read timeout, so a slow
// suggestion comes back as "took too long" rather than a dropped connection.
const SUGGESTION_TIMEOUT_MS = 25000;

// ─── Request Logging ────────────────────────────────────────────────────────

async function logRequest({
  userId, conversationId, endpoint, model, promptVersion,
  status, latencyMs, inputTokens, outputTokens,
  toolCallsCount, schemaValid, cacheHit, errorMessage, agentRequestId, reservedId = null,
}) {
  const row = {
    user_id: userId || null,
    conversation_id: conversationId || null,
    endpoint,
    model,
    prompt_version: promptVersion,
    status,
    latency_ms: latencyMs,
    input_tokens: inputTokens || null,
    output_tokens: outputTokens || null,
    tool_calls_count: toolCallsCount || 0,
    schema_valid: schemaValid !== false,
    cache_hit: cacheHit || false,
    error_message: errorMessage || null,
    // A chat turn's request (agentRecord.js), so its cost is the sum of its rows.
    ...(agentRequestId ? { agent_request_id: agentRequestId } : {}),
  };
  // A turn that was reserved before it began (assistantBudget.js) has its row already: its end is written over it.
  const write = () => (reservedId ? supabaseAdmin.from('AIRequestLog').update(row).eq('id', reservedId) : supabaseAdmin.from('AIRequestLog').insert(row));
  try {
    let { error } = await write();
    if (error && row.agent_request_id) {
      // A database without the column (migration assistant_agent_tables) still gets the row.
      delete row.agent_request_id;
      ({ error } = await write());
    }
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.error('Failed to log AI request', { error: err.message });
  }
}

// ─── Conversation State ─────────────────────────────────────────────────────

/** The person's conversation with this id, or null (none given, not theirs, or it couldn't be read). */
async function findConversation(userId, conversationId) {
  if (!conversationId) return null;
  const { data } = await supabaseAdmin
    .from('AIConversation')
    .select('*')
    .eq('id', conversationId)
    .eq('user_id', userId)
    .maybeSingle();
  return data || null;
}

/**
 * Whether this is one the person had inside a business. Those have no user_id, so nothing that looks for a person's own
 * conversations finds them (businessAsk.js); this is for saying so. A database without the column yet has none.
 */
async function wasInBusiness(userId, conversationId) {
  const { data } = await supabaseAdmin.from('AIConversation').select('id').eq('id', conversationId).eq('asked_by', userId).maybeSingle();
  return Boolean(data);
}

/** `found` (findConversation's answer) when there is one, else a new conversation. */
async function getOrCreateConversation(userId, found) {
  if (found) return found;

  // Create new conversation
  const { data, error } = await supabaseAdmin
    .from('AIConversation')
    .insert({ user_id: userId, title: 'New conversation' })
    .select()
    .single();

  if (error) {
    logger.error('Failed to create AI conversation', { userId, error: error.message });
    throw new Error('Failed to create conversation');
  }
  return data;
}

/**
 * Save a finished turn. `messages` is the compact transcript the next turn is
 * sent (omit it to leave the stored one alone).
 */
async function updateConversation(conversationId, { messages, messageCount, title }) {
  const update = {
    message_count: messageCount,
    last_message_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (title) update.title = title;
  if (messages) update.messages = messages;

  const save = (fields) => supabaseAdmin.from('AIConversation').update(fields).eq('id', conversationId);

  let { error } = await save(update);
  if (error && update.messages) {
    // Whatever the cause, keep the counters moving and let the assistant answer
    // without memory of this turn. The usual cause is a database where the
    // `messages` column (migration ai_conversation_messages) isn't applied yet.
    const missingColumn = ['PGRST204', '42703'].includes(error.code)
      || (/column/i.test(error.message || '') && /messages/i.test(error.message || ''));
    logger.warn(
      missingColumn
        ? 'AIConversation.messages is missing; is the migration applied?'
        : 'AIConversation.messages could not be saved',
      { conversationId, errorCode: error.code, error: error.message },
    );
    delete update.messages;
    ({ error } = await save(update));
  }
  if (error) {
    logger.warn('Failed to update AI conversation', { conversationId, error: error.message });
  }
}

/**
 * A turn saves the whole transcript it read when it started. A nudge Pantopus sent
 * meanwhile (nudges/engine.js) was saved to the conversation after that read, so it
 * is kept, after the turn's own messages.
 */
async function withNudgesSentMeanwhile(conversation, saved) {
  try {
    const { data, error } = await supabaseAdmin.from('AIConversation').select('messages').eq('id', conversation.id).maybeSingle();
    if (error || !data) return saved;
    // Required here: the engine loads the notification and push services, which a chat turn otherwise doesn't need.
    const { nudgesSentDuring } = require('./nudges/engine');
    const added = nudgesSentDuring(conversation.messages, data.messages);
    return added.length ? compactForStorage([...saved, ...added]) : saved;
  } catch (err) {
    logger.warn('Nudges sent during the turn could not be checked', { conversationId: conversation.id, error: err.message });
    return saved;
  }
}

// ─── 1. Streaming Chat Agent ────────────────────────────────────────────────

/**
 * Read the person's home context (chatContext.js) ahead of their message, without waiting for it: the apps open
 * the assistant by reading its history, and what is read here is remembered for a minute, so a first message
 * typed in that minute doesn't wait for it. Read only; a failure only means the message reads it itself.
 */
function readChatContextAhead(userId) {
  if (!userId || !getAnthropicClient()) return;
  buildChatContext(userId).catch(() => {});
}

// A PDF's upload reference keeps its file's extension (routes/upload.js), so the chat can
// tell a document from a photo before reading it.
const isPdfReference = (source) => typeof source === 'string' && /\.pdf$/i.test(source);

/**
 * The person's message as Claude's content: photos and documents first, then the
 * text, then the app's lines (when it was sent, which the model can't know, the
 * screen it was sent from, and the coarse location the client reports).
 */
function buildUserContent({ message, photos, unreadable, timeZone, askedFrom, coarseLocation, contextText }) {
  let text = message;
  if (unreadable) {
    const noun = photos.some((block) => block.type === 'document') ? 'files' : 'photos';
    text += `\n\n[${unreadable} of the ${photos.length + unreadable} ${noun} couldn't be opened, so they aren't included.]`;
  }
  text += `\n\n[Sent: ${describeNow(timeZone)}]`;
  if (coarseLocation) {
    text += `\n[User location context: ${coarseLocation.city || ''}, ${coarseLocation.state || ''}]`;
  }
  // Every message from a screen ends saying so, also when that screen's context isn't sent again.
  if (askedFrom) text += `\n[Asked from: ${askedFrom}]`;
  // A model without system messages gets Pantopus's context at the top of the message instead.
  if (contextText) text = `${contextText}\n\n${text}`;
  return photos.length ? [...photos, { type: 'text', text }] : text;
}

/**
 * Stream a chat response to an SSE writer.
 *
 * Events: conversation, status (a tool started; older apps ignore it), text_delta,
 * draft, then done or error.
 *
 * @param {object} params
 * @param {string} params.userId
 * @param {string} [params.conversationId]
 * @param {string} params.message
 * @param {object} [params.coarseLocation]
 * @param {string[]} [params.images] — Photos and PDFs to include: the person's uploads (ai-photo: references) or image URLs
 * @param {AbortSignal} [params.signal] — Aborts when the client disconnects, which stops the model call
 * @param {object} sseWriter — { write(event, data), end() }
 */
async function streamChat({
  userId, conversationId, message, coarseLocation, images, cards, context: screen, sessionScope, user, signal,
  // The business they are asking for (Business Mode), or null for themself.
  businessId = null,
  // The app that is asking: 'web', 'ios', 'android' or null when it doesn't say (routes/ai.js).
  client: clientKind = null,
}, sseWriter) {
  // Also protect older clients. Stop before model configuration, context reads,
  // budget accounting, conversation creation and the ordinary turn log.
  const guidance = clinicalDirectoryMessage(message);
  if (guidance) {
    sseWriter.write('error', { error: 'DIRECTORY_ONLY', message: guidance });
    sseWriter.end();
    return;
  }
  const startTime = Date.now();

  const client = getAnthropicClient();
  if (!client) {
    sseWriter.write('error', { error: 'AI_UNAVAILABLE', message: 'AI features are not configured.' });
    sseWriter.end();
    return;
  }

  // What this app can show and what this person has.
  const shown = new Set(Array.isArray(cards) ? cards : []);
  const viewer = { id: userId, role: user?.role || null };
  // Inside a business nothing below is read: not their home, mail, Wallet or what Pantopus remembers for them.
  if (businessId) {
    await streamBusinessChat({ client, userId, user: viewer, businessId, conversationId, message, images, shown, signal, startTime }, sseWriter);
    return;
  }
  // Everything below that only reads starts now, beside the budget check, instead of after it: on a hosted
  // database each read is a round trip, and the person waits for the longest chain of them before the first word.
  // A turn the budget stops has read a little for nothing; nothing is written or opened until it has passed.
  const budgetRead = checkChatBudget(userId);
  const conversationRead = findConversation(userId, conversationId).catch(() => null);
  const plansRead = isFeatureEnabled('plans', viewer).catch(() => false);
  const sportsRead = isFeatureEnabled('plans_sports', viewer).catch(() => false);
  // The tools list playdates only for people with the flag; planViewer reads it again for the plan rules.
  const playdatesRead = isFeatureEnabled('plans_playdates', viewer).catch(() => false);
  // Moments is a per-person flag: its lookups and guide exist only for people who have the tab.
  const momentsRead = isFeatureEnabled('moments', viewer).catch(() => false);
  // "Pulse, reinvented" is per person too: the guide describes the Pulse this person has.
  const reinventedRead = isFeatureEnabled('pulse_reinvented', viewer).catch(() => false);
  // Real-world dispatch is per person too: its tools and guide exist only for people who have it.
  const dispatchRead = isFeatureEnabled(DISPATCH_FLAG, viewer).catch(() => false);
  // The deal agent (services/deals): the person has it, and this app has its screens.
  const dealsRead = shown.has('deals') ? dealsOn(viewer).catch(() => false) : Promise.resolve(false);
  const itemDealsRead = shown.has('item_deals') ? itemDealsOn(viewer).catch(() => false) : Promise.resolve(false);
  const ideasRead = isFeatureEnabled('finding_things', viewer).catch(() => false);
  const ordersRead = ordersOn(viewer);

  // Pantopus's context, the screen they asked from and the photos are read while the conversation loads.
  const contextRead = buildChatContext(userId).catch((err) => {
    logger.warn('Chat context failed', { userId, error: err.message });
    return { text: null, timeZone: undefined };
  });
  const screenRead = Promise.all([contextRead, plansRead, dispatchRead]).then(([home, plans, dispatch]) => (screen
    ? screenContextText(screen, { userId, user: viewer, timeZone: home.timeZone, plansEnabled: plans, dispatchEnabled: dispatch })
    : null));
  // Their sports settings, for people with Plans and sports (the context line below).
  const sportsPrefsRead = Promise.all([plansRead, sportsRead]).then(([plans, sports]) => (plans && sports
    ? require('../feedService').getMuteAndHideFilters(userId).catch(() => ({ sports: { watch: 'off' } })).then((filters) => filters.sports)
    : null));
  // What they asked Pantopus to remember that goes with this message (phase 3 §5.3), for every build.
  const memoryRead = contextRead.then((home) => memory.turnContext(userId, {
    screen, message, recall: shown.has('memory'), timeZone: home.timeZone,
  })).catch((err) => {
    logger.warn('Memory context failed', { userId, error: err.message });
    return null;
  });
  // A turn that stops before these are awaited (the budget, a conversation that can't be made) leaves them unread.
  for (const read of [screenRead, sportsPrefsRead]) read.catch(() => {});

  // The off switch and the daily budgets, which hold across servers.
  const blocked = await budgetRead;
  const budgetMs = Date.now() - startTime;
  if (blocked) {
    sseWriter.write('error', blocked);
    sseWriter.end();
    await logRequest({
      userId, conversationId: conversationId || null, endpoint: 'chat_blocked', model: CHAT_MODEL,
      promptVersion: prompts.VERSIONS.chat, status: 'blocked', latencyMs: Date.now() - startTime, errorMessage: blocked.error,
    });
    return;
  }
  // Photos and PDFs are read once the budget has passed: an upload is used up by being read.
  const photosRead = images?.length ? photoBlocks(images, userId) : Promise.resolve([]);
  photosRead.catch(() => {});

  let conversation;
  try {
    const found = await conversationRead;
    // Begun inside a business, by an app that names none (an older one, an old link): it never goes on as their own.
    if (conversationId && !found && await wasInBusiness(userId, conversationId)) {
      sseWriter.write('error', { error: 'OTHER_WORKSPACE', message: businessAsk.ELSEWHERE().message });
      sseWriter.end();
      return;
    }
    conversation = await getOrCreateConversation(userId, found);
  } catch {
    sseWriter.write('error', { error: 'CONVERSATION_ERROR', message: 'Could not load conversation.' });
    sseWriter.end();
    return;
  }
  const conversationMs = Date.now() - startTime;

  // The turn's request and steps (phase 3 contract §4.1): its cards' done states hang off it.
  // Writing it never holds the turn up, and a failed write only leaves it unrecorded.
  const record = agentRecord.chatTurn({ userId, conversationId: conversation.id });
  const closeRecord = (status, error = null) => record.close({ status, error, homeId: screen?.home_id || null });

  const logChat = async (fields) => logRequest({
    userId,
    conversationId: conversation.id,
    endpoint: 'chat',
    model: CHAT_MODEL,
    promptVersion: prompts.VERSIONS.chat,
    latencyMs: Date.now() - startTime,
    agentRequestId: await record.ready(),
    ...fields,
  });

  const [homeContext, photoResults, plansEnabled, playdatesEnabled, screenText, memoryText, sportsEnabled, momentsEnabled, sportsPrefs] = await Promise.all([
    contextRead, photosRead, plansRead, playdatesRead, screenRead, memoryRead, sportsRead, momentsRead, sportsPrefsRead,
  ]);
  const photos = photoResults.filter(Boolean);
  // One context message: the home facts (remembered for a minute), whether they have
  // Plans, and the screen they asked from. Added again only when it changes.
  const plansLine = `- Plans: ${plansEnabled ? 'they have Plans (the Plans tab).' : "not available to them yet; don't offer plans."}`;
  const sportsLine = sportsPrefs ? `- Sports suggestions: ${sportsPrefs.watch === 'off'
    ? 'off. Answer direct game questions, but never volunteer games or watch parties.'
    : 'available. Use find_games for listed times; never guess a fixture.'}` : null;
  // Moments is a per-person tab too: people without it hear that it isn't theirs yet, not a guess.
  const momentsLine = momentsEnabled ? null : "- Moments: not available to them yet; don't offer or describe it.";
  // The guide describes the phones first; someone on the web hears where things are on the web.
  const webLine = clientKind === 'web'
    ? '- They are using the web app, not a phone. When you say where something is, say where it is on the web, as HOW PANTOPUS WORKS describes it: in the sidebar, or on their profile (Support trains, My tasks, Saved places). Never tell them to tap a tab or open the side menu. The web has no Suggestions from Pantopus switch: briefings and suggestions arrive on the phones.'
    : null;
  const context = {
    timeZone: homeContext.timeZone,
    text: homeContext.text || screenText || memoryText || sportsLine || webLine
      ? [homeContext.text || `${CONTEXT_HEADER}:`, plansLine, momentsLine, sportsLine, webLine, screenText, memoryText].filter(Boolean).join('\n')
      : null,
  };
  const crew = crewDay.fromScreen(screen);
  const toolContext = {
    crewDay: crew,
    userId, user: viewer, sessionScope: sessionScope || null, timeZone: context.timeZone || undefined, plansEnabled,
    // Apps with action cards have the Suggestions switch (phase 2); older builds aren't told about it.
    suggestions: shown.has('action'),
    // Apps that show link buttons (show_link); a read tool asks for them only there.
    links: shown.has('link'),
    // Apps with the memory list (phase 3) can open it from a link.
    memory: shown.has('memory'),
    // Apps with the rules list (phase 3, standing rules) can open it from a link.
    rules: shown.has('rules'),
    pickupSearch: shown.has('pickup_search') && shown.has('link'),
    // Cards for any occasion, each on its own page, for a client that opens them.
    cardSheet: shown.has('card_sheet'),
    // The app's identity check for Mail and the Wallet has passed (or, on the web, the sign-in is that check).
    identity: shown.has('identity'),
    // The app asks for that check in the thread: a refused Mail or Wallet lookup says so (tools.js).
    identityAsk: shown.has('identity_ask') && shown.has('link'),
    momentsEnabled,
    dispatchEnabled: (await dispatchRead) && shown.has('action') && shown.has('dispatch'),
    dealsEnabled: await dealsRead,
    dealCards: shown.has('action') && shown.has('deal_card'),
    itemDealsEnabled: await itemDealsRead,
    // Finding things: the person has it, and whether this app shows the idea as a card.
    ideasEnabled: await ideasRead,
    ideaCard: shown.has('idea'),
    // One order to look at (services/ideas/orders.js), the same way.
    ordersEnabled: (await ideasRead) && (await ordersRead),
    orderCard: shown.has('order'),
  };
  if (images?.length && photos.length === 0) {
    // Answering without the photo or PDF would only confuse: say it couldn't be opened.
    sseWriter.write('error', {
      error: 'AI_ERROR',
      message: images.some(isPdfReference)
        ? "I couldn't open that file. Try a PDF that isn't password-protected, or a photo of the page."
        : "I couldn't open that photo. Try a JPEG or PNG, or a different photo.",
    });
    sseWriter.end();
    await Promise.all([logChat({ status: 'error', errorMessage: 'unreadable_photos' }), closeRecord('couldnt', 'unreadable_photos')]);
    return;
  }

  // Pantopus's context follows the person's message, as a system message (operator
  // authority, appended so the cached history stays put), and only when it changed.
  const systemMessages = supportsSystemMessages(CHAT_MODEL);
  const history = sanitizeHistory(conversation.messages).filter((m) => systemMessages || m.role !== 'system');
  const newContext = context.text && context.text !== lastContextText(history) ? context.text : null;
  // When they sent it, kept with the transcript for the apps' history (never sent to the model).
  const sentAt = new Date(startTime).toISOString();
  const messages = [
    ...history,
    {
      role: 'user',
      content: buildUserContent({
        message,
        photos,
        unreadable: (images?.length || 0) - photos.length,
        timeZone: context.timeZone,
        askedFrom: screenText || crew ? screenName(screen) : null,
        coarseLocation,
        contextText: systemMessages ? null : newContext,
      }),
      at: sentAt,
    },
    ...(systemMessages && newContext ? [{ role: 'system', content: newContext, at: sentAt }] : []),
  ];
  // What they wrote themself, so that a card can mark what the assistant added (dealTools.js).
  toolContext.said = [...history.filter((m) => m.role === 'user').flatMap((m) => (typeof m.content === 'string' ? [m.content] : (m.content || []).filter((block) => block.type === 'text').map((block) => block.text))), message].filter(Boolean).join('\n');

  // The tools this deployment offers, and the cards this app can show; a call to any
  // other name is answered as unknown.
  const capabilities = {
    ...(crew ? { crewSurface: crew.surface } : {}),
    pickupSchedule: shown.has('pickup_schedule'),
    actionCards: shown.has('action'),
    links: shown.has('link'),
    plans: plansEnabled,
    sports: plansEnabled && sportsEnabled,
    playdates: plansEnabled && playdatesEnabled,
    remembers: shown.has('memory'),
    checksBack: shown.has('follow_up'),
    standingRules: shown.has('rules'),
    // For an app that asks for the check in the thread, the lookups and the prompt are the same before and after the
    // check (one cached prompt); whether a lookup reads anything is `toolContext.identity`, the check itself.
    identity: shown.has('identity') || toolContext.identityAsk,
    identityAsk: toolContext.identityAsk,
    moments: momentsEnabled,
    // The composers this app opens with a draft filled in (composeDrafts.js).
    momentDrafts: shown.has('moment'),
    letterDrafts: shown.has('letter'),
    cardDrafts: shown.has('christmas_card'),
    // The side menu of December 20, 2026: apps that have it list "new_menu"; the web always does. Without it, the older rows.
    newMenu: clientKind === 'web' || shown.has('new_menu'),
    // The simpler Today, for people with its switch: apps that show it list "ask_bar"; the web too.
    askBar: shown.has('ask_bar'),
    pickupSearch: toolContext.pickupSearch,
    cardSheet: toolContext.cardSheet,
    reinvented: await reinventedRead,
    // Real-world dispatch: the person has it and this app shows its cards.
    dispatch: toolContext.dispatchEnabled,
    ideas: toolContext.ideasEnabled,
    ...(toolContext.ordersEnabled ? { orders: true } : {}),
    ...(toolContext.dealsEnabled ? { deals: true } : {}),
    ...(toolContext.itemDealsEnabled ? { itemDeals: true } : {}),
    ...(toolContext.dealCards && (toolContext.dealsEnabled || toolContext.itemDealsEnabled) ? { dealCards: true } : {}),
  };
  const tools = launchScopedChatTools(capabilities);
  const toolNames = tools.map((tool) => tool.name);
  // The tools and this prompt are the same for everyone with the same kind of app and features, so one cache
  // entry serves all their conversations. It lives an hour after each use; warmup.js keeps it from running out.
  const instructions = launchScopedChatInstructions(capabilities);
  const system = systemBlocks(crew ? instructions + crewDay.instructions : instructions, { ttl: '1h' });
  noteChatPrompt(JSON.stringify(capabilities), { model: CHAT_MODEL, effort: CHAT_EFFORT, system, tools });
  const ran = new Map();

  // The whole turn, tool calls included, shares one deadline.
  const deadline = AbortSignal.timeout(AGENT_TIMEOUT_MS);
  const turnSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;

  // Filled in as rounds finish, so a timeout can still log what was used.
  const usage = emptyUsage();
  // Where the turn's time went (the latency log): each request to the model, and each tool.
  const rounds = [];
  const toolTimes = [];
  const prepMs = Date.now() - startTime;
  const replyText = plainTextStream((delta) => sseWriter.write('text_delta', { delta }));
  // The reply's button lines never reach the person as text: they become the link buttons below.
  const shownText = replyWithoutButtons((text) => replyText.push(text));
  let firstTextMs = null;
  // Link buttons (the reply's button lines) go out after the reply's text, just before `done`.
  const links = [];
  // What they asked for when the turn ended on out_of_scope (scope.js), for the log.
  let outOfScope = null;
  let turn;
  try {
    // Send conversation ID immediately
    sseWriter.write('conversation', {
      conversationId: conversation.id,
      isNew: !conversationId,
    });

    turn = await runAgentTurn({
      client,
      model: CHAT_MODEL,
      effort: CHAT_EFFORT,
      maxTokens: CHAT_MAX_TOKENS,
      maxRounds: MAX_TOOL_ROUNDS,
      system,
      tools,
      messages,
      signal: turnSignal,
      usage,
      rounds,
      onText: (delta) => {
        if (firstTextMs === null) firstTextMs = Date.now() - startTime;
        shownText.push(delta);
      },
      // A dispatch tool this turn didn't offer (real_world_dispatch off, or an app without its cards) is never named back.
      onToolStart: (name) => sseWriter.write('status', DISPATCH_TOOL_NAMES.has(name) && !toolNames.includes(name)
        ? { tool: null, message: 'Working on it…' }
        : { tool: name, message: TOOL_STATUS[name] || 'Working on it…' }),
      // Run one tool Claude asked for; a draft goes to the client as soon as it exists.
      runTool: async (use) => {
        const name = toolNames.find((known) => known === use.name)
          || toolNames.find((known) => known.toLowerCase() === String(use.name).toLowerCase())
          // No longer offered, but a conversation from before the button line holds its calls, and the model
          // sometimes repeats one: it still makes its button, as it did.
          || (!crew && capabilities.links && String(use.name).toLowerCase() === 'show_link' ? 'show_link' : undefined);
        const toolStarted = Date.now();
        const result = name
          ? await executeTool(name, use.input || {}, toolContext)
          : { error: `Unknown tool: ${use.name}. The tools are: ${toolNames.join(', ')}.` };
        ran.set(use.id, { name, result });
        toolTimes.push({ tool: name || use.name, ms: Date.now() - toolStarted });
        record.tool(name || use.name, {
          label: TOOL_STATUS[name] || 'Working on it…', result, latencyMs: Date.now() - toolStarted, known: Boolean(name),
        });
        if (result.draftType === 'action') record.card(result.draft);
        if (result.link) {
          links.push(result.link);
          // On Claude Sonnet 5.5, text written just before a tool call can come back as a
          // hidden progress note, so the model is told what the person has actually seen.
          result.next = firstTextMs === null
            ? "They see only the button so far. Write your whole answer now; it shows above the button. Don't mention the button."
            : "The button shows under your reply. Finish your reply if anything is missing, without repeating what you wrote or mentioning the button.";
        }
        if (result.draftType) {
          sseWriter.write('draft', {
            type: result.draftType,
            draft: result.draft || result.summary,
            valid: result.valid,
          });
        }
        return {
          type: 'tool_result',
          tool_use_id: use.id,
          content: JSON.stringify(result),
          ...(result.error ? { is_error: true } : {}),
        };
      },
      // Drafts that came out valid are the answer: the turn ends at their cards. So does a
      // reply that showed its answer and then its link buttons: another round would only
      // describe the button or say the answer again.
      finishAfterTools: (uses, { said }) => {
        const calls = uses.map((use) => ran.get(use.id));
        // A message outside what the assistant is for ends on the one line that says so.
        const declined = scope.closingForScope(calls, { said });
        if (declined) {
          outOfScope = calls[0].result.kind;
          return declined;
        }
        const linked = calls.length > 0 && calls.every((call) => call?.name === 'show_link' && call.result.link);
        if (linked) return said && !said.endsWith(':') ? true : null;
        return closingForDrafts(calls);
      },
    });
  } catch (err) {
    const tokens = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };

    if (signal?.aborted) {
      // The client left. Nobody is reading, and the abort already stopped the model call.
      logger.debug('AI chat SSE client disconnected', { userId });
      sseWriter.end();
      await Promise.all([logChat({ status: 'cancelled', ...tokens }), closeRecord('couldnt', 'cancelled')]);
      return;
    }

    if (deadline.aborted) {
      // Timed out — close the stream without a done event, log as timeout, skip conversation update.
      logger.warn('Chat agent timeout', { userId, elapsed: Date.now() - startTime });
      sseWriter.write('error', { error: 'TIMEOUT', message: 'Response took too long. Please try again.' });
      sseWriter.end();
      await Promise.all([logChat({ status: 'timeout', ...tokens }), closeRecord('couldnt', 'timeout')]);
      return;
    }

    logger.error('streamChat error', { userId, error: err.message, stack: err.stack });
    let message = 'Something went wrong with the AI. Please try again.';
    if (images?.some(isPdfReference) && isDocumentError(err)) message = "I couldn't read that PDF. Try one that isn't password-protected, or a photo of the page.";
    else if (isImageError(err)) message = "I couldn't read that photo. Please try a different one.";
    sseWriter.write('error', { error: 'AI_ERROR', message });
    sseWriter.end();
    await Promise.all([logChat({ status: 'error', errorMessage: err.message, ...tokens }), closeRecord('couldnt', 'error')]);
    return;
  }

  // The button lines the reply ended with become its link buttons, by the same rules the show_link tool had.
  // One that can't be made (a screen this app doesn't have, an id that isn't one) is dropped, and taken out of
  // what is kept of the reply, so the history shows what the person saw.
  const buttonLines = shownText.flush();
  let buttonsDropped = 0;
  // A Mail or Wallet lookup was refused because the phone's identity check hasn't passed, in an app that asks for it
  // in the thread: the reply ends with "Verify it's me", and never also with a button to Mail or the Wallet.
  const askIdentity = turn.outcome === 'complete' && toolContext.identityAsk
    && [...ran.values()].some((call) => call.result?.identity_needed);
  if (!crew && turn.outcome === 'complete' && buttonLines.length) {
    // A home's screen named without its home opens their default home (the one Today shows).
    const defaultHomeId = capabilities.links && buttonLines.some(needsDefaultHome)
      ? (await homesOf(userId).catch(() => null))?.defaultHomeId || null : null;
    const kept = (from, to) => {
      const last = [...turn.messages].reverse().find((m) => m.role === 'assistant' && Array.isArray(m.content) && m.content.some((b) => b.type === 'text'));
      if (last) last.content = last.content.map((b) => (b.type === 'text' ? { ...b, text: b.text.replace(from, to).trimEnd() } : b));
    };
    for (const line of buttonLines) {
      const made = capabilities.links ? buttonLink(line, { ...toolContext, defaultHomeId }) : { error: 'This app shows no link buttons.' };
      if (made.link && !(askIdentity && VERIFIED_SCREEN_URLS.has(made.link.url))) {
        links.push(made.link);
        if (made.line !== line) kept(line, made.line);
        continue;
      }
      buttonsDropped += 1;
      logger.warn('AI chat button line dropped', { userId, error: String(made.error || 'the reply asks for the identity check instead').slice(0, 80) });
      kept(line, '');
    }
  }
  if (askIdentity) links.push({ ...VERIFY_LINK });
  // A dish was suggested in words: that nobody checked its ingredients is there, whatever the model wrote.
  const careLine = turn.outcome === 'complete' ? careLineLeftOut([...ran.values()], turn.messages, toolContext) : null;
  if (careLine) {
    replyText.push(`\n\n${careLine}`);
    const last = [...turn.messages].reverse().find((m) => m.role === 'assistant' && Array.isArray(m.content) && m.content.some((b) => b.type === 'text'));
    if (last) last.content = [...last.content, { type: 'text', text: `\n\n${careLine}` }];
  }

  const logged = {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    toolCallsCount: turn.toolCalls,
    cacheHit: usage.cacheReadTokens > 0,
  };
  // Time to the first words (or to the draft's closing line) is the latency people feel.
  logger.info('AI chat turn', {
    userId,
    outcome: turn.outcome,
    firstTextMs,
    totalMs: Date.now() - startTime,
    toolCalls: turn.toolCalls,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    contextAdded: Boolean(newContext),
    // Before the model was asked: the budget check, the conversation, then the context, flags and memory.
    prepMs,
    budgetMs,
    conversationMs,
    cards: [...shown].sort().join(','),
    rounds,
    tools: toolTimes,
    buttons: links.length,
    ...(buttonsDropped ? { buttonsDropped } : {}),
  });

  if (turn.outcome === 'refused' || turn.outcome === 'truncated' || turn.outcome === 'empty') {
    // Claude declined, ran out of room mid tool call, or wrote nothing a person can
    // read. Nothing is saved, so the exchange doesn't sit in the conversation and
    // colour the turns after it.
    const reason = {
      refused: `refusal${turn.category ? `:${turn.category}` : ''}`,
      truncated: 'max_tokens',
      empty: `empty_reply${turn.stopReason ? `:${turn.stopReason}` : ''}`,
    }[turn.outcome];
    logger.warn('Chat turn not completed', { userId, reason });
    sseWriter.write('error', {
      error: 'AI_ERROR',
      message: turn.outcome === 'refused'
        ? "I can't help with that one. Try rephrasing, or ask about something else."
        : 'Something went wrong with the AI. Please try again.',
    });
    sseWriter.end();
    await Promise.all([
      logChat({ status: turn.outcome === 'refused' ? 'refusal' : 'error', errorMessage: reason, ...logged }),
      closeRecord('couldnt', reason.split(':')[0]),
    ]);
    return;
  }

  // Update conversation state
  const newMessageCount = (conversation.message_count || 0) + 2; // user + assistant
  // Auto-title on first message
  const title = conversation.message_count === 0
    ? message.slice(0, 60) + (message.length > 60 ? '…' : '')
    : undefined;

  // A turn that ran out of tool rounds has no answer to remember. The reply is dated when it
  // finished, as the apps date it while it streams; the messages before it keep their times.
  const answeredAt = new Date().toISOString();
  // A later conversation may have a different role, or no device verification.
  // Keep the question and a way back, never replay the private read or its answer.
  const readCrew = [...ran.values()].some(call => call.name === crewDay.name && call.result?.ok);
  const transcript = readCrew
    ? [...messages, { role: 'assistant', content: 'Open the Crew Day again to check the latest details.' }]
    : turn.messages;
  const saved = turn.outcome === 'complete'
    ? compactForStorage(transcript.map((m, i) => (i < messages.length ? m : { ...m, at: answeredAt })))
    : undefined;
  await updateConversation(conversation.id, {
    messages: saved && await withNudgesSentMeanwhile(conversation, saved),
    messageCount: newMessageCount,
    title,
  });

  // Send done event
  replyText.flush();
  for (const link of links) sseWriter.write('link', link);
  sseWriter.write('done', {
    conversationId: conversation.id,
    usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
    toolCalls: turn.toolCalls,
  });
  sseWriter.end();

  // Log. A reply that stopped at its token ceiling was delivered, but cut short: say so.
  await Promise.all([
    logChat({
      status: 'ok',
      ...(turn.stopReason === 'max_tokens' ? { errorMessage: 'max_tokens' } : {}),
      // Answered, with the line that says it is outside what the assistant does: counted from here.
      ...(outOfScope ? { errorMessage: `${scope.OUT_OF_SCOPE}:${outOfScope}` } : {}),
      ...logged,
    }),
    turn.outcome === 'complete' ? closeRecord('done') : closeRecord('couldnt', turn.outcome),
  ]);
}

// ─── 1b. The same, inside one business (Business Mode) ──────────────────────

/**
 * Save a finished business turn. Two turns at once in one conversation both stay: whoever comes second adds their part
 * to what was saved meanwhile. The place the person had during the turn goes with it; a right only one of the two had
 * is kept, so losing it still closes the conversation. Never throws: the answer was given.
 */
async function saveBusinessTurn(conversation, turn, { before, finished, title }) {
  let latest = conversation;
  for (let attempt = 0; attempt < 4 && latest; attempt++) {
    const at = new Date().toISOString();
    const seat = businessAsk.keptSeat(turn.seat);
    const earlier = latest.business_seat?.seat_id === seat.seat_id ? latest.business_seat.permissions || [] : [];
    const added = finished && finished.slice(before);
    const messages = finished && compactForStorage(latest === conversation ? finished : [...sanitizeHistory(latest.messages), ...added]);
    const { data, error } = await supabaseAdmin.from('AIConversation').update({
      ...(messages ? { messages } : {}), message_count: (latest.message_count || 0) + 2, last_message_at: at, updated_at: at,
      business_seat: { ...seat, permissions: [...new Set([...seat.permissions, ...earlier])].sort() },
      ...(title && !latest.message_count ? { title } : {}),
    }).eq('id', conversation.id).eq('asked_by', turn.userId).eq('business_user_id', turn.seat.business.id).eq('updated_at', latest.updated_at).select('id');
    if (error) {
      logger.warn('Failed to update a business conversation', { conversationId: conversation.id, error: error.message });
      return;
    }
    if (data?.length) return;
    // Another turn finished meanwhile, or the conversation was deleted.
    ({ data: latest } = await supabaseAdmin.from('AIConversation').select('*').eq('id', conversation.id).eq('asked_by', turn.userId).maybeSingle());
  }
}

/**
 * One turn inside a business: streamChat's events, with the business's own lookups and nothing of the person's.
 * Who asks is checked before anything is counted or opened, around every lookup, and once more before the turn is kept
 * (businessAsk.js); a place or right lost on the way ends it with the reason and saves nothing.
 */
async function streamBusinessChat({ client, userId, user, businessId, conversationId, message, images, shown, signal, startTime }, sseWriter) {
  const fail = (err) => { sseWriter.write('error', { error: err.code, message: err.message }); sseWriter.end(); };
  const endpoint = `business:${String(businessId).toLowerCase()}`;
  let turn;
  let conversation;
  let reservedId = null;
  try {
    turn = await businessAsk.openTurn({ userId, user, businessId, message, shown });
    if (images?.length) throw new businessAsk.BusinessAskError(400, 'NO_PHOTOS', 'Photos and documents can’t be added here yet. Ask in words.');
    if (conversationId) {
      const { data, error } = await supabaseAdmin.from('AIConversation').select('*').eq('id', conversationId).or(`asked_by.eq.${userId},user_id.eq.${userId}`).maybeSingle();
      if (error) throw businessAsk.UNREAD();
      businessAsk.assertGoesOn(data, turn.seat);
      conversation = data;
    }
    // Taken before anything is asked, given back when no answer comes (`over`, below).
    const { blocked, id } = await reserveBusinessTurn({ userId, business: turn.seat.business, model: CHAT_MODEL, promptVersion: prompts.VERSIONS.businessChat });
    reservedId = id || null;
    if (blocked) {
      fail({ code: blocked.error, message: blocked.message });
      await logRequest({
        userId, conversationId: conversation?.id || null, endpoint: 'chat_blocked', model: CHAT_MODEL,
        promptVersion: prompts.VERSIONS.businessChat, status: 'blocked', latencyMs: Date.now() - startTime, errorMessage: blocked.error,
      });
      return;
    }
    if (!conversation) {
      const { data, error } = await supabaseAdmin.from('AIConversation')
        .insert({ asked_by: userId, title: 'New conversation', business_user_id: turn.seat.business.id, business_seat: businessAsk.keptSeat(turn.seat) })
        .select().single();
      if (error) {
        logger.error('Failed to create a business conversation', { userId, businessId, errorCode: error.code, error: error.message });
        throw new businessAsk.BusinessAskError(503, 'CONVERSATION_ERROR', 'Could not start the conversation. Please try again.');
      }
      conversation = data;
    }
  } catch (err) {
    if (!(err instanceof businessAsk.BusinessAskError)) logger.error('Business chat could not open', { userId, businessId, error: err.message });
    fail(err instanceof businessAsk.BusinessAskError ? err : businessAsk.UNREAD());
    if (reservedId) await logRequest({ userId, endpoint, model: CHAT_MODEL, promptVersion: prompts.VERSIONS.businessChat, status: 'error', latencyMs: Date.now() - startTime, errorMessage: err.code || 'error', reservedId });
    return;
  }

  const record = agentRecord.chatTurn({ userId, conversationId: conversation.id });
  const usage = emptyUsage();
  const log = async (fields) => logRequest({
    userId, conversationId: conversation.id, endpoint, model: CHAT_MODEL, promptVersion: prompts.VERSIONS.businessChat,
    latencyMs: Date.now() - startTime, agentRequestId: await record.ready(), reservedId,
    inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cacheHit: usage.cacheReadTokens > 0, ...fields,
  });
  // A turn counts once words of it were shown, however it ended: stopping just before the end doesn't give it back.
  let wordsOut = false;
  const over = (status, error) => Promise.all([log({ status: wordsOut ? 'ok' : status, errorMessage: error }), record.close({ status: 'couldnt', error })]);

  const [tools, replies, moves] = await Promise.all([businessAsk.toolsFor(turn), businessAsk.repliesFor(turn), businessAsk.movesFor(turn)]);
  const names = tools.map((tool) => tool.name);
  const systemMessages = supportsSystemMessages(CHAT_MODEL);
  const history = sanitizeHistory(conversation.messages).filter((m) => systemMessages || m.role !== 'system');
  const text = `${CONTEXT_HEADER} ${businessAsk.contextText(turn)}`;
  const context = text === lastContextText(history) ? null : text;
  const sentAt = new Date(startTime).toISOString();
  const messages = [
    ...history,
    { role: 'user', content: buildUserContent({ message, photos: [], unreadable: 0, timeZone: turn.zone, contextText: systemMessages ? null : context }), at: sentAt },
    ...(systemMessages && context ? [{ role: 'system', content: context, at: sentAt }] : []),
  ];
  const deadline = AbortSignal.timeout(AGENT_TIMEOUT_MS);
  const replyText = plainTextStream((delta) => {
    wordsOut = true;
    sseWriter.write('text_delta', { delta });
  });
  // It is taught no button lines; one it writes anyway isn't shown.
  const shownText = replyWithoutButtons((words) => replyText.push(words));
  const ran = new Map();
  let result;
  try {
    sseWriter.write('conversation', { conversationId: conversation.id, isNew: !conversationId, business: businessAsk.shownBusiness(turn.seat) });
    result = await runAgentTurn({
      client, model: CHAT_MODEL, effort: CHAT_EFFORT, maxTokens: CHAT_MAX_TOKENS, maxRounds: MAX_TOOL_ROUNDS,
      system: systemBlocks(prompts.businessChatSystem({ replies, moves, pantopusOnly: scope.pantopusOnly() }), { ttl: '1h' }),
      tools, messages, usage, signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      onText: (delta) => shownText.push(delta),
      onToolStart: (name) => sseWriter.write('status', { tool: names.includes(name) ? name : null, message: businessAsk.statusOf(name) || 'Working on it…' }),
      runTool: async (use) => {
        const started = Date.now();
        const known = names.includes(use.name);
        const { keep, ...made } = known ? await businessAsk.run(use.name, use.input, turn) : { error: `Unknown tool: ${use.name}. The tools are: ${names.join(', ')}.` };
        // A card is shown only once the server has it: its yes works from what was kept, never from what an app sends.
        const found = !made.draftType || await record.card(made.draft, keep) ? made : { error: 'The card couldn’t be kept just now, so it wasn’t shown.' };
        ran.set(use.id, { name: use.name, result: found });
        record.tool(use.name, { label: businessAsk.statusOf(use.name) || 'Working on it…', result: found, latencyMs: Date.now() - started, known });
        if (found.draftType) {
          wordsOut = true;
          sseWriter.write('draft', { type: found.draftType, draft: found.draft, valid: found.valid });
        }
        return { type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(found), ...(found.error ? { is_error: true } : {}) };
      },
      finishAfterTools: (uses, { said }) => {
        const calls = uses.map((use) => ran.get(use.id));
        return scope.closingForScope(calls, { said }) || closingForDrafts(calls);
      },
    });
    await businessAsk.again(turn);
  } catch (err) {
    if (signal?.aborted) {
      sseWriter.end();
      await over('cancelled', 'cancelled');
      return;
    }
    if (err instanceof businessAsk.BusinessAskError) {
      fail(err);
      await over('blocked', err.code);
      return;
    }
    const late = deadline.aborted;
    logger[late ? 'warn' : 'error']('Business chat turn failed', { userId, businessId, late, error: err.message });
    fail(late ? { code: 'TIMEOUT', message: 'Response took too long. Please try again.' } : { code: 'AI_ERROR', message: 'Something went wrong with the AI. Please try again.' });
    await over(late ? 'timeout' : 'error', late ? 'timeout' : err.message);
    return;
  }
  shownText.flush();

  if (['refused', 'truncated', 'empty'].includes(result.outcome)) {
    const refused = result.outcome === 'refused';
    fail({ code: 'AI_ERROR', message: refused ? 'I can’t help with that one. Try rephrasing, or ask about something else.' : 'Something went wrong with the AI. Please try again.' });
    await over(refused ? 'refusal' : 'error', result.outcome);
    return;
  }

  const answeredAt = new Date().toISOString();
  await saveBusinessTurn(conversation, turn, {
    before: history.length,
    finished: result.outcome === 'complete' ? result.messages.map((m, i) => (i < messages.length ? m : { ...m, at: answeredAt })) : null,
    title: message.slice(0, 60) + (message.length > 60 ? '…' : ''),
  });
  replyText.flush();
  for (const link of turn.links.values()) sseWriter.write('link', link);
  sseWriter.write('done', { conversationId: conversation.id, usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }, toolCalls: result.toolCalls });
  sseWriter.end();
  await Promise.all([
    log({ status: 'ok', toolCallsCount: result.toolCalls }),
    record.close(result.outcome === 'complete' ? { status: 'done' } : { status: 'couldnt', error: result.outcome }),
  ]);
}

// ─── 2. Single-turn Gig Draft ───────────────────────────────────────────────

async function draftGig({ text, coarseLocation, context, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', fallback: true };
  }

  let userContent = text;
  if (coarseLocation) {
    userContent += `\n\n[Location: ${coarseLocation.city || ''}, ${coarseLocation.state || ''}]`;
  }
  // "Saturday morning" needs today's date to become a schedule.
  userContent += `\n${todayLine(await userTimeZone(userId))}`;
  if (context) {
    if (context.budgetHint) userContent += `\n[Budget hint: ${context.budgetHint}]`;
    if (context.timeHint) userContent += `\n[Time hint: ${context.timeHint}]`;
    if (context.category) userContent += `\n[Category: ${context.category}]`;
  }

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.GIG_DRAFT_SYSTEM,
      messages: [{ role: 'user', content: userContent }],
      schema: schemas.claudeSchemas.gigDraft,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const outputText = response.text;
    let draft;
    try {
      draft = JSON.parse(outputText);
    } catch {
      await logRequest({
        userId, endpoint: 'draft/gig', model: DRAFT_MODEL,
        promptVersion: prompts.VERSIONS.gig, status: 'schema_error',
        latencyMs: Date.now() - startTime, schemaValid: false,
        errorMessage: 'JSON parse failed',
      });
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    const valid = schemas.validateGigDraft(draft);

    await logRequest({
      userId, endpoint: 'draft/gig', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.gig, status: valid ? 'ok' : 'schema_error',
      latencyMs: Date.now() - startTime, schemaValid: valid,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    if (!valid) {
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    return { draft, clarifying_questions: draft.clarifying_questions || [] };
  } catch (err) {
    logger.error('draftGig error', { userId, error: err.message });
    await logRequest({
      userId, endpoint: 'draft/gig', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.gig, status: err instanceof AIRefusalError ? 'refusal' : 'error',
      latencyMs: Date.now() - startTime, errorMessage: err.message,
    });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isTimeoutError(err)) {
      return { error: 'AI_TIMEOUT', message: 'AI draft timed out. Please try again.', fallback: true };
    }
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please create manually.', fallback: true };
  }
}

// ─── 3. Single-turn Listing Draft ───────────────────────────────────────────

async function draftListing({ text, coarseLocation, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', fallback: true };
  }

  let userContent = text;
  if (coarseLocation) {
    userContent += `\n\n[Location: ${coarseLocation.city || ''}, ${coarseLocation.state || ''}]`;
  }

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.LISTING_DRAFT_SYSTEM,
      messages: [{ role: 'user', content: userContent }],
      schema: schemas.claudeSchemas.listingDraft,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const outputText = response.text;
    let draft;
    try {
      draft = JSON.parse(outputText);
    } catch {
      await logRequest({
        userId, endpoint: 'draft/listing', model: DRAFT_MODEL,
        promptVersion: prompts.VERSIONS.listing, status: 'schema_error',
        latencyMs: Date.now() - startTime, schemaValid: false,
        errorMessage: 'JSON parse failed',
      });
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    const valid = schemas.validateListingDraft(draft);

    await logRequest({
      userId, endpoint: 'draft/listing', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.listing, status: valid ? 'ok' : 'schema_error',
      latencyMs: Date.now() - startTime, schemaValid: valid,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    if (!valid) {
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    return { draft, clarifying_questions: draft.clarifying_questions || [] };
  } catch (err) {
    logger.error('draftListing error', { userId, error: err.message });
    await logRequest({
      userId, endpoint: 'draft/listing', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.listing, status: err instanceof AIRefusalError ? 'refusal' : 'error',
      latencyMs: Date.now() - startTime, errorMessage: err.message,
    });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isTimeoutError(err)) {
      return { error: 'AI_TIMEOUT', message: 'AI draft timed out. Please try again.', fallback: true };
    }
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please create manually.', fallback: true };
  }
}

// ─── 3b. Single-turn Listing Draft from Images (Snap & Sell) ────────────────

async function draftListingFromImages({ images, text, latitude, longitude, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', fallback: true };
  }

  const s3Service = require('../s3Service');

  // Build content array with images + optional text. Claude reads JPEG, PNG,
  // GIF and WebP; a photo in another format (HEIC) is left out.
  const contentParts = images
    .map((img) => imageBlock(img.startsWith('http') || img.startsWith('data:') ? img : s3Service.getPublicUrl(img)))
    .filter(Boolean);
  if (contentParts.length === 0) {
    return { error: 'DRAFT_INVALID', message: 'Could not read those photos. Please try different ones or create manually.', fallback: true };
  }

  let userPrompt = 'Describe this item for a marketplace listing.';
  if (text) {
    userPrompt = `${text}\n\nDescribe this item for a marketplace listing.`;
  }
  contentParts.push({ type: 'text', text: userPrompt });

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.LISTING_DRAFT_SYSTEM,
      messages: [{ role: 'user', content: contentParts }],
      schema: schemas.claudeSchemas.listingDraft,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const outputText = response.text;
    let draft;
    try {
      draft = JSON.parse(outputText);
    } catch {
      await logRequest({
        userId, endpoint: 'draft/listing-vision', model: DRAFT_MODEL,
        promptVersion: prompts.VERSIONS.listing, status: 'schema_error',
        latencyMs: Date.now() - startTime, schemaValid: false,
        errorMessage: 'JSON parse failed',
      });
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    const valid = schemas.validateListingDraft(draft);

    await logRequest({
      userId, endpoint: 'draft/listing-vision', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.listing, status: valid ? 'ok' : 'schema_error',
      latencyMs: Date.now() - startTime, schemaValid: valid,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    if (!valid) {
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    // Non-blocking price suggestion if category is available
    let priceSuggestion = null;
    if (draft.category) {
      try {
        const priceIntelligenceService = require('../marketplace/priceIntelligenceService');
        priceSuggestion = await priceIntelligenceService.getPriceSuggestion({
          category: draft.category,
          latitude,
          longitude,
          title: draft.title,
          condition: draft.condition,
        });
      } catch (err) {
        logger.warn('Price suggestion failed for vision draft', { userId, error: err.message });
      }
    }

    const result = { draft, confidence: 0.85 };
    if (priceSuggestion) result.priceSuggestion = priceSuggestion;
    return result;
  } catch (err) {
    logger.error('draftListingFromImages error', { userId, error: err.message });
    await logRequest({
      userId, endpoint: 'draft/listing-vision', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.listing, status: err instanceof AIRefusalError ? 'refusal' : 'error',
      latencyMs: Date.now() - startTime, errorMessage: err.message,
    });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isTimeoutError(err)) {
      return { error: 'AI_TIMEOUT', message: 'AI draft timed out. Please try again.', fallback: true };
    }
    if (isImageError(err)) {
      return { error: 'DRAFT_INVALID', message: 'Could not read those photos. Please try different ones or create manually.', fallback: true };
    }
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please create manually.', fallback: true };
  }
}

// ─── 3. Single-turn Post Draft ──────────────────────────────────────────────

async function draftPost({ text, surface, coarseLocation, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', fallback: true };
  }

  let userContent = text;
  if (surface) userContent += `\n\n[Posting to: ${surface} feed]`;
  if (coarseLocation) {
    userContent += `\n[Location: ${coarseLocation.city || ''}, ${coarseLocation.state || ''}]`;
  }
  // An event "this Saturday" gets its real date only if the model knows today's.
  userContent += `\n${todayLine(await userTimeZone(userId))}`;

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      // The nearby feed refuses some types other audiences take: draft only what it accepts.
      system: surface === 'place' ? prompts.POST_DRAFT_PLACE_SYSTEM : prompts.POST_DRAFT_SYSTEM,
      messages: [{ role: 'user', content: userContent }],
      schema: surface === 'place' ? schemas.claudeSchemas.postDraftPlace : schemas.claudeSchemas.postDraft,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const outputText = response.text;
    let draft;
    try {
      draft = JSON.parse(outputText);
    } catch {
      await logRequest({
        userId, endpoint: 'draft/post', model: DRAFT_MODEL,
        promptVersion: prompts.VERSIONS.post, status: 'schema_error',
        latencyMs: Date.now() - startTime, schemaValid: false,
        errorMessage: 'JSON parse failed',
      });
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    const valid = schemas.validatePostDraft(draft);

    await logRequest({
      userId, endpoint: 'draft/post', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.post, status: valid ? 'ok' : 'schema_error',
      latencyMs: Date.now() - startTime, schemaValid: valid,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    if (!valid) {
      return { error: 'DRAFT_INVALID', message: 'Could not generate a valid draft. Please try again or create manually.', fallback: true };
    }

    return { draft, clarifying_questions: draft.clarifying_questions || [] };
  } catch (err) {
    logger.error('draftPost error', { userId, error: err.message });
    await logRequest({
      userId, endpoint: 'draft/post', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.post, status: err instanceof AIRefusalError ? 'refusal' : 'error',
      latencyMs: Date.now() - startTime, errorMessage: err.message,
    });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isTimeoutError(err)) {
      return { error: 'AI_TIMEOUT', message: 'AI draft timed out. Please try again.', fallback: true };
    }
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please create manually.', fallback: true };
  }
}

/** A note from the model for people to read: trimmed, without a stray closing bracket ("…in the photo.}"). */
function noteText(note) {
  const text = typeof note === 'string' ? note.trim() : '';
  return (/[{[]/.test(text) ? text : text.replace(/[}\]\s]+$/, '')) || null;
}

// ─── Post Suggestion (the composer's AI assist) ─────────────────────────────

/**
 * The whole post, suggested from the person's photos, the place they picked and what
 * they've written so far, for the composer to fill in (services/ai/postSuggestion.js).
 * The photos are read in memory and never stored, and nothing is posted: the person
 * checks the fields, changes what they like and posts with the composer's own Post.
 */
async function suggestPost({ files = [], fields, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. You can still write the post yourself.', fallback: true };
  }

  const { blocks, unreadable } = await postSuggestion.photoBlocks(files);
  if (!blocks.length && !postSuggestion.hasWords(fields)) {
    return { error: 'IMAGE_UNREADABLE', message: "Couldn't open that photo. Try a JPEG or PNG, or write a few words." };
  }
  const timeZone = await userTimeZone(userId);
  const content = [
    ...blocks,
    { type: 'text', text: postSuggestion.requestText({ ...fields, photoCount: blocks.length, now: describeNow(timeZone) }) },
  ];
  const log = (logFields) => logRequest({
    userId, endpoint: 'draft/post-suggestion', model: DRAFT_MODEL,
    promptVersion: prompts.VERSIONS.postSuggestion, latencyMs: Date.now() - startTime, ...logFields,
  });

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.postSuggestionSystem(fields),
      messages: [{ role: 'user', content }],
      schema: schemas.claudeSchemas.postSuggestion,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: SUGGESTION_TIMEOUT_MS,
    });
    let reading = null;
    try {
      reading = JSON.parse(response.text);
    } catch {
      // Treated as invalid below.
    }
    const suggestion = reading && typeof reading === 'object' && typeof reading.body === 'string'
      ? postSuggestion.composerFields(reading, { postType: fields.postType, timeZone, studio: fields.studio === true })
      : null;
    const valid = Boolean(suggestion) && schemas.validatePostSuggestion(suggestion);
    await log({
      status: valid ? 'ok' : 'schema_error', schemaValid: valid,
      inputTokens: response.inputTokens, outputTokens: response.outputTokens,
    });
    if (!valid) {
      return { error: 'DRAFT_INVALID', message: "Couldn't write a suggestion. Try again, or write the post yourself.", fallback: true };
    }
    const note = postSuggestion.noteFor(noteText(reading.note), unreadable);
    if (!suggestion.body) {
      return {
        error: 'NO_SUGGESTION',
        message: note || "There wasn't enough to write a post from. Try another photo or add a few words.",
        fallback: true,
      };
    }
    return { suggestion, note };
  } catch (err) {
    logger.error('suggestPost error', { userId, error: err.message });
    await log({ status: err instanceof AIRefusalError ? 'refusal' : 'error', errorMessage: err.message });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isImageError(err)) return { error: 'IMAGE_UNREADABLE', message: "Couldn't read that photo. Try a different one." };
    if (isTimeoutError(err)) return { error: 'AI_TIMEOUT', message: 'Writing the suggestion took too long. Please try again.', fallback: true };
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. You can still write the post yourself.', fallback: true };
  }
}

// ─── Pickup Days from a Flyer (for the pickup editor) ────────────────────────

/**
 * Read a household's pickup days from photos of their hauler's flyer, or from what they
 * wrote, for the pickup editor to fill in. Nothing is saved here: the person checks the
 * editor's fields and saves them with its own Save.
 */
async function readPickupSchedule({ images = [], text, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please set your pickup days yourself.', fallback: true };
  }

  const photos = images.length ? (await photoBlocks(images, userId)).filter(Boolean) : [];
  if (images.length && !photos.length) {
    return { error: 'IMAGE_UNREADABLE', message: "I couldn't open that photo. Try a JPEG or PNG, or a different photo." };
  }
  const ask = (text || 'Read the pickup schedule from this flyer.').trim();
  const content = [...photos, { type: 'text', text: `${ask}\n\n${todayLine(await userTimeZone(userId))}` }];
  const log = (fields) => logRequest({
    userId, endpoint: 'draft/pickup-schedule', model: DRAFT_MODEL,
    promptVersion: prompts.VERSIONS.pickupSchedule, latencyMs: Date.now() - startTime, ...fields,
  });

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.PICKUP_SCHEDULE_SYSTEM,
      messages: [{ role: 'user', content }],
      schema: schemas.claudeSchemas.pickupSchedule,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });
    let reading = null;
    try {
      reading = JSON.parse(response.text);
    } catch {
      // Treated as invalid below.
    }
    const valid = Boolean(reading) && schemas.validatePickupSchedule(reading);
    await log({
      status: valid ? 'ok' : 'schema_error', schemaValid: valid,
      inputTokens: response.inputTokens, outputTokens: response.outputTokens,
    });
    if (!valid) {
      return { error: 'DRAFT_INVALID', message: "Couldn't read a pickup schedule. Try again, or set your pickup days yourself.", fallback: true };
    }
    const fields = editorFields(reading);
    const note = noteText(reading.note);
    if (!fields.garbage_weekday && !fields.recycling_frequency) {
      return { error: 'NO_SCHEDULE', message: note || "That doesn't look like a pickup schedule.", fallback: true };
    }
    return { schedule: fields, note };
  } catch (err) {
    logger.error('readPickupSchedule error', { userId, error: err.message });
    await log({ status: err instanceof AIRefusalError ? 'refusal' : 'error', errorMessage: err.message });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isImageError(err)) return { error: 'IMAGE_UNREADABLE', message: "I couldn't read that photo. Try a clearer one." };
    if (isTimeoutError(err)) return { error: 'AI_TIMEOUT', message: 'Reading the flyer took too long. Please try again.', fallback: true };
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please set your pickup days yourself.', fallback: true };
  }
}

// ─── Radon Result from a Lab Report (for the Today radon sheet) ──────────────

/**
 * Read a home's radon result from a photo or PDF of the lab's report, for the
 * Today radon sheet to fill in. Nothing is saved here and the file isn't kept:
 * the person checks the result and test date and saves with the sheet's Save.
 */
async function readRadonReport({ file, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please type your result yourself.', fallback: true };
  }

  const report = await radonReport.reportBlock(file);
  if (!report) {
    return { error: 'FILE_UNREADABLE', message: "I couldn't open that file. Try a photo (JPEG or PNG) or a PDF of the report." };
  }
  const timeZone = await userTimeZone(userId);
  const content = [report, { type: 'text', text: `Read the radon test result from this report.\n\n${todayLine(timeZone)}` }];
  const log = (fields) => logRequest({
    userId, endpoint: 'draft/radon-result', model: DRAFT_MODEL,
    promptVersion: prompts.VERSIONS.radonResult, latencyMs: Date.now() - startTime, ...fields,
  });

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.RADON_RESULT_SYSTEM,
      messages: [{ role: 'user', content }],
      schema: schemas.claudeSchemas.radonResult,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });
    let reading = null;
    try {
      reading = JSON.parse(response.text);
    } catch {
      // Treated as invalid below.
    }
    const valid = Boolean(reading) && schemas.validateRadonResult(reading);
    await log({
      status: valid ? 'ok' : 'schema_error', schemaValid: valid,
      inputTokens: response.inputTokens, outputTokens: response.outputTokens,
    });
    if (!valid) {
      return { error: 'DRAFT_INVALID', message: "Couldn't read a radon result. Try again, or type your result yourself.", fallback: true };
    }
    const fields = radonReport.sheetFields(reading, radonReport.todayIn(timeZone));
    const note = noteText(reading.note);
    if (fields.value_pci === null) {
      return { error: 'NO_RESULT', message: note || "That doesn't look like a radon test result.", fallback: true };
    }
    return { result: fields, note };
  } catch (err) {
    logger.error('readRadonReport error', { userId, error: err.message });
    await log({ status: err instanceof AIRefusalError ? 'refusal' : 'error', errorMessage: err.message });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isImageError(err) || isDocumentError(err)) {
      return { error: 'FILE_UNREADABLE', message: "I couldn't read that file. Try a clearer photo, or a PDF that isn't password-protected." };
    }
    if (isTimeoutError(err)) return { error: 'AI_TIMEOUT', message: 'Reading the report took too long. Please try again.', fallback: true };
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. Please type your result yourself.', fallback: true };
  }
}

// ─── 4. Mail Summarization ──────────────────────────────────────────────────

async function summarizeMail({ mailItemId, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE', fallback: true };
  }

  // Fetch only mail the caller is authorized to view, a person who sent it named as neighbors see them.
  const item = await nameMailSender(await getAuthorizedMail({
    mailItemId,
    userId,
    select: 'subject, content, preview_text, sender_display, sender_user_id, sender_entity_id, sender_business_name, category, type, urgency, due_date, key_facts',
  }), userId);

  if (!item) {
    return { error: 'MAIL_NOT_FOUND', message: 'Mail item not found.' };
  }

  // "Overdue" and "due soon" are judged against today's date, which the model can't know.
  const mailContent = `${todayLine(await userTimeZone(userId))}
Subject: ${item.subject || 'N/A'}
From: ${item.sender_display || 'Unknown'}
Category: ${item.category || 'N/A'}
Type: ${item.type || 'N/A'}
Urgency: ${item.urgency || 'none'}
Due Date: ${item.due_date || 'N/A'}
Content: ${item.content || item.preview_text || 'No content available'}
Existing Key Facts: ${JSON.stringify(item.key_facts || [])}`;

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.MAIL_SUMMARY_SYSTEM,
      messages: [{ role: 'user', content: mailContent }],
      schema: schemas.claudeSchemas.mailSummary,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const outputText = response.text;
    let summary;
    try {
      summary = JSON.parse(outputText);
    } catch {
      await logRequest({
        userId, endpoint: 'summarize/mail', model: DRAFT_MODEL,
        promptVersion: prompts.VERSIONS.mail, status: 'schema_error',
        latencyMs: Date.now() - startTime, schemaValid: false,
      });
      return { error: 'SUMMARY_INVALID', fallback: true };
    }

    const valid = schemas.validateMailSummary(summary);

    await logRequest({
      userId, endpoint: 'summarize/mail', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.mail, status: valid ? 'ok' : 'schema_error',
      latencyMs: Date.now() - startTime, schemaValid: valid,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    return valid ? summary : { error: 'SUMMARY_INVALID', fallback: true };
  } catch (err) {
    logger.error('summarizeMail error', { userId, mailItemId, error: err.message });
    await logRequest({
      userId, endpoint: 'summarize/mail', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.mail, status: err instanceof AIRefusalError ? 'refusal' : 'error',
      latencyMs: Date.now() - startTime, errorMessage: err.message,
    });
    if (err instanceof AIRefusalError) return { error: 'AI_DECLINED', fallback: true };
    return { error: 'AI_UNAVAILABLE', fallback: true };
  }
}

// ─── 5. Place Brief ─────────────────────────────────────────────────────────

async function generatePlaceBrief({ placeId, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { error: 'AI_UNAVAILABLE' };
  }

  // 1) Try SavedPlace first
  let place = null;
  const { data: savedPlace } = await supabaseAdmin
    .from('SavedPlace')
    .select('id, label, latitude, longitude, city, state')
    .eq('id', placeId)
    .eq('user_id', userId)
    .maybeSingle();

  if (savedPlace) {
    place = savedPlace;
  } else {
    // 2) Fallback: treat placeId as Home id (hub passes homeId)
    const { data: home, error: homeErr } = await supabaseAdmin
      .from('Home')
      .select('id, name, address, city, state, map_center_lat, map_center_lng, owner_id, created_by_user_id')
      .eq('id', placeId)
      .maybeSingle();
    if (homeErr) {
      logger.warn('Place brief: Home fetch error', { placeId, userId, error: homeErr.message });
      return { error: 'PLACE_NOT_FOUND', message: 'Saved place not found.' };
    }
    if (!home) {
      return { error: 'PLACE_NOT_FOUND', message: 'Saved place not found.' };
    }
    // User must have access: legacy owner/creator, active occupancy, or verified HomeOwner
    const isLegacyOwner = home.owner_id === userId || home.created_by_user_id === userId;
    let homeName = home.name;
    if (isLegacyOwner) {
      // allow
    } else {
      const [{ data: occRow }, { data: ownerRow }] = await Promise.all([
        supabaseAdmin
          .from('HomeOccupancy')
          .select('id, verification_status, verification_source')
          .eq('home_id', placeId)
          .eq('user_id', userId)
          .eq('is_active', true).or(notEndedYet())
          .maybeSingle(),
        supabaseAdmin
          .from('HomeOwner')
          .select('id')
          .eq('home_id', placeId)
          .eq('subject_id', userId)
          .eq('owner_status', 'verified')
          .maybeSingle(),
      ]);
      if (!occRow && !ownerRow) {
        logger.warn('Place brief: no access', { placeId, userId });
        return { error: 'PLACE_NOT_FOUND', message: 'Saved place not found.' };
      }
      if (!ownerRow) homeName = homeNameFor(userId, home, occRow);
    }
    const lat = home.map_center_lat != null ? Number(home.map_center_lat) : null;
    const lng = home.map_center_lng != null ? Number(home.map_center_lng) : null;
    place = {
      id: home.id,
      label: homeName || home.address || 'Home',
      latitude: lat,
      longitude: lng,
      city: home.city || null,
      state: home.state || null,
    };
  }

  if (!place) {
    return { error: 'PLACE_NOT_FOUND', message: 'Saved place not found.' };
  }

  // Home with no coordinates: return a simple all-clear (no weather data)
  const hasCoords = place.latitude != null && place.longitude != null;
  if (!hasCoords) {
    const brief = {
      place: { label: place.label, city: place.city, state: place.state },
      summary: `No location coordinates for ${place.label}. Add address location to get weather alerts.`,
      headlines: [],
      overall_status: 'all_clear',
      sources: [],
    };
    await logRequest({
      userId, endpoint: 'place-brief', model: 'none',
      promptVersion: prompts.VERSIONS.placeBrief, status: 'ok',
      latencyMs: Date.now() - startTime,
    });
    return brief;
  }

  // Fetch external data
  const alertsResult = await noaa.fetchAlerts(place.latitude, place.longitude);
  const cacheHit = alertsResult.source === 'cache';

  // No alerts: a brief without calling the LLM that says only what was checked. A failed fetch also answers
  // no alerts, and that is not a quiet day.
  if (alertsResult.alerts.length === 0) {
    const brief = {
      place: { label: place.label, city: place.city, state: place.state },
      summary: alertsResult.source === 'error'
        ? `Weather alerts for ${place.label} couldn't be checked right now.`
        : `No active weather alerts near ${place.label}.`,
      headlines: [],
      overall_status: 'all_clear',
      sources: [{ provider: 'NOAA', updated_at: alertsResult.fetchedAt }],
    };

    await logRequest({
      userId, endpoint: 'place-brief', model: 'none',
      promptVersion: prompts.VERSIONS.placeBrief, status: 'ok',
      latencyMs: Date.now() - startTime, cacheHit,
    });

    return brief;
  }

  // Synthesize with LLM
  const externalDataPrompt = `Place: ${place.label} (${place.city}, ${place.state})

Weather Alerts (NOAA):
${alertsResult.alerts.map(a => `- ${a.event} (${a.severity}): ${a.headline}. ${a.instruction || ''}`).join('\n')}`;

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.PLACE_BRIEF_SYSTEM,
      messages: [{ role: 'user', content: externalDataPrompt }],
      schema: schemas.claudeSchemas.placeBrief,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const outputText = response.text;
    let briefData;
    try {
      briefData = JSON.parse(outputText);
    } catch {
      await logRequest({
        userId, endpoint: 'place-brief', model: DRAFT_MODEL,
        promptVersion: prompts.VERSIONS.placeBrief, status: 'schema_error',
        latencyMs: Date.now() - startTime, schemaValid: false, cacheHit,
      });
      return { error: 'BRIEF_INVALID' };
    }

    const brief = {
      place: { label: place.label, city: place.city, state: place.state },
      ...briefData,
      sources: [
        { provider: 'NOAA', updated_at: alertsResult.fetchedAt },
      ],
    };

    await logRequest({
      userId, endpoint: 'place-brief', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.placeBrief, status: 'ok',
      latencyMs: Date.now() - startTime, cacheHit,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    return brief;
  } catch (err) {
    logger.error('generatePlaceBrief error', { userId, placeId, error: err.message });
    await logRequest({
      userId, endpoint: 'place-brief', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.placeBrief, status: 'error',
      latencyMs: Date.now() - startTime, cacheHit, errorMessage: err.message,
    });
    return { error: 'AI_UNAVAILABLE' };
  }
}

// ─── Conversation Management ────────────────────────────────────────────────

async function listConversations(userId, { oldestFirst = false } = {}) {
  const { data, error } = await supabaseAdmin
    .from('AIConversation')
    .select('id, title, message_count, last_message_at, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: oldestFirst })
    .order('id', { ascending: oldestFirst })
    .limit(50);

  if (error) {
    logger.error('listConversations error', { userId, error: error.message });
    throw error;
  }
  return data || [];
}

/**
 * The person's conversations inside one business, newest first, and the business as the app names it. Only theirs: the
 * rest of the team never sees them. One from before they lost a right there isn't listed (businessAsk.js).
 */
async function listBusinessConversations(userId, businessId, { oldestFirst = false } = {}) {
  const seat = await businessAsk.seatIn(userId, businessId);
  const { data, error } = await supabaseAdmin.from('AIConversation')
    .select('id, title, message_count, last_message_at, created_at, updated_at')
    .eq('asked_by', userId).eq('business_user_id', seat.business.id)
    // businessAsk.stillHolds, in the query, so that closed ones take no place among the 50.
    .eq('business_seat->>seat_id', seat.seatId).filter('business_seat->permissions', 'cd', JSON.stringify(seat.permissions))
    .order('updated_at', { ascending: oldestFirst }).order('id', { ascending: oldestFirst }).limit(50);
  if (error) {
    logger.error('listBusinessConversations error', { userId, businessId, error: error.message });
    throw businessAsk.UNREAD();
  }
  return {
    conversations: data, business: businessAsk.shownBusiness(seat),
  };
}

// ─── Conversation History (what the apps show after a relaunch) ─────────────

const DRAFT_TYPES = {
  create_post_draft: 'post',
  create_gig_draft: 'gig',
  create_listing_draft: 'listing',
  draft_support_train_from_story: 'support_train',
  draft_pickup_schedule: 'pickup_schedule',
  // What the app's composer opens with: the draft the tool returned, checked (composeDrafts.js).
  ...COMPOSE_DRAFT_TYPES,
};
// Lines the app adds to a person's message, which aren't theirs to see again.
const APP_LINES = [
  /\n*\[(?:Sent|Asked from|User location context): [^\]\n]*\]/g,
  /\n*\[\d+ of the \d+ (?:photos|files) couldn't be opened[^\]\n]*\]/g,
  // The line before a nudge Pantopus sent (nudges/engine.js); it is nobody's message.
  /\n*\[Suggestion from Pantopus, sent as a notification: [^\]\n]*\]/g,
];
// The notes that stand in for a stored photo or document (agentLoop.compactForStorage).
const PHOTO_NOTE = /^\[(?:Photo attached|(\d+) photos attached)\./;
const DOCUMENT_NOTE = /^\[(?:Document attached|(\d+) documents attached)\./;
// What the apps send for photos or documents sent without words: not the person's, so the apps
// show "Sent a photo" instead.
const ONLY_ATTACHED_QUESTIONS = new Set(['What can you tell me about this image?', 'What can you tell me about this document?']);

function personText(text) {
  // A model without system messages got Pantopus's context at the top of the message.
  let shown = text.startsWith(CONTEXT_HEADER) && text.includes('\n\n') ? text.slice(text.indexOf('\n\n') + 2) : text;
  for (const line of APP_LINES) shown = shown.replace(line, '');
  return shown.trim();
}

/** What a stored tool call returned (its tool_result), parsed; null when it can't be read. */
function storedResults(messages) {
  const results = new Map();
  for (const message of messages) {
    if (message.role !== 'user' || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type !== 'tool_result') continue;
      const text = typeof block.content === 'string' ? block.content : block.content?.find?.((part) => part.type === 'text')?.text;
      try {
        results.set(block.tool_use_id, JSON.parse(text));
      } catch {
        // Not a draft's result; nothing to show from it.
      }
    }
  }
  return results;
}

/**
 * The stored transcript as the apps show it: the person's messages, the replies, and the drafts as cards.
 * Action cards and link buttons go only to apps that list them in `cards` ("action", "link"), as in the
 * chat stream; an app without them sees those turns' words only, as it did before they existed.
 * Each item says when it was said (`at`): its message's time, or for a turn saved before times were
 * kept, the time of the item before it or else `startedAt`, the conversation's start.
 */
async function displayMessages(stored, { cards = [], startedAt, userId, businessId = null } = {}) {
  const shown = new Set(cards);
  const items = [];
  const history = sanitizeHistory(stored);
  const results = storedResults(history);
  // Bound the read to one suggestion regardless of transcript length. A
  // missing or unavailable shop must not prevent opening the conversation.
  const latestOrder = shown.has('order') && history.flatMap(message =>
    message.role === 'assistant' && Array.isArray(message.content) ? message.content : []
  ).findLast(block => block.type === 'tool_use' && block.name === ORDER_TOOL_NAME);
  const order = latestOrder
    ? await currentOrderCard(userId, latestOrder, results.get(latestOrder.id)).catch(() => null)
    : null;
  let at = startedAt;
  // Link buttons (a reply's button lines; show_link calls in older turns) go on the last reply text of their turn.
  // What a button line may open is checked as when it was made, but for the person's own features (Plans,
  // Moments), which a history read doesn't know: a line the chat dropped then was taken out of the stored reply.
  const buttonContext = { pickupSearch: shown.has('pickup_search'), plansEnabled: true, momentsEnabled: true, memory: shown.has('memory'), rules: shown.has('rules'), dispatchEnabled: shown.has('dispatch'), dealsEnabled: shown.has('deals'), itemDealsEnabled: shown.has('item_deals'), cardSheet: shown.has('card_sheet') };
  let turnStart = 0;
  let turnLinks = [];
  // "Verify it's me" (a turn whose Mail or Wallet lookup was refused before the phone's identity check): the button
  // goes to apps that ask in the thread, and the question the app sent again after the check isn't shown twice.
  const asksIdentity = shown.has('identity_ask') && shown.has('link');
  let turnAsked = false;
  let lastSaid = null;
  // The person's messages whose own turn was refused for the identity check: one of those is a question they
  // asked again themselves before the check, so it shows.
  const refused = new Set();
  let asked = null;
  for (const message of history) {
    if (message.role === 'user' && Array.isArray(message.content) ? message.content.some((block) => block.type !== 'tool_result') : message.role === 'user') asked = message;
    if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
    if (message.content.some((block) => block.type === 'tool_use' && results.get(block.id)?.identity_needed)) refused.add(asked);
  }
  const flushLinks = () => {
    if (turnAsked && asksIdentity) turnLinks.push({ ...VERIFY_LINK });
    // Stored show_link replies may have been written by a newer client.
    if (!buttonContext.pickupSearch) turnLinks = turnLinks.filter((link) => link.url !== 'pantopus://pickup');
    if (!turnLinks.length) return;
    const own = items.slice(turnStart).reverse().find((item) => item.role === 'assistant' && typeof item.text === 'string');
    if (own) own.links = [...(own.links || []), ...turnLinks];
    else items.push({ role: 'assistant', text: '', links: turnLinks, at });
    turnLinks = [];
  };
  for (const message of history) {
    if (message.role === 'system') continue;
    const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
    if (message.role === 'user') {
      if (!blocks.some((block) => block.type !== 'tool_result')) continue;
      flushLinks();
      at = message.at || at;
      turnStart = items.length;
      let photos = 0;
      let documents = 0;
      const texts = [];
      for (const block of blocks) {
        if (block.type !== 'text') continue;
        const photo = PHOTO_NOTE.exec(block.text);
        const document = DOCUMENT_NOTE.exec(block.text);
        if (photo) photos += photo[1] ? Number(photo[1]) : 1;
        else if (document) documents += document[1] ? Number(document[1]) : 1;
        else texts.push(block.text);
      }
      const said = personText(texts.join('\n'));
      // Only app lines (a nudge's): nothing the person said.
      if (!said && !photos && !documents) continue;
      // The same question again, right after a reply that asked for the identity check: the app sent it once the
      // check passed. The answer follows the reply that asked, as it did on the phone.
      const sentAgain = turnAsked && said && said === lastSaid && !photos && !documents && !refused.has(message);
      turnAsked = false;
      lastSaid = said;
      if (sentAgain) continue;
      const onlyAttached = (photos || documents) && ONLY_ATTACHED_QUESTIONS.has(said);
      items.push({ role: 'user', text: onlyAttached ? '' : said, photos, ...(documents ? { documents } : {}), at });
      continue;
    }
    at = message.at || at;
    // A nudge or brief Pantopus sent: its first item carries the notification id, which the
    // notification's link (pantopus://assistant?nudge=<id>) scrolls to.
    const nudge = blocks.map((block) => block.type === 'tool_use' && results.get(block.id)?.nudge).find((value) => value?.id);
    const firstItem = items.length;
    let text = '';
    for (const block of blocks) {
      if (block.type === 'text') {
        const reply = splitButtonLines(block.text.replace(/\*\*/g, ''));
        if (reply.text) text += (text ? '\n\n' : '') + reply.text;
        if (shown.has('link')) {
          for (const line of reply.lines) {
            const made = buttonLink(line, buttonContext);
            if (made.link) turnLinks.push(made.link);
          }
        }
      }
      if (block.type !== 'tool_use') continue;
      const result = results.get(block.id);
      if (result?.identity_needed) turnAsked = true;
      // Restore only the order page. It checks the current viewer on open.
      if (block.name === 'my_shop_orders' && shown.has('identity') && shown.has('link')
        && typeof result?.link?.url === 'string' && result.link.url.startsWith('pantopus://order/')
        && isUuid(result.link.url.slice('pantopus://order/'.length))) {
        turnLinks.push({ label: 'View order', url: result.link.url });
      }
      // The Crew Day a rebook was compared with: its public page.
      if (block.name === 'rebook_dispatch' && shown.has('link') && /^pantopus:\/\/crew-day\/[a-hjkmnp-z2-9]{8}$/.test(result?.link?.url || '')) turnLinks.push(result.link);
      // Inside a business: the page each lookup stands for, once a turn, as the chat showed it.
      if (businessId && shown.has('link') && shown.has('business_page')) {
        for (const page of businessAsk.linksOf(block.name, result, businessId)) {
          if (!turnLinks.some((link) => link.url === page.url)) turnLinks.push(page);
        }
      }
      // A link button (show_link) goes with this reply's text.
      if (block.name === 'show_link' && result?.link?.url && shown.has('link')) turnLinks.push(result.link);
      if (order && block === latestOrder) {
        if (text.trim()) items.push({ role: 'assistant', text: text.trim(), at });
        text = '';
        items.push({ role: 'assistant', draft: { type: 'order', draft: order }, at });
        continue;
      }
      // An action card is what its tool returned: the exact request the app sends.
      if (result?.draftType === 'action' && result.draft?.card) {
        if (!shown.has('action')) continue;
        // The deal agent's card has a whole permission on it: an app that can't draw it gets the words alone, never a bare button.
        if (result.draft.card === 'deal_start' && !shown.has('deal_card')) continue;
        // An app that doesn't know this card wouldn't send its buttons either.
        if (result.draft.card === visitMoves.CARD && !shown.has(visitMoves.CARD)) continue;
        if (text.trim()) items.push({ role: 'assistant', text: text.trim(), at });
        text = '';
        items.push({ role: 'assistant', draft: { type: 'action', draft: result.draft }, at });
        continue;
      }
      if (!DRAFT_TYPES[block.name]) continue;
      if (text.trim()) items.push({ role: 'assistant', text: text.trim(), at });
      text = '';
      const { note: _note, ...fields } = block.input || {};
      let draft = fields;
      if (block.name === 'draft_support_train_from_story') {
        draft = { story: fields.story, support_modes_requested: fields.support_modes_requested || ['meal'] };
      } else if (block.name === 'draft_pickup_schedule') {
        // The card is what the tool returned (it knows the home), with the next pickup brought up to date.
        draft = refreshPickupDraft(results.get(block.id)?.draft);
        if (!draft) continue;
      } else if (COMPOSE_DRAFT_TYPES[block.name]) {
        // Only to an app that opens it, and only a draft that came out whole.
        const made = results.get(block.id);
        if (!shown.has(COMPOSE_DRAFT_TYPES[block.name]) || !made?.valid || !made.draft) continue;
        draft = made.draft;
      }
      items.push({ role: 'assistant', draft: { type: DRAFT_TYPES[block.name], draft }, at });
    }
    if (text.trim()) items.push({ role: 'assistant', text: text.trim(), at });
    if (nudge && items[firstItem]) items[firstItem].nudge = { id: nudge.id, kind: nudge.kind };
  }
  flushLinks();
  return items;
}

/**
 * One of the person's conversations, for display. null when it isn't theirs or
 * doesn't exist; an empty list when the database has no transcripts yet.
 * @param {object} [options]
 * @param {string[]} [options.cards] — The cards the app can show, as the chat request lists them
 * @param {string|null} [options.businessId] — The business it was begun in. Without it, or with another, it isn't
 *   shown, and neither is one whose person lost their place or a right there: both throw (businessAsk.js).
 */
async function getConversationMessages(userId, conversationId, { cards = [], businessId = null, user = null } = {}) {
  const seat = businessId ? await businessAsk.seatIn(userId, businessId, { begun: true }) : null;
  const one = (fields) => supabaseAdmin.from('AIConversation').select(fields).eq('id', conversationId);
  const { data, error } = seat
    ? await one('id, title, messages, created_at, business_user_id, business_seat').or(`asked_by.eq.${userId},user_id.eq.${userId}`).maybeSingle()
    : await one('id, title, messages, created_at').eq('user_id', userId).maybeSingle();
  if (seat && error) throw businessAsk.UNREAD();
  if (seat) businessAsk.assertGoesOn(data, seat);
  else if (!error && !data && await wasInBusiness(userId, conversationId)) throw businessAsk.ELSEWHERE();
  if (error) {
    // Most likely the messages column (migration ai_conversation_messages) isn't applied yet.
    logger.warn('getConversationMessages error', { userId, conversationId, errorCode: error.code, error: error.message });
    const { data: row } = await supabaseAdmin.from('AIConversation').select('id, title')
      .eq('id', conversationId).eq('user_id', userId).maybeSingle();
    return row ? { conversationId: row.id, title: row.title, messages: [] } : null;
  }
  if (!data) return null;
  const startedAt = new Date(data.created_at).toISOString();
  const messages = await displayMessages(data.messages, { cards, startedAt, userId, businessId: seat?.business.id || null });
  // Each action card's done state, for apps that list "state" (phase 3 contract §4.3).
  if (cards.includes('state')) await cardState.attachStates(userId, messages);
  if (seat) {
    await reviewReply.closeWhileOff(user || { id: userId }, messages);
    await visitMoves.bringUpToDate(user || { id: userId }, seat, messages, { pages: cards.includes('business_page') });
  }
  return { conversationId: data.id, title: data.title, messages, ...(seat ? { business: businessAsk.shownBusiness(seat) } : {}) };
}

/**
 * "Delete conversation" inside a business: all this person had there, however many, closed ones too; they needn't be on its
 * team any more. Their own conversations and other people's stay. False when nothing was deleted because it failed.
 */
async function deleteBusinessConversations(userId, businessId) {
  const { error } = await supabaseAdmin.from('AIConversation').delete().eq('asked_by', userId).eq('business_user_id', businessId);
  if (error) logger.error('deleteBusinessConversations error', { userId, businessId, error: error.message });
  return !error;
}

/** One conversation of this person. False when it couldn't be deleted; true also when there is none of theirs (any more). */
async function deleteConversation(userId, conversationId) {
  const remove = (whose) => supabaseAdmin.from('AIConversation').delete().eq('id', conversationId).eq(whose, userId).select('id');
  const own = await remove('user_id');
  let { error } = own;
  // Not their own: one they had inside a business, if it is theirs at all.
  if (!error && !own.data?.length) ({ error } = await remove('asked_by'));

  if (error) {
    logger.error('deleteConversation error', { userId, conversationId, error: error.message });
    return false;
  }
  return true;
}

// ─── Mail Opening Suggestion ─────────────────────────────────────────────────

async function draftMailOpening({ intent, ink, recipientName, body, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) {
    return { suggestion: null, error: 'AI_UNAVAILABLE' };
  }

  let userContent = `Intent: ${intent}\nInk: ${ink}\nRecipient: ${recipientName}`;
  if (body) {
    userContent += `\n\nLetter body preview:\n${body.slice(0, 2000)}`;
  }

  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.MAIL_OPENING_SYSTEM,
      messages: [{ role: 'user', content: userContent }],
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });

    const suggestion = response.text.trim();

    await logRequest({
      userId, endpoint: 'draft/mail-opening', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.mailOpening, status: suggestion ? 'ok' : 'empty',
      latencyMs: Date.now() - startTime,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });

    if (!suggestion) {
      return { suggestion: null, error: 'AI_UNAVAILABLE' };
    }

    return { suggestion };
  } catch (err) {
    logger.error('draftMailOpening error', { userId, error: err.message });
    await logRequest({
      userId, endpoint: 'draft/mail-opening', model: DRAFT_MODEL,
      promptVersion: prompts.VERSIONS.mailOpening, status: 'error',
      latencyMs: Date.now() - startTime, errorMessage: err.message,
    });
    return { suggestion: null, error: 'AI_UNAVAILABLE' };
  }
}

// ─── Christmas card note ("Help me write it") ───────────────────────────────

const CARD_NOTE_FAILED = {
  error: 'DRAFT_INVALID',
  message: "Couldn't write a note that fits the card. Try again, or write it yourself.",
  fallback: true,
};

/**
 * Three notes for the back of a Christmas card (services/ai/cardNote.js): heartfelt, light and brief, each within
 * the card's letter limit. `design` is the picture (holidayCards.designById); `to` the first names the app shows,
 * `count` how many people the card goes to; `hint`, `note` and `passedOver` are the sender's own words and the notes
 * they've already seen. Answers `{ notes: [{ tone, text }] }` with at least one note, or an error.
 */
async function suggestCardNote({ design, to, count, hint, note, passedOver, userId }) {
  const startTime = Date.now();
  const client = getAnthropicClient();
  if (!client) return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. You can still write it yourself.', fallback: true };

  const log = (fields) => logRequest({
    userId, endpoint: 'draft/card-note', model: DRAFT_MODEL, promptVersion: prompts.VERSIONS.cardNote,
    latencyMs: Date.now() - startTime, ...fields,
  });
  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.cardNoteSystem({ limit: holidayCards.MESSAGE_LIMIT, target: cardNote.TARGET_LETTERS,
        thankYou: holidayCards.isThankYouDesign(design?.id), photo: holidayCards.isEverydayPhotoDesign(design?.id) }),
      messages: [{ role: 'user', content: cardNote.userContent({ design, to, count, hint, note, passedOver }) }],
      schema: cardNote.cardNoteClaudeSchema,
      effort: DRAFT_EFFORT,
      maxTokens: DRAFT_MAX_TOKENS,
      timeoutMs: SUGGESTION_TIMEOUT_MS,
    });

    let answer;
    try {
      answer = JSON.parse(response.text);
    } catch {
      await log({ status: 'schema_error', schemaValid: false, errorMessage: 'JSON parse failed' });
      return { ...CARD_NOTE_FAILED };
    }
    // An empty list is the model declining (the prompt's last rule), not a failure to fit the card.
    const declined = Array.isArray(answer?.notes) && answer.notes.length === 0;
    const notes = cardNote.usableNotes(answer);
    await log({
      status: declined ? 'refusal' : notes.length ? 'ok' : 'schema_error', schemaValid: declined || notes.length > 0,
      inputTokens: response.inputTokens, outputTokens: response.outputTokens,
    });
    if (declined) return { ...DECLINED };
    if (!notes.length) return { ...CARD_NOTE_FAILED };
    return { notes };
  } catch (err) {
    logger.error('suggestCardNote error', { userId, error: err.message });
    await log({ status: err instanceof AIRefusalError ? 'refusal' : 'error', errorMessage: err.message });
    if (err instanceof AIRefusalError) return { ...DECLINED };
    if (isTimeoutError(err)) {
      return { error: 'AI_TIMEOUT', message: 'That took too long. Try again, or write it yourself.', fallback: true };
    }
    return { error: 'AI_UNAVAILABLE', message: 'AI is temporarily unavailable. You can still write it yourself.', fallback: true };
  }
}

module.exports = {
  streamChat,
  readChatContextAhead,
  draftGig,
  draftListing,
  draftListingFromImages,
  draftPost,
  suggestPost,
  readPickupSchedule,
  readRadonReport,
  summarizeMail,
  generatePlaceBrief,
  draftMailOpening,
  suggestCardNote,
  listConversations,
  listBusinessConversations,
  getConversationMessages,
  deleteConversation,
  deleteBusinessConversations,
  // For background model calls (background.js), which log to the same table.
  logRequest,
};
