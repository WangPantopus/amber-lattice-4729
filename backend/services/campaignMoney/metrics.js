'use strict';

/**
 * A campaign's numbers (Wave E, E-PR4).
 *
 * `rollupDirty` is the 60-second job: residents' opens, reads, clips and redemptions touch only their own
 * CampaignDelivery / OfferRedemption row and set `AdCampaign.metrics_dirty`; this adds them up into the campaign's
 * count columns, so the campaign row is never locked by a read.
 *
 * `metricsFor` is what the business sees. It is aggregate only: no home, person, address or timestamp of any one
 * read ever leaves here, and what fewer than 10 homes did is withheld (`null`, `suppressed: true`), and more is rounded down to
 * tens (cellsOf). The bill and the coupons the business took are its own records, so they are exact.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');
const { slotsOf } = require('./funding');
const { customerLines } = require('../returnedRefunds');
const resultsPage = require('./resultsPage');

const { must, money, K_ANON_MIN } = shared;

/**
 * The coupons that count as used though the whole sale went back: { count, booked_cents }, the second what bookings among them had paid.
 * Such a coupon is its home's again (offerRedemptions.giveBackFor), unless it had ended by then: it stays used for the home, and brought
 * the business nothing. One the bank took back in a dispute was used, and so was one on a booking of which only the deposit went back,
 * or an order whose gift card part the business kept.
 */
async function salesBack(campaignId) {
  const { readAllRows, readByIds } = require('../businessMoney/shared');
  const { onlyADepositBack } = require('../coupons/offerRedemptions');
  const rows = await readAllRows((from, to) => supabaseAdmin.from('OfferRedemption')
    .select('id, booking_id, payment:payment_id!inner(id, amount_total, tip_cents, payment_status, dispute_id, metadata)', { count: 'exact' })
    .eq('campaign_id', campaignId).eq('status', 'redeemed').is('verified_by_user_id', null)
    .eq('payment.payment_status', 'refunded_full').is('payment.dispute_id', null).order('id').range(from, to));
  const orders = await readByIds(rows.map((row) => row.id), (some) => supabaseAdmin.from('BusinessOrder').select('id, coupon_redemption_id, gift_card_id, gift_card_applied_cents')
    .in('coupon_redemption_id', some).eq('status', 'completed').gt('gift_card_applied_cents', 0));
  const gifts = await require('../businessCommerce/orderTender').refundedOf(orders);
  const kept = new Set(orders.filter((order) => (gifts.get(order.id) || 0) < order.gift_card_applied_cents).map((order) => order.coupon_redemption_id));
  const back = { count: 0, booked_cents: 0 };
  for (const { id, booking_id: booking, payment } of rows) {
    if (kept.has(id) || (booking && await onlyADepositBack({ ...payment, booking_id: booking }))) continue;
    back.count += 1;
    if (booking) back.booked_cents += Math.max(0, payment.amount_total - (payment.tip_cents || 0) - (Number(payment.metadata?.tax_cents) || 0));
  }
  return back;
}

const OPEN_ORDER = ['placed', 'accepted', 'preparing', 'ready'];
const PAYMENT_COLUMNS = 'id, amount_total, refunded_amount, amount_platform_fee, amount_processing_fee, tip_cents, payment_status, sold_type, dispute_id, dispute_status, transfer_completed_at, metadata';

/**
 * Paid with this campaign's coupons and no sale yet, or not surely one, in what those payments add to the counted sales:
 * { waiting, unsaid, unsettled }, each { count, cents }. `waiting` is still to be picked up; `unsaid` closed by the clock with nobody's
 * word that it was; `unsettled` is in dispute, on its way back, or taken for an order that ended. A coupon is used up when the shop
 * accepts, which confirms nothing. A booking has money of its own (`booked`), and a scan at the counter was somebody's word.
 */
