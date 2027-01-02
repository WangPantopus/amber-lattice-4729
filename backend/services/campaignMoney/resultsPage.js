'use strict';

/**
 * The results page of a mail campaign, written once here for every app (docs/product/insights-2026-12-25, part 1): the
 * web, iPhone and Android draw what this answers and work nothing out, so a number, a sentence and "Kept private" can
 * never differ between them.
 *
 * `sift` decides what is withheld. The bill (paid reads) and the coupons the business took are its own records and
 * exact. What homes did is shown from ten homes up and rounded down to tens, so that no number taken from another, or from
 * the same one read later, leaves a group of one to nine. Nobody at all (0) says nothing about anyone and is shown.
 *
 * Nothing here reads the database: metrics.js hands it the campaign, its counts, its budget and what it is compared with.
 */

const { DateTime } = require('luxon');
const shared = require('./shared');
const C = require('../mailCampaigns/constants');

const K = shared.K_ANON_MIN;
const HOUR = 60 * 60 * 1000;
const PRIVATE = 'Kept private';
const TENS_LINE = 'Above that, what homes did is rounded down to tens.';
const EXACT_LINE = `Your bill, orders, and coupon scans are always exact. Mailbox activity, taps, and repeat rates stay private below ${K} homes. ${TENS_LINE}`;
const NOTE_LINE = 'Goes to customers and followers. “Up to” because some people don’t get notes. Totals only, never who.';

