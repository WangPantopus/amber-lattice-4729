'use strict';

/**
 * A private look back, by week or month (docs/product/deal-agent/17-founder-review.md, 3.3, drawing 86): purchases completed, things sold, what was
 * received, work done. For this person alone; worked out when it is opened and stored nowhere. Only what is over and stands: nothing that was canceled,
 * given back or is still being looked at. Never "you saved", and never a word about a limit: "Asked $275 with delivery, agreed on $230" only where the
 * other side's own offer and the final price are both on record, for the same thing and the same delivery.
 *
 * Questions that a confirmed fact answered by itself aren't written down anywhere today, so they aren't counted.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { payeeKeeps, KEPT_COLUMNS } = require('../walletSettlementService');
const { DealError, dealsOn, itemDealsOn, OFF } = require('./switches');
const badges = require('./badge');
const facts = require('./items/facts');
const words = require('./words');

const MOST = 200;
const SHOWN = 20;
const GOOD = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred'];
const cents = (dollars) => Math.round(Number(dollars) * 100);

async function read(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what} read failed: ${error.message}`);
  return data || [];
}
/** The time it is about, by this person's clock: { from, to, title, period, of }. */
function spanOf({ period = 'month', of = null }, now) {
  const unit = period === 'week' ? 'week' : 'month';
  const at = of ? DateTime.fromISO(of, { zone: now.zoneName }) : now;
  if (!at.isValid || at > now) throw new DealError(400, 'PERIOD_INVALID', 'That time isn’t over yet, or isn’t a date.');
  const from = at.startOf(unit);
  return { period: unit, of: from.toISODate(), from, to: from.plus({ [unit]: 1 }), title: unit === 'month' ? `Your ${from.toFormat('LLLL')} with Pantopus` : from.hasSame(now, 'week') ? 'Your week with Pantopus' : `Your week of ${from.toFormat('LLL d')}` };
}

const OFFER = 'id, listing_id, buyer_id, seller_id, amount, terms, completed_at, reversal, ending, ending_at, handover, final_item_cents, final_delivery_cents, final_fee_cents, payment_evidence, listing:listing_id(id, title, item_facts)';
/** Completed: 48 hours after "Paid", as its badge says, and neither given back nor looked at. */
const stands = (now) => (offer) => !offer.reversal && !(offer.handover?.problem && !offer.handover.problem.solved_at) && !(offer.ending === 'charged' && now.toMillis() - Date.parse(offer.ending_at) <= require('../marketplace/handover').SHOWN_MS);
const done = (query, span, column) => query.gte(column, span.from.toUTC().toISO()).lt(column, span.to.toUTC().toISO()).limit(MOST);

/** What the other side asked first, in a discussion of that same thing with the same delivery: Map(offer id → cents). */
async function askedFirst(offers, me) {
  const out = new Map();
  if (!offers.length) return out;
  const threads = await read(supabaseAdmin.from('DealThread').select('id, subject_id, opener_id, responder_id, steps:DealProposal(intent, revision, sender_id, terms)').eq('subject_kind', 'listing').in('subject_id', [...new Set(offers.map((offer) => offer.listing_id))]).limit(MOST), 'Discussions');
  for (const offer of offers) {
    const them = offer.buyer_id === me ? offer.seller_id : offer.buyer_id;
    const thread = threads.find((one) => one.subject_id === offer.listing_id && [one.opener_id, one.responder_id].includes(me) && [one.opener_id, one.responder_id].includes(them));
    const first = (thread?.steps || []).filter((step) => step.intent === 'proposal' && step.sender_id === them && step.terms?.handoff === offer.terms?.handoff).sort((a, b) => a.revision - b.revision)[0];
    if (first && offer.terms) out.set(offer.id, Number(first.terms.total_cents));
  }
  return out;
}