async function notSoldYet(campaignId) {
  const { readAllRows, readByIds } = require('../businessMoney/shared');
  const tender = require('../businessCommerce/orderTender');
  const views = require('../businessCommerce/orderViews');
  const uses = await readAllRows((from, to) => supabaseAdmin.from('OfferRedemption').select(`id, order_total_cents, payment:payment_id!inner(${PAYMENT_COLUMNS})`, { count: 'exact' })
    .eq('campaign_id', campaignId).eq('status', 'redeemed').is('verified_by_user_id', null).is('booking_id', null).order('id').range(from, to));
  const orders = await readByIds(uses.map((use) => use.payment.id), (some) => supabaseAdmin.from('BusinessOrder')
    .select('id, status, pickup_proof, handed_over_by_user_id, accepted_at, completed_at, pickup_window_end_at, payment_id, subtotal_cents, discount_cents, tax_cents, tip_cents, total_cents, fulfillment_fee_cents, item_charges_cents, tax_terms, gift_card_id, gift_card_applied_cents')
    .in('payment_id', some));
  const orderOf = new Map(orders.map((order) => [order.payment_id, order]));
  const gifts = await tender.refundedOf(orders.filter((order) => order.gift_card_id && order.gift_card_applied_cents > 0));
  const out = { waiting: { count: 0, cents: 0 }, unsaid: { count: 0, cents: 0 }, unsettled: { count: 0, cents: 0 } };
  const partOf = (order, payment) => {
    if (tender.isUnsettled(payment)) return out.unsettled;
    // An invoice or a pay link is a sale once it is paid.
    if (!order) return null;
    if (OPEN_ORDER.includes(order.status)) return out.waiting;
    if (views.RELEASED.includes(order.status)) return out.unsettled;
    // One from before it was written down how it was picked up isn't known to be unconfirmed.
    return order.pickup_proof && views.unconfirmed(order) ? out.unsaid : null;
  };
  for (const { order_total_cents: total, payment } of uses) {
    const order = orderOf.get(payment.id) || null;
    const part = partOf(order, payment);
    if (!part) continue;
    // What mail_campaign_counts has counted of it, which is what comes off again: nothing, where all of it went back. A refund of an order
    // comes off its goods, by each means of payment; of an invoice or a pay link, and of an order that ended, off the whole in proportion.
    let counted;
    if (order && !views.RELEASED.includes(order.status)) {
      const { card, gift } = tender.goodsOf(order, payment, gifts.get(order.id) || 0);
      counted = card.left + gift.left;
    } else {
      const back = payment.payment_status === 'refunded_full' ? 1 : payment.amount_total > 0 ? Math.min(1, (payment.refunded_amount || 0) / payment.amount_total) : 0;
      // The database divides to sixteen places and rounds that: a hair under the half goes down.
      counted = (total || 0) - Math.round((total || 0) * back - 1e-9);
    }
    if (counted <= 0) continue;
    part.count += 1;
    part.cents += counted;
  }
  return out;
}

/**
 * Adds one campaign up into its count columns, in one read of the database (mail_campaign_counts): how many homes it was
 * delivered to (a later opt-out never lowers it), what they did, and what the coupons' sales brought in so far.
 */
