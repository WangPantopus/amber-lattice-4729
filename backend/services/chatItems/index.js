'use strict';

/**
 * Anything in Pantopus, in a chat. A message stores what it points to and nothing about it:
 *  - `metadata.item = { kind, id }`: a thing someone sent (kinds.js), a business or person also with why (recommend.js);
 *  - `metadata.ask = { type, asked, …fields, state }`: something one person asked another for (asks.js);
 *  - or a Pantopus link in its words (links.js).
 * Each viewer's card is worked out when they read it, from what they may see, and sits on the message as `item`:
 *
 *   { kind, id, available, label, icon, title, detail, note, tone, image_url, starts_at, href, action_label, actions, words?, job_line? }
 *
 * `available: false` is a thing that is gone or that this viewer may not open; it says nothing more about it. `actions`
 * are the buttons this viewer has on the card itself; pressing one is `act`. An app that doesn't know the card shows
 * the message's words, which name the kind and carry the link, never the title.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { loadChatPeople } = require('../chatPeople');
const { blockedUserIds } = require('../blockService');
const { readByIds } = require('../businessMoney/shared');
const { UUID } = require('./shape');
const { viewerFor, areConnected } = require('./viewer');
const { kindOf, allKinds } = require('./kinds');
const { firstLink, refFromLink, withIds, isRef } = require('./links');
const { askOf, checkedFields, menuFor, homesOf, refuse } = require('./asks');
const { directRoom, say } = require('./send');
const recommend = require('./recommend');
const { isFeatureEnabled } = require('../featureFlagService');

const siteUrl = () => (process.env.APP_URL || 'https://www.pantopus.com').replace(/\/$/, '');
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
const keyOf = ({ kind, id }) => `${kind}:${String(id).toLowerCase()}`;

// ─── What a message points to ───────────────────────────────────────────────

/** { kind, id } or { kind, name } for the thing a message is about; null for a message about nothing in Pantopus. */
function refOf(message) {
  if (!message || message.deleted || (message.type ?? message.message_type) === 'system') return null;
  const stored = message.metadata?.item;
  if (stored) return isRef(stored) && kindOf(stored.kind) ? { kind: stored.kind, id: String(stored.id).toLowerCase() } : null;
  if (message.metadata?.ask) return null;
  return refFromLink(firstLink(message.message ?? message.message_text));
}

const askIn = (message) => (message?.metadata?.ask && askOf(message.metadata.ask.type) ? message.metadata.ask : null);

/** Whether a message has a card, for a copy sent to a whole room at once: the app then asks for its own (`cardsFor`). */
const hasCard = (message) => Boolean(askIn(message) || refOf(message));

// ─── Cards ──────────────────────────────────────────────────────────────────

/** What this card's thing is called: as its kind, or by the other name it goes by. */
const namesOf = ({ kind, label }) => { const found = kindOf(kind); return found.also?.find((one) => one.label === label) || found; };

/** The part of a card its kind gives; `fields` null when this viewer can't open the thing. */
function cardOf(ref, fields) {
  const kind = kindOf(ref.kind);
  const named = { kind: ref.kind, id: ref.id, label: kind.label, icon: kind.icon };
  if (!fields) {
    return { ...named, available: false, title: `This ${kind.noun.replace(/^(an?|someone's) /, '')} isn't available`, detail: null, note: null,
      tone: 'neutral', image_url: null, starts_at: null, href: null, action_label: null, actions: [] };
  }
  return { ...named, available: true, action_label: kind.action, actions: [], ...fields };
}

