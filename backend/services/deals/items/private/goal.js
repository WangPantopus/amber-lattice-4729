'use strict';

/**
 * "Sell with Pantopus" for a private thing (docs/product/deal-agent/08-private-matches-contract.md, section 8): it compares the offers by its owner's own
 * strategy and says which it would accept. The same rules as for a listing (items/goals.js, items/inbox.js), on the thing as Dispatch has it.
 * It never negotiates, because a private offer has no counter, and never says yes. The lowest price under which Dispatch turns an offer
 * away is another thing, and stays its owner's to set there.
 */

const goodsItems = require('../../../dispatch/goods/items');
const goodsOffers = require('../../../dispatch/goods/offers');
const scope = require('../../../dispatch/goods/scope');
const store = require('../../../dispatch/store');
const supabaseAdmin = require('../../../../config/supabaseAdmin');
const words = require('../../words');
const facts = require('../facts');
const ranking = require('../inbox');
const { asItem } = require('./find');
const { zoneOf, MODES } = require('./inbox');

const OVER = { confirmed: 'sold', recorded: 'sold', cancelled: 'archived', refunded: 'archived', unfilled: 'archived', drafting: 'draft' };
/** A private thing as the rules for a seller's goal read a listing. Only in memory. */
function asSold(row) {
  const promised = row.accepted_fulfiller_id || row.scope_packet?.deal;
  return {
    ...asItem(row), user_id: row.origin_user_id, status: OVER[row.status] || (goodsItems.OPEN.includes(row.status) && !promised ? 'active' : 'pending_pickup'), facts_version: Number(row.scope_packet?.terms?.version) || 1,
    handoff: { pickup: { windows: require('./audience').fromWeekly(row.scope_packet?.terms?.pickup_windows) }, delivery: null, loading: null, zone: zoneOf(row) },
  };
}
/** One of this person's private things for sale, or null. */
async function ownThing(userId, id) {
  const row = await store.readDispatch(id);
  return row && row.origin_user_id === userId && scope.isOffer(row) && MODES.includes(row.route_mode) ? row : null;
}

/** What the rows of these goals are about: { things: Map(id → as a listing), offers: [{ listing_id, buyer_id, status, expires_at }] }. */
async function readFor(rows) {
  const ids = rows.map((row) => row.config.private_id);
  if (!ids.length) return { things: new Map(), offers: [] };
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').in('id', ids).eq('dispatch_kind', 'item');
  if (error) throw new Error(`Private things of deals read failed: ${error.message}`);
  const own = new Map(rows.map((row) => [row.config.private_id, row.user_id]));
  const mine = (data || []).filter((row) => row.origin_user_id === own.get(row.id) && scope.isOffer(row));
  const invites = await store.invitesOf(mine.map((row) => row.id));
  return {
    things: new Map(mine.map((row) => [row.id, asSold(row)])),
    offers: mine.flatMap((row) => invites.filter((invite) => invite.dispatch_id === row.id && (invite.status === 'accepted' || (invite.status === 'quoted' && !goodsOffers.lapsed(invite))))
      .map((invite) => ({ id: invite.id, listing_id: row.id, buyer_id: invite.candidate_id, status: invite.status === 'accepted' || row.scope_packet.deal?.invite_id === invite.id ? 'accepted' : 'pending', expires_at: invite.expires_at }))),
  };
}

/**
 * The offers in this owner's order, with why one stands out: { list, recommendation, no_pick }. `list`: [{ invite, view }] from private/inbox.js; `terms`:
 * the running instruction's, or null for the most money first.
 */
function ranked(row, list, terms, now) {
  if (!terms) return { list, recommendation: null, no_pick: null };
  const waiting = list.filter((one) => one.view.status === 'pending');
  const measured = waiting.map(({ invite, view }) => {
    const net = view.money?.net_cents ?? view.total_cents;
    return { ...ranking.measure({ id: invite.id, created_at: invite.sent_at, amount: view.total_cents / 100, terms: view.terms }, terms, { pct: 0, fixed_cents: 0 }), net, reaches: !terms.min_net_cents || net >= terms.min_net_cents, current: true };
  });
  const found = ranking.pick(measured, terms, { noun: facts.nounOf(asItem(row)), zone: zoneOf(row), now });
  const place = new Map(ranking.rank(measured, terms.strategy).map((one, i) => [one.offer.id, i]));
  const of = new Map(measured.map((one) => [one.offer.id, one]));
  const noted = waiting.sort((a, b) => place.get(a.invite.id) - place.get(b.invite.id)).map(({ invite, view }) => {
    const one = of.get(invite.id);
    return { invite, view: { ...view, why: found.best?.offer.id === invite.id ? found.why : null, note_line: !one.reaches ? `Under your ${words.dollars(terms.min_net_cents)} minimum after fees.` : !one.inTime ? 'Later than you want it gone.' : null } };
  });
  return { list: [...list.filter((one) => one.view.status !== 'pending'), ...noted], recommendation: found.best ? { offer_id: found.best.offer.id, title: 'Why I’d accept', line: found.why } : null, no_pick: found.best ? null : found.none };
}

module.exports = { asSold, ownThing, readFor, ranked };