async function rollupCampaign(campaignId) {
  // The mark comes off first: a read that lands while this is counting marks the campaign again for the next run.
  must(await supabaseAdmin.from('AdCampaign').update({ metrics_dirty: false }).eq('id', campaignId), 'rollup.unmark');
  const [counted, back, unsold] = await Promise.all([
    supabaseAdmin.rpc('mail_campaign_counts', { p_campaign_id: campaignId }).then((read) => must(read, 'rollup.counts')),
    salesBack(campaignId),
    notSoldYet(campaignId),
  ]);
  const n = (key) => Number(counted?.[key]) || 0;
  const fields = {
    delivered_count: n('delivered'),
    viewed_count: n('opened'), // "Opened": the table had this column before Wave E; the spec adds no opened_count.
    verified_read_count: n('verified_read'),
    clipped_count: n('clipped'),
    redeemed_online_count: Math.max(0, n('redeemed_online') - back.count),
    redeemed_instore_count: n('redeemed_in_store'),
    attributed_sales_cents: n('sales_cents'),
    missing_amount_count: n('missing_amounts'),
    booked_open_cents: n('booked_open_cents'),
    refunded_sales_cents: n('refunded_cents'),
    dismissed_count: n('dismissed'),
    opt_out_count: n('stopped'),
    // Everything else the results page is written from (resultsPage.js), exact and for the server alone.
    results_counts: { ...counted, sales_back: back.count, booked_back_cents: back.booked_cents, unsold },
  };
  must(await supabaseAdmin.from('AdCampaign').update(fields).eq('id', campaignId), 'rollup.write');
  return fields;
}

// What a coupon brought in changes later, by steps that know nothing of the campaign: a booking is paid off or billed, an order picked up
// or closed by the clock, a dispute opened or decided. Such a campaign is counted again this often.
const LATER_MS = 10 * 60 * 1000;
const AT_A_TIME = 200;
let laterReadAt = 0;
// Up to when disputes and refunds under way were looked for. After a start, or a while without a look: the last days.
let movedReadTo = 0;
const MOVED_BACK_MS = 3 * 24 * 60 * 60 * 1000;
// Where each of the reads below goes on: with more of them than one run takes, all of them get their turn.
const reached = {};

async function countedLater() {
  if (Date.now() - laterReadAt < LATER_MS) return [];
  const now = Date.now();
  laterReadAt = now;
  const some = async (key, of) => {
    let query = of(supabaseAdmin.from('AdCampaign').select('id')).eq('metrics_dirty', false).or(shared.OURS).order('id').limit(AT_A_TIME);
    if (reached[key]) query = query.gt('id', reached[key]);
    const rows = must(await query, `rollup.${key}`) || [];
    reached[key] = rows.length === AT_A_TIME ? rows[rows.length - 1].id : null;
    return rows.map((row) => row.id);
  };
  // A dispute, or a refund that has only begun: whatever of them moved since the last look, and one look longer.
  const since = movedReadTo ? movedReadTo - LATER_MS : now - MOVED_BACK_MS;
  const moved = async () => {
    const { readAllRows } = require('../businessMoney/shared');
    const rows = await readAllRows((from, to) => supabaseAdmin.from('OfferRedemption').select('id, campaign_id, payment:payment_id!inner(id)', { count: 'exact' })
      .eq('status', 'redeemed').not('campaign_id', 'is', null).gte('payment.updated_at', new Date(since).toISOString())
      .or('dispute_id.not.is.null,payment_status.eq.refund_pending', { referencedTable: 'payment' }).order('id').range(from, to));
    movedReadTo = now;
    return rows.map((row) => row.campaign_id);
  };
  // One that can't be read is asked again next time, and holds nothing else up.
  const orNone = (read) => read.catch((err) => { logger.warn('campaignMoney.later_unread', { error: err.message }); return []; });
  const ids = await Promise.all([
    orNone(some('booked', (query) => query.gt('booked_open_cents', 0))),
    orNone(some('unsold', (query) => query.or('results_counts->unsold->waiting->count.gt.0,results_counts->unsold->unsettled->count.gt.0'))),
    // Counted before what isn't a sale yet stood apart.
    orNone(some('before', (query) => query.gt('redeemed_online_count', 0).is('results_counts->unsold', null))),
    orNone(moved()),
  ]);
  return [...new Set(ids.flat())].map((id) => ({ id }));
}

