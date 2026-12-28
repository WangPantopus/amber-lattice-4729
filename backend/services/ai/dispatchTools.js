'use strict';

/**
 * Real-world dispatch in Pantopus AI: "What do you need?" asked in the chat (Track A spec §1 and §4, Sub-Wave 2A
 * steps 1–3; the Wave 2 contract addendum, "ta-ai" B, and "ta-core" D.1, D.2, L).
 *
 * Three tools, each a thin caller of the dispatch service's versioned surface (`require('../dispatch').v1`), each
 * answering with an action card (the phase 1 envelope, actionCards.js):
 *   - draft_dispatch:  their words -> the server's preview (`v1.previewDraft`, which writes nothing: the kind of work,
 *                      whether it needs a licensed pro, the 2–3 businesses its ranker suggests, or a rebook of one they
 *                      paid before) -> a card whose one tap makes the dispatch (POST /api/dispatch/draft) and sends it
 *                      to those businesses (then POST /api/dispatch/:id/route). Nothing exists, and nothing reaches a
 *                      business, until the person taps.
 *   - rebook_dispatch: the same for a business they paid before for this kind of job (1-tap direct rebook).
 *   - route_dispatch:  a card that sends a request they started on a screen and have open (its id comes from the
 *                      screen they asked from), to the businesses Pantopus suggested for it or fewer of them.
 *
 * What the model decides: nothing but words. It passes what the person said, which of their homes, and when. The
 * server's classifier decides the kind of work and `license_required` (BRIEF ruling 7), its ranker decides the
 * businesses, and the card carries only ids the server returned. What the model reads back holds no street address,
 * no access note, no other person's name or profile, and nothing about an invite that was declined, is pending or
 * expired (D2-INV-2, D2-INV-3). None of these tools exists for a person whose `real_world_dispatch` is off, or in an
 * app that does not list "dispatch" among the cards it shows (agentService).
 */

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { isUuid, clip, homesOf, zoneOr, todayIn } = require('./assistantKit');
const { card, action, line } = require('./actionCards');
const { itemToolDefinitions, ITEM_TOOL_NAMES, runItemTool } = require('./dispatchItemTools');

const DISPATCH_FLAG = 'real_world_dispatch';
const MAX_REQUEST = 500;
const MIN_REQUEST = 3;
// How far ahead a wanted window may reach (business quotes; person pools have shorter windows in dispatch/people.js).
const MAX_DAYS_AHEAD = 60;
const FAVOR_WINDOW_DAYS = 14;
const PAID_WINDOW_DAYS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BUSINESSES = 3;

// The dispatch service's versioned surface (addendum "ta-core" L), read lazily.
const v1 = () => require('../dispatch').v1;

const NOTE = 'One short sentence shown under the card: the assumption that matters most, or a detail worth adding. Nothing is sent until they tap, so write about the card, never as if it were already sent. Null when there is nothing to say.';

const WHEN = {
  type: ['object', 'null'],
  properties: {
    from: { type: 'string', description: 'First day that works, YYYY-MM-DD in their time zone.' },
    to: { type: 'string', description: 'Last day that works, YYYY-MM-DD, on or after from.' },
  },
  required: ['from', 'to'],
  additionalProperties: false,
  description: 'The days they said work ("this week", "by Saturday"), or null when they did not say.',
};
const HOME = { type: ['string', 'null'], description: 'The home the job is at, from get_user_context; null for their main home.' };
const REQUEST = { type: 'string', description: 'What they need done, in their words (3 to 500 characters). Add what a photo they sent shows, in words. No address, no names, no access details.' };

