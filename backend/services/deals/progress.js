'use strict';

/**
 * What Pantopus is doing, on a row of Taken care of and on its page (docs/product/deal-agent/17-founder-review.md, 3.1): "12 listings checked · 3 matches
 * · Negotiating with 2 sellers · Best current total $230". Only what is on record. A number that isn't is left out, never worked out from something
 * else, and nothing is said for a row that couldn't be read. For its owner alone: a search shared with the home has a page of its own (household.js).
 *
 * "Checked" counts different listings or tasks that were really compared with the terms, once each. The job writes them down with a run of their own
 * (kind `deal_checked`): as marks that only tell one from another, because which ones they were is nobody's business later.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const standing = require('../ai/rules');
const compare = require('./compare');
const scope = require('./scope');
const words = require('./words');

const CHECKED = 'deal_checked';
const MOST_FACTS = 4;
const mark = (row, id) => createHash('sha256').update(`${row.id}:${id}`).digest('hex').slice(0, 12);

// ─── Written by the job ────────────────────────────────────────────────────

/**
 * Notes what a run compared: `ids`, and `hidden` for private ones. Answers what goes into the instruction with the run: { checked, checked_private,
 * compared_at }. Unwritten, the numbers stay as they were: less is said, never more.
 */
async function noted(row, { ids = [], hidden = [] }, now = Date.now()) {
  try {
    const { data, error } = await supabaseAdmin.from('AgentRequest').select('outcome').eq('rule_id', row.id).eq('kind', CHECKED).order('closed_at', { ascending: false }).limit(1000);
    if (error) throw new Error(error.message);
    const had = new Set((data || []).flatMap((run) => run.outcome?.marks || []));
    const hiddenBefore = (data || []).reduce((sum, run) => sum + (run.outcome?.hidden || 0), 0);
    const fresh = (list) => [...new Set(list.map((id) => mark(row, id)))].filter((one) => !had.has(one));
    const [open, closed] = [fresh(ids), fresh(hidden)];
    const count = open.length + closed.length;
    if (count) await standing.recordRun({ ...row, kind: CHECKED }, { ok: true, name: CHECKED, summary: `Checked ${count} more`, outcome: { count, hidden: closed.length, marks: [...open, ...closed] } });
    // From the runs, not from the instruction: it starts anew when its owner changes it, and what was checked stays checked.
    return { checked: had.size + count, checked_private: hiddenBefore + closed.length || null, compared_at: new Date(now).toISOString() };
  } catch (err) {
    logger.warn('deals.checked_not_noted', { ruleId: row.id, error: err.message });
    return {};
  }
}
/** The lowest whole price among what fits now, for a search that can say it. */
const bestOf = (fits) => { const totals = fits.map((item) => item.total).filter((total) => total != null); return totals.length ? Math.min(...totals) : null; };

// ─── Said on a row ─────────────────────────────────────────────────────────

const fact = (key, text) => ({ key, text });
const some = (count, text) => (count > 0 ? text : null);
const counted = (count, one, more = `${one}s`) => `${Number(count || 0).toLocaleString('en-US')} ${words.plural(count, one, more)}`;
const said = (headline, list, asOf) => { const facts = list.filter((one) => one?.text).slice(0, MOST_FACTS); return facts.length ? { headline, facts, as_of: asOf } : null; };