/** The 60-second job: every campaign marked dirty (funded campaigns and free customer notes alike). */
async function rollupDirty() {
  const dirty = must(await supabaseAdmin.from('AdCampaign').select('id').eq('metrics_dirty', true)
    .or(shared.OURS).limit(200), 'rollup.dirty') || [];
  // One whose morning has come since it was got ready was counted before anything had arrived.
  const arrived = must(await supabaseAdmin.from('AdCampaign').select('id').eq('delivered_count', 0).eq('metrics_dirty', false)
    .not('dispatch_completed_at', 'is', null).lte('starts_at', new Date().toISOString())
    .gte('starts_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).or(shared.OURS).limit(200), 'rollup.arrived') || [];
  const rows = [...dirty, ...arrived, ...await countedLater()];
  let failed = 0;
  for (const row of rows) {
    try { await rollupCampaign(row.id); } catch (err) {
      failed += 1;
      logger.warn('campaignMoney.rollup_failed', { campaignId: row.id, error: err.message });
      await supabaseAdmin.from('AdCampaign').update({ metrics_dirty: true }).eq('id', row.id);
    }
  }
  return { rolled: rows.length - failed, failed };
}

// ─── What the business sees ────────────────────────────────────────────────

const shownCell = (n) => ({ count: n, suppressed: false });
const withheld = () => ({ count: null, suppressed: true });

/**
 * The counts as the business may see them, by the results page's own rule (resultsPage.sift): the bill (paid reads), the coupons
 * it took and how many pieces went out are exact; what homes did is withheld up to nine and rounded down to tens above (`at_least`).
 * Drawn without that word by an older app, a rounded Opened under the exact reads would be false: it is withheld there.
 */
function cellsOf(counts, own, { read, redeemed }) {
  const shown = resultsPage.sift(counts, own);
  const homes = (n) => (n === undefined ? withheld() : { ...shownCell(n), at_least: n > 0 && n !== shown.delivered });
  return {
    delivered: shown.delivered === undefined ? withheld() : shownCell(shown.delivered),
    opened: homes(shown.opened < (shown.paid || 0) ? undefined : shown.opened),
    read: shownCell(read),
    clipped: homes(shown.clipped),
    redeemed: shownCell(redeemed),
  };
}

function rate(part, whole) {
  return part.count != null && whole.count ? Math.round((part.count / whole.count) * 1000) / 10 : null;
}

/** The budget, from the ledger and the shards: exact cents, and the conservation identity's drift (0). */
async function budgetOf(campaign) {
  const price = Number(campaign.price_per_read_cents) || 0;
  const [shards, fundedRows, refundRows, disputeRows, reserved, settled, released] = await Promise.all([
    shared.shardTotals(campaign.id),
    shared.ledgerRows(campaign.id, ['funded']),
    shared.ledgerRows(campaign.id, ['unspent_refund_pending', 'unspent_refunded', 'refund_returned', 'refund_repaid']),
    shared.ledgerRows(campaign.id, ['dispute_hold', 'dispute_reversed']),
    shared.ledgerCount(campaign.id, 'read_reserved'),
    shared.ledgerCount(campaign.id, 'read_settled'),
    shared.ledgerCount(campaign.id, 'read_released_fraud'),
  ]);
  const funded = fundedRows.reduce((sum, row) => sum + Number(row.amount_cents), 0);
  const sumOf = (type) => refundRows.filter((row) => row.entry_type === type).reduce((sum, row) => sum + Number(row.amount_cents), 0);
  const refundOwed = sumOf('unspent_refund_pending');
  const refundSent = sumOf('unspent_refunded');
  // What the business's bank sent back, less what was refunded in its place (settlement.noteReturned): owed to them again.
  const back = Math.max(0, sumOf('refund_returned') - sumOf('refund_repaid'));
  const fee = refundRows.filter((row) => row.entry_type === 'unspent_refunded')
    .reduce((sum, row) => sum + (Number(row.metadata?.cancellation_fee_cents) || 0), 0);
  const billedReads = reserved - released;
  const spent = billedReads * price;
  const pending = (reserved - settled - released) * price;
  return {
    funded_cents: funded,
    funded_text: money(funded),
    price_per_read_cents: price,
    total_reads: funded > 0 ? Math.floor(funded / price) : slotsOf(campaign),
    billed_reads: billedReads,
    released_reads: released,
    spent_cents: spent,
    spent_text: money(spent),
    remaining_cents: shards.remaining_cents,
    remaining_text: money(shards.remaining_cents),
    remaining_reads: shards.remaining_slots,
    reserved_pending_cents: pending,
    settled_cents: settled * price,
    /** What reached the card. */
    refunded_cents: Math.max(0, refundSent - back),
    refund_pending_cents: Math.max(0, refundOwed - refundSent - fee) + back,
    /** What the business's bank holds or took back in a dispute, less what it gave Pantopus again. In no other number here. */
    disputed_cents: Math.max(0, disputeRows.reduce((sum, row) => sum + Number(row.amount_cents) * (row.entry_type === 'dispute_hold' ? 1 : -1), 0)),
    /** Shown in place of the line about the refund: "Your bank sent $12.00 back, and Pantopus has to look at it." */
    refund_note: back > 0 ? customerLines({ owed: back, again: 0, settled: 0 }, 0).note : null,
    /** Kept from the refund of a campaign ended within an hour of funding with nothing spent ($1.00; one free per 30 days). */
    cancellation_fee_cents: fee,
    /** What goes back to the card if the campaign ended now. */
    refundable_cents: shards.remaining_cents,
    drift_cents: funded - (shards.remaining_cents + pending + settled * price + refundOwed),
  };
}

const PRIVACY = `Your bill, orders, and coupon scans are always exact. Mailbox activity, taps, and repeat rates stay private below ${K_ANON_MIN} homes. ${resultsPage.TENS_LINE}`;
const NOTE_PRIVACY = `Totals only, never who. Counts under ${K_ANON_MIN} people stay private, and others are rounded down to tens.`;

function salesNote(campaign) {
  const missing = Number(campaign.missing_amount_count) || 0;
  const open = Number(campaign.booked_open_cents) || 0;
  const back = Number(campaign.refunded_sales_cents) || 0;
  const lines = [
    missing > 0 ? `${missing} ${missing === 1 ? 'use' : 'uses'} in store had no amount typed in, so real sales are higher.` : null,
    open > 0 ? `${money(open)} more is booked and not collected yet.` : null,
    resultsPage.apartText(resultsPage.soldOf(campaign), money),
    back > 0 ? `${money(back)} was refunded.` : null,
  ].filter(Boolean);
  return lines.length ? lines.join(' ') : null;
}

const COMPARED = 2;
const CHOICES = 12;

/**
 * The earlier coupons this one can be put beside, and the ones it is: `chosen` ids, or the two just before it. Only
 * coupons of the same business that have arrived.
 */
async function comparedWith(campaign, chosen = null) {
  if (campaign.format !== 'coupon' || !campaign.starts_at) return null;
  const rows = must(await supabaseAdmin.from('AdCampaign').select('*').eq('business_user_id', campaign.business_user_id)
    .eq('format', 'coupon').neq('id', campaign.id).not('funded_at', 'is', null).not('dispatch_completed_at', 'is', null)
    .lt('starts_at', campaign.starts_at).gt('delivered_count', 0).order('starts_at', { ascending: false }).limit(CHOICES), 'compare.read') || [];
  const picked = (chosen ? rows.filter((row) => chosen.includes(row.id)) : rows).slice(0, COMPARED);
  const zone = campaign.creative_payload?.time_zone || 'America/Los_Angeles';
  return {
    others: await Promise.all(picked.map(async (row) => ({ campaign: row, budget: await budgetOf(row) }))),
    choices: rows.map((row) => {
      const uses = (Number(row.redeemed_online_count) || 0) + (Number(row.redeemed_instore_count) || 0);
      const on = new Date(row.starts_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone });
      return { id: row.id, name: row.name, line: `Coupon · ${on} · ${uses.toLocaleString('en-US')} used`, chosen: picked.includes(row) };
    }),
  };
}

/** What is left of this month's free notes, for a note's page: { notesLeft, notesAgainOn }. */
async function notesLeftFor(campaign) {
  const { NOTE_SENDS_PER_WINDOW, NOTE_WINDOW_DAYS } = require('../mailCampaigns/constants');
  const since = new Date(Date.now() - NOTE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const sent = must(await supabaseAdmin.from('AdCampaign').select('starts_at').eq('business_user_id', campaign.business_user_id)
    .eq('audience_mode', 'own_customers').not('status', 'in', '(draft,cancelled)').gte('starts_at', since)
    .order('starts_at', { ascending: true }).limit(NOTE_SENDS_PER_WINDOW + 5), 'notes.read') || [];
  // The oldest one leaves the window first, and a send comes back with it.
  const back = sent.length ? new Date(new Date(sent[0].starts_at).getTime() + NOTE_WINDOW_DAYS * 24 * 60 * 60 * 1000) : null;
  return {
    notesLeft: Math.max(0, NOTE_SENDS_PER_WINDOW - sent.length),
    notesAgainOn: back ? back.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: campaign.creative_payload?.time_zone || 'America/Los_Angeles' }) : null,
  };
}

