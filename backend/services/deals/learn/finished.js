'use strict';

/**
 * What this person finished on Pantopus, as plain choices of their own (docs/product/deal-agent/10-learning-contract.md, sections 3 and 4): a task
 * they had done or did, an item they bought or sold. One that was refunded, disputed or called off is not among them: it has a way of its
 * own, and what somebody liked can't be told from it. Nobody else's words, name, address or price is in here.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { canonicalGigCategory } = require('../../magicTaskService');
const { sizeOf, DAYPARTS } = require('../../../config/dealLearning');
const { KINDS } = require('../../../config/itemFacts');
const words = require('../words');
const places = require('../places');

const DAY_MS = 24 * 60 * 60 * 1000;
const MOST = 200;
const IDS_AT_ONCE = 100;
const GIG = `id, user_id, accepted_by, title, category, status, payment_id, requirements, estimated_duration, scheduled_start, time_window_start, owner_confirmed_at, updated_at, ${places.POINT_FIELDS}, bids:GigBid(user_id, status, starts_at)`;
const OFFER = 'id, listing_id, buyer_id, seller_id, terms, completed_at, reversal, listing:listing_id(id, title, category, item_facts)';
// A payment in one of these says that something went wrong, or isn't settled yet.
const TROUBLE = ['refund_pending', 'refunded_partial', 'refunded_full', 'disputed', 'canceled'];

/** The part of the day work began in, by the clock where it was, or null. */
function daypartOf(gig) {
  const start = (gig.bids || []).find((bid) => bid.user_id === gig.accepted_by && bid.starts_at)?.starts_at || gig.scheduled_start || gig.time_window_start;
  if (!start) return null;
  const { hour } = words.at(start, places.gigZone(gig));
  return Object.keys(DAYPARTS).find((id) => hour >= DAYPARTS[id].from && hour < DAYPARTS[id].to) || null;
}

async function tasks(userId, since) {
  const { data, error } = await supabaseAdmin.from('Gig').select(GIG).eq('status', 'completed').or(`user_id.eq.${userId},accepted_by.eq.${userId}`).gte('owner_confirmed_at', since).order('owner_confirmed_at', { ascending: false }).limit(MOST);
  if (error) throw new Error(`Finished tasks read failed: ${error.message}`);
  if (!data?.length) return [];
  // The payment that counts for a task is the one it names: an earlier one that was let go says nothing about how it went.
  const ids = data.map((gig) => gig.payment_id).filter(Boolean);
  // In hundreds: they stand in an address, which has an end.
  const parts = Array.from({ length: Math.ceil(ids.length / IDS_AT_ONCE) }, (_, i) => ids.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE));
  const read = await Promise.all(parts.map((part) => supabaseAdmin.from('Payment').select('id').in('id', part).in('payment_status', TROUBLE)));
  const failed = read.find((one) => one.error);
  if (failed) throw new Error(`Payments of finished tasks read failed: ${failed.error.message}`);
  const troubled = new Set(read.flatMap((one) => (one.data || []).map((row) => row.id)));
  return data.filter((gig) => !troubled.has(gig.payment_id)).map((gig) => {
    const poster = gig.user_id === userId;
    const category = canonicalGigCategory(gig.category) || gig.category;
    return {
      type: 'gig', id: gig.id, role: poster ? 'poster' : 'helper', at: gig.owner_confirmed_at, title: gig.title, category, daypart: poster ? daypartOf(gig) : null,
      includes: poster && Array.isArray(gig.requirements) ? gig.requirements.filter((item) => item.by !== 'poster').map((item) => item.key) : null, link: `pantopus://gigs/${gig.id}`,
    };
  });
}

async function sales(userId, since) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select(OFFER).eq('status', 'completed').is('reversal', null).or(`buyer_id.eq.${userId},seller_id.eq.${userId}`).gte('completed_at', since).order('completed_at', { ascending: false }).limit(MOST);
  if (error) throw new Error(`Finished sales read failed: ${error.message}`);
  return (data || []).filter((offer) => offer.listing).map((offer) => {
    const kind = KINDS[offer.listing.item_facts?.kind] ? offer.listing.item_facts.kind : null;
    return {
      type: 'offer', id: offer.id, role: offer.buyer_id === userId ? 'buyer' : 'seller', at: offer.completed_at, title: offer.listing.title, kind, category: kind ? KINDS[kind].category : offer.listing.category, size: sizeOf(kind),
      way: offer.terms?.handoff || null, loading: offer.terms?.loading || null, link: `pantopus://listings/${offer.listing_id}`,
    };
  });
}

/** Newest first, back to `days` days ago. Throws when any of it can't be read. */
async function finishedBy(userId, { days, now = Date.now() }) {
  const since = new Date(now - days * DAY_MS).toISOString();
  const [done, sold] = await Promise.all([tasks(userId, since), sales(userId, since)]);
  return [...done, ...sold].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

module.exports = { finishedBy, DAY_MS };
