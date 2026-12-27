'use strict';

/**
 * Who a neighborhood mail campaign reaches (Wave E, E-PR2): one definition in SQL, shared by the reach estimate
 * (reach.js) and the dispatcher (dispatch.js) so the number a business is shown and the homes that get the piece can
 * never drift apart.
 *
 * A home is in the audience when it is inside the campaign's ring or ZIP codes, is available (not archived, merged,
 * frozen or disputed), and has at least one resident whose address is proven: the same rule as the Home drawer
 * (utils/homeMailAccess: MAIL_PROVEN_SOURCES). An instant claim, probation or a provisional state never counts.
 *
 * Verification expiry (address.enforce_verification_expiry) is not checked here: a home whose only proof went stale
 * may get a row, but nobody can open its drawer until they re-verify, so nobody sees the piece.
 */

const { MAIL_PROVEN_SOURCES } = require('../../utils/homeMailAccess');
const { DEFAULT_MAX_OFFERS_PER_WEEK, FEEDBACK_REST_DAYS } = require('./constants');
const categories = require('./categories');

const PROVEN_SOURCES_SQL = MAIL_PROVEN_SOURCES.map((s) => `'${s}'`).join(', ');

/** A resident (not a guest or a service provider) whose proven, current occupancy opens the Home's mail. */
function provenResident(alias = 'ho') {
  return `${alias}.is_active = true
    AND ${alias}.verification_status = 'verified'
    AND ${alias}.verification_source IN (${PROVEN_SOURCES_SQL})
    AND COALESCE(${alias}.role_base::text, ${alias}.role, '') NOT IN ('guest', 'service_provider')
    AND (${alias}.start_at IS NULL OR ${alias}.start_at <= now())
    AND (${alias}.access_start_at IS NULL OR ${alias}.access_start_at <= now())
    AND (${alias}.end_at IS NULL OR ${alias}.end_at > now())
    AND (${alias}.access_end_at IS NULL OR ${alias}.access_end_at > now())`;
}

/** Numbered parameters, collected as the SQL is built. */
function params() {
  const values = [];
  return {
    values,
    add(value) {
      values.push(value);
      return `$${values.length}`;
    },
  };
}

/**
 * The WHERE clause for the homes in a campaign's audience (table alias `h`).
 * @param {object} target  { audience_mode, lat, lng, radius_meters, zipcodes, audience_segment, business_user_id }
 */
function audienceWhere(target, p) {
  const clauses = [
    "h.home_status NOT IN ('archived', 'merged')",
    "h.security_state::text NOT IN ('frozen', 'frozen_silent', 'disputed')",
    `EXISTS (SELECT 1 FROM "HomeOccupancy" ho WHERE ho.home_id = h.id AND ${provenResident('ho')})`,
  ];
  if (target.audience_mode === 'zipcodes') {
    clauses.push(`left(h.zipcode, 5) = ANY(${p.add(target.zipcodes)}::text[])`);
  } else {
    const center = `ST_SetSRID(ST_MakePoint(${p.add(target.lng)}, ${p.add(target.lat)}), 4326)::geography`;
    clauses.push(`ST_DWithin(h.location, ${center}, ${p.add(target.radius_meters)})`);
  }
  const business = () => p.add(target.business_user_id);
  // Someone at the home the business already knows (never a customer who asked to be forgotten).
  const knownCustomer = () => `EXISTS (SELECT 1 FROM "BusinessCustomer" bc
      JOIN "HomeOccupancy" hc ON hc.user_id = bc.user_id AND hc.home_id = h.id AND hc.is_active = true
      WHERE bc.business_user_id = ${business()}::uuid AND bc.hidden_at IS NULL)`;
  if (target.audience_segment === 'new_movers_90d') {
    clauses.push(`EXISTS (SELECT 1 FROM "HomeOccupancy" hn WHERE hn.home_id = h.id AND ${provenResident('hn')}
      AND COALESCE(hn.start_at, hn.created_at) >= now() - interval '90 days')`);
  } else if (target.audience_segment === 'non_customers') {
    clauses.push(`NOT ${knownCustomer()}`);
  } else if (target.audience_segment === 'returning_customers') {
    clauses.push(knownCustomer());
  }
  return clauses.join('\n    AND ');
}