/** What a ring is drawn around, before the mail arrives: the location's own name, or its street. Null when it can't be read. */
async function aroundOf(campaign) {
  if (!campaign.business_location_id) return null;
  const { data } = await supabaseAdmin.from('BusinessLocation').select('label, address').eq('id', campaign.business_location_id).maybeSingle();
  const street = String(data?.address || '').split(',')[0].replace(/^\d+\S*\s+/, '').trim();
  return street || data?.label || null;
}

/** What Pantopus would keep of the refund if it were ended right now: $1.00, or nothing (settlement.untouchedRefundTerms). */
async function feeIfEndedNow(campaign, budget) {
  const { untouchedRefundTerms } = require('./settlement');
  const terms = await untouchedRefundTerms({ ...campaign, ends_at: new Date().toISOString() }, budget.refundable_cents, 'campaign_closed');
  return terms.fee_cents;
}

/** When the first coupon went out after this postcard; null when none has. */
async function couponAfter(campaign) {
  const { data } = await supabaseAdmin.from('AdCampaign').select('starts_at').eq('business_user_id', campaign.business_user_id).eq('format', 'coupon')
    .not('dispatch_completed_at', 'is', null).gt('starts_at', campaign.starts_at).order('starts_at', { ascending: true }).limit(1);
  return data?.[0]?.starts_at || null;
}