/** Cards by `kind:id` for one viewer. A kind that can't be read now is left out, so its message shows its words. */
async function cardsForRefs(refs, viewer) {
  const byKind = new Map();
  for (const ref of refs) if (kindOf(ref.kind)) byKind.set(ref.kind, new Set([...(byKind.get(ref.kind) || []), ref.id]));
  const cards = new Map();
  await Promise.all([...byKind].map(async ([name, ids]) => {
    try {
      const open = await kindOf(name).read([...ids], viewer);
      for (const id of ids) cards.set(keyOf({ kind: name, id }), cardOf({ kind: name, id }, open.get(id) || null));
    } catch (error) {
      logger.warn('chat_items.kind_unread', { kind: name, error: error.message });
    }
  }));
  return cards;
}

/** How a request stands: one that had a time to be answered by is closed from that moment, also before the job writes it. */
const stateOf = (ask) => (ask.state === 'open' && ask.answer_by && !(Date.parse(ask.answer_by) > Date.now()) ? 'closed' : ask.state);

/** Whether this person can open the plan made of a time: whoever made it, and the other once they are invited. */
async function opensPlan(planId, userId) {
  const plan = { kind: 'plan', id: String(planId) };
  return Boolean((await cardsForRefs([plan], viewerFor(userId))).get(keyOf(plan))?.available);
}