/**
 * Why a home in the audience gets nothing, or NULL when it does (table aliases `h` and `p`, the home's
 * HomeMailPreferences). Checked in this order:
 *   household_off     the household turned local offers off
 *   business_blocked  the household stopped offers from this business
 *   category          the household chose kinds of business (categories.js: the fixed, listed keys) and the
 *                     business's own categories fold into none of them
 *   weekly_cap        the household already has its week's offers (rolling 7 days before this delivery)
 *   cooldown          this business reached the home in the last 14 days
 *   asked_for_fewer   the home said "Not for me" or "Fewer like this" of one of its pieces lately (FEEDBACK_REST_DAYS)
 *   already_customer  the piece is for new customers, and the home said it is one already, even one that only pays in cash.
 *                     Like the one above it is left out here, not of the audience: a reach number never moves for it
 *   personal_off      every proven resident turned ads off, stopped this business for themselves, or is blocked with it
 *                     (a block either way)
 * @param {object} ctx  { business_user_id, categories (the business's own, free text), campaign_id, audience_segment,
 *                        cap_window_start, cooldown_window_start }
 */
function suppressionCase(ctx, p) {
  const business = p.add(ctx.business_user_id);
  const campaign = p.add(ctx.campaign_id || null);
  const otherDelivery = `d.home_id = h.id AND d.status <> 'suppressed'
        AND (${campaign}::uuid IS NULL OR d.campaign_id <> ${campaign}::uuid)`;
  return `CASE
      WHEN p.allow_local_offers = false THEN 'household_off'
      WHEN ${business}::uuid = ANY(COALESCE(p.blocked_business_ids, '{}'::uuid[])) THEN 'business_blocked'
      WHEN COALESCE(p.preferred_categories, '{}'::text[]) && ${p.add(categories.KEYS)}::text[]
        AND NOT (p.preferred_categories && ${p.add(categories.groupsOfBusiness(ctx.categories))}::text[]) THEN 'category'
      WHEN (SELECT count(*) FROM "CampaignDelivery" d WHERE ${otherDelivery}
        AND d.deliver_at >= ${p.add(ctx.cap_window_start)}::timestamptz)
        >= COALESCE(p.max_offers_per_week, ${DEFAULT_MAX_OFFERS_PER_WEEK}) THEN 'weekly_cap'
      WHEN EXISTS (SELECT 1 FROM "CampaignDelivery" d WHERE ${otherDelivery}
        AND d.business_user_id = ${business}::uuid
        AND d.deliver_at >= ${p.add(ctx.cooldown_window_start)}::timestamptz) THEN 'cooldown'
      WHEN EXISTS (SELECT 1 FROM "CampaignDelivery" d WHERE d.home_id = h.id AND d.business_user_id = ${business}::uuid
        AND d.feedback IN ('not_for_me', 'fewer') AND d.feedback_at >= now() - interval '${FEEDBACK_REST_DAYS} days') THEN 'asked_for_fewer'
      WHEN ${p.add(ctx.audience_segment || 'all')}::text = 'non_customers' AND EXISTS (SELECT 1 FROM "CampaignDelivery" d
        WHERE d.home_id = h.id AND d.business_user_id = ${business}::uuid AND d.feedback = 'already_customer') THEN 'already_customer'
      WHEN NOT EXISTS (SELECT 1 FROM "HomeOccupancy" hr
        LEFT JOIN "MailPreferences" mp ON mp.user_id = hr.user_id
        WHERE hr.home_id = h.id AND ${provenResident('hr')}
        AND mp.receive_ads IS DISTINCT FROM false
        AND NOT (${business}::text = ANY(COALESCE(mp.blocked_senders, '{}'::text[])))
        AND NOT EXISTS (SELECT 1 FROM "UserBlock" ub
          WHERE (ub.blocker_user_id = hr.user_id AND ub.blocked_user_id = ${business}::uuid)
             OR (ub.blocker_user_id = ${business}::uuid AND ub.blocked_user_id = hr.user_id))) THEN 'personal_off'
      ELSE NULL
    END`;
}

module.exports = { provenResident, params, audienceWhere, suppressionCase };