function forBuyer({ config }, { title, open }) {
  return said(`Finding your ${words.lower(title.replace(/^One /, ''))}`, [
    fact('checked', some(config.checked, `${counted(config.checked, 'listing')} checked`)), fact('matches', some(config.found, counted(config.found, 'match', 'matches'))),
    fact('talks', some(open, `Negotiating with ${counted(open, 'seller')}`)), fact('best', config.found && config.best_cents != null ? `Best current total ${words.dollars(config.best_cents)}` : null),
  ], config.compared_at || null);
}
function forHelper({ config }, { open, yeses }) {
  return said('Finding work for you', [
    fact('checked', some(config.checked, `${counted(config.checked, 'job')} checked`)), fact('matches', some(config.found, counted(config.found, 'match', 'matches'))),
    fact('talks', some(open, `Negotiating with ${counted(open, 'poster')}`)), fact('yeses', some(yeses, `${counted(yeses, 'offer')} waiting for ${yeses === 1 ? 'its poster' : 'their posters'}`)),
  ], config.compared_at || null);
}
/** `best`: the bid it would recommend now, by the poster's own terms, or null. `whole`: it covers everything the task asks for. */
function forPoster(gig, { responded, open, best, whole = false, now }) {
  return said(gig.title, [
    fact('responded', some(responded, `${counted(responded, 'helper')} responded`)), fact('talks', some(open, `Negotiating with ${counted(open, 'helper')}`)), fact('best', best ? `Best${whole ? ':' : ' that fits'} ${words.dollars(Math.round(Number(best.bid_amount) * 100))}${whole ? ', everything you asked for' : ''}` : null),
  ], new Date(now).toISOString());
}
function forSeller(listing, { answered, waiting, open, best, now }) {
  return said(`Selling your ${words.lower(listing.title)}`, [
    fact('answered', some(answered, `${counted(answered, 'question')} answered`)), fact('offers', some(waiting, counted(waiting, 'offer'))),
    fact('talks', some(open, `Negotiating with ${counted(open, 'buyer')}`)), fact('best', best ? `Best offer that fits ${words.dollars(best)}` : null),
  ], new Date(now).toISOString());
}

/** What a poster's rows need beside what they have: Map(rule id → { responded, best, whole }). A task that can't be read has none. */
async function posters(rows, gigOf, now = Date.now()) {
  const out = new Map();
  await Promise.all(rows.filter((row) => row.enabled && gigOf.get(row.config.gig_id)?.status === 'open').map(async (row) => {
    try {
      const gig = await compare.readGig(row.config.gig_id);
      const bids = compare.shown(await require('../gigBidList').load(gig, { whole: true })).filter((bid) => !(Date.parse(bid.expires_at) <= now));
      const best = bids.length ? compare.pick(gig, bids, row.config, { now, out: await compare.unavailable(gig, bids) }).bid : null;
      const asked = scope.asked(gig);
      out.set(row.id, { responded: new Set(bids.map((bid) => bid.user_id)).size, best, whole: Boolean(best && asked.length) && asked.every((item) => ['included', 'poster'].includes(scope.answerOf(best, item.key))) });
    } catch (err) { logger.warn('deals.progress_unread', { ruleId: row.id, error: err.message }); }
  }));
  return out;
}
/** The same for sellers of public listings: Map(rule id → { answered, best }). */
async function sellers(rows, listingOf) {
  const out = new Map();
  await Promise.all(rows.filter((row) => row.enabled && row.config.listing_id && listingOf.get(row.config.listing_id)?.status === 'active').map(async (row) => {
    try {
      const inbox = require('./items/inbox');
      const listing = listingOf.get(row.config.listing_id);
      const [measured, answers] = await Promise.all([inbox.measured(listing, row.config), supabaseAdmin.from('ListingQuestion').select('fact_key').eq('listing_id', listing.id).eq('fact_state', 'answered').limit(1000)]);
      if (answers.error) throw new Error(answers.error.message);
      const [best] = inbox.rank(measured.filter((one) => one.current && one.reaches && one.inTime), row.config.strategy);
      // One answer to several people is one question answered.
      out.set(row.id, { answered: new Set((answers.data || []).map((one) => one.fact_key)).size, best: best?.said.total_cents || null });
    } catch (err) { logger.warn('deals.progress_unread', { ruleId: row.id, error: err.message }); }
  }));
  return out;
}

module.exports = { CHECKED, noted, bestOf, forBuyer, forHelper, forPoster, forSeller, posters, sellers };