/** Whether a plan made of a time still exists: it goes with its host's account. */
async function planStands(planId) {
  const { data, error } = await supabaseAdmin.from('Plan').select('post_id').eq('post_id', String(planId)).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/**
 * What a time two people agreed on leads to (founder 2026-12-26): "Make it a plan" while it is still ahead and nobody made
 * one, and the plan itself once one of them did. For whoever has Plans.
 */
async function onwards(message, ask, identityUserId) {
  if (ask.type !== 'time') return null;
  if (!await isFeatureEnabled('plans', { id: identityUserId }).catch(() => false)) return null;
  if (ask.plan_id) {
    if (await opensPlan(ask.plan_id, identityUserId)) return { href: `/app/plans/${ask.plan_id}`, action_label: 'Open the plan' };
    // Not known: as one that stands.
    if (await planStands(ask.plan_id).catch(() => true)) return null;
  }
  return Date.parse(ask.starts_at) > Date.now() ? { href: `/app/plans/new?agreed=${message.id}`, action_label: 'Make it a plan' } : null;
}

/** A request's card: the question, how it stands for this reader, and the answers they may give. */
async function askCard(message, ask, identityUserId, people) {
  const kind = askOf(ask.type);
  const mine = same(message.user_id, identityUserId);
  const asked = same(ask.asked, identityUserId);
  if (!mine && !asked) return null;
  const settled = ask.state === 'open' && kind.settled ? await kind.settled({ message }).catch(() => false) : false;
  const state = settled ? 'accepted' : stateOf(ask);
  // A person goes by their first name, a business by all of its own.
  const named = people.get(String(mine ? ask.asked : message.user_id))?.displayName;
  const other = (mine && kind.with === 'business' ? named : named?.split(/\s+/)[0]) || 'They';
  // A changed time goes back to the one who asked: whoever didn't write it last answers it.
  const turn = same(ask.turn || ask.asked, identityUserId);
  const open = state === 'open';
  const byThem = !settled && same(ask.answered_by, identityUserId);
  const ended = () => kind.outcome(byThem ? 'You' : other, state, { mine, other });
  const note = state === 'cancelled' ? 'Taken back' : !open ? ended()
    : !turn ? `Waiting for ${other}` : ask.turn && !kind.changed ? `${other} suggested this time` : 'Needs your answer';
  const label = state === 'accepted' && kind.agreed ? kind.agreed
    : ask.turn && kind.changed ? kind.changed(turn ? other : 'You') : mine ? kind.mine : kind.heading(other);
  return {
    kind: 'ask', id: message.id, available: true, label, icon: kind.icon,
    title: kind.title(ask).replace(/^./, (first) => first.toUpperCase()), detail: (open && kind.detail?.(ask)) || null, note, tone: state === 'accepted' ? 'good' : open && turn ? 'warn' : 'neutral',
    image_url: null, starts_at: ask.starts_at || null, href: null, action_label: null,
    ...(state === 'accepted' ? await onwards(message, ask, identityUserId) : null),
    actions: open && turn ? kind.actions(ask) : open && mine ? [{ id: 'cancel', label: 'Take it back', style: 'plain' }]
      : state === 'accepted' && byThem && kind.later ? await kind.later({ ask, messageId: String(message.id), other }) : [],
  };
}

/** `chatCards.js` entry: message id → card for this viewer. Never throws. */
async function cardsForMessages(messages, { identityUserId, actorUserId }) {
  const out = new Map();
  if (!identityUserId) return out;
  const found = (messages || []).map((message) => ({ message, ref: refOf(message), ask: askIn(message) })).filter(({ ref, ask }) => ref || ask);
  if (!found.length) return out;
  try {
    const refs = await withIds(found.filter(({ ref }) => ref).map(({ ref }) => ref));
    let next = 0;
    for (const one of found) if (one.ref) { one.ref = refs[next]; next += 1; }
    const asks = found.filter(({ ask }) => ask);
    const recommended = found.map(({ message }) => message).filter(recommend.isRecommendable);
    const viewer = viewerFor(actorUserId || identityUserId);
    const viewers = same(viewer.id, identityUserId) ? [viewer] : [viewer, viewerFor(identityUserId)];
    const [cards, people, asRead] = await Promise.all([
      cardsForRefs(refs.filter(Boolean), viewer),
      asks.length ? loadChatPeople(asks.flatMap(({ message, ask }) => [message.user_id, ask.asked])) : new Map(),
      // Not known who blocked whom: these messages show their own text, as for a card that can't be read.
      recommended.length ? recommend.asRead({ messages: recommended, readerId: identityUserId, viewers }).catch((error) => {
        logger.warn('chat_items.recommend_unread', { error: error.message });
        return () => undefined;
      }) : null,
    ]);
    await Promise.all(found.map(async ({ message, ref, ask }) => {
      let card = ask ? await askCard(message, ask, identityUserId, people) : ref && cards.get(keyOf(ref));
      if (card && !ask && recommend.isRecommendable(message)) {
        card = asRead(message, card);
        if (card === null) card = cardOf(ref, null);
      }
      // A link to something that isn't there stays a link; only a thing that was sent says it isn't available.
      if (card && (card.available || message.metadata?.item)) out.set(message.id, card);
    }));
  } catch (error) {
    logger.warn('chat_items.read_failed', { error: error.message });
  }
  return out;
}

// ─── Sending ────────────────────────────────────────────────────────────────

/** The others in a room, as people or as the business they are here as. */
async function membersOf(roomId) {
  const { data, error } = await supabaseAdmin.from('ChatParticipant').select('user_id, user:user_id(account_type)')
    .eq('room_id', roomId).eq('is_active', true).limit(200);
  if (error) throw error;
  return (data || []).map((row) => ({ id: String(row.user_id), isBusiness: row.user?.account_type === 'business' }));
}

/**
 * Whether these two may send each other things and ask for them: two people who are connected, or a person and a
 * business in the conversation they already have. A group or a task's chat takes things from anyone in it.
 */
async function mayShare({ roomType, senderUserId, members }) {
  if (roomType !== 'direct') return true;
  const other = members.find((member) => !same(member.id, senderUserId));
  if (!other) return false;
  const sender = members.find((member) => same(member.id, senderUserId));
  if (other.isBusiness || sender?.isBusiness) return true;
  return areConnected(senderUserId, other.id);
}

const NOT_CONNECTED = "Connect with them first. Then you can send each other things from Pantopus.";

/** The people here who can't open `ref`: { id, name }, by first name. */
async function whoCantSee(ref, memberIds) {
  const people = await loadChatPeople(memberIds);
  const shut = await Promise.all(memberIds.map(async (id) => {
    const card = (await cardsForRefs([ref], viewerFor(id))).get(keyOf(ref));
    return card?.available ? null : { id: String(id), name: people.get(String(id))?.displayName?.split(/\s+/)[0] || 'Someone' };
  }));
  return shut.filter(Boolean);
}

/** What stands in the message for apps without the card, and in the chat list: the kind and a link, never the title. */
function wordsFor(ref, card) {
  const { noun } = namesOf(card);
  return card.href && !kindOf(ref.kind).ownLink ? `Shared ${noun}: ${siteUrl()}${card.href}` : `Shared ${noun}`;
}

/** Those words for the chat list and a notification, where the link can't be pressed: "Shared a plan". */
const withoutLink = (text) => String(text || '').replace(/^(Shared [^:]{2,60}): https?:\/\/\S+$/, '$1');

/**
 * The send route's one step for these messages: null for any other. Checks who may send and see the thing, runs what a
 * request needs, and answers the words and metadata to store. Nothing else the client sent about the thing is kept.
 * Throws { status, code, message } with the sentence to show.
 */
async function admit({ metadata, room, senderUserId, actorUserId }) {
  const sent = metadata?.item;
  const asking = metadata?.ask;
  if (!sent && !asking) return null;
  const members = await membersOf(room.id);
  if (!kindOf(sent?.kind)?.anyChat && !await mayShare({ roomType: room.type, senderUserId, members })) throw refuse(403, 'NOT_CONNECTED', NOT_CONNECTED);
  const others = members.filter((member) => !same(member.id, senderUserId));

  let ref = sent;
  if (asking) {
    const kind = askOf(asking.type);
    const [other] = others;
    if (!kind || kind.with === 'server' || room.type !== 'direct' || others.length !== 1 || (kind.with === 'business') !== other.isBusiness || members.some((member) => same(member.id, senderUserId) && member.isBusiness)) {
      throw refuse(400, 'CANT_ASK', "You can't ask for that in this chat.");
    }
    const fields = checkedFields(kind, asking);
    if (!kind.start) {
      return { text: kind.question(fields), metadata: { ask: { type: kind.type, ...fields, asked: other.id, state: 'open' } } };
    }
    ({ item: ref } = await kind.start({ fields, asker: actorUserId, asked: other.id }));
  }
  if (!isRef(ref) || !kindOf(ref.kind)) throw refuse(400, 'UNKNOWN_THING', "This can't be sent in a chat.");
  ref = { kind: ref.kind, id: String(ref.id).toLowerCase() };
  const card = (await cardsForRefs([ref], viewerFor(actorUserId))).get(keyOf(ref));
  if (!card?.available) throw refuse(404, 'NOT_AVAILABLE', "This isn't available any more.");
  if (room.type === 'direct') {
    const shut = await whoCantSee(ref, others.map((member) => member.id));
    if (shut.length) throw refuse(403, 'THEY_CANT_SEE', `${shut[0].name} can't open this, so it wasn't sent.`);
  }
  return { text: wordsFor(ref, card), metadata: { item: { ...ref, ...(asking ? {} : await recommend.toKeep({ sent, ref, senderUserId, actorUserId })) } } };
}

/**
 * A request Pantopus sends for someone after their tap elsewhere (`with: 'server'` in asks.js), in the chat of the two. The same
 * rule as for the ones an app sends: only between people who are connected. `clientMessageId` keeps a second tap from asking
 * twice. Throws { status, code, message } with the sentence to show.
 * @returns {Promise<{ message: object, sent: boolean }>} the message as stored; `sent` false when it was already there
 */
async function ask({ type, asker, asked, text, fields, clientMessageId, io = null }) {
  if (askOf(type)?.with !== 'server') throw new TypeError(`chatItems.ask: ${type} is not a request the server sends`);
  if (!await areConnected(asker, asked)) throw refuse(403, 'NOT_CONNECTED', NOT_CONNECTED);
  const room = await directRoom(asker, asked);
  return say({ room, userId: asker, text, metadata: { ask: { ...fields, type, asked: String(asked), state: 'open' } }, clientMessageId, io });
}

// ─── Answering ──────────────────────────────────────────────────────────────

/**
 * One button on a card, pressed by `identityUserId` (the person, or the business they answer for). Answers
 * `{ reply }`, the message to send as them ({ text, type?, metadata? }) or null. Throws the sentence to show.
 */
async function act({ message, action, input = {}, identityUserId, actorUserId }) {
  const ask = askIn(message);
  if (!ask) {
    const ref = refOf(message);
    const kind = ref && kindOf(ref.kind);
    if (!kind?.act || !ref.id) throw refuse(404, 'NO_ACTION', "This can't be answered here.");
    const viewer = viewerFor(actorUserId);
    const card = (await cardsForRefs([ref], viewer)).get(keyOf(ref));
    if (!card?.actions.some((one) => one.id === action)) throw refuse(409, 'ALREADY_ANSWERED', 'This was already answered.');
    return { reply: await kind.act({ id: ref.id, action, input, viewer }) || null };
  }
  const people = await loadChatPeople([message.user_id, ask.asked]);
  const card = await askCard(message, ask, identityUserId, people);
  if (card && ask.state === 'open' && stateOf(ask) === 'closed') throw refuse(409, 'REQUEST_CLOSED', 'This request has closed.');
  if (!card?.actions.some((one) => one.id === action)) throw refuse(409, 'ALREADY_ANSWERED', 'This was already answered.');
  if (action === 'cancel') {
    await save(message, ask, { state: 'cancelled' });
    await afterEnd(message, ask, 'cancelled');
    return { reply: null };
  }
  const answer = askOf(ask.type).answers[action];
  if (!answer) throw refuse(400, 'NO_ACTION', "This can't be answered here.");
  const { state, reply = null, ask: changes = {}, undo } = await answer({
    ask, input, answerer: actorUserId, asker: message.user_id, messageId: String(message.id),
  });
  const answered = state === 'open'
    ? { turn: same(identityUserId, message.user_id) ? ask.asked : String(message.user_id) }
    : { answered_by: String(identityUserId), answered_at: new Date().toISOString() };
  let written = reply;
  if (reply?.item) {
    const thing = (await cardsForRefs([reply.item], viewerFor(actorUserId))).get(keyOf(reply.item));
    if (!thing?.available) throw refuse(404, 'NOT_AVAILABLE', "This isn't available any more.");
    written = { text: wordsFor(reply.item, thing), metadata: { item: reply.item } };
  }
  try {
    await save(message, ask, { ...changes, ...answered, state });
  } catch (error) {
    // What the answer did is taken back unless the request may still be answered, or was, at the same moment.
    if (undo) {
      await askNow(message.id).then((now) => (now && ['open', 'accepted'].includes(now.state) ? null : undo()))
        .catch((undoError) => logger.warn('chat_items.undo_failed', { messageId: message.id, error: undoError.message }));
    }
    throw error;
  }
  await afterEnd(message, ask, state);
  return { reply: written };
}

/** What a kind does once a request has ended in anything but a yes. The end is already recorded: a failure is only logged. */
async function afterEnd(message, ask, state) {
  const { ended } = askOf(ask.type);
  if (!ended || state === 'open' || state === 'accepted') return;
  await ended({ ask, messageId: String(message.id), state })
    .catch((error) => logger.warn('chat_items.end_failed', { messageId: message.id, error: error.message }));
}

// A question nobody answered in two weeks isn't waiting any more; where somebody is, after a day.
const DAY_MS = 24 * 60 * 60 * 1000;
const WAITS_DAYS = { location: 1 };
const WAITS_MOST_DAYS = 14;

/**
 * The requests in this person's own chats that wait for their answer, newest first: [{ id, room_id, type, name, card, ends_at }],
 * `card` as the chat shows it and `ends_at` the moment from which it can't be answered, or null. For Needs you: throws when any of it
 * can't be read. A request to a business isn't theirs, and one whose time has passed waits for nobody.
 */
async function waitingFor(userId, now = Date.now()) {
  const { data: seats, error } = await supabaseAdmin.from('ChatParticipant').select('room_id, room:room_id!inner(type)')
    .eq('user_id', userId).eq('is_active', true).eq('room.type', 'direct').limit(1000);
  if (error) throw new Error(`Chats read failed: ${error.message}`);
  if (!seats?.length) return [];
  const since = new Date(now - WAITS_MOST_DAYS * DAY_MS).toISOString();
  const [messages, blocked] = await Promise.all([
    readByIds(seats.map((seat) => seat.room_id), (ids) => supabaseAdmin.from('ChatMessage').select('id, room_id, user_id, metadata, created_at')
      .in('room_id', ids).eq('deleted', false).eq('metadata->ask->>state', 'open').gte('created_at', since).order('created_at', { ascending: false }).limit(50)),
    blockedUserIds(userId),
  ]);
  const endsAt = (message, ask) => Date.parse(ask.answer_by || ask.starts_at) || (WAITS_DAYS[ask.type] ? Date.parse(message.created_at) + WAITS_DAYS[ask.type] * DAY_MS : null);
  const waiting = messages.filter((message) => {
    const ask = askIn(message);
    if (!ask || stateOf(ask) !== 'open' || !same(ask.turn || ask.asked, userId)) return false;
    const other = same(message.user_id, userId) ? ask.asked : message.user_id;
    const ends = endsAt(message, ask);
    return !blocked.has(String(other)) && (!ends || ends > now);
  });
  if (!waiting.length) return [];
  const people = await loadChatPeople(waiting.flatMap((message) => [message.user_id, message.metadata.ask.asked]), { required: true });
  const found = await Promise.all(waiting.map(async (message) => {
    const { ask } = message.metadata;
    const mine = same(message.user_id, userId);
    const ends = endsAt(message, ask);
    return {
      id: String(message.id), room_id: message.room_id, type: ask.type, turned: mine, created_at: message.created_at, card: await askCard(message, ask, userId, people),
      name: people.get(String(mine ? ask.asked : message.user_id))?.displayName?.split(/\s+/)[0] || 'Someone', ends_at: ends ? new Date(ends).toISOString() : null,
    };
  }));
  return found.filter(({ card }) => card?.actions.length).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** A request as it stands in the database; null when its message was deleted. Throws on a failed read. */
async function askNow(messageId) {
  const { data, error } = await supabaseAdmin.from('ChatMessage').select('metadata').eq('id', messageId).eq('deleted', false).maybeSingle();
  if (error) throw error;
  return data?.metadata?.ask || null;
}

/**
 * Ends a request that nobody answered in time, or that no longer holds, without a message from anyone. Both people's open
 * chats read the card again. Answers whether this call did it: an answer given at the same moment wins or loses as a whole.
 */
async function settle(message, state, from = 'open') {
  if (message.metadata?.ask?.state !== from) return false;
  try {
    await save(message, message.metadata.ask, { state });
    await afterEnd(message, message.metadata.ask, state);
    return true;
  } catch (error) {
    if (error.code === 'ALREADY_ANSWERED') return false;
    throw error;
  }
}

/** Writes how a request stands, once: a second answer at the same moment finds it already changed. */
async function save(message, before, changes) {
  const { data, error } = await supabaseAdmin.from('ChatMessage')
    // sync_version 0 lets the database give it its next revision, so both people's apps read the card again.
    .update({ metadata: { ...message.metadata, ask: { ...before, ...changes } }, sync_version: 0 })
    .eq('id', message.id).eq('metadata->ask->>state', before.state)
    .filter('metadata->ask->>turn', before.turn ? 'eq' : 'is', before.turn || null)
    // A plan written in meanwhile stays: the first one is the one (madeIntoPlan).
    .filter('metadata->ask->>plan_id', before.plan_id ? 'eq' : 'is', before.plan_id || null).select('id');
  if (error) throw error;
  if (!data?.length) throw refuse(409, 'ALREADY_ANSWERED', 'This was already answered.');
}

// ─── A time they agreed on, made into a plan ─────────────────────────────────

/** The time two people agreed on, for the plan form: { id, title, starts_at, time_zone, with: { id, name }, plan_id, can_open }. */
async function agreedTime({ message, identityUserId }) {
  const ask = askIn(message);
  if (ask?.type !== 'time' || ask.state !== 'accepted' || ![message.user_id, ask.asked].some((id) => same(id, identityUserId))) {
    throw refuse(404, 'NOT_FOUND', "This time isn't agreed on any more.");
  }
  const otherId = String(same(message.user_id, identityUserId) ? ask.asked : message.user_id);
  const other = (await loadChatPeople([otherId])).get(otherId);
  const canOpen = ask.plan_id ? await opensPlan(ask.plan_id, identityUserId) : false;
  const stands = canOpen || (Boolean(ask.plan_id) && await planStands(ask.plan_id));
  // The title as the card in the chat says it. `can_open`: the plan one of them made, for this person.
  return { id: String(message.id), title: String(ask.what || '').replace(/^./, (first) => first.toUpperCase()), starts_at: ask.starts_at, time_zone: ask.time_zone || null,
    with: { id: otherId, name: other?.displayName || 'Someone' }, plan_id: stands ? ask.plan_id : null, can_open: canOpen };
}

/**
 * One of the two made the plan (`planId`, which they host): the card leads to it for both. The first one made stays, also when
 * both were sent at the same moment; the answer names the one that stays, and the app takes its own back.
 */
async function madeIntoPlan({ message, identityUserId, planId }) {
  const agreed = await agreedTime({ message, identityUserId });
  if (agreed.plan_id) return agreed;
  const { data: plan, error } = await supabaseAdmin.from('Plan').select('post_id').eq('post_id', planId).eq('host_user_id', identityUserId).maybeSingle();
  if (error) throw error;
  if (!plan) throw refuse(404, 'NOT_FOUND', "This plan isn't available.");
  try {
    await save(message, message.metadata.ask, { plan_id: String(plan.post_id) });
  } catch (error) {
    if (error.code !== 'ALREADY_ANSWERED') throw error;
    const ask = await askNow(message.id);
    return agreedTime({ message: { ...message, metadata: { ...message.metadata, ask } }, identityUserId });
  }
  return { ...agreed, plan_id: String(plan.post_id), can_open: true };
}

// ─── The + menu ─────────────────────────────────────────────────────────────

const firstName = async (id) => (await loadChatPeople([id])).get(String(id))?.displayName?.split(/\s+/)[0] || 'They';

/** What someone can send and ask for in a room: { can_share, reason, send: [{ kind, label, icon }], ask: [...] }. */
async function menu({ room, senderUserId }) {
  const members = await membersOf(room.id);
  const others = members.filter((member) => !same(member.id, senderUserId));
  const entries = (kinds) => kinds.filter((kind) => kind.mine).map(({ kind, label, icon }) => ({ kind, label, icon }));
  if (!await mayShare({ roomType: room.type, senderUserId, members })) {
    return { can_share: false, reason: NOT_CONNECTED, send: entries(allKinds().filter((kind) => kind.anyChat)), ask: [] };
  }
  const asBusiness = members.some((member) => same(member.id, senderUserId) && member.isBusiness);
  return {
    can_share: true,
    reason: null,
    send: entries(allKinds()),
    ask: room.type === 'direct' && others.length === 1 && !asBusiness ? menuFor(others[0].isBusiness ? 'business' : 'person', await firstName(others[0].id)) : [],
  };
}

/**
 * The words to look for in a kind's own things: "moment" finds every Moment, for the ones with no words to look through
 * too, and "yoga plan" the plan called Yoga. Null when none are left.
 */
const leftToFind = (kind, words) => {
  const name = `${kind.label} ${kind.plural}`.toLowerCase().split(' ');
  const left = words.filter((word) => word.length < 3 || !name.some((part) => part.startsWith(word)));
  return left.length ? left : null;
};

/**
 * The viewer's own things to pick from, each under its kind's name (`group`) and saying whether the others here could
 * open it. `toInvite`: the ones they can invite someone to, who can't open it yet.
 */
async function mine({ actorUserId, senderUserId = actorUserId, room, kinds, words = [], toInvite = false }) {
  const viewer = viewerFor(actorUserId);
  const members = room ? await membersOf(room.id) : [];
  const other = room?.type === 'direct' ? members.find((member) => !same(member.id, senderUserId)) : null;
  const limited = room && !await mayShare({ roomType: room.type, senderUserId, members });
  const chosen = allKinds().filter((kind) => kind.mine && (!limited || kind.anyChat) && (!kinds?.length || kinds.includes(kind.kind)));
  const lists = await Promise.all(chosen.map(async (kind) => {
    try {
      return (await kind.mine(viewer, leftToFind(kind, words), other?.id, toInvite)).map((id) => ({ kind: kind.kind, id: String(id).toLowerCase() }));
    } catch (error) {
      logger.warn('chat_items.mine_unread', { kind: kind.kind, error: error.message });
      return [];
    }
  }));
  // One kind: all of it. Everything: a few of each, so no kind pushes the others out.
  const refs = lists.flatMap((list) => (chosen.length === 1 ? list : list.slice(0, words.length ? 8 : 4)));
  const cards = await cardsForRefs(refs, viewer);
  const shown = refs.map((ref) => cards.get(keyOf(ref))).filter((card) => card?.available)
    .map((card) => ({ ...card, group: namesOf(card).plural }));
  // Each name once: the apps write a heading where the next one begins. The things of one kind stay newest first.
  if (chosen.length > 1) {
    const names = [...new Set(shown.map((card) => card.group))];
    shown.sort((a, b) => names.indexOf(a.group) - names.indexOf(b.group));
  }
  if (!other || toInvite) return shown;
  const theirs = await cardsForRefs(shown, viewerFor(other.id));
  return shown.map((card) => ({ ...card, they_can_see: theirs.get(keyOf(card))?.available === true }));
}

/**
 * One thing before it is sent from its own screen: its card, who among `memberIds` couldn't open it, and for a business or a
 * person what the sender may say with it (`recommend`, null where nothing). `job`: the finished job that screen is about.
 */
async function check({ ref, actorUserId, memberIds, job = null }) {
  if (!isRef(ref) || !kindOf(ref.kind)) throw refuse(400, 'UNKNOWN_THING', "This can't be sent in a chat.");
  const wanted = { kind: ref.kind, id: String(ref.id).toLowerCase() };
  const card = (await cardsForRefs([wanted], viewerFor(actorUserId))).get(keyOf(wanted));
  if (!card?.available) throw refuse(404, 'NOT_AVAILABLE', "This isn't available any more.");
  const [cannotSee, offered] = await Promise.all([
    whoCantSee(wanted, memberIds.filter((id) => !same(id, actorUserId))), recommend.offer({ ref: wanted, userId: actorUserId, job }),
  ]);
  return { card, cannot_see: cannotSee, recommend: offered };
}

module.exports = { withoutLink, withoutWords: recommend.withoutWords, hasCard, cardsForMessages, admit, ask, act, agreedTime, madeIntoPlan, askNow, waitingFor, settle, stateOf, menu, mine, check, homesOf, isUuid: (value) => UUID.test(String(value || '')) };