const dispatchToolDefinitions = [
  {
    name: 'draft_dispatch',
    description: 'Draft a request for something they need done or a hand they need (a repair, a service, a custom job at their home: "my gutters are overflowing, need someone this week"; or a small favor or help from people nearby: borrowing a tool, a package picked up, plants watered, a pet checked on, a car jump, a dog walked, moving help), for them to send with one tap. Pass their own words. Pantopus decides the kind of work, whether it needs a licensed pro, and whether it goes to 2–3 local businesses or to verified people nearby who offered to help; you never choose. Nothing is sent until they tap, and nobody sees the address before the job is booked. Leave out street addresses, gate codes and how to get in: those go on the booking screen, never in chat.',
    input_schema: {
      type: 'object',
      properties: { request: REQUEST, home_id: HOME, when: WHEN, note: { type: ['string', 'null'], description: NOTE } },
      required: ['request', 'home_id', 'when', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'rebook_dispatch',
    description: 'Draft a one-tap rebook of a business they paid before for this kind of job ("get the gutter people from last fall again"). Pass what the job is; Pantopus finds the business they paid. business_id may only be one an earlier dispatch card showed as theirs; otherwise null.',
    input_schema: {
      type: 'object',
      properties: {
        request: REQUEST,
        business_id: { type: ['string', 'null'], description: 'The business to rebook, only from an earlier card; null to let Pantopus find the one they paid.' },
        home_id: HOME,
        when: WHEN,
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['request', 'business_id', 'home_id', 'when', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'route_dispatch',
    description: 'Draft the card that sends a request they started but have not sent, the one on the screen they asked from (its id is in the screen context), to the businesses Pantopus suggested for it or fewer of them. Nothing is sent until they tap.',
    input_schema: {
      type: 'object',
      properties: {
        dispatch_id: { type: 'string', description: 'The unsent request on their screen, from the screen context.' },
        business_ids: { type: ['array', 'null'], items: { type: 'string' }, description: 'Some of the businesses Pantopus suggested for it, when they want fewer; null for the suggested ones.' },
        when: WHEN,
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['dispatch_id', 'business_ids', 'when', 'note'],
      additionalProperties: false,
    },
  },
];

// 2C: items between people (dispatchItemTools.js), under the same gate.
dispatchToolDefinitions.push(...itemToolDefinitions);
const DISPATCH_TOOL_NAMES = new Set(dispatchToolDefinitions.map((tool) => tool.name));

// ─── Words the model must not pass on ──────────────────────────────────────

// A street address, a gate code or a way in never goes into a request a business reads before it is booked (D2-INV-2).
// The server scrubs the summary too; this stops it before it leaves the chat.
// (A number that is a size or a count is no house number: "a 1500 sq ft house", goods/policy.js NOT_A_MEASURE.)
const STREET = new RegExp(`\\b\\d{1,6}[a-z]?\\s+${require('../dispatch/goods/policy').NOT_A_MEASURE}(?:[a-z0-9.'-]+\\s+){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|pl|place|pkwy|parkway|hwy|highway|ter|terrace|cir|circle|way|loop|trl|trail|crossing|xing|square)\\b\\.?`, 'i');
const ACCESS = /\b(?:gate|door|garage|lock ?box|alarm|key ?pad|entry|access)\s*(?:code|pin|combo|combination)\b|\b(?:code|pin|combo|combination)\s*(?:is|:|=)\s*[#*\w-]{2,12}\b|\bkey (?:is )?(?:under|in|behind)\b|\bspare key\b/i;

function refusedWords(text) {
  if (STREET.test(text)) return "Leave the street address out of the request: businesses see only the area until they're booked, and Pantopus shares the address then. Draft it again without it.";
  if (ACCESS.test(text)) return 'Leave codes and how to get in out of the request: they go in the access note on the booking screen, which never passes through this chat. Draft it again without them.';
  return null;
}

// ─── Shared pieces ─────────────────────────────────────────────────────────

async function dispatchOn(ctx) {
  if (typeof ctx.dispatchEnabled === 'boolean') return ctx.dispatchEnabled;
  return isFeatureEnabled(DISPATCH_FLAG, ctx.user || { id: ctx.userId }).catch(() => false);
}

const userFor = (ctx) => ({ id: ctx.userId, role: ctx.user?.role || null });
const sameId = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();

function finished(draft, note, closing) {
  const text = typeof note === 'string' && note.trim() ? clip(note, 300) : null;
  return { draftType: 'action', draft: { ...draft, note: text }, valid: true, note: text, closing };
}

const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && DateTime.fromISO(value).isValid;

/** The wanted window as the service takes it (WindowDTO: start_at, end_at, label), or an error. null when they said nothing. */
function windowFrom(when, zone) {
  if (!when) return { window: null };
  const { from, to } = when;
  if (!isDay(from) || !isDay(to)) return { error: 'when.from and when.to must be days, YYYY-MM-DD.' };
  const today = todayIn(zone);
  if (to < from) return { error: 'when.to must be on or after when.from.' };
  if (to < today) return { error: 'Those days have passed. Ask which days work.' };
  const start = from < today ? today : from;
  const last = DateTime.fromISO(today, { zone: zoneOr(zone) }).plus({ days: MAX_DAYS_AHEAD }).toISODate();
  if (start > last) return { error: `Pantopus asks businesses for jobs up to ${MAX_DAYS_AHEAD} days ahead. Ask for nearer days.` };
  const end = to > last ? last : to;
  const startAt = DateTime.fromISO(start, { zone: zoneOr(zone) }).startOf('day');
  const endAt = DateTime.fromISO(end, { zone: zoneOr(zone) }).endOf('day');
  const label = start === end ? startAt.toFormat('ccc, LLL d') : `${startAt.toFormat('ccc, LLL d')} – ${endAt.toFormat('ccc, LLL d')}`;
  return { window: { start_at: startAt.toUTC().toISO(), end_at: endAt.toUTC().toISO(), label } };
}

function monthYear(iso, zone) {
  const at = iso ? DateTime.fromISO(String(iso), { zone: 'utc' }).setZone(zoneOr(zone)) : null;
  return at && at.isValid ? at.toFormat('LLLL yyyy') : null;
}

/** The businesses in a preview (CandidatePreviewDTO kind 'business'). */
function businessCandidates(found) {
  return (Array.isArray(found?.candidates_preview) ? found.candidates_preview : [])
    .filter((c) => c && c.kind === 'business' && isUuid(c.business?.id));
}

/** A person pool's count (2B; addendum "ta-core" G), never names: given only at 3 or more, drawn "10+" past 10. */
function eligibleCount(found) {
  const row = (Array.isArray(found?.candidates_preview) ? found.candidates_preview : []).find((c) => c && c.kind === 'people');
  const count = Number(row?.eligible_count);
  return Number.isFinite(count) && count >= 3 ? count : null;
}

/** One business as a card row: public facts only (name, rating, licence badge, about how far, paid before). */
function businessRow(c, zone) {
  const rating = Number(c.rating);
  const paid = c.paid_before;
  return {
    id: c.business.id,
    title: clip(c.business.name, 80) || 'A local business',
    lines: [
      Number.isFinite(rating) && rating > 0 ? line('Rating', `${rating.toFixed(1)}${c.review_count ? ` (${c.review_count})` : ''}`) : null,
      c.license_verified ? line('License', 'Active license on file') : null,
      line('Distance', clip(c.distance_text, 30)),
      paid ? line('Before', [paid.last_paid_text ? `You paid ${paid.last_paid_text}` : "You've paid them before", monthYear(paid.last_paid_at, zone)].filter(Boolean).join(', ')) : null,
    ].filter(Boolean),
    actions: [],
  };
}

/** The two requests one tap sends: make the dispatch, then send it to the chosen businesses. */
function sendAction({ id, label, draftBody, routeBody, style = 'primary' }) {
  return action(id, label, { method: 'POST', path: '/api/dispatch/draft', body: draftBody },
    { label: 'Sent', link: 'pantopus://dispatch/{{response.dispatch.id}}' },
    { style, then: { request: { method: 'POST', path: '/api/dispatch/{{response.dispatch.id}}/route', body: routeBody } } });
}

// The service's refusals (addendum "ta-core" E), as the assistant says them.
const REFUSAL_WORDS = {
  NOT_FOUND: "That request isn't theirs or no longer exists.",
  VERIFIED_HOME_REQUIRED: 'Asking businesses for a job at a home needs a verified home of theirs. Say so, and point them to verifying their home on the Place tab.',
  CANDIDATE_NOT_ELIGIBLE: "One of those businesses can't be asked through Pantopus right now. Offer the businesses Pantopus suggests instead.",
  NOT_AVAILABLE: "That kind of help isn't available through Pantopus yet. Say so in a sentence.",
  INVALID_STATE: 'That request has moved on (it was sent, booked or closed). Say so, and that its screen shows where it stands.',
  UNAVAILABLE: "Pantopus couldn't check that just now. Say so and offer to try again in a moment.",
};

function refusal(err) {
  const code = String(err?.code || err?.error || '');
  if (code === 'VALIDATION') return { error: `The request didn't fit (${clip(err?.message, 120) || 'check the fields'}). Fix it and draft again.` };
  return { error: REFUSAL_WORDS[code] || "That couldn't be drafted just now. Say so and offer to try again in a moment." };
}

/** The home they named, if it is theirs; null means the server uses their main verified home (addendum D.1). */
async function namedHome(ctx, homeId) {
  if (homeId == null) return { homeId: null };
  if (!isUuid(homeId)) return { error: 'home_id must come from get_user_context, or be null.' };
  const { homes } = await homesOf(ctx.userId);
  return homes.some((home) => sameId(home.id, homeId)) ? { homeId } : { error: "That home isn't one of theirs. Use get_user_context." };
}

/** What every card's lines start with: the job as businesses will read it, the area (never the street), when, and the licence rule. */
function scopeLines(found, window) {
  return [
    line('They read', clip(found?.scope?.summary, 200)),
    line('Area', clip(found?.area_label, 80)),
    line('When', window?.label || found?.scope?.preferred_window?.label || 'Whenever works'),
    found?.license_required ? line('Who', 'Licensed pros only') : null,
  ];
}

const categoryOf = (found) => clip(found?.classification?.category_label || found?.scope?.category_label, 60);

/** Nobody to ask yet (D2-INV-4): never an empty list; the calm ask in Pulse the server wrote. */
function noOneYet(found) {
  return {
    message: 'No local business can take this through Pantopus yet. Say so in one sentence, without counting anyone, and offer to draft a question for people nearby in Pulse (create_post_draft, ask_local), starting from suggested_ask. Draft no dispatch card.',
    area: clip(found?.area_label, 80),
    suggested_ask: found?.fallback?.kind === 'pulse_ask' ? clip(found.fallback.text, 400) : null,
  };
}

const CREW_DAY_SERVICE_BY_TRADE = {
  gutters: 'gutter_cleaning',
  landscaping: 'leaf_cleanup',
  roofing: 'roof_moss',
  pressure_washing: 'pressure_washing',
  window_washing: 'window_washing',
};

/** Finds an open Crew Day (backend/services/crewDay) near the user's home for a matching service. Never throws. */
async function openCrewDayNear(ctx, homeId, category) {
  try {
    const service = CREW_DAY_SERVICE_BY_TRADE[String(category || '').toLowerCase()];
    if (!service) return null;
    const myHomes = await require('../crewDay/store').myHomes(ctx.userId, { pricing: true });
    const target = homeId ? myHomes.filter((h) => sameId(h.id, homeId)) : myHomes;
    const points = target.map((h) => h.point).filter(Boolean);
    if (!points.length) return null;
    const days = await require('../crewDay/reads').nearby(points, ctx.userId, { limit: 1, service });
    return days[0] || null;
  } catch (err) {
    logger.warn('assistant crew_day lookup failed', { userId: ctx.userId, error: err?.message });
    return null;
  }
}

// ─── draft_dispatch and rebook_dispatch ────────────────────────────────────

async function draftOrRebook(args, ctx, { rebook }) {
  if (!(await dispatchOn(ctx))) return { error: "This isn't available for them yet." };
  const prompt = clip(args.request, MAX_REQUEST);
  if (!prompt || prompt.length < MIN_REQUEST) return { error: 'The request needs what the job is, in a few words.' };
  const refused = refusedWords(prompt);
  if (refused) return { error: refused };
  if (args.business_id != null && !isUuid(args.business_id)) return { error: 'business_id must come from an earlier card, or be null.' };
  const home = await namedHome(ctx, args.home_id);
  if (home.error) return { error: home.error };
  const { window, error } = windowFrom(args.when, ctx.timeZone);
  if (error) return { error };

  let found;
  try {
    found = await v1().previewDraft({
      user: userFor(ctx), prompt, dispatchKind: 'service', homeId: home.homeId,
      rebookBusinessId: rebook ? args.business_id || null : null, preferredWindow: window, photoFileIds: [],
    });
  } catch (err) {
    if (err?.code) return refusal(err);
    throw err;
  }

  if (found?.suggested_route === 'wave_d_storefront' && found.storefront_handoff?.username) {
    // A shop sells it: nothing to send to businesses. The reply names the shop and what it has.
    const handoff = found.storefront_handoff;
    return {
      message: 'A local shop on Pantopus sells this, so there is nothing to send to businesses. Name the shop and the items in one or two sentences, and say they can find the shop in Search and order from its page. Draft no card.',
      shop: clip(handoff.business?.name || handoff.username, 80),
      items: (Array.isArray(handoff.items) ? handoff.items : []).slice(0, 3)
        .map((item) => ({ name: clip(item.name, 80), price: item.price_text || null })),
    };
  }

  const draftBody = (clientRequestId, extra = {}) => ({
    prompt, dispatch_kind: 'service', client_request_id: clientRequestId,
    ...(home.homeId ? { home_id: home.homeId } : {}), ...extra,
  });
  const routeWindow = window ? { preferred_window: window } : {};

  const candidates = businessCandidates(found);
  const realCrewDay = !rebook ? await openCrewDayNear(ctx, home.homeId, found?.classification?.category || found?.scope?.category) : null;
  const crew = !rebook && !realCrewDay && found?.crew_day && isUuid(found.crew_day.group_id) ? found.crew_day : null;

  // 2B: a person pool answers with a count only, never a name or a profile (spec §5.1; addendum "ta-core" 2B.3, 2B.4).
  if (!rebook && ['favor', 'individual_paid'].includes(found?.suggested_route) && eligibleCount(found)) {
    const paid = found.suggested_route === 'individual_paid';
    const maxDays = paid ? PAID_WINDOW_DAYS : FAVOR_WINDOW_DAYS;
    if (!window || poolWindowWithin(window, maxDays)) {
      return personPoolCard({ args, ctx, found, window, draftBody });
    }
    if (!candidates.length && !crew) {
      return {
        error: paid
          ? `Paid help from people nearby can be scheduled up to ${PAID_WINDOW_DAYS} days ahead (a card hold lasts 7 days). Ask for nearer days.`
          : `Favors from people nearby can be asked up to ${FAVOR_WINDOW_DAYS} days ahead. Ask for nearer days.`,
      };
    }
  }

  const again = (rebook || found?.suggested_route === 'direct_rebook') && candidates[0]?.paid_before ? candidates[0] : null;
  if (rebook && (!again || (args.business_id && !sameId(again.business.id, args.business_id)))) {
    return { error: "Pantopus has no business they paid for this kind of job that can be asked now. Offer to ask 2–3 local businesses instead (draft_dispatch)." };
  }
  const others = (again ? candidates.slice(1) : candidates.filter((c) => c.preselected)).slice(0, MAX_BUSINESSES);
  const suggested = others.length ? others : candidates.slice(again ? 1 : 0, (again ? 1 : 0) + MAX_BUSINESSES);
  if (!again && !realCrewDay && !crew && !suggested.length) return noOneYet(found);

  if (again) {
    const name = clip(again.business.name, 40) || 'them';
    const draft = card('dispatch_rebook', {
      title: `Rebook ${name}`,
      lines: [
        ...scopeLines(found, window),
        line('Last time', [again.paid_before.last_paid_text ? `You paid ${again.paid_before.last_paid_text}` : null, monthYear(again.paid_before.last_paid_at, ctx.timeZone), clip(again.paid_before.job_title, 60)].filter(Boolean).join(', ') || null),
        // Who the second choice would ask, by name: nobody is asked unseen.
        suggested.length ? line('Or ask', listWords(suggested.map((c) => clip(c.business.name, 50) || 'a local business'))) : null,
      ],
      warnings: ['Nothing is sent until you tap. They send a quote for you to approve before anything is booked.'],
      actions: [],
    });
    draft.actions.push(sendAction({
      id: 'confirm', label: `Rebook ${name}`,
      draftBody: draftBody(draft.id, { rebook_business_id: again.business.id }),
      routeBody: { selected_business_ids: [again.business.id], ...routeWindow },
    }));
    if (suggested.length) {
      // The other choice is a request of its own, with its own client_request_id (the card id, turned).
      draft.actions.push(sendAction({
        id: 'quotes', label: `Ask ${suggested.length === 1 ? 'another business' : `${suggested.length} others`} instead`, style: 'secondary',
        draftBody: draftBody(otherRequestId(draft.id)),
        routeBody: { selected_business_ids: suggested.map((c) => c.business.id), ...routeWindow },
      }));
    }
    return finished(draft, args.note, `Tap Rebook to ask ${name} for a quote.`);
  }

  // Real Crew Day open near their home (2026-12-28 consolidation): link directly to the Crew Day invitation.
  if (realCrewDay) {
    const name = clip(realCrewDay.crew?.name, 50) || 'A local crew';
    const otherBiz = suggested.filter((c) => !sameId(c.business.id, realCrewDay.crew?.business_user_id));
    const draft = card('dispatch_crew_day', {
      title: clip(realCrewDay.title, 80) || `${name} is coming near you`,
      lines: [
        line('Crew', name),
        line('When', [realCrewDay.date_text, realCrewDay.window_text].filter(Boolean).join(', ')),
        realCrewDay.price_from?.price_cents ? line('Starting at', `$${Math.round(realCrewDay.price_from.price_cents / 100)}`) : null,
        otherBiz.length ? line('Or ask', listWords(otherBiz.map((c) => clip(c.business.name, 50) || 'a local business'))) : null,
      ],
      warnings: ['Check your own price on the Crew Day page first — no card needed until you reserve.'],
      actions: [],
    });
    draft.actions.push(action(
      'confirm',
      'Check my price',
      { method: 'POST', path: `/api/crew-days/public/${realCrewDay.code}/opened`, body: {} },
      { label: 'Opened', link: `/crew-day/${realCrewDay.code}?source=pantopus_nearby` },
      { style: 'primary' },
    ));
    if (otherBiz.length) {
      draft.actions.push(sendAction({
        id: 'quotes', label: `Ask ${otherBiz.length === 1 ? 'another business' : `${otherBiz.length} others`} instead`, style: 'secondary',
        draftBody: draftBody(otherRequestId(draft.id)),
        routeBody: { selected_business_ids: otherBiz.map((c) => c.business.id), ...routeWindow },
      }));
    }
    return finished(draft, args.note, `A Crew Day (${realCrewDay.title}) is already open near you on ${realCrewDay.date_text}. Open it to check your price, or ask other businesses instead.`);
  }

  // 2B: legacy dispatch Crew Day fallback (retained only if any legacy object is present).
  if (crew) return crewDayCard({ args, ctx, found, crew, suggested, window, draftBody });

  const draft = card('dispatch_draft', {
    title: categoryOf(found) || 'Get quotes',
    lines: scopeLines(found, window),
    warnings: ['Nothing is sent until you tap. Only these businesses see your request, without your address; you approve a quote before anything is booked.'],
    items: suggested.map((c) => businessRow(c, ctx.timeZone)),
    actions: [],
  });
  draft.actions.push(sendAction({
    id: 'confirm', label: suggested.length === 1 ? 'Ask for a quote' : `Ask these ${suggested.length} for quotes`,
    draftBody: draftBody(draft.id),
    routeBody: { selected_business_ids: suggested.map((c) => c.business.id), ...routeWindow },
  }));
  return finished(draft, args.note, suggested.length === 1 ? 'Tap to ask this business for a quote.' : 'Tap to ask these businesses for quotes.');
}

const poolWindowWithin = (window, days) => !window?.start_at || Date.parse(window.start_at) <= Date.now() + days * DAY_MS;

/** The next `days` days in their time zone, for a person pool that needs a window and was given none. */
function nextDays(zone, days) {
  const today = todayIn(zone);
  const last = DateTime.fromISO(today, { zone: zoneOr(zone) }).plus({ days: days - 1 }).toISODate();
  return windowFrom({ from: today, to: last }, zone).window;
}

const peopleWords = (count) => `${count >= 10 ? '10+' : count} verified people near you`;

/**
 * A free favor or paid help (Pools A and B). A favor goes out on one tap (draft, then route with `route_mode: 'favor'`
 * and the window the pools require). Paid help needs a card hold before anyone is asked, which only the request's own
 * screen can take, so its card makes the draft and opens that screen to set the amount and pay. Businesses the server
 * also suggested are the card's other choice.
 */
function personPoolCard({ args, ctx, found, window, draftBody }) {
  const paid = found.suggested_route === 'individual_paid';
  // The pools need a window (2B.3): the days they gave, else the next week (paid help: the next 5 days, a hold's life).
  const poolWindow = window || nextDays(ctx.timeZone, paid ? 5 : 7);
  const businesses = businessCandidates(found);
  const picked = (businesses.filter((c) => c.preselected).length ? businesses.filter((c) => c.preselected) : businesses).slice(0, MAX_BUSINESSES);
  const draft = card('dispatch_draft', {
    title: categoryOf(found) || 'Ask for help',
    lines: [
      ...scopeLines(found, poolWindow),
      line('Asks', `${peopleWords(eligibleCount(found))} who ${paid ? 'offer paid help' : 'help for free'}`),
      paid ? line('Usually', clip(found.price_hint?.text, 60)) : null,
    ],
    warnings: [paid
      ? 'Nothing is sent yet. On the next screen you set what you offer and hold it on your card; only then are people asked. They see the area and the job, never your address.'
      : "Nothing is sent until you tap. They see the area and the job, never your address, and you'll never see who said no."],
    actions: [],
  });
  if (paid) {
    draft.actions.push(action('confirm', 'Set the price and send', { method: 'POST', path: '/api/dispatch/draft', body: draftBody(draft.id, { preferred_window: poolWindow }) },
      { label: 'Ready', link: 'pantopus://dispatch/{{response.dispatch.id}}' }));
  } else {
    draft.actions.push(sendAction({ id: 'confirm', label: 'Ask for a hand', draftBody: draftBody(draft.id), routeBody: { route_mode: 'favor', preferred_window: poolWindow } }));
  }
  if (picked.length) {
    draft.actions.push(sendAction({
      id: 'businesses', label: picked.length === 1 ? 'Ask a business instead' : `Ask ${picked.length} businesses instead`, style: 'secondary',
      draftBody: draftBody(otherRequestId(draft.id)),
      routeBody: { selected_business_ids: picked.map((c) => c.business.id), ...(window ? { preferred_window: window } : {}) },
    }));
    draft.lines.push(line('Or ask', listWords(picked.map((c) => clip(c.business.name, 50) || 'a local business'))));
  }
  return finished(draft, args.note, paid ? 'Tap to set the price; people are asked once it is on hold.' : 'Tap to ask verified people near you.');
}

/** Join the crew already coming near them (2B.7): the crew's name and its day, never the other homes or how many. */
function crewDayCard({ args, ctx, found, crew, suggested: all, window, draftBody }) {
  const name = clip(crew.business?.name, 50) || 'a local crew';
  // The second choice asks other businesses: never the crew itself again.
  const suggested = all.filter((c) => !sameId(c.business.id, crew.business?.id));
  const draft = card('dispatch_crew_day', {
    title: `Join ${name}'s visit`,
    lines: [
      line('They read', clip(found?.scope?.summary, 200)),
      line('Area', clip(found?.area_label, 80)),
      line('When', crew.window?.label || null),
      line('Why', clip(crew.text, 120)),
      found?.license_required ? line('Who', 'Licensed pros only') : null,
      suggested.length ? line('Or ask', listWords(suggested.map((c) => clip(c.business.name, 50) || 'a local business'))) : null,
    ],
    warnings: ['Nothing is sent until you tap. The crew sends a quote for your home; you approve it before anything is booked.'],
    actions: [],
  });
  draft.actions.push(sendAction({ id: 'confirm', label: 'Join the crew', draftBody: draftBody(draft.id), routeBody: { crew_day_group_id: crew.group_id } }));
  if (suggested.length) {
    draft.actions.push(sendAction({
      id: 'quotes', label: `Ask ${suggested.length === 1 ? 'another business' : `${suggested.length} others`} instead`, style: 'secondary',
      draftBody: draftBody(otherRequestId(draft.id)),
      routeBody: { selected_business_ids: suggested.map((c) => c.business.id), ...(window ? { preferred_window: window } : {}) },
    }));
  }
  return finished(draft, args.note, `Tap to join ${name}'s visit.`);
}

const listWords = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** A second, stable request id for a card's other action: the card id with its last group turned. */
function otherRequestId(cardId) {
  const last = cardId.slice(-12);
  const turned = last.split('').map((ch) => (parseInt(ch, 16) ^ 0xf).toString(16)).join('');
  return `${cardId.slice(0, -12)}${turned}`;
}

// ─── route_dispatch ────────────────────────────────────────────────────────

async function routeDispatch(args, ctx) {
  if (!(await dispatchOn(ctx))) return { error: "This isn't available for them yet." };
  if (!isUuid(args.dispatch_id)) return { error: 'dispatch_id must come from the screen they asked from.' };
  const { window, error } = windowFrom(args.when, ctx.timeZone);
  if (error) return { error };
  let found;
  try {
    found = await v1().readForRole({ user: userFor(ctx), dispatchId: args.dispatch_id });
  } catch (err) {
    if (err?.code) return refusal(err);
    throw err;
  }
  const dispatch = found?.dispatch;
  if (!dispatch || dispatch.viewer_role !== 'requester') return refusal({ code: 'NOT_FOUND' });
  if (dispatch.status !== 'drafting') return refusal({ code: 'INVALID_STATE' });
  if (dispatch.dispatch_kind !== 'service') return refusal({ code: 'NOT_AVAILABLE' });
  const view = { ...found, area_label: dispatch.area_label, scope: dispatch.scope, license_required: dispatch.license_required };
  const candidates = businessCandidates(found);
  const askedBusinesses = Array.isArray(args.business_ids) && args.business_ids.length > 0;
  if (!askedBusinesses && found?.suggested_route === 'individual_paid' && eligibleCount(found)) {
    if (!window || poolWindowWithin(window, PAID_WINDOW_DAYS) || !candidates.length) {
      return { error: 'Paid help needs an offer and a card hold on this screen before anyone is asked. Tell them to set the price and put it on hold on this screen.' };
    }
  }
  if (!askedBusinesses && found?.suggested_route === 'favor' && eligibleCount(found)) {
    if (window && !poolWindowWithin(window, FAVOR_WINDOW_DAYS)) {
      if (!candidates.length) return { error: `Favors from people nearby can be asked up to ${FAVOR_WINDOW_DAYS} days ahead. Ask for nearer days.` };
    } else {
      const saved = dispatch.scope?.preferred_window;
      const savedOk = saved?.start_at && saved?.end_at && Date.parse(saved.end_at) > Date.now() && poolWindowWithin(saved, FAVOR_WINDOW_DAYS);
      const poolWindow = window || (savedOk ? saved : nextDays(ctx.timeZone, 7));
      const draft = card('dispatch_route', {
        title: categoryOf(view) || 'Ask for help',
        lines: [
          ...scopeLines(view, poolWindow),
          line('Asks', `${peopleWords(eligibleCount(found))} who help for free`),
        ],
        warnings: ["Nothing is sent until you tap. They see the area and the job, never your address, and you'll never see who said no."],
        actions: [],
      });
      draft.actions.push(action('confirm', 'Ask for a hand', {
        method: 'POST',
        path: `/api/dispatch/${dispatch.id}/route`,
        body: { route_mode: 'favor', preferred_window: poolWindow },
      }, { label: 'Sent', link: `pantopus://dispatch/${dispatch.id}` }));
      return finished(draft, args.note, 'Tap to ask verified people near you.');
    }
  }
  if (!candidates.length) return noOneYet(view);
  let chosen = candidates.filter((c) => c.preselected).slice(0, MAX_BUSINESSES);
  if (!chosen.length) chosen = candidates.slice(0, MAX_BUSINESSES);
  if (Array.isArray(args.business_ids) && args.business_ids.length) {
    const wanted = new Set(args.business_ids.map((id) => String(id).toLowerCase()));
    chosen = candidates.filter((c) => wanted.has(String(c.business.id).toLowerCase())).slice(0, MAX_BUSINESSES);
    if (!chosen.length || chosen.length !== wanted.size) return { error: 'business_ids must be some of the businesses Pantopus suggested for this request (1 to 3).' };
  }
  const draft = card('dispatch_route', {
    title: categoryOf(view) || 'Send your request',
    lines: scopeLines(view, window),
    warnings: ['Nothing is sent until you tap. Only these businesses see your request, without your address.'],
    items: chosen.map((c) => businessRow(c, ctx.timeZone)),
    actions: [],
  });
  draft.actions.push(action('confirm', chosen.length === 1 ? 'Ask for a quote' : `Ask these ${chosen.length} for quotes`, {
    method: 'POST',
    path: `/api/dispatch/${dispatch.id}/route`,
    body: { selected_business_ids: chosen.map((c) => c.business.id), ...(window ? { preferred_window: window } : {}) },
  }, { label: 'Sent', link: `pantopus://dispatch/${dispatch.id}` }));
  return finished(draft, args.note, 'Tap to send it.');
}

// ─── What the model may read of a request (the screen context) ─────────────

/**
 * A requester's DispatchDTO as the model may read it: the job, where it stands and what came back, by business name.
 * Never the address, the access note, the home id, the typed prompt, coordinates or any invite's status.
 */
function modelView(dto) {
  if (dto?.dispatch_kind === 'item') return itemView(dto);
  if (!dto || dto.viewer_role !== 'requester') return null;
  const scope = dto.scope || {};
  return {
    dispatch_id: dto.id,
    status: dto.status || null,
    status_text: clip(dto.status_text, 120),
    category: clip(scope.category_label, 60),
    summary_text: clip(scope.summary, 500),
    area: clip(dto.area_label, 80),
    licensed_pros_only: Boolean(dto.license_required),
    wanted_window: scope.preferred_window?.label || null,
    scheduled: dto.scheduled_window?.label || null,
    asked: (Array.isArray(dto.invited_businesses) ? dto.invited_businesses : []).map((b) => clip(b?.name, 80)).filter(Boolean),
    quotes: (Array.isArray(dto.quotes) ? dto.quotes : []).map((q) => ({
      business: clip(q.business?.name, 80),
      rating: q.rating ?? null,
      licence_on_file: Boolean(q.license_verified),
      total: q.total_text || null,
      deposit: q.deposit_text || null,
      window: q.proposed_window?.label || null,
      notes_text: clip(q.scope_notes, 300),
      chosen: q.state === 'accepted',
    })),
    booked_with: clip(dto.fulfiller?.name || dto.fulfiller_person?.name, 80),
    kind: dto.route_mode || null,
    crew_day: dto.crew_day ? { window: dto.crew_day.window?.label || null, moved_reason: clip(dto.crew_day.moved_reason, 200) } : null,
    payment_needed: Boolean(dto.pending_approval?.pay || dto.actions?.pay),
    price: dto.price_text || null,
    done_note_text: clip(dto.completion_proof?.notes, 300),
    on_the_screen: 'Approving a quote, the access note, confirming it is done and cancelling are buttons on this screen; you cannot do them.',
  };
}

const ITEM_MODE_WORDS = { item_sale: 'for sale', item_rent: 'to rent', item_borrow: 'to lend', item_free: 'to give away' };

/**
 * An item (2C) as the model may read it, for its owner or someone it was offered to: what it is, its terms and where it
 * stands. Never the address, the access note, the home id, the floor, the comps, the owner's name or other offers.
 */
function itemView(dto) {
  if (!['requester', 'invited', 'fulfiller'].includes(dto.viewer_role)) return null;
  const specs = dto.scope?.item_specs || {};
  const owner = dto.viewer_role === 'requester';
  return {
    dispatch_id: dto.id,
    kind: 'item',
    theirs: owner,
    what: ITEM_MODE_WORDS[dto.route_mode] || null,
    title_text: clip(specs.title, 120),
    condition: specs.condition || null,
    status_text: clip(dto.status_text, 120),
    price: dto.price_text || null,
    deposit: dto.deposit_text || null,
    area: clip(dto.area_label, 80),
    distance: owner ? null : clip(dto.distance_text, 30),
    on_the_screen: owner
      ? 'Their own item. show_item_offers lists the offers waiting on it; changing it, the floor, the access note and handing it over are on this screen.'
      : 'Making an offer, paying, the pickup time and the handoff are buttons on this screen; get_item answers questions about it.',
  };
}

// ─── Dispatch ──────────────────────────────────────────────────────────────

const EXECUTORS = {
  draft_dispatch: (args, ctx) => draftOrRebook(args, ctx, { rebook: false }),
  rebook_dispatch: (args, ctx) => draftOrRebook(args, ctx, { rebook: true }),
  route_dispatch: routeDispatch,
};

/** Runs one of the dispatch tools, or null for any other name. */
async function runDispatchTool(name, args, ctx) {
  if (ITEM_TOOL_NAMES.has(name)) {
    if (!(await dispatchOn(ctx))) return { error: "This isn't available for them yet." };
    return runItemTool(name, args, ctx);
  }
  const executor = EXECUTORS[name];
  if (!executor) return null;
  try {
    return await executor(args || {}, ctx);
  } catch (err) {
    logger.warn('assistant dispatch tool failed', { tool: name, userId: ctx.userId, error: err?.message });
    return { error: "That couldn't be drafted just now. Say so and offer to try again in a moment." };
  }
}

module.exports = {
  DISPATCH_FLAG,
  DISPATCH_TOOL_NAMES,
  dispatchToolDefinitions,
  runDispatchTool,
  dispatchOn,
  modelView,
};