/** What the business keeps of a $100 full-price sale before ads; null until it has said. */
async function marginOf(businessId) {
  const { data } = await supabaseAdmin.from('BusinessProfile').select('default_margin_pct').eq('business_user_id', businessId).maybeSingle();
  return Number(data?.default_margin_pct) || null;
}

const SAME_HOMES_DAYS = 90;
const placeOf = (row) => JSON.stringify([row.audience_mode, row.audience_segment || 'all', row.business_location_id || null, row.creative_payload?.radius_miles ?? null,
  [...(row.target_zipcodes || [])].sort()]);
const usesOf = (row) => (Number(row.redeemed_online_count) || 0) + (Number(row.redeemed_instore_count) || 0);

const salesOf = (row) => resultsPage.soldOf(row).net;

/**
 * The third coupon or more to the same homes in 90 days, over, and with no more uses or sales than the one before:
 * { times, days, reminded }, or null. One still running, with uses that had no amount, or with orders
 * still to be picked up or settled, or that nobody marked, can't be said to have sold no more.
 */
async function sameHomesAs(campaign) {
  const { waiting, unsaid, unsettled } = resultsPage.soldOf(campaign);
  if (!['settling', 'completed'].includes(campaign.status) || Number(campaign.missing_amount_count) > 0 || waiting.count || unsaid.count || unsettled.count) return null;
  const from = new Date(new Date(campaign.starts_at).getTime() - SAME_HOMES_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const rows = must(await supabaseAdmin.from('AdCampaign').select('id, audience_mode, audience_segment, business_location_id, target_zipcodes, creative_payload, starts_at, redeemed_online_count, redeemed_instore_count, attributed_sales_cents, results_counts')
    .eq('business_user_id', campaign.business_user_id).eq('format', 'coupon').not('dispatch_completed_at', 'is', null).neq('id', campaign.id)
    .gte('starts_at', from).lt('starts_at', campaign.starts_at).order('starts_at', { ascending: false }).limit(50), 'same_homes.read') || [];
  const before = rows.filter((row) => placeOf(row) === placeOf(campaign));
  if (before.length < 2 || usesOf(campaign) > usesOf(before[0]) || salesOf(campaign) > salesOf(before[0])) return null;
  const first = before[before.length - 1];
  return {
    times: before.length + 1, days: Math.max(1, Math.round((new Date(campaign.starts_at) - new Date(first.starts_at)) / (24 * 60 * 60 * 1000))),
    reminded: Boolean(campaign.creative_payload?.remind_at),
  };
}

/** What a suggestion needs beyond this campaign's own numbers: totals only, and only for a coupon homes have had two days with. */
async function adviceFor(campaign) {
  if (campaign.format !== 'coupon' || !campaign.dispatch_completed_at || !campaign.starts_at) return {};
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const [{ data: people }, { data: card, error: noCard }, sameHomes] = await Promise.all([
    supabaseAdmin.rpc('business_mail_people', { p_business_user_id: campaign.business_user_id, p_since: since }),
    supabaseAdmin.from('BusinessLoyaltyProgram').select('is_active').eq('business_user_id', campaign.business_user_id).maybeSingle(),
    sameHomesAs(campaign),
  ]);
  return { people: people || null, punchCard: noCard ? null : card?.is_active === true, sameHomes };
}

/** The page every app draws (resultsPage.js); null when it can't be written, and the numbers below still answer. */
async function pageOf(campaign, budget, compare) {
  try {
    const own = campaign.audience_mode === 'own_customers';
    const margin = own ? null : await marginOf(campaign.business_user_id);
    const stock = own ? null : await require('../mailCampaigns/remaining').resultsFor(campaign, { spent: budget?.spent_cents || 0, margin })
      .catch((err) => { logger.warn('campaignMoney.item_results_unread', { campaignId: campaign.id, error: err.message }); return null; });
    return resultsPage.pageFor(campaign, budget, {
      compare: own || !budget ? null : await comparedWith(campaign, compare), notes: own ? await notesLeftFor(campaign) : null,
      around: budget && !campaign.dispatch_completed_at ? await aroundOf(campaign) : null,
      couponSince: campaign.format === 'postcard' && campaign.starts_at ? await couponAfter(campaign) : null,
      endFee: budget ? await feeIfEndedNow(campaign, budget) : 0,
      margin, stock, advice: own ? {} : await adviceFor(campaign),
    });
  } catch (err) {
    logger.error('campaignMoney.results_page_failed', { campaignId: campaign.id, error: err.message });
    return null;
  }
}

/**
 * GET /mail-campaigns/:campaignId/metrics. Reads the rolled-up columns (at most a minute old), never a delivery row.
 * `withPage` adds `page`: the whole results page, written for the apps to draw. The rest is what apps from before it read.
 */
async function metricsFor(campaign, { withPage = false, compare = null } = {}) {
  const budget = campaign.funded_at ? await budgetOf(campaign) : null;
  // A customer note says how many it was sent to, before their own opt-outs (mailCampaigns/campaigns.js).
  const note = campaign.audience_mode === 'own_customers';
  // Only a coupon is clipped, used or brings recorded sales: a postcard's page and a note's never have those lines.
  const coupon = campaign.format === 'coupon' || (!campaign.format && Boolean(campaign.offer_id));
  const online = Number(campaign.redeemed_online_count) || 0;
  const inStore = Number(campaign.redeemed_instore_count) || 0;
  const { counts, own } = resultsPage.countsOf(campaign, { note, coupon, budget });
  const { delivered, opened, read, clipped, redeemed } = cellsOf(counts, own, { read: budget ? budget.billed_reads : 0, redeemed: online + inStore });
  const step = (key, label, value) => ({ key, label, ...value, rate_of_delivered: key === 'delivered' ? null : rate(value, delivered) });

  const sales = coupon ? salesOf(campaign) : null;
  const spent = budget ? budget.spent_cents : 0;
  const paper = delivered.count != null ? delivered.count * shared.PAPER_COST_PER_HOME_CENTS : null;

  return {
    campaign: {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      format: campaign.format || null,
      starts_at: campaign.starts_at || null,
      ends_at: campaign.ends_at || null,
      funded_at: campaign.funded_at || null,
      settled_at: ['completed', 'cancelled'].includes(campaign.status) ? campaign.settled_at || null : null,
      // A note is free and nothing about it can be paused: it is there, or it is ended.
      can_pause: campaign.status === 'active' && !note,
      can_resume: campaign.status === 'paused' && (!campaign.ends_at || new Date(campaign.ends_at) > new Date()),
      can_end: ['funded', 'scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted'].includes(campaign.status),
    },
    k_anonymity_min: K_ANON_MIN,
    funnel: [
      step('delivered', note ? 'Sent to up to' : 'Delivered', delivered),
      step('opened', 'Opened', opened),
      ...(note ? [] : [step('verified_read', 'Read 8 seconds or more', read)]),
      ...(coupon ? [step('clipped', 'Clipped', clipped), step('redeemed', 'Redeemed', redeemed)] : []),
    ],
    redeemed: coupon ? { online: shownCell(online), in_store: shownCell(inStore) } : { online: withheld(), in_store: withheld() },
    sales: {
      attributed_cents: sales,
      attributed_text: sales != null ? money(sales) : null,
      roas: sales != null && spent > 0 ? Math.round((sales / spent) * 10) / 10 : null,
      cost_per_customer_cents: coupon && redeemed.count ? Math.round(spent / redeemed.count) : null,
      suppressed: !coupon,
      /** Uses in store with no amount typed in: the real sales are higher. */
      uses_without_amount: coupon ? Number(campaign.missing_amount_count) || 0 : 0,
      /** Booked with the coupon and not collected yet. */
      booked_open_cents: coupon ? Number(campaign.booked_open_cents) || 0 : 0,
      refunded_cents: coupon ? Number(campaign.refunded_sales_cents) || 0 : 0,
      /** What those three say, in the order they matter; null when there is nothing to add. */
      note: coupon ? salesNote(campaign) : null,
    },
    /** Under the numbers, on every app and in the closing letter. */
    privacy_note: note ? NOTE_PRIVACY : PRIVACY,
    budget,
    paper_comparison: {
      per_home_cents: shared.PAPER_COST_PER_HOME_CENTS,
      paper_cost_cents: paper,
      paper_cost_text: paper != null ? money(paper) : null,
      saved_cents: paper != null ? Math.max(0, paper - spent) : null,
      saved_text: paper != null ? money(Math.max(0, paper - spent)) : null,
      suppressed: paper == null,
    },
    updated_at: campaign.updated_at || null,
    ...(withPage ? { page: await pageOf(campaign, budget, compare) } : {}),
  };
}

module.exports = { rollupCampaign, rollupDirty, metricsFor, budgetOf, cellsOf };
