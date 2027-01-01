'use strict';

/**
 * The requester's side of Real-World Dispatch (Stage 2, Sub-Wave 2A): "What do you need?" becomes a private request.
 *
 *   previewDraft  what the server makes of the words (nothing saved): service or item, the category, whether a licence
 *                 is required, the shop to hand a buyer to, the one business to rebook, the two or three to ask.
 *   createScope   POST /api/dispatch/draft: the same, saved as a `drafting` dispatch. Safe to repeat (the client's id).
 *   route         POST /api/dispatch/:id/route: the requester's chosen businesses are privately invited.
 *
 * Nothing is ever shown as an empty list (D2-INV-4): with nobody to suggest, the answer carries a calm ask the person
 * can post in Pulse instead. The home's point is used here to find businesses and goes no further: a dispatch keeps the
 * home's id and the name of its area.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { clinicalDirectoryMessage } = require('../../utils/clinicalDirectory');
const trades = require('./trades');
const scope = require('./scope');
const homes = require('./homes');
const candidates = require('./candidates');
const storefront = require('./storefront');
const store = require('./store');
const notices = require('./notices');
const { fail, notFound, unavailable, invalidState, notAvailable, validation, isUuid, same } = require('./errors');

const ROUTING_HOURS = 72;
const MAX_BUSINESSES = 3;
const ENRICH_WAIT_MS = 2500;

const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();

function checkRequestWords(...texts) {
  const guidance = clinicalDirectoryMessage(...texts);
  if (guidance) throw notAvailable(guidance);
}

/**
 * What a model adds to a draft, when the assistant's own module is there and answers in time: a category where the
 * words found none, a tidier summary, how soon. Never the licence rule, the route or a business. Absent, slow or
 * failing, the draft is made from the words alone.
 */
