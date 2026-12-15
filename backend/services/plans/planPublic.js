'use strict';

/**
 * GET /api/public/plans/:id, for the signed-out share page (board W1).
 *
 * The plan's public card without anything about a viewer and without any point
 * at all (the page draws an illustration, not a map): no host user id, no
 * distance, no exact time or place for a playdate. A playdate answers only
 * { kind: "playdate", city }. Plans exist publicly only while their host has
 * the `plans` flag (and `plans_playdates` for a playdate), so a share link from
 * a pilot tester works for the friends they invite.
 *
 * A private plan (Plan.audience 'invited') answers only { private: true }, unless the
 * page carries a live invitation to it: then the same card, with `private: true`.
 *
 * Plans for the holidays (H1, planGuests.js), while the plan's host has plans_guest_answers: the open link (`open`)
 * and a guest's own key (`guest`) are ways in too, and the answer adds `answer` (the form, and the guest's own
 * answer) and `for_guest` (the place, the note for people in and who is going: only with the key, while the guest
 * is in). A removed guest's key answers `removed: true` and nothing about the plan.
 */

const { isFeatureEnabled } = require('../featureFlagService');
const planService = require('./planService');
const { canReadPostModeration } = require('../pulse/readAccess');

const NOBODY = '00000000-0000-0000-0000-000000000000';

function anonymousViewer() {
  return {
    id: NOBODY,
    role: null,
    verified: false,
    seesPlaydates: false,
    playdatesFlag: false,
    homes: [],
    savedPlaces: [],
    gps: null,
    locations: [],
    origin: null,
    blockedUserIds: new Set(),
    mutedUserIds: new Set(),
    hiddenPostIds: new Set(),
  };
}

/**
 * @param {string} postId
 * @param {{ inviteToken?: string }} [opts]  the page's `?invite=`: a private plan shows its card only to someone
 *   holding a live invitation to it. Anyone else with its link learns one thing, that it is private.
 */
async function publicPlan(postId, { inviteToken = null, openToken = null, guestKey = null } = {}) {
  if (!planService.isUuid(postId)) return null;
  const plan = await planService.loadPlanRow(postId);
  if (!plan || !plan.post || !canReadPostModeration(plan.post, null)) return null;
  const planGuests = require('./planGuests');
  // H1: only with a secret on the page, and only while the host has the switch; otherwise today's answer.
  const guests = (inviteToken || openToken || guestKey) && planGuests.takesAnswers(plan)
    && (await isFeatureEnabled('plans', plan.host_user_id)) && (await planGuests.switchFor(plan.host_user_id))
    ? await planGuests.forPage(plan, { inviteToken, openToken, guestKey })
    : null;
  // A removed guest's key: on a private plan nothing about it; a public plan's card is everyone's anyway.
  if (guests?.removed && plan.audience === 'invited') return { private: true, removed: true };
  // An invitation while picking (08-extras section 2): the page names no date, "Picking a date" where it shows.
  const planDates = require('./planDates');
  const picking = (await planDates.invitesWhilePicking(plan)) ? { time_text: planDates.PICKING_TEXT } : {};
  if (plan.audience === 'invited' && guests?.live) {
    // The card even once the plan is over or cancelled, so the page can say so.
    const viewer = anonymousViewer();
    const ctx = await planService.loadCardContext([plan], viewer);
    return { ...publicCard(planService.buildCard(plan, viewer, ctx)), ...picking, private: true, answer: guests.answer, for_guest: guests.for_guest };
  }
  if (plan.audience === 'invited') {
    if (plan.status !== 'open' || !(await isFeatureEnabled('plans', plan.host_user_id))) return null;
    if (!(await require('./planInvites').isLiveToken(postId, inviteToken))) return { private: true };
    if (plan.kind === 'playdate') return { kind: 'playdate', city: plan.city || null, private: true };
    const viewer = anonymousViewer();
    const ctx = await planService.loadCardContext([plan], viewer);
    return { ...publicCard(planService.buildCard(plan, viewer, ctx)), ...picking, private: true };
  }
  if (plan.post.read_scope != null
    && (plan.post.read_scope !== 'public' || plan.post.allow_external_share === false)) return null;
  if (!(await isFeatureEnabled('plans', plan.host_user_id))) return null;
  // A business's plan has a public page only while the business may host: verified with a published page, and
  // with the switch on (plan.business, attached by loadPlanRow). Its session for kids needs the kids' switch too.
  if (plan.business_user_id) return publicBusinessPlan(plan);
  if (plan.kind === 'playdate') {
    if (!(await isFeatureEnabled('plans_playdates', plan.host_user_id))) return null;
    return { kind: 'playdate', city: plan.city || null };
  }

  const viewer = anonymousViewer();
  const ctx = await planService.loadCardContext([plan], viewer);
  const card = publicCard(planService.buildCard(plan, viewer, ctx));
  // An email or text invitation to a public plan, answered in a browser (H1).
  if (guests?.removed) return { ...card, removed: true };
  return guests?.live ? { ...card, answer: guests.answer, for_guest: guests.for_guest } : card;
}

