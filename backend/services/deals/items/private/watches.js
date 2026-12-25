'use strict';

/**
 * A quiet heads-up (Demand Watch, services/dispatch/goods/wants.js) that its owner gave to a goal ("Find it for me"), as a saved search can be
 * (docs/product/deal-agent/08-private-matches-contract.md, section 4). It stays an alert and stays where it is: while the goal looks, the goal
 * tells, and once the goal is met the watch ends. It still speaks for a thing the goal can't be sure of, so that nothing is missed for having
 * asked for more. No watch becomes a goal by itself.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const logger = require('../../../../utils/logger');
const { privateOn } = require('../../switches');
const people = require('../../../dispatch/goods/people');
const matching = require('../../../dispatch/goods/matching');
const find = require('./find');
const wants = () => require('../../../dispatch/goods/wants');

/**
 * The watches among these that stay silent about this thing, because a running goal of the same person looks after them: a Set of ids. Unread, the
 * heads-up goes out as ever. `item`: the thing that came up; `places`: Map(home id → its place), as wants.js has them.
 */
async function lookedAfter(watches, item, places) {
  if (!watches.length) return new Set();
  const { data, error } = await supabaseAdmin.from('AgentRule').select('id, user_id, config').eq('kind', 'deal').eq('enabled', true).eq('config->>role', 'buyer')
    .not('config->>watch_id', 'is', null).in('user_id', [...new Set(watches.map((watch) => watch.origin_user_id))].slice(0, 200)).gt('ends_at', new Date().toISOString());
  if (error) logger.warn('deals.watch_goals_unread', { error: error.message });
  const out = new Set();
  for (const rule of data || []) {
    const watch = watches.find((one) => one.id === rule.config.watch_id && one.origin_user_id === rule.user_id);
    // Without the switch the goal doesn't see private things, so the heads-up speaks for itself.
    if (!watch || !(await privateOn(rule.user_id))) continue;
    const [home, place] = [watch.home_id, item.home_id].map((id) => places.get(people.key(id)));
    if (find.fitOf(rule, item, { miles: matching.coarseMiles(home?.point, place?.point), place }) !== 'ask') out.add(watch.id);
  }
  return out;
}

/** What a watch already says, for a goal that starts from it, or null when it isn't this person's or is over. */
async function termsOf(userId, id) {
  const watch = await wants().ownWant(id, userId).catch((err) => { if (err.code === 'NOT_FOUND') return null; throw err; });
  if (!watch || !['drafting', 'routing'].includes(watch.status)) return null;
  const { query, category = null, max_price_cents: most = null, radius_miles: miles } = watch.scope_packet.item_want;
  return { query, category, radius_miles: Math.min(50, Math.max(1, Math.round(Number(miles)))), limit_cents: most || null };
}

/** The goal is met: its watch ends with it, and any other that was for the same thing. Never throws: what was bought stands. */
async function met(row, thing) {
  try {
    if (await privateOn(row.user_id)) await wants().met(row.user_id, { wantId: row.config.watch_id || null, thing });
  } catch (err) {
    logger.warn('deals.watch_not_ended', { ruleId: row.id, error: err.message });
  }
}

module.exports = { lookedAfter, termsOf, met };