async function enrichment(prompt, dispatchKind) {
  let enrich;
  try {
    ({ enrichDraft: enrich } = require('../ai/dispatchEnrich'));
  } catch {
    return null;
  }
  if (typeof enrich !== 'function') return null;
  let timer;
  try {
    return await Promise.race([
      enrich({ prompt, dispatchKind, categories: trades.categories().map(({ key, label }) => ({ key, label })) }),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), ENRICH_WAIT_MS); }),
    ]);
  } catch (err) {
    logger.warn('dispatch.enrich_skipped', { error: err.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A ready-to-post ask for Pulse, in the requester's own (scrubbed) words: what is offered when nobody can be suggested,
 * so the answer is never an empty list.
 */
function pulseAsk(summary, areaLabel, buying) {
  const words = clean(summary).replace(/[.!?]+$/, '');
  const near = areaLabel ? ` near ${areaLabel.split(',')[0]}` : ' nearby';
  const text = buying ? `Does anyone know a good place for this${near}? ${words}.` : `Looking for a recommendation${near}. ${words}. Who would you call?`;
  return { kind: 'pulse_ask', text: text.slice(0, 480) };
}

/** Everything a draft answers, before anything is saved. */
async function understand({ user, prompt, dispatchKind = null, homeId = null, rebookBusinessId = null, preferredWindow = null, photoFileIds = [], stored = null, withoutAi = false }) {
  const words = clean(prompt);
  checkRequestWords(words, stored?.summary);
  if (words.length < 3 || words.length > scope.MAX_PROMPT) throw validation('prompt', 'Say what you need in a few words.');
  if (dispatchKind != null && !['service', 'item'].includes(dispatchKind)) throw validation('dispatch_kind', 'Choose a service or an item.');
  if (rebookBusinessId != null && !isUuid(rebookBusinessId)) throw validation('rebook_business_id', "That business isn't here.");
  const window = scope.windowFrom(preferredWindow);
  const [home, photos, added] = await Promise.all([
    homes.resolve(user.id, homeId),
    scope.ownPhotos(photoFileIds, user.id),
    // A draft read again is understood from what was saved: the model is asked once, when the draft is made, never
    // on every reload (`stored`: its packet; preserve its summary/urgency and any model-chosen category).
    stored ? {
      category: stored.category_source === 'model' && stored.category ? stored.category : null,
      summary: stored.summary || null,
      urgency: stored.urgency || null,
    } : withoutAi ? null : enrichment(words, dispatchKind),
  ]);
  checkRequestWords(added?.summary);
  let classification = trades.classify(words, { asked: dispatchKind, suggested: added?.category || null });
  const packet = scope.build({
    prompt: words, classification, home: home.row, photoIds: photos.map((photo) => photo.id), preferredWindow: window, zone: scope.zoneOfHome(home),
  });
  if (added?.summary) packet.summary = scope.scrub(added.summary) || packet.summary;
  if (!packet.urgency && scope.URGENCIES.includes(added?.urgency)) packet.urgency = added.urgency;
  // The summary is sent with the request, and the route refuses a request whose words or summary name a regulated
  // trade its category is not. A summary that names one the typed words did not: the request is filed under that
  // trade from the start, so a draft is never one that cannot be sent as it stands.
  if (!classification.buying) {
    const named = trades.regulatedTradesNamed(words, packet.summary);
    const trade = named.length && !named.includes(classification.category) ? trades.tradeOf(named[0]) : null;
    if (trade) {
      classification = { ...classification, category: trade.key, categoryLabel: trade.label, licenseRequired: true, confidence: 'low' };
      Object.assign(packet, { category: trade.key, category_label: trade.label, category_source: 'rules' });
    }
  }
  // The firewall reads every wording: what was typed and what will be sent.
  const licenseRequired = trades.licenseRequiredFor(classification.category, words, packet.summary);

  let handoff = null;
  let found = { candidates: [], rebook: null };
  let people = null;
  if (classification.buying) {
    packet.side = 'want';
    handoff = await storefront.handoffFor({ prompt: words, userId: user.id, lat: home.lat, lon: home.lon });
  } else {
    found = await candidates.poolC({ userId: user.id, home, category: classification.category, licenseRequired, rebookBusinessId, words: [words, packet.summary] });
    // People who chose to be asked (Sub-Wave 2B): a free favor, or paid help. Only a count, and only from the floor up.
    people = await peopleFor({ user, home, packet });
  }
  // A Crew Day forming near this home for the same kind of work (Sub-Wave 2B): the crew and the day, never the homes.
  const crewDay = classification.buying ? null : await require('./crewDays').openNear({ user, home, category: classification.category });
  // A business they asked to rebook comes first: people are still offered beside it, never in its place.
  const askedRebook = Boolean(rebookBusinessId && found.rebook);
  const suggestedRoute = classification.buying ? 'wave_d_storefront' : askedRebook ? 'direct_rebook' : people ? people.mode : found.rebook ? 'direct_rebook' : 'business_quote';
  const nobody = !handoff && !people && found.candidates.length === 0;
  return {
    home,
    photos,
    packet,
    classification,
    licenseRequired,
    rebook: found.rebook,
    answer: {
      suggested_route: suggestedRoute,
      license_required: licenseRequired,
      // One element for people, a count and nothing else; businesses follow ("or ask a business").
      candidates_preview: [...(people ? [{ kind: 'people', eligible_count: people.count }] : []), ...found.candidates],
      ...(people?.hint ? { price_hint: people.hint } : {}),
      ...(crewDay ? { crew_day: crewDay } : {}),
      ...(handoff ? { storefront_handoff: handoff } : {}),
      classification: {
        category: classification.category, category_label: classification.categoryLabel, dispatch_kind: classification.dispatchKind,
        confidence: classification.confidence, source: classification.source,
      },
      ...(nobody ? { fallback: pulseAsk(packet.summary, home.areaLabel, classification.buying) } : {}),
    },
  };
}

/**
 * The person pool a request could be put to, with its one number: `{ mode, count, hint }`, or null when the category
 * isn't a person's, too few people opted in, or (paid help) its switch is off for the requester. Never throws.
 */
async function peopleFor({ user, home, packet }) {
  try {
    const people = require('./people');
    const pool = people.POOLS.favor.list.includes(packet.category) ? 'favor' : people.POOLS.paid.list.includes(packet.category) ? 'paid' : null;
    if (!pool) return null;
    const count = await people.eligibleCount({ user, home, pool, packet });
    if (count == null) return null;
    return { mode: people.POOLS[pool].mode, count, hint: pool === 'paid' ? await people.priceHint({ user, home, packet }) : null };
  } catch (err) {
    logger.warn('dispatch.people_unread', { error: err.message });
    return null;
  }
}

/**
 * What the server makes of a request, with nothing saved (the assistant's card shows it; a tap then drafts and routes).
 * @returns the draft answer without `dispatch`, plus `area_label` and the whitelisted `scope`
 */
async function previewDraft(input) {
  const made = await understand(input);
  return { ...made.answer, area_label: made.home.areaLabel, scope: scope.forViewer(made.packet, 'requester', made.photos) };
}

const routeModeOf = (made) => (made.classification.buying ? 'item_sale' : made.answer.suggested_route === 'favor' ? 'favor'
  : made.answer.suggested_route === 'individual_paid' ? 'individual_paid' : made.rebook ? 'direct_rebook' : 'business_quote');

/**
 * POST /api/dispatch/draft. Saves the request as a `drafting` dispatch; the same `clientRequestId` again answers the
 * same one (and what the server makes of it now), another prompt under that id is refused.
 * @returns {Promise<{ made: boolean, row: object, answer: object }>} `row` is the Dispatch row, for the serializer
 */
async function createScope({ user, clientRequestId, ...input }) {
  checkRequestWords(input.prompt);
  if (!isUuid(clientRequestId)) throw validation('client_request_id', 'This request needs an id.');
  const earlier = await byRequestId(user.id, clientRequestId);
  if (earlier && clean(input.prompt).slice(0, scope.MAX_PROMPT) !== (earlier.scope_packet?.prompt || '')) {
    throw fail(409, 'REQUEST_REUSED', 'This request was already made with other words.', { dispatchId: earlier.id });
  }
  if (earlier && earlier.status !== 'drafting') return { made: false, row: earlier, answer: null };
  if (earlier) return { made: false, row: earlier, answer: await draftAnswer(earlier, user) };
  const made = await understand({ user, ...input });

  const { data, error } = await supabaseAdmin.from('Dispatch').insert({
    dispatch_kind: made.classification.dispatchKind,
    route_mode: routeModeOf(made),
    origin_type: 'user',
    origin_user_id: user.id,
    home_id: made.home.id,
    area_label: made.home.areaLabel,
    // A draft suggested for people names no regulated work (people.poolAllows), so the flag is the firewall's own.
    license_required: made.licenseRequired,
    scope_packet: made.packet,
    rebook_source_business_id: made.rebook && !['favor', 'individual_paid'].includes(routeModeOf(made)) ? made.rebook.business.id : null,
    client_request_id: clientRequestId,
  }).select('*').maybeSingle();
  if (error) {
    // The same request sent twice at once: the other one saved it.
    if (error.code === '23505') {
      const row = await byRequestId(user.id, clientRequestId);
      // The same rules as for one found before the insert: other words under that id are refused, and a request
      // already sent is answered as it is (never with this call's draft answer).
      if (row && clean(input.prompt).slice(0, scope.MAX_PROMPT) !== (row.scope_packet?.prompt || '')) {
        throw fail(409, 'REQUEST_REUSED', 'This request was already made with other words.', { dispatchId: row.id });
      }
      if (row) return { made: false, row, answer: row.status === 'drafting' ? await draftAnswer(row, user) : null };
    }
    logger.error('dispatch.draft_not_saved', { error: error.message, code: error.code });
    throw unavailable("We couldn't save your request. Please try again.");
  }
  return { made: true, row: data, answer: made.answer };
}

async function byRequestId(userId, clientRequestId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('origin_user_id', userId).eq('client_request_id', clientRequestId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/** The draft answer for a dispatch still `drafting`, made again from what was saved (a reload of the picker). */
async function draftAnswer(row, user) {
  const packet = row.scope_packet || {};
  // The home it was drafted for is gone from the person's homes: nobody is suggested for another home in its place.
  // A draft with no words of its own has nothing to be understood again from: the read still answers the draft.
  if (!row.home_id || !(packet.prompt || packet.summary)) return {};
  const made = await understand({
    user, prompt: packet.prompt || packet.summary || '', dispatchKind: row.dispatch_kind, homeId: row.home_id,
    rebookBusinessId: row.rebook_source_business_id, preferredWindow: null, photoFileIds: [], stored: packet,
  });
  return made.answer;
}

/** The requester's own dispatch, or the 404. */
async function own(dispatchId, userId) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !same(row.origin_user_id, userId)) throw notFound();
  return row;
}

/**
 * POST /api/dispatch/:id/route. The chosen businesses (1 to 3) are privately invited and the dispatch moves
 * `drafting` → `routing`. Every id must be a business that may be asked for this job right now, whoever suggested it;
 * one that may not refuses the whole request, without saying which rule. Asked again once routing, with the same
 * businesses: the same answer, nobody told twice.
 * @returns {Promise<object>} the Dispatch row, in `routing`
 */
async function route({ user, dispatchId, selectedBusinessIds, scopeEdits = null, preferredWindow, routeMode = null, offerCents = null, crewDay = false, crewDayGroupId = null }) {
  let row = await own(dispatchId, user.id);
  // A stored draft or a last-minute edit must not reach any of the business,
  // person or group paths, even when the category looks like ordinary cleaning.
  checkRequestWords(row.scope_packet?.prompt, row.scope_packet?.summary, scopeEdits?.summary);
  if (['fleet'].includes(row.route_mode) || row.origin_type === 'external_agent') throw notAvailable();
  if (row.dispatch_kind !== 'service') throw notAvailable("That can't be sent to businesses. Ask for the work you need instead.");
  const ids = [...new Set((selectedBusinessIds || []).map((id) => String(id).toLowerCase()))];
  // Asking people (Sub-Wave 2B): the server chooses whom, never the requester.
  if (routeMode === 'favor' || routeMode === 'individual_paid') {
    if (ids.length) throw validation('selected_business_ids', 'Choose people or businesses, not both.');
    return routePeople({ user, row, routeMode, scopeEdits, preferredWindow, offerCents });
  }
  if (routeMode != null && !['business_quote', 'direct_rebook', 'crew_day'].includes(routeMode)) throw notAvailable();
  if (crewDay || crewDayGroupId || routeMode === 'crew_day') {
    return require('./crewDays').route({ user, row, businessIds: ids, scopeEdits, preferredWindow, groupId: crewDayGroupId });
  }
  if (!ids.length || ids.length > MAX_BUSINESSES || ids.some((id) => !isUuid(id))) {
    throw validation('selected_business_ids', `Choose one to ${MAX_BUSINESSES} businesses to ask.`);
  }
  if (row.status !== 'drafting') {
    // A repeat of a request that went through: the same businesses, already asked.
    const invited = (await store.invitesOf([row.id])).filter((invite) => invite.candidate_type === 'business').map((invite) => String(invite.candidate_id).toLowerCase());
    if (row.status === 'routing' && ids.every((id) => invited.includes(id)) && invited.length === ids.length) return row;
    throw invalidState(row.id, 'This request was already sent.');
  }

  row = await plainDraft(row);
  const packet = editedPacket(row, scopeEdits, preferredWindow);
  const categoryChanged = packet.category !== row.scope_packet?.category;
  // The firewall again, over the category and the words as they will be sent.
  const licenseRequired = trades.licenseRequiredFor(packet.category, packet.prompt, packet.summary);

  // A draft whose home is gone is not sent for another home in its place.
  if (!row.home_id) throw fail(403, 'VERIFIED_HOME_REQUIRED', 'Add and verify your home first, so we know where the work is.');
  const home = await homes.resolve(user.id, row.home_id);
  // A business to rebook was found for the kind of work the draft was made for: not for another kind.
  const rebookSource = categoryChanged ? null : row.rebook_source_business_id;
  const passed = await candidates.eligible({
    userId: user.id, home, category: packet.category, licenseRequired, businessIds: ids, rebookBusinessId: rebookSource,
    words: [packet.prompt, packet.summary],
  });
  if (passed.length !== ids.length) throw fail(422, 'CANDIDATE_NOT_ELIGIBLE', "One of those businesses can't be asked. Choose again.");

  const rebook = ids.length === 1 && same(ids[0], rebookSource);
  const expires = new Date(Date.now() + ROUTING_HOURS * 60 * 60 * 1000).toISOString();
  const moved = await store.transition(row.id, ['drafting'], 'routing', {
    actor: 'origin',
    actor_id: user.id,
    invites: ids.map((id) => ({ candidate_type: 'business', candidate_id: id, expires_at: expires })),
    routing_expires_at: expires,
    scope_packet: packet,
    route_mode: rebook ? 'direct_rebook' : 'business_quote',
    license_required: licenseRequired,
    // The rebook link is only kept for a rebook: emptied in the same move, never by a write of its own before it.
    ...(!rebook && row.rebook_source_business_id ? { rebook_source_business_id: null } : {}),
  });
  row = moved.dispatch;
  if (moved.replayed) {
    // Sent a moment ago by another call: the same businesses is the same request; other ones is not.
    const invited = (await store.invitesOf([row.id])).filter((invite) => invite.candidate_type === 'business').map((invite) => String(invite.candidate_id).toLowerCase());
    if (invited.length !== ids.length || !ids.every((id) => invited.includes(id))) throw invalidState(row.id, 'This request was already sent.');
  }
  // Told once each (the notice's own key), also when this is the second try of a request that went through.
  const invites = (await store.invitesOf([row.id])).filter((invite) => invite.status === 'sent');
  await Promise.all(invites.map((invite) => notices.inviteSent(row, invite)));
  return row;
}

/** A draft's packet with the requester's edits before it is sent (summary, urgency, category, the wanted window). */
function editedPacket(row, scopeEdits, preferredWindow) {
  let packet = scopeEdits ? scope.edited(row.scope_packet, scopeEdits) : { ...row.scope_packet };
  if (scopeEdits?.category != null) {
    const trade = trades.tradeOf(scopeEdits.category);
    if (!trade || trade.key === 'buy_item') throw validation('scope_edits.category', 'Choose a kind of work from the list.');
    const categoryChanged = trade.key !== row.scope_packet?.category;
    // The firewall is one-way (D2-INV-1): a request whose words name regulated work is never re-filed under a kind of
    // work that would send it to a business licensed for something else (or to a person). Where the words name one or
    // more regulated trades, only one of those trades is allowed; general construction / home project is only for words
    // that name regulated work of no single trade (such as "needs a permit").
    if (trades.namesRegulatedWork(packet.prompt, packet.summary)) {
      const named = trades.regulatedTradesNamed(packet.prompt, packet.summary);
      if (named.length) {
        if (!named.includes(trade.key)) {
          throw fail(422, 'LICENSE_REQUIRED', 'This job needs a business licensed for that work. Choose that kind of work.', { field: 'scope_edits.category' });
        }
      } else if (categoryChanged) {
        const current = row.scope_packet?.category;
        const allowed = ['structural', 'home_other', ...(current && trades.tradeOf(current)?.licenseRequired ? [current] : [])];
        if (!allowed.includes(trade.key)) {
          throw fail(422, 'LICENSE_REQUIRED', 'This job needs a business licensed for that work. Choose that kind of work.', { field: 'scope_edits.category' });
        }
      }
    }
    packet = { ...packet, category: trade.key, category_label: trade.label, category_source: 'requester' };
  }
  const regulatedNamed = trades.regulatedTradesNamed(packet.prompt, packet.summary);
  if (regulatedNamed.length && !regulatedNamed.includes(packet.category)) {
    throw fail(422, 'LICENSE_REQUIRED', 'This job needs a business licensed for that work. Choose that kind of work.', {
      field: scopeEdits?.category != null ? 'scope_edits.category' : 'scope_edits.summary',
    });
  }
  if (preferredWindow !== undefined) packet.preferred_window = scope.windowFrom(preferredWindow);
  return packet;
}

/**
 * Route for the two person pools: a favor is sent at once; paid help first answers the card sheet for its hold.
 * @returns {Promise<object>} the Dispatch row, with `pay` set on it (not a column) while a hold still wants its card
 */
/**
 * A draft that was going to be paid help keeps none of it when it is sent another way (to businesses, to a crew): its
 * card hold is let go and forgotten, and its offer, terms and day are emptied. Only while drafting.
 */
async function plainDraft(row) {
  const now = await require('./payments').dropDraftHolds(row);
  if (!now.price_cents && !now.terms_digest && !now.scheduled_start_at && !now.scheduled_end_at) return now;
  const { data, error } = await supabaseAdmin.from('Dispatch')
    .update({ price_cents: 0, terms_digest: null, scheduled_start_at: null, scheduled_end_at: null })
    .eq('id', now.id).eq('status', 'drafting').select('*');
  if (error) throw unavailable();
  return data?.[0] || now;
}

async function routePeople({ user, row, routeMode, scopeEdits, preferredWindow, offerCents }) {
  if (row.status !== 'drafting') {
    if (row.status === 'routing' && row.route_mode === routeMode) return row;
    throw invalidState(row.id, 'This request was already sent.');
  }
  // A draft whose home is gone or whose residency ended is not sent to people either.
  if (!row.home_id) throw fail(403, 'VERIFIED_HOME_REQUIRED', 'Add and verify your home first, so we know where the work is.');
  await homes.resolve(user.id, row.home_id);
  const packet = editedPacket(row, scopeEdits, preferredWindow);
  const sent = await require('./people').route({ user, row, routeMode, packet, window: packet.preferred_window, offerCents });
  return Object.assign(sent.row, sent.pay ? { pay: sent.pay } : {});
}

module.exports = { previewDraft, createScope, draftAnswer, route, own, editedPacket, plainDraft, ROUTING_HOURS, MAX_BUSINESSES };