/** What anyone, signed out, may read of a plan's card: the area, never a point, the place or the people. */
function publicCard(card) {
  return {
    id: card.id,
    kind: card.kind,
    title: card.title,
    about: card.about,
    starts_at: card.starts_at,
    ends_at: card.ends_at,
    starts_on: card.starts_on,
    day_part: card.day_part,
    timezone: card.timezone,
    area: { label: card.area.label, city: card.area.city, precision: card.area.precision },
    place_kind: card.place_kind,
    host: {
      display_name: card.host.display_name,
      avatar_url: card.host.avatar_url,
      verified_address: card.host.verified_address,
      plans_hosted: card.host.plans_hosted,
    },
    spots: card.spots,
    going_count: card.going_count,
    spots_left: card.spots_left,
    is_full: card.is_full,
    waitlist_count: card.waitlist_count,
    details: card.details,
    join_requirement: card.join_requirement,
    state: card.state,
    asking_closes_at: card.asking_closes_at,
    share_url: card.share_url,
    // A repeating plan: how often, and its last date ("Every Tue and Thu", "2027-02-04"). Null otherwise.
    repeat: card.repeat ? { text: card.repeat.text, short: card.repeat.short, last_on: card.repeat.last_on } : null,
    // The occasion that started it (H3), while its host has the switch: the tag reads its name.
    ...(card.occasion ? { occasion: card.occasion } : {}),
  };
}

/**
 * The signed-out card of a business's plan (board D6): the same card, plus the business, what it calls the plan,
 * and the place by name and street address, which is the business's own. A business's session for kids is a
 * public class, so it gets the whole card where a neighbor's playdate gets only its city. No price yet: a
 * business's plan is free until paid spots are built (`price: null`).
 */
async function publicBusinessPlan(plan) {
  const business = plan.business;
  if (!business || !business.ok) return null;
  if (plan.kind === 'playdate' && !business.kids_ok) return null;
  const viewer = anonymousViewer();
  const ctx = await planService.loadCardContext([plan], viewer);
  const card = planService.buildCard(plan, viewer, ctx);
  return {
    ...publicCard(card),
    business: card.business ? {
      name: card.business.name,
      avatar_url: card.business.avatar_url,
      verified: card.business.verified,
      page_url: card.business.page_url,
      plans_hosted: card.business.plans_hosted,
    } : null,
    label: card.label,
    label_text: card.label_text,
    place: card.place ? { name: card.place.name, address: card.place.address } : null,
    price: card.price,
    ...(card.price ? { guest_checkout: { available: require('./planGuestSpots').takesGuests(plan) && require('../guestCheckout').available() } } : {}),
  };
}

module.exports = { publicPlan };