const count = (n, one, more) => `${n} ${words.plural(n, one, more)}`;
/** GET /api/ai/deals/recap?period=month&of=2026-12-01. `null` for `recap` when nothing was completed: then there is no card. */
async function recapFor(user, asked, now) {
  const [gigs, items] = await Promise.all([dealsOn(user), itemDealsOn(user)]);
  if (!gigs && !items) throw OFF.deals();
  const span = spanOf(asked, now);
  const [bought, sold, arranged, worked] = await Promise.all([
    items ? read(done(supabaseAdmin.from('ListingOffer').select(OFFER).eq('buyer_id', user.id).eq('status', 'completed'), span, 'completed_at'), 'Purchases') : [], items ? read(done(supabaseAdmin.from('ListingOffer').select(OFFER).eq('seller_id', user.id).eq('status', 'completed'), span, 'completed_at'), 'Sales') : [],
    gigs ? read(done(supabaseAdmin.from('Gig').select('id, title, price, accepted_by, payment_status, owner_confirmed_at').eq('user_id', user.id).eq('status', 'completed'), span, 'owner_confirmed_at'), 'Services') : [], gigs ? read(done(supabaseAdmin.from('Gig').select('id, title, payment_id, payment_status, owner_confirmed_at').eq('accepted_by', user.id).eq('status', 'completed'), span, 'owner_confirmed_at'), 'Work') : [],
  ]);
  const [buys, sales] = [bought.filter(stands(now)), sold.filter(stands(now))];
  // Work that was paid, and is neither given back nor disputed; a favor without a price counts as done.
  const fine = (gig) => !gig.payment_status || gig.payment_status === 'none' || GOOD.includes(gig.payment_status);
  const [services, jobs] = [arranged.filter(fine), worked.filter(fine)];
  const paid = new Map((jobs.length ? await read(supabaseAdmin.from('Payment').select(`id, ${KEPT_COLUMNS}`).in('id', jobs.map((gig) => gig.payment_id).filter(Boolean)).limit(MOST), 'Payments') : []).filter((one) => GOOD.includes(one.payment_status)).map((one) => [one.id, Math.max(0, payeeKeeps(one))]));
  const serviceCost = new Map((services.length ? await read(supabaseAdmin.from('Payment').select('gig_id, amount_total, payment_status').in('gig_id', services.map((gig) => gig.id)).in('payment_status', GOOD).limit(MOST), 'Payments') : []).map((one) => [one.gig_id, Number(one.amount_total)]));
  const names = services.length ? await require('../../utils/identityProfiles').localDisplayNames([...new Set(services.map((gig) => gig.accepted_by).filter(Boolean))]).catch(() => new Map()) : new Map();
  const first = await askedFirst([...buys, ...sales], user.id).catch((err) => { logger.warn('deals.recap_first_unread', { error: err.message }); return new Map(); });
  const total = (offer) => cents(offer.amount);
  // What a sale left them: by card after the fee, paid another way all of it.
  const left = (offer) => (offer.payment_evidence === 'confirmed' && offer.final_fee_cents != null ? total(offer) - offer.final_fee_cents : null);
  const [received, earned] = [sales.map(left).filter((one) => one != null).reduce((sum, one) => sum + one, 0), jobs.map((gig) => paid.get(gig.payment_id) || 0).reduce((sum, one) => sum + one, 0)];
  const agreed = (offer, side) => {
    const asked_ = first.get(offer.id);
    if (!asked_ || (side === 'buyer' ? asked_ <= total(offer) : asked_ >= total(offer))) return null;
    return `${side === 'buyer' ? 'Asked' : 'Offered'} ${words.dollars(asked_)}${offer.terms.handoff === 'delivery' ? ' with delivery' : ''}, agreed on ${words.dollars(total(offer))}`;
  };
  const kindOf = (offer) => offer.listing?.title || words.capital(facts.nounOf({ item_facts: offer.listing?.item_facts }) || 'thing');
  const badge = badges.badge('completed');
  const rows = [
    ...buys.map((offer) => ({ at: offer.completed_at, kind: 'bought', badge, title: `${kindOf(offer)} · ${total(offer) ? words.dollars(total(offer)) : 'Free'}`, line: agreed(offer, 'buyer'), link: `pantopus://listings/${offer.listing_id}` })),
    ...sales.map((offer) => ({ at: offer.completed_at, kind: 'sold', badge, title: `${kindOf(offer)} sold · ${total(offer) ? words.dollars(total(offer)) : 'Free'}`, line: [left(offer) != null ? `You received ${words.dollars(left(offer))}` : null, agreed(offer, 'seller')].filter(Boolean).join('. ') || null, link: `pantopus://listings/${offer.listing_id}/offers` })),
    ...services.map((gig) => ({ at: gig.owner_confirmed_at, kind: 'arranged', badge, title: `${gig.title}${serviceCost.has(gig.id) ? ` · ${words.dollars(serviceCost.get(gig.id))}` : ''}`, line: [names.get(String(gig.accepted_by)) || null, 'Completed'].filter(Boolean).join(' · '), link: `pantopus://gigs/${gig.id}` })),
    ...jobs.map((gig) => ({ at: gig.owner_confirmed_at, kind: 'worked', badge, title: gig.title, line: paid.has(gig.payment_id) ? `You received ${words.dollars(paid.get(gig.payment_id))}` : null, link: `pantopus://gigs/${gig.id}` })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const said = [
    buys.length ? { key: 'bought', text: count(buys.length, 'purchase completed', 'purchases completed') } : null, sales.length ? { key: 'sold', text: count(sales.length, 'thing sold', 'things sold') } : null, received ? { key: 'received', text: `${words.dollars(received)} received from your ${words.plural(sales.length, 'sale')}` } : null,
    services.length ? { key: 'arranged', text: count(services.length, 'job done for you', 'jobs done for you') } : null, jobs.length ? { key: 'worked', text: count(jobs.length, 'job done by you', 'jobs done by you') } : null, earned ? { key: 'earned', text: `${words.dollars(earned)} earned from your work` } : null,
  ].filter(Boolean);
  return { period: span.period, of: span.of, recap: rows.length ? { title: span.title, facts: said, happened: rows.slice(0, SHOWN), note: 'Only you see this.' } : null };
}

/** The row in Taken care of, "Your December ›": in the month after, and only when something was completed in it. Unread, there is none. */
async function rowFor(user, now) {
  const last = now.minus({ months: 1 }).startOf('month');
  const found = await recapFor(user, { period: 'month', of: last.toISODate() }, now);
  return found.recap ? { title: `Your ${last.toFormat('LLLL')}`, link: `pantopus://taken-care-of/recap?period=month&of=${found.of}` } : null;
}

module.exports = { recapFor, rowFor, spanOf };