const num = (n) => Number(n).toLocaleString('en-US');
const cash = (cents) => `$${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "$418" for whole dollars, "$24.50" otherwise: for sentences and tiles. */
const short = (cents) => cash(cents).replace(/\.00$/, '');
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const safe = (n) => n === 0 || n >= K;

// ─── What may be shown ─────────────────────────────────────────

/*
 * Which homes a count is part of: every home that clipped it opened it, and so on. In this order a count comes after the ones it
 * is part of.
 */
const INSIDE = {
  shown: ['delivered'], opened: ['shown', 'delivered'], paid: ['opened', 'shown', 'delivered'],
  clipped: ['opened', 'shown', 'delivered'], code: ['clipped', 'opened', 'shown', 'delivered'],
  order: ['clipped', 'opened', 'shown', 'delivered'],
  uses: ['clipped', 'opened', 'shown', 'delivered'], uses_in_store: ['code'], uses_online: ['order'],
  // With those whose sale went back: the page says how many they are, too.
  used: ['clipped', 'opened', 'shown', 'delivered'], used_online: ['order'],
  either: ['opened', 'shown', 'delivered'], directions: ['either', 'opened', 'shown', 'delivered'],
  profile: ['either', 'opened', 'shown', 'delivered'], website: ['opened', 'shown', 'delivered'],
  shared: ['opened', 'shown', 'delivered'], dismissed: ['shown', 'delivered'], stopped: ['shown', 'delivered'],
};
const HOMES_DID = ['shown', 'opened', 'clipped', 'code', 'order', 'either', 'directions', 'profile', 'website', 'shared', 'dismissed', 'stopped'];

/**
 * A number of homes as a business may see it: nobody, then nothing up to nine (undefined), then rounded down to tens. Taken from
 * another number, or from the same one read later, a rounded one never says that a group is one to nine homes: it may be nobody.
 */
const tens = (n) => (n === 0 ? 0 : n >= K ? Math.floor(n / K) * K : undefined);
/** The most it can be. */
const most = (rounded) => (rounded ? rounded + K - 1 : 0);
/** "20+", and "at least 20" in a sentence. */
const plus = (rounded) => (rounded ? `${num(rounded)}+` : '0');
const atLeast = (rounded) => `at least ${num(rounded)}`;

/**
 * Whether these ranges ({ key: [least, most] }) leave a group of surely one to nine homes between two counts, one inside the other.
 * Each is first narrowed by the others: "10+" of the 10 homes it reached is 10. Two exact ones are the business's own.
 */
function pointsAt(ranges) {
  const r = Object.fromEntries(Object.entries(ranges).map(([key, range]) => [key, [...range]]));
  const pairs = Object.keys(r).flatMap((key) => (INSIDE[key] || []).filter((whole) => r[whole]).map((whole) => [key, whole]));
  for (const [key, whole] of [...pairs, ...pairs]) {
    r[key][1] = Math.min(r[key][1], r[whole][1]);
    r[whole][0] = Math.max(r[whole][0], r[key][0]);
  }
  return pairs.some(([key, whole]) => (ranges[key][0] !== ranges[key][1] || ranges[whole][0] !== ranges[whole][1])
    && r[whole][0] - r[key][1] >= 1 && r[whole][1] - r[key][0] < K);
}

/**
 * Whether each withheld one of the three days could still be at least seven of its nine numbers, beside what is shown. Where nearly
 * every home opened it, "10+" of 12 pieces on one day leaves exactly one home for each of the other two. There the days are left
 * out whatever they say, by the ranges alone: that they are missing says nothing. Only from below (paid reads well above Opened's
 * ten) do the days themselves decide. Missing can then tell that days were small, as three withheld ones would, never a number.
 */
function daysKeepPrivate(rounded, ranges) {
  const fewest = Math.max(...Object.entries(ranges).filter(([key]) => key === 'opened' || INSIDE[key]?.includes('opened')).map(([, [least]]) => least));
  const fullest = Math.min(...['opened', ...INSIDE.opened].filter((key) => ranges[key]).map((key) => ranges[key][1]));
  if (fullest < ranges.opened[0] + K - 2) return false;
  const each = rounded.map((n) => (n === undefined ? [1, K - 1] : [n, most(n)]));
  return rounded.every((n, i) => {
    if (n !== undefined) return true;
    const others = each.filter((_, j) => j !== i);
    const least = Math.max(1, fewest - others.reduce((sum, [, up]) => sum + up, 0));
    const up = Math.min(K - 1, fullest - others.reduce((sum, [low]) => sum + low, 0));
    return up - least >= 6;
  });
}

/**
 * The counts a business may see: { key: number }; one left out is withheld. `own` names its own numbers ('paid', 'uses', ...): exact.
 * What is left out is decided by what can be seen alone, so that a line never comes or goes with one home.
 */
function sift(counts, own = []) {
  const out = {};
  const ranges = {};
  const add = (key, n, up = n) => { out[key] = n; ranges[key] = [n, up]; };
  for (const key of own) add(key, counts[key]);
  // How many pieces went out is what the business bought.
  if (safe(counts.delivered)) add('delivered', counts.delivered);
  for (const key of HOMES_DID) {
    const n = counts[key] === undefined || counts[key] === null ? undefined : tens(counts[key]);
    if (n !== undefined && !pointsAt({ ...ranges, [key]: [n, most(n)] })) add(key, n, most(n));
  }
  // When they opened it. The three add up to Opened and so narrow it, to seven of its ten homes at the most: they are shown where
  // even that points at nobody, and where no private day is narrowed too far (daysKeepPrivate). Not by what the three say, or that
  // they are missing would say it; but for the one case told there.
  const days = [counts.first_day, counts.days_2_3, counts.day_4_on];
  if (out.opened && days.every((n) => n !== undefined) && !pointsAt({ ...ranges, opened: [out.opened + 2, out.opened + 7] })
    && daysKeepPrivate(days.map(tens), ranges)) out.days = days.map(tens);
  return out;
}

/** This campaign's exact counts under the names above. */
function countsOf(campaign, { note, coupon, budget }) {
  const c = campaign.results_counts || {};
  const n = (key, fallback = 0) => Number(c[key] ?? fallback) || 0;
  const counts = {
    delivered: Number(note ? campaign.creative_payload?.sent_to : campaign.delivered_count) || 0,
    opened: Number(campaign.viewed_count) || 0,
    website: n('tapped_website'),
    shared: n('shared'),
    dismissed: Number(campaign.dismissed_count) || 0,
    stopped: Number(campaign.opt_out_count) || 0,
    first_day: n('first_day'), days_2_3: n('days_2_3'), day_4_on: n('day_4_on'),
  };
  const own = [];
  // Only apps from this part on say that a piece was on screen, or what was tapped: a campaign none of them has read has
  // no such lines, never a row of zeros.
  const counted = ['seen_on_shelf', 'tapped_profile', 'tapped_directions', 'tapped_website', 'tapped_order', 'shared'].some((key) => n(key) > 0);
  if (n('seen_on_shelf') > 0) counts.shown = n('shown');
  Object.assign(counts, { profile: n('tapped_profile'), directions: n('tapped_directions'), either: n('either_tap') });
  if (budget) { counts.paid = budget.billed_reads; own.push('paid'); }
  if (coupon) {
    counts.clipped = Number(campaign.clipped_count) || 0;
    counts.code = n('qr_shown');
    counts.order = n('checkout_started');
    counts.uses_in_store = Number(campaign.redeemed_instore_count) || 0;
    counts.uses_online = Number(campaign.redeemed_online_count) || 0;
    counts.uses = counts.uses_in_store + counts.uses_online;
    own.push('uses', 'uses_in_store', 'uses_online');
    const back = n('sales_back');
    if (back) {
      Object.assign(counts, { used: counts.uses + back, used_online: counts.uses_online + back });
      own.push('used', 'used_online');
    }
  }
  return { counts, own, counted };
}

// ─── Rows ──────────────────────────────────────────────────────

const line = (label, value, extra = {}) => ({ kind: 'line', label, value, sub: null, private: false, strong: false, ...extra });
const cell = (label, n, extra = {}) => (n === undefined ? line(label, PRIVATE, { ...extra, private: true }) : line(label, plus(n), extra));
const bar = (label, n, whole, tone = 'primary') => (n === undefined
  ? line(label, PRIVATE, { kind: 'bar', private: true, fraction: 0, tone })
  : line(label, n && n === whole ? num(n) : n && whole ? `${plus(n)} of ${num(whole)}` : plus(n), { kind: 'bar', fraction: whole ? Math.min(1, n / whole) : n > 0 ? 1 : 0, tone }));
const RULE = { kind: 'rule' };
const heading = (label) => ({ kind: 'heading', label });

function zoneOf(campaign) {
  return campaign.creative_payload?.time_zone || 'America/Los_Angeles';
}
const at = (campaign, when) => DateTime.fromISO(new Date(when).toISOString(), { zone: zoneOf(campaign) });
const day = (campaign, when) => at(campaign, when).toFormat('ccc, LLL d');
const longDay = (campaign, when) => at(campaign, when).toFormat('LLLL d');

const KIND = { coupon: 'Coupon', postcard: 'Postcard', customer_note: 'Customer note' };

const NONE = { count: 0, cents: 0 };
/**
 * What its coupons sold: { net, waiting, unsaid, unsettled }. A coupon is used up when the shop accepts and the card is charged. That is a sale
 * once the order was picked up: what is still to be, what only the clock closed and what isn't settled stand apart (metrics.notSoldYet).
 */
function soldOf(campaign) {
  const { waiting = NONE, unsaid = NONE, unsettled = NONE } = campaign.results_counts?.unsold || {};
  return { net: Math.max(0, (Number(campaign.attributed_sales_cents) || 0) - waiting.cents - unsaid.cents - unsettled.cents), waiting, unsaid, unsettled };
}

/** Everything the parts below ask about a campaign, worked out once. */
function read(campaign, budget, now = new Date()) {
  const note = campaign.audience_mode === 'own_customers';
  const coupon = campaign.format === 'coupon' || (!campaign.format && Boolean(campaign.offer_id));
  const { counts, own, counted } = countsOf(campaign, { note, coupon, budget });
  const extra = campaign.results_counts || {};
  const starts = campaign.starts_at ? new Date(campaign.starts_at) : null;
  const status = campaign.status;
  const running = ['dispatching', 'active', 'paused', 'budget_exhausted'].includes(status);
  const age = starts ? (now.getTime() - starts.getTime()) / HOUR : 0;
  const arrived = Boolean(starts) && age >= 0 && Boolean(campaign.dispatch_completed_at || counts.delivered);
  const missing = Number(campaign.missing_amount_count) || 0;
  const { net, waiting, unsaid, unsettled } = coupon ? soldOf(campaign) : { net: 0, waiting: NONE, unsaid: NONE, unsettled: NONE };
  const apartCents = waiting.cents + unsaid.cents + unsettled.cents;
  return {
    campaign, budget, now, note, coupon, counts, counted, status, running, age, arrived,
    shown: sift(counts, own),
    uses: counts.uses || 0,
    // Used, and the whole sale went back: in no count of uses.
    back: coupon ? Number(extra.sales_back) || 0 : 0,
    reads: budget ? budget.billed_reads : 0,
    spent: budget ? budget.spent_cents : 0,
    paper: counts.delivered >= K ? counts.delivered * shared.PAPER_COST_PER_HOME_CENTS : null,
    // The first two days: most homes haven't had their mail out yet, so nothing is judged and nothing suggested.
    early: arrived && running && age < 48,
    ended: ['settling', 'completed', 'cancelled'].includes(status) || takenBack({ campaign, status }),
    sales: {
      net, missing, waiting, unsaid, unsettled, apart: apartCents,
      refunded: Number(campaign.refunded_sales_cents) || 0,
      collected: extra.collected_cents === undefined ? net : Math.max(0, (Number(extra.collected_cents) || 0) - apartCents),
      open: Number(campaign.booked_open_cents) || 0,
      booked: Math.max(0, (Number(extra.booked_cents) || 0) - (Number(extra.booked_back_cents) || 0)),
      bookings: Number(extra.bookings) || 0,
      discount: Number(extra.discount_cents) || 0,
      discountsUnknown: Number(extra.discounts_unknown) || 0,
      least: missing > 0,
    },
    readingSeconds: Number(extra.reading_seconds) || 0,
  };
}

// ─── The top card ──────────────────────────────────────────────

/** What is still to go back to the card. */
const leftOver = (budget) => (budget ? budget.refund_pending_cents || budget.refundable_cents || 0 : 0);

/** The bank decided the other way in the end, after the campaign was stopped for good: what wasn't spent is owed to the business. */
const returned = (campaign) => campaign.close_reason === shared.DISPUTE_RETURNED;
/** The bank decided for the business: nothing more comes of the campaign, and nothing is refunded here. Not while it looks at it again. */
const takenBack = ({ campaign, status }) => status === 'disputed' && (campaign.close_reason === shared.DISPUTE_LOST || returned(campaign))
  && !(campaign.dispute && !['won', 'lost', 'warning_closed', 'prevented'].includes(campaign.dispute.status));
/** What an admin has to give back of it, and what they have (services/disputeDesk.js). */
const owedBack = ({ dispute }) => ({ left: dispute?.owed_cents || 0, coming: dispute?.on_way?.cents || 0, given: (dispute?.paid_back || []).reduce((sum, one) => sum + one.cents, 0) });

/** What wasn't spent should have gone back by now: a read still waits (its reader's reward, up to seven days). */
const isLate = ({ campaign, status, now }) => status === 'settling' && Boolean(campaign.ends_at) && now.getTime() > new Date(campaign.ends_at).getTime() + shared.CLEARING_MS + 24 * HOUR;

function statusOf(c) {
  const { campaign, status, note } = c;
  if (takenBack(c)) return { text: 'Over · your bank decided', tone: 'neutral' };
  if (note && !['draft', 'cancelled'].includes(status)) return c.arrived ? { text: 'Sent · free', tone: 'info' } : { text: `Goes out ${day(campaign, campaign.starts_at)}`, tone: 'info' };
  if (status === 'disputed') return { text: 'On hold · payment disputed', tone: 'error' };
  if (c.budget?.refund_note) return { text: 'Refund came back', tone: 'error' };
  if (status === 'paused') return { text: 'Paused', tone: 'warning' };
  if (status === 'budget_exhausted') return { text: 'Budget used up', tone: 'warning' };
  if (status === 'settling') return { text: leftOver(c.budget) > 0 ? 'Ended · refund on its way' : 'Ended', tone: 'neutral' };
  if (status === 'completed') return { text: `Completed · closed ${day(campaign, campaign.settled_at || campaign.ends_at || c.now)}`, tone: 'neutral' };
  if (status === 'cancelled') return { text: 'Cancelled', tone: 'neutral' };
  if (!c.arrived) return { text: `Scheduled · arrives ${at(campaign, campaign.starts_at).toFormat("ccc, LLL d, h:mm a").replace('AM', 'a.m.').replace('PM', 'p.m.')}`, tone: 'info' };
  if (c.age < 24) return { text: 'Active · first day', tone: 'success' };
  return { text: campaign.ends_at ? `Active · ends ${day(campaign, campaign.ends_at)}` : 'Active', tone: 'success' };
}

/** What the state means for the business, when it isn't simply running: { title, body }, or null. */
function stateOf(c) {
  const { campaign, status, budget } = c;
  const until = campaign.ends_at ? longDay(campaign, campaign.ends_at) : null;
  if (takenBack(c) && returned(campaign)) return { title: 'Your bank gave this payment back to Pantopus.', body: 'The campaign stays over, and no more reads are charged.' };
  if (takenBack(c)) return { title: 'Your bank decided in your favor.', body: 'The campaign is over, and no more reads are charged.' };
  if (status === 'disputed') return { title: 'Your bank is looking into this payment.', body: 'No new reads are charged while it does. Your results stay here.' + (c.coupon ? ' Homes can’t use its coupon in the app meanwhile.' : '') };
  if (budget?.refund_note) {
    // The bank has the whole payment in a dispute as well: what is owed isn't known until somebody has looked.
    return { title: budget.refund_note, body: budget.disputed_cents > 0 ? 'Your bank also has this payment in a dispute, so someone at Pantopus is checking what is still owed.' : 'We still owe it to you, and someone at Pantopus is looking at it.' };
  }
  if (status === 'paused' && c.item?.sold_out) {
    const { why, todo } = require('../mailCampaigns/remaining').gone(c.item);
    return { title: 'No new reads are charged.', body: `${c.item.name} ${why}. ${todo} to resume, or end it to get the rest back.` };
  }
  if (status === 'paused') return { title: 'No new reads are charged.', body: c.coupon && until ? `Coupons already clipped still work through ${until}.` : 'Resume whenever you like.' };
  if (status === 'budget_exhausted') {
    return { title: 'Every read you paid for has happened.', body: `${c.coupon ? 'Clipped coupons still work. ' : ''}A home can still open it, and that costs you nothing.` };
  }
  if (status === 'settling' && leftOver(budget) > 0) {
    const after = campaign.ends_at ? at(campaign, new Date(campaign.ends_at).getTime() + shared.CLEARING_MS).toFormat('cccc') : null;
    if (isLate(c)) return { title: `${cash(leftOver(budget))} goes back to your card.`, body: 'This one is taking longer than usual. There is nothing for you to do.' };
    return { title: `${cash(leftOver(budget))} goes back to your card${after ? ` after ${after}` : ''}.`, body: 'We wait 48 hours so late reads are counted.' };
  }
  if (c.note || !c.arrived || !c.running) return null;
  if (c.age < 24) {
    return { title: 'It’s still arriving.', body: `Most homes open mail in the first 2 days. We’ll say more on ${at(campaign, new Date(campaign.starts_at).getTime() + 48 * HOUR).toFormat('cccc')}.` };
  }
  const hoped = Number(campaign.k_anon_reach_estimate) || 0;
  const got = c.shown.delivered;
  if (campaign.dispatch_completed_at && got && hoped >= got * 1.15) {
    return { title: `${num(got)} homes got it, of about ${num(hoped)}.`, body: 'Some were at their weekly limit or away. You pay only when a home reads it.' };
  }
  return null;
}

function meterOf(c) {
  const { budget, status, reads } = c;
  if (!budget) return null;
  let foot = 'What isn’t spent goes back to your card 48 hours after it ends.';
  if (takenBack(c) && returned(c.campaign)) {
    const { left, given, coming } = owedBack(c.campaign);
    // What had gone back before its bank took the payment, and what is still on its way, are no debt (settle_campaign_dispute).
    foot = [budget.refunded_cents > 0 && `${cash(budget.refunded_cents)} went back to your card.`, coming > 0 && `${cash(coming)} is on its way back to your card.`, given > 0 && `${cash(given)} was given back to you.`, left > 0 && `${cash(left)} is still owed to you, and Pantopus has to look at it.`].filter(Boolean).join(' ') || 'Nothing was left to send back.';
  } else if (takenBack(c)) {
    // Over a part of it, what is left isn't sent back by itself: the alert of the lost dispute asks somebody to look.
    const rest = budget.disputed_cents > 0 && budget.funded_cents - budget.spent_cents - budget.disputed_cents > 0;
    foot = budget.disputed_cents > 0 ? `${cash(budget.disputed_cents)} comes back from your bank.${rest ? ' Pantopus has to look at the rest.' : ''}` : 'The money comes back from your bank.';
  }
  else if (status === 'disputed') foot = 'Refunds wait until your bank decides.';
  else if (budget.refunded_cents > 0) foot = `${cash(budget.refunded_cents)} went back to your card.`;
  else if (budget.refund_note && budget.disputed_cents > 0) foot = 'We are checking what is still owed to you.';
  else if (budget.refund_note) foot = budget.refund_pending_cents > 0 ? `${cash(budget.refund_pending_cents)} is still owed to you.` : 'What wasn’t spent is still owed to you.';
  else if (budget.refund_pending_cents > 0) foot = `${cash(budget.refund_pending_cents)} is on its way back to your card.`;
  else if (status === 'budget_exhausted') foot = 'All of it was read.';
  else if (isLate(c) && leftOver(budget) > 0) foot = 'What wasn’t spent goes back once the last reads are settled.';
  else if (status === 'completed' || (status === 'settling' && leftOver(budget) === 0)) foot = 'Nothing was left to send back.';
  return {
    text: `${cash(budget.spent_cents)} spent of ${cash(budget.funded_cents)}`,
    reads_text: reads === 0 ? 'No reads yet' : `${plural(reads, 'home')} read it`,
    fraction: budget.funded_cents > 0 ? Math.min(1, budget.spent_cents / budget.funded_cents) : 0,
    foot,
    fee: budget.cancellation_fee_cents > 0 ? `${cash(budget.cancellation_fee_cents)} fee kept (ended unused)` : null,
  };
}

/** Asked before it is ended for good: what homes keep, and what really comes back. Null where there is nothing to end. */
function endQuestionOf(c) {
  if (!['funded', 'scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted'].includes(c.status)) return null;
  const last = 'This can’t be undone.';
  const keep = 'Don’t end it';
  if (c.note) return { title: 'End this note?', body: `It leaves everyone’s Mail now. ${last}`, confirm: 'End note', keep };
  const homes = !c.arrived ? 'It won’t be delivered.'
    : c.coupon ? 'Homes that clipped the coupon keep it until its last day. It leaves everyone else’s Mail now.' : 'It leaves everyone’s Mail now.';
  const left = leftOver(c.budget);
  const money = left <= 0 ? 'Nothing is left to go back to your card.'
    : `About ${cash(left - c.endFee)} goes back to your card 48 hours after it ends.${c.endFee
      ? ` We keep ${cash(c.endFee)}: it would end within an hour of paying with nothing read, and one such refund in full is free every 30 days.` : ''}`;
  return { title: 'End this campaign?', body: `${homes} ${money} ${last}`, confirm: left > 0 ? 'End and refund' : 'End', keep };
}

function headOf(c) {
  const { campaign } = c;
  const kind = KIND[campaign.format] || (c.coupon ? KIND.coupon : 'Mail');
  const miles = campaign.creative_payload?.radius_miles;
  const zips = campaign.audience_mode === 'zipcodes' ? campaign.target_zipcodes || [] : [];
  const where = zips.length ? `${zips.length === 1 ? 'ZIP code' : 'ZIP codes'} ${zips.join(', ')}`
    : miles ? `${miles} ${miles === 1 ? 'mile' : 'miles'} around ${c.around || 'you'}` : null;
  const when = campaign.starts_at ? `${c.note ? 'sent' : 'arrived'} ${day(campaign, campaign.starts_at)}` : null;
  return {
    title: campaign.name,
    sub: [kind, c.arrived ? when : where].filter(Boolean).join(' · '),
    status: statusOf(c),
    state: stateOf(c),
    meter: c.arrived ? meterOf(c) : null,
    // What the button that ends it says; whether there is one is the campaign's `can_end`.
    end_label: c.note ? 'End note' : leftOver(c.budget) > 0 ? 'End and refund' : 'End',
    end_question: endQuestionOf(c),
  };
}

// ─── What happened, and was it worth it ────────────────────────

/** What was paid with its coupons and isn't a sale yet, in a sentence each; null where there is nothing. */
function apartText({ net, waiting, unsaid, unsettled }, say = short) {
  const more = ({ cents }) => `${say(cents)}${net > 0 ? ' more' : ''}`;
  return [
    waiting.cents > 0 ? `${more(waiting)} is paid and still to be picked up.` : null,
    unsaid.cents > 0 ? `${more(unsaid)} was paid for ${unsaid.count === 1 ? 'an order' : 'orders'} nobody marked as picked up.` : null,
    unsettled.cents > 0 ? `${more(unsettled)} is in dispute or on its way back.` : null,
  ].filter(Boolean).join(' ') || null;
}
/** The same, a line each. */
const apartRows = ({ waiting, unsaid, unsettled }) => [
  ...(waiting.cents > 0 ? [line('Still to be picked up', cash(waiting.cents), { sub: `${plural(waiting.count, 'order')}, already paid` })] : []),
  ...(unsaid.cents > 0 ? [line('Nobody marked as picked up', cash(unsaid.cents), { sub: `${plural(unsaid.count, 'paid order')} that closed after a day` })] : []),
  ...(unsettled.cents > 0 ? [line('Not settled', cash(unsettled.cents), { sub: 'In dispute, or a refund on its way' })] : []),
];

function happenedOf(c) {
  const { shown, uses, reads, sales } = c;
  if (!c.arrived) return null;
  if (c.note) {
    const opened = shown.opened ? `, and ${atLeast(shown.opened)} opened it` : '';
    const button = c.campaign.creative_payload?.cta;
    return {
      text: `Sent to up to ${plural(c.counts.delivered, 'person', 'people')}${opened}.`,
      note: null,
      tiles: [
        { label: 'Opened', value: shown.opened === undefined ? PRIVATE : plus(shown.opened), private: shown.opened === undefined, tone: 'neutral' },
        ...(button && c.counted ? [{ label: 'Tapped your button', value: shown.website === undefined ? PRIVATE : plus(shown.website), private: shown.website === undefined, tone: 'success' }] : []),
      ],
    };
  }
  if (!c.coupon) {
    if (!reads) return { text: c.ended ? 'No home read your postcard.' : 'No home has read your postcard yet.', note: null, tiles: [] };
    const tapped = shown.either ? `, and ${atLeast(shown.either)} tapped Directions or your page` : '';
    return { text: `${plural(reads, 'home')} read your postcard${tapped}.`, note: null, tiles: [] };
  }
  const spent = c.spent ? `, for ${short(c.spent)} spent` : '';
  const typed = sales.missing
    ? `${plural(sales.missing, 'in-store use')} had no amount typed in, so real sales are higher.` : null;
  const missing = [apartText(sales), typed].filter(Boolean).join(' ') || null;
  if (!uses && c.back) {
    return { text: `${reads ? `${plural(reads, 'home')} read it. ` : ''}${plural(c.back, 'coupon was', 'coupons were')} used, and ${c.back === 1 ? 'that sale' : 'those sales'} went back in full.`, note: null, tiles: [] };
  }
  if (!uses) {
    if (!reads) return { text: c.ended ? 'No home read it.' : 'No home has read it yet.', note: null, tiles: [] };
    return { text: `${plural(reads, 'home')} read it, and no coupons were used${c.ended ? '' : ' yet'}.`, note: null, tiles: [] };
  }
  const used = `${plural(uses, 'coupon')} used`;
  if (sales.bookings > 0) {
    return { text: `${used}, for ${short(sales.booked)} in booked work. ${short(sales.net)} has come in so far.`, note: missing, tiles: [] };
  }
  if (sales.net > 0) return { text: `${used} and ${sales.least ? 'at least ' : ''}${short(sales.net)} in sales${spent}.`, note: missing, tiles: [] };
  return { text: `${used}${spent}.`, note: [apartText(sales), sales.missing ? `${plural(sales.missing, 'use')} had no amount typed in, so we can’t say what they brought in.` : null].filter(Boolean).join(' ') || null, tiles: [] };
}

const perDollar = (cents, spent) => (cents / spent >= 10 ? `$${num(Math.floor(cents / spent))}` : `$${(cents / spent).toFixed(2)}`);

function worthOf(c) {
  const { shown, uses, spent, paper, sales } = c;
  if (!c.arrived || c.note || !spent || c.early) return null;
  const saved = paper !== null && paper > spent ? { label: 'Less than paper', value: short(Math.round((paper - spent) / 100) * 100), tone: 'success' } : null;
  let tiles;
  if (c.coupon) {
    if (!uses) return null;
    const left = profitOf(c);
    tiles = [
      { label: 'Cost per use', value: cash(Math.round(spent / uses)), tone: 'neutral' },
      ...(sales.net > 0 ? [{ label: 'Sales per ad dollar', value: `${perDollar(sales.net, spent)}${sales.least ? '+' : ''}`, tone: 'neutral' }] : []),
      ...(left && left.left !== null ? [{ label: 'Left after costs', value: left.left < 0 ? `−${aboutWhole(left.left)}` : `~${aboutWhole(left.left)}${left.more ? '+' : ''}`, tone: left.left < 0 ? 'error' : 'success' }] : saved ? [saved] : []),
    ];
  } else {
    tiles = [
      { label: 'Spent', value: cash(spent), tone: 'neutral' },
      ...(shown.either ? [{ label: 'Cost per tap', value: `Up to ${cash(Math.round(spent / shown.either))}`, tone: 'neutral' }] : []),
      ...(saved ? [saved] : []),
    ];
  }
  const only = sales.bookings > 0 && sales.net > 0 && sales.open > 0 ? `Sales here are only the ${short(sales.net)} that has come in. ` : '';
  return {
    tiles: tiles.map((tile) => ({ private: false, ...tile })),
    note: paper !== null || only ? only + (paper === null ? '' : `Paper mail to the same ${num(c.counts.delivered)} homes would have cost about ${short(Math.round(paper / 100) * 100)}.`).trim() : null,
  };
}

// ─── What to try next ──────────────────────────────────────────

const draft = (label, change) => ({ kind: 'draft', label, change });
/** "Draft it wider", where there is a wider ring to draft: not from the widest one, nor from ZIP codes. */
const wider = (campaign) => (campaign.audience_mode === 'radius' && campaign.creative_payload?.radius_miles < Math.max(...C.RADIUS_MILES)
  ? draft('Draft it wider', 'wider') : null);

/** Three quarters of a discount, in round numbers; null where there is no smaller one to offer (a free item, 5%, $1). */
function smallerDiscount(offer) {
  const value = Number(offer?.discount_value) || 0;
  const step = offer?.discount_type === 'percentage' ? 5 : offer?.discount_type === 'fixed' ? 100 : 0;
  const less = step ? Math.floor((value * 0.75) / step) * step : 0;
  return less >= step && less > 0 && less < value ? less : null;
}

/**
 * One suggestion, or null. Fixed rules, in this order: something broken, then too small to tell, then the strongest
 * signal. Only numbers the page shows are used, so a suggestion never says what a withheld one would, and one that is
 * rounded is taken at its least or its most, so that what is said is true of any it can be. A button opens a draft, a setting or the scanner; it never sends anything.
 */
function nextOf(c, { notesLeft = null, notesAgainOn = null, couponSince = null, people = null, punchCard = null, sameHomes = null } = {}) {
  const { shown, uses, reads, sales, campaign, spent } = c;
  if (!c.arrived) return null;
  if (c.note) {
    if (notesLeft === null) return null;
    if (notesLeft > 0) {
      return { title: `You have ${plural(notesLeft, 'free note')} left${notesAgainOn ? ` before ${notesAgainOn}` : ' this month'}.`, body: 'Keep it for something people would thank you for.', action: null };
    }
    return { title: 'You’ve sent this month’s free notes.', body: notesAgainOn ? `You can send another from ${notesAgainOn}.` : 'You can send another soon.', action: null };
  }
  if (c.early || ['disputed', 'cancelled'].includes(c.status)) return null;
  // Something broken.
  if (c.coupon && uses >= 3 && sales.missing >= 3 && sales.missing * 2 >= uses) {
    return { title: `${plural(sales.missing, 'use')} had no amount.`, body: 'Tap an amount when you scan a coupon, and this page can say what your mail brings in.', action: { kind: 'scan_coupon', label: 'Open Scan coupon' } };
  }
  if (c.coupon && shown.order >= K && (c.counts.uses_online + c.back) * 2 < shown.order) {
    return {
      title: `At least ${num(shown.order)} homes started an order, and ${num(c.counts.uses_online + c.back)} finished.`,
      body: 'The minimum, the pickup times or the total may be stopping them. Place an order yourself, as a customer would, and see where it gets hard.',
      action: { kind: 'ordering_settings', label: 'Review ordering settings' },
    };
  }
  // Too small to tell.
  if (shown.delivered && shown.delivered < C.ENOUGH_TO_JUDGE) {
    const action = wider(campaign);
    return { title: `This mailing is too small to judge the ${c.coupon ? 'offer' : 'postcard'}.`,
      body: `It reached ${num(shown.delivered)} homes. ${action ? 'Send the next one a little wider and you’ll learn more from it.' : 'With more homes, the next one will tell you more.'}`, action };
  }
  // Sending again would cost more than it brings.
  if (sameHomes) {
    return { title: 'Same homes, no extra sales.', body: `These homes have had ${plural(sameHomes.times, 'coupon')} from you in ${num(sameHomes.days)} days, and this one was used no more, and sold no more, than the one before. Don’t send again yet. Save the money.`,
      action: sameHomes.reminded ? null : { kind: 'remind', label: 'Remind me in 3 weeks' } };
  }
  // The strongest signal.
  if (!c.coupon) {
    if (shown.either && reads && shown.either / reads >= 0.25) {
      return { title: `At least ${num(shown.either)} homes tapped Directions or your page, which is a strong start.`, body: couponSince ? `You’ve sent a coupon since, on ${longDay(campaign, couponSince)}. Give people a few weeks before the next piece.`
        : 'In a few weeks, a coupon gives the same homes a reason to come in.', action: null };
    }
  } else {
    if (shown.code >= K && uses * 2 < shown.code) {
      return { title: `At least ${num(shown.code)} homes opened the code, and ${num(uses)} used it.`, body: 'Try the scan yourself at the counter, and make sure whoever is on shift knows it.', action: { kind: 'scan_coupon', label: 'Test Scan coupon' } };
    }
    // From 7:00 a.m. to the end of its last day: a 7-day coupon is 7 days and some hours.
    const days = campaign.starts_at && campaign.ends_at ? Math.floor((new Date(campaign.ends_at) - new Date(campaign.starts_at)) / (24 * HOUR)) : null;
    if (shown.clipped >= K && uses * 4 < shown.clipped && days !== null && days < 25) {
      return {
        title: `At least ${num(shown.clipped)} homes clipped it, ${c.ended ? `but it ended after ${days} days` : `and it runs for ${days} days`}.`,
        body: 'People may need more time, or a day off, to come in. Try 30 days before you change the offer.',
        action: draft('Draft with 30 days', '30_days'),
      };
    }
    const profit = profitOf(c);
    const cut = campaign.creative_payload?.offer;
    if (profit && profit.left !== null && smallerDiscount(cut) && uses >= 5 && spent > 0 && sales.net / spent >= 3 && profit.left < sales.net * 0.1) {
      return { title: 'Good sales, little left after costs.', body: 'The discount may be deeper than this offer needs. A smaller one, or a higher minimum, leaves you more of each sale.', action: draft('Draft a smaller discount', 'smaller_discount') };
    }
    if (people && punchCard === false && uses >= 5 && people.d30_people >= 20 && people.d30_back >= 0 && people.d30_back * 5 < people.d30_people && (people.d30_back === 0 || people.d30_back >= K)) {
      return { title: 'Many used your coupons, few came back.', body: 'It’s been 30 days for them. A punch card gives people a reason to return.', action: { kind: 'punch_card', label: 'Set up a punch card' } };
    }
    if (reads >= 30 && shown.clipped !== undefined && most(shown.clipped) / reads < 0.15) {
      return { title: `${num(reads)} homes read it, and ${shown.clipped ? `fewer than ${num(shown.clipped + K)}` : 'none'} clipped it.`, body: 'A simpler offer, or a lower minimum, is easier to say yes to.', action: draft('Draft a simpler offer', 'offer') };
    }
  }
  if (shown.shown >= 30 && shown.opened !== undefined && most(shown.opened) / shown.shown < 0.3) {
    return { title: `At least ${num(shown.shown)} homes saw it, and ${shown.opened ? `fewer than ${num(shown.opened + K)}` : 'none'} opened it.`, body: 'A new headline or photo gives people a reason to look.', action: draft('Draft with a new headline', 'words') };
  }
  if (shown.opened >= 30 && reads / shown.opened < 0.5) {
    return { title: 'Many looked, and few stayed.', body: `At least ${num(shown.opened)} homes opened it, and ${num(reads)} read for 8 seconds. The short looks were free. Try new words or a photo.`, action: draft('Draft with new words', 'words') };
  }
  if (shown.delivered && ((shown.dismissed || 0) + (shown.stopped || 0)) * 5 >= shown.delivered) {
    return { title: 'Many homes put it away.', body: 'Send less often, or only to people who just moved in.', action: null };
  }
  if (c.status === 'budget_exhausted' && (uses >= 5 || !c.coupon)) {
    const action = wider(campaign);
    if (action) return { title: 'It reached everyone the budget could.', body: 'A wider ring brings it to homes that haven’t had it.', action };
  }
  return null;
}

// ─── The sections ──────────────────────────────────────────────

function mailboxSection(c) {
  const { shown } = c;
  const all = shown.delivered;
  const rows = [all === undefined ? bar('Delivered', all) : line('Delivered', num(all), { kind: 'bar', fraction: all > 0 ? 1 : 0, tone: 'primary' })];
  if (c.counts.shown !== undefined) rows.push(bar('Shown in the mailbox', shown.shown, all));
  rows.push(bar('Opened', shown.opened, all));
  // With nothing beside it to measure against, Delivered is a line, not a full bar.
  const alone = rows.filter((row) => !row.private).length === 1;
  if (!alone) rows.push(RULE);
  rows.push(cell('Dismissed', shown.dismissed, { sub: 'Taken off the shelf without using it' }), cell('Stopped your offers', shown.stopped));
  if (shown.days) rows.push(RULE, ...whenRows(shown));
  const withheld = rows.some((row) => row.private);
  let note = withheld ? `“${PRIVATE}” means this number, or one you could work out from it, covers fewer than ${K} homes.` : null;
  if (shown.opened === undefined && c.reads > 0) {
    note = `Opened is kept private when fewer than ${K} homes may be on either side. Your bill is always exact, so you still see that ${plural(c.reads, 'home')} read it.`;
  }
  return {
    key: 'mailbox', icon: 'mail', title: 'In the mailbox',
    summary: [all !== undefined ? `${num(all)} delivered` : null, shown.opened !== undefined ? `${plus(shown.opened)} opened` : null].filter(Boolean).join(' · ') || PRIVATE,
    intro: null, rows: alone ? rows.map((row) => (row.kind === 'bar' ? { ...row, kind: 'line' } : row)) : rows, callout: null,
    note: note ? { icon: 'lock', text: note } : null,
    // On a phone a section is a closed row; a small campaign's first one starts open, so what is kept private is said.
    open: shown.opened === undefined,
  };
}

const whenRows = (shown) => [
  heading('When they opened it'),
  ...['First day', 'Days 2 and 3', 'Day 4 or later'].map((label, i) => ({ ...bar(label, shown.days[i], shown.opened, 'accent'), value: shown.days[i] === undefined ? PRIVATE : plus(shown.days[i]) })),
];

function interestSection(c) {
  const { shown, counts, coupon } = c;
  if (!c.counted && !coupon) return null;
  const rows = [];
  if (coupon) {
    if (c.counted) rows.push(cell('Visited your page', shown.profile));
    rows.push(cell('Clipped the coupon', shown.clipped));
    if (c.counted) rows.push(cell('Tapped Directions', shown.directions));
    if (counts.code) rows.push(cell('Opened the code', shown.code));
    if (counts.order) rows.push(cell('Started an order', shown.order));
  } else {
    rows.push(cell('Tapped Directions', shown.directions), cell('Visited your page', shown.profile));
    if (counts.either) rows.push(cell('Either one', shown.either));
    if (c.campaign.creative_payload?.cta) rows.push(cell('Tapped your button', shown.website));
  }
  if (c.counted) rows.push(cell('Shared it at home', shown.shared));
  const two = coupon
    ? [shown.clipped !== undefined ? `${plus(shown.clipped)} clipped` : null, c.counted && shown.profile !== undefined ? `${plus(shown.profile)} visited your page` : null]
    : [shown.directions !== undefined ? `${plus(shown.directions)} Directions` : null, shown.profile !== undefined ? `${plus(shown.profile)} your page` : null];
  return {
    key: 'interest', icon: 'tap', title: 'Interest', summary: two.filter(Boolean).join(' · ') || PRIVATE,
    intro: 'Each home counts once in a line, and can be in several.', rows, callout: null, note: null,
  };
}

function salesSection(c) {
  const { sales, uses, spent, counts } = c;
  if (!c.coupon || !uses) return null;
  const least = (text) => (sales.least ? `At least ${text}` : text);
  const gave = sales.discountsUnknown > 0 ? (sales.discount > 0 ? `At least ${cash(sales.discount)}` : 'Not known') : cash(sales.discount);
  const wentBack = c.back ? `${plural(c.back, 'sale')} went back in full, so ${c.back === 1 ? 'its coupon isn’t' : 'their coupons aren’t'} counted as used` : null;
  const used = line('Coupons used', num(uses), { strong: true, sub: `${num(counts.uses_in_store)} in store · ${num(counts.uses_online)} on Pantopus` });
  const cost = [
    RULE, line('Advertising', cash(spent)),
    ...(spent ? [line('Cost per use', cash(Math.round(spent / uses)))] : []),
    ...(spent && sales.net > 0 ? [line('Sales per ad dollar', least(`$${(sales.net / spent).toFixed(2)}`))] : []),
  ];
  if (sales.bookings > 0) {
    return {
      key: 'sales', icon: 'dollar', title: 'Sales and cost', summary: `${short(sales.booked)} booked`, intro: null, callout: null,
      rows: [
        used, line('Booked', cash(sales.booked), { sub: 'After the discount' }), line('Discounts you gave', gave), RULE,
        line('Collected', cash(sales.collected), { sub: 'Deposits, and visits already paid' }),
        ...(sales.refunded > 0 ? [line('Refunded', `− ${cash(sales.refunded)}`, { sub: wentBack }), line('Collected, after refunds', cash(sales.net), { strong: true })] : []), ...apartRows(sales),
        RULE, line('Still to collect', cash(sales.open), { sub: 'Booked, less what was collected' }), ...cost,
      ],
      note: { icon: 'info', text: 'Booked work counts as sales once it’s paid for.' },
    };
  }
  const withAmount = uses - sales.missing;
  return {
    key: 'sales', icon: 'dollar', title: 'Sales and cost', intro: null, callout: null,
    summary: !sales.net && sales.waiting.cents > 0 && !sales.unsaid.count && !sales.unsettled.count && !sales.missing && !sales.refunded ? 'Nothing picked up yet' : !sales.net && sales.apart > 0 ? '$0 recorded' : withAmount > 0 ? `${least(short(sales.net))} recorded${!sales.missing && uses > 1 && !sales.apart ? ` · all ${num(uses)} uses have an amount` : ''}` : 'No amounts yet',
    rows: [
      used,
      line('Recorded sales', withAmount > 0 ? (sales.net ? least(cash(sales.net)) : cash(0)) : 'No amount yet', { strong: true, sub: sales.apart ? 'After the discount, once picked up' : sales.missing ? `After the discount, from ${num(withAmount)} of ${plural(uses, 'use')}` : 'After the discount' }),
      ...apartRows(sales),
      ...(sales.missing ? [line('Uses with no amount', num(sales.missing))] : []),
      line('Discounts you gave', gave, { sub: c.back ? 'Also on the sales that went back' : null }), line('Refunds', cash(sales.refunded), { sub: wentBack }), ...cost,
    ],
    note: null,
  };
}

function paidSection(c) {
  const { budget, reads, counts, shown } = c;
  if (!budget) return null;
  // In the first two days most homes haven't had their mail out: nothing is said yet about what they cost.
  const free = shown.delivered !== undefined && !c.early ? Math.max(0, counts.delivered - reads) : null;
  const rows = [line('Paid reads', num(reads), { strong: true, sub: `8 seconds or longer, ${cash(budget.price_per_read_cents)} each` })];
  // Once it is over only: beside an exact number of reads, an average that moves tells how long the last home read.
  if (['completed', 'cancelled'].includes(c.status) && reads >= K && c.readingSeconds > 0) rows.push(line('Average time reading', plural(c.readingSeconds, 'second')));
  if (budget.released_reads > 0) rows.push(line('Reads credited back', num(budget.released_reads), { sub: 'They looked suspicious, so you weren’t charged' }));
  let callout = null;
  if (free) {
    callout = { title: `${plural(free, 'home')} cost you nothing`, body: `Paper mail to those ${plural(free, 'home')} would have cost about ${short(Math.round((free * shared.PAPER_COST_PER_HOME_CENTS) / 100) * 100)}.` };
  }
  return {
    key: 'paid', icon: 'clock', title: 'Paid reads', summary: [`${num(reads)} paid`, free ? `${plural(free, 'home')} cost you nothing` : null].filter(Boolean).join(' · '),
    intro: null, rows, callout,
    note: callout && { icon: 'info', text: `Paper is estimated at ${cash(shared.PAPER_COST_PER_HOME_CENTS)} a home for design, print and postage.` },
  };
}

// ─── Profit ────────────────────────────────────────────────────

/**
 * What the sales with an amount left: their full price, less the discount, less goods and labor as a share of the full
 * price (a deep discount doesn't make the goods cheaper), less advertising. Before payment fees and overhead. Null when
 * there is nothing to work it out from.
 */
function profitOf(c) {
  const { sales, spent, margin } = c;
  // A booking is discounted as a whole and paid for in parts: until it is all in, there is nothing to say.
  if (!c.coupon || !(sales.net > 0) || sales.open > 0 || sales.discountsUnknown > sales.missing) return null;
  // The discount of the sales alone: not of what went back, nor of what isn't picked up.
  const rest = sales.refunded + sales.apart;
  const discount = rest > 0 ? Math.round((sales.discount * sales.net) / (sales.net + rest)) : sales.discount;
  const full = sales.net + discount;
  if (!margin) return { full, discount, left: null };
  const goods = Math.round((full * (100 - margin)) / 100);
  const each = full - goods - discount;
  // The uses with no amount add to it only where a sale still leaves something after its discount.
  return { full, discount, goods, left: each - spent, more: sales.missing > 0 && each > 0 };
}

const aboutWhole = (cents) => short(Math.round(Math.abs(cents) / 100) * 100);
const leftText = ({ left, more }) => (left < 0 ? `About ${aboutWhole(left)} short` : `About ${aboutWhole(left)}${more ? ' or more' : ''}`);

function profitSection(c) {
  const profit = profitOf(c);
  if (!profit || c.early) return null;
  const { sales, uses, spent, margin } = c;
  const ask = { kind: 'margin', value: margin || null, label: margin ? 'What you keep from a full-price sale' : 'What do you keep from a $100 sale, before ads?',
    sub: margin ? null : 'Optional. It tells you what a mailing leaves you, and how many sales cover the next one.' };
  const base = { key: 'profit', icon: 'chart', title: 'Profit estimate', intro: null, callout: null, ask };
  if (!margin) return { ...base, summary: 'Say what you keep of a sale', rows: [], note: null };
  const withAmount = uses - sales.missing - sales.waiting.count - sales.unsaid.count - sales.unsettled.count;
  return {
    ...base, summary: leftText(profit),
    rows: [
      line('These sales at full price', cash(profit.full)), line(sales.refunded > 0 || sales.apart > 0 ? 'Discounts on the sales you kept' : 'Discounts you gave', `− ${cash(profit.discount)}`),
      line(`Goods and labor (${100 - margin}% of full price)`, `− ${cash(profit.goods)}`), line('Advertising', `− ${cash(spent)}`), RULE,
      line('Left after these costs', leftText(profit), { strong: true, sub: 'Before payment fees and overhead', tone: profit.left < 0 ? 'error' : 'success' }),
    ],
    note: { icon: 'info', text: `${sales.missing ? `From the ${plural(withAmount, 'use')} with an amount.${profit.more ? ` The other ${num(sales.missing)} ${sales.missing === 1 ? 'adds' : 'add'} to it.` : ''} ` : ''}Some customers may have bought without the coupon.` },
  };
}

/** Who is new and who came back is added up over every campaign: one alone could point to a single home. */
const peopleSection = (c) => (c.coupon && c.uses ? {
  key: 'people', icon: 'people', title: 'New and returning customers', summary: 'In your 90-day totals', rows: [], callout: null, note: null,
  intro: 'New customers, and who came back, show in your 90-day totals. One campaign this size could point to a single home.',
  action: { kind: 'totals', label: 'See 90-day totals' },
} : null);

// ─── Compare ───────────────────────────────────────────────────

/** Whether two shares are further apart than chance would explain (two-proportion test, 95%). */
function apart(x1, n1, x2, n2) {
  if (!n1 || !n2) return false;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se > 0 && Math.abs(x1 / n1 - x2 / n2) / se >= 1.96;
}

/**
 * This coupon beside earlier ones: uses and what homes did for every 100 homes, and cost per use.
 * @param {object} c       this campaign, as `read` answers it
 * @param {object[]} others the chosen ones, the same way (up to 2)
 * @param {object[]} choices every earlier coupon that can be chosen: { id, name, line, chosen }
 */
function compareSection(c, others, choices) {
  if (!c.coupon || !choices.length) return null;
  const all = [c, ...others];
  // From the least to the most it can be: "10 to 19" of a small mailing isn't less than "19 to 20" of a large one.
  const share = (n, x) => (n / x.counts.delivered) * 100;
  const per100 = (n, x) => (n === undefined || !x.counts.delivered ? PRIVATE : n ? `${Math.floor(share(n, x))}–${Math.min(100, Math.ceil(share(most(n), x)))}` : '0');
  const costOf = (x) => (x.uses && x.spent ? x.spent / x.uses : null);
  const row = (label, of) => ({ label, values: all.map((x) => { const value = of(x); return { value, private: value === PRIVATE }; }) });
  const nameOf = (x) => (x === c ? 'This one' : x.campaign.name);
  const ranked = all.filter((x) => costOf(x) !== null).sort((a, b) => costOf(a) - costOf(b));
  const [best, second] = ranked;
  let text = 'Choose campaigns with coupons used, and this says which did best.';
  if (best && second) {
    const beats = ranked.slice(1).every((x) => apart(best.uses, best.reads, x.uses, x.reads));
    const third = ranked[2];
    const rest = third && !apart(second.uses, second.reads, third.uses, third.reads)
      ? ` The other two are too close to call: ${plural(Math.max(second.uses, third.uses), 'use')} against ${num(Math.min(second.uses, third.uses))} could be chance.` : '';
    if (c.early) text = 'It’s too early to say which did best: homes are still opening this one.';
    else text = beats ? `${best === c ? 'This one' : best.campaign.name} got the most uses for the money.${rest}` : `They’re too close to call: ${plural(best.uses, 'use')} against ${num(second.uses)} could be chance.`;
    if (c.running && !c.early) text += ' This one is still running, so its numbers can change.';
  }
  return {
    key: 'compare', icon: 'compare', title: 'Compare', intro: null, callout: null, rows: [],
    summary: others.length ? `With ${plural(others.length, 'earlier coupon')}` : `${plural(choices.length, 'earlier coupon')} to choose from`,
    table: others.length ? {
      heading: 'Every 100 homes', columns: all.map(nameOf),
      rows: [
        row('Opened', (x) => per100(x.shown.opened, x)), row('Clipped', (x) => per100(x.shown.clipped, x)),
        row('Used', (x) => (x.counts.delivered ? ((x.uses / x.counts.delivered) * 100).toFixed(1) : '–')),
        row('Cost per use', (x) => (costOf(x) === null ? '–' : cash(Math.round(costOf(x))))),
      ],
    } : null,
    choices, most: Math.min(2, choices.length),
    note: others.length ? { icon: 'info', text } : null,
  };
}

// ─── The page ──────────────────────────────────────────────────

/** Before the morning it arrives: how many, how much, and nothing else yet. */
function expectSection(c) {
  const homes = Number(c.campaign.k_anon_reach_estimate) || 0;
  if (!c.budget || !homes) return null;
  const price = c.budget.price_per_read_cents;
  const most = Math.min(c.budget.total_reads, homes);
  const low = Math.min(most, Math.round(homes * C.READ_RATE_LOW));
  const high = Math.min(most, Math.round(homes * C.READ_RATE_HIGH));
  const range = (a, b, f) => (a === b ? f(a) : `${f(a)} to ${f(b)}`);
  return {
    key: 'expect', icon: 'clock', title: 'What to expect', summary: `About ${num(homes)} homes`, intro: null, callout: null, note: null,
    rows: [
      line('Homes it can reach', `About ${num(homes)}`),
      line('Homes likely to read it', range(low, high, num), { sub: 'Our usual estimate' }),
      line('Likely cost', range(low * price, high * price, cash)),
      line('The most you can spend', cash(c.budget.funded_cents), { sub: 'Already paid. The rest comes back.' }),
    ],
  };
}

/**
 * The whole page. `compare`: { others: [{ campaign, budget }], choices } from metrics.js; `notes`: what is left of the
 * month's free notes; `stock`: the item it is there to sell and what was sold of it (mailCampaigns/remaining.js); `around`: the street or name of the place its ring is drawn around; `couponSince`: when a coupon went out
 * after this postcard; `margin`: what the business keeps of a $100 sale; `advice`: what suggestions need beyond this
 * campaign (metrics.adviceFor); `endFee`: what Pantopus would keep if it were ended right now (settlement.untouchedRefundTerms). Null for a draft, or a campaign that isn't paid for yet.
 */
function pageFor(campaign, budget, { compare = null, notes = null, around = null, couponSince = null, endFee = 0, margin = null, advice = {}, stock = null, now = new Date() } = {}) {
  if (['draft', 'funding_pending'].includes(campaign.status) || (!budget && campaign.audience_mode !== 'own_customers')) return null;
  const c = { ...read(campaign, budget, now), around, endFee, margin, item: stock?.item || null };
  const head = headOf(c);
  if (!c.arrived) {
    const expect = takenBack(c) ? null : expectSection(c);
    return { version: 1, head, happened: null, worth: null, next: null, sections: expect ? [expect] : [], footer: { icon: 'clock', text: takenBack(c) ? 'It was never delivered.' : 'Numbers start here the morning it arrives.' } };
  }
  const when = c.shown.days
    ? { key: 'when', icon: 'clock', title: 'When they opened it', summary: c.shown.days[0] ? `${plus(c.shown.days[0])} on the first day` : `${plus(c.shown.opened)} opened`, intro: null, rows: whenRows(c.shown).slice(1), callout: null, note: null }
    : null;
  const others = (compare?.others || []).map((x) => read(x.campaign, x.budget, now));
  const sections = c.note ? [when] : [mailboxSection(c), interestSection(c), stock?.section, salesSection(c), paidSection(c), profitSection(c), compareSection(c, others, compare?.choices || []), peopleSection(c)];
  return {
    version: 1,
    head,
    happened: happenedOf(c),
    worth: worthOf(c),
    next: nextOf(c, { ...notes, couponSince, ...advice }),
    sections: sections.filter(Boolean),
    footer: { icon: 'lock', text: c.note ? NOTE_LINE : EXACT_LINE },
  };
}

module.exports = { smallerDiscount, pageFor, sift, countsOf, TENS_LINE, PRIVATE, K, words: { num, cash, short, plural, perDollar, plus }, safe, apart, read, soldOf, apartText, line, RULE, statusOf };
