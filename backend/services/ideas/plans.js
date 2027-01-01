'use strict';

/**
 * Plans nearby for one idea, by the Plans tab's own rules: who may read one, blocks, mutes, what the person hid, and
 * whether they may ask to join (planService). Never a private plan, a neighbor's playdate, an online plan or one still
 * picking its date, and never for someone signed out: no list of plans nearby is open to strangers.
 */

const { isFeatureEnabledOrThrow } = require('../featureFlagService');
const planService = require('../plans/planService');
const rules = require('../plans/planRules');
const { loadViewer, lookingFrom } = require('../plans/planViewer');
const { clip } = require('../ai/assistantKit');
const { dayAndTime, inZone, capital } = require('../ai/plainTimes');
const { gridBox, metersBetween } = require('./where');
const { earliest } = require('./words');

// How far, as closely as Plans says it to anyone who isn't in.
const FAR = { under_1_mi: 'less than a mile', about_1_mi: 'about 1 mile', about_2_mi: 'about 2 miles', about_3_mi: 'about 3 miles', about_5_mi: 'about 5 miles' };
const MOST = 40;

/** Is Plans on for this person? Throws when that can't be read. */
const plansOn = (user) => isFeatureEnabledOrThrow('plans', { id: user.id, role: user.role || null });

/**
 * Plans the person may ask to join, starting between `from` and `to`, soonest first. `reader`: who they are to Plans, from a
 * caller that loads it anyway (needsYouToday.js).
 * @returns {Promise<Array<{ at: DateTime, friend: boolean, idea: object }>>}
 */
async function plansToJoin({ user, where, now, from, to, reader = null }) {
  if (!user || !(await plansOn(user))) return [];
  // A location they just gave counts as Plans' own fresh fix: it lets them ask to join what is near it.
  const here = where.basis === 'here' ? { ...where.point, timestamp: new Date().toISOString() } : null;
  const [viewer, graph] = await Promise.all([
    // The four things the Plans routes hear from apps that draw every kind of plan, as in needsYouToday.js.
    reader && !here ? reader().then((viewer) => lookingFrom(viewer, where.point))
      : loadViewer({ id: user.id, role: user.role || null, plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true }, { gps: here, point: where.point }),
    planService.connectionIdsByUser([user.id]),
  ]);
  const friends = graph.get(String(user.id)) || new Set();
  const rows = await planService.queryOpenPlansInBox(gridBox(where.point, rules.LIST_RADIUS_METERS), {
    scopeAccess: viewer.scopeAccess, biz: viewer.biz, more: viewer.more, online: false,
  });
  const near = rows.filter((plan) => {
    const at = Date.parse(planService.startsAt(plan));
    const area = planService.areaPoint(plan);
    return plan.kind !== 'playdate' && !(plan.date_options && !plan.date_options.picked) && planService.isVisibleTo(plan, viewer)
      && at >= from.toMillis() && at <= to.toMillis() && area && metersBetween(where.point, area) <= rules.LIST_RADIUS_METERS;
  }).sort((a, b) => Date.parse(planService.startsAt(a)) - Date.parse(planService.startsAt(b))).slice(0, MOST);
  const ctx = await planService.loadCardContext(near, viewer);
  return near.map((plan) => ({ plan, card: planService.buildCard(plan, viewer, ctx) }))
    .filter(({ card }) => card.viewer.role === 'none' && !card.viewer.request_status && card.viewer.can_ask && card.starts_at)
    .map(({ plan, card }) => {
      const at = inZone(card.starts_at, where.timeZone);
      const host = clip(card.business?.name || card.host.display_name, 40);
      const friend = !card.business && friends.has(String(card.host.user_id));
      const far = FAR[rules.distanceBandFromMeters(metersBetween(where.point, planService.areaPoint(plan)))];
      const link = `pantopus://plans/${card.id}`;
      return {
        at, friend,
        idea: {
          id: `plan:${card.id}`, kind: 'plan', look: 'people', title: clip(card.title, 90),
          line: `${capital(dayAndTime(at, now))}${far ? `, ${far} ${where.basis === 'home' ? 'from home' : 'away'}` : ''}`,
          facts: [
            !host ? null : friend || card.business ? `${host} is hosting` : `${host} is hosting. You're not connected yet.`,
            card.going_count > 0 ? `${card.going_count} going, room for ${card.spots_left} more` : `Room for ${card.spots_left}`,
          ].filter(Boolean),
          source: null, starts_at: at.toUTC().toISO(), hide_after: earliest(now.plus({ hours: 1 }), at, inZone(card.asking_closes_at, where.timeZone)), link,
          actions: [{ kind: 'open', label: 'See the plan', style: 'filled', link }],
        },
      };
    });
}

module.exports = { plansToJoin, plansOn };
