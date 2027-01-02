'use strict';

/**
 * How much money Crew Days put at risk, and whether there is room for more (docs/product/crew-day/README.md). Rules only: it is
 * given the charges, the losses and the reviews, and reads nothing and writes nothing itself. It knows no route, no page and no
 * table, so a shared check can use it as it is.
 *
 *  - Each charge counts at 100% and $30 more, from the moment its card is asked until 120 days after the later of its capture and
 *    its visit; longer while a case is open. A part that went back changes nothing. One that went back in full counts no more. A
 *    bank's dispute counts from its first day until it is decided, however old the charge is and whatever went back.
 *  - The money set aside is worth nothing without a dated check of at most seven days ago. A larger set of limits counts only
 *    once the checked money covers all of it.
 *  - Two stops, each by itself. DISPUTES: anything new stops at the first one. A complete review by staff and a later date set by
 *    the founder open it again, for the disputes that review names and nothing after it.
 *  - LOSS: anything new stops at $200 that Pantopus is out of pocket on, added up over the whole pilot from its first day. No
 *    review, date, month, top-up or restart changes that sum: only money that really came back does. Once it was reached it is
 *    remembered (./lossStop.js), and when money that came back brings the sum below it, a review and the founder's date are
 *    needed too, both later than that. More than $200 is a decision of its own, made here in the code and never by a setting.
 *  - Whatever is unset, unreadable, out of date or doubtful counts as closed.
 *
 * Settings, all the founder's:
 *   CREW_DAY_PAID_ROUTES=on                    their yes
 *   CREW_DAY_LIMITS=first|second               the approved set of limits
 *   CREW_DAY_FUNDING_VERIFIED=2027-01-10:100000  the day somebody checked the money set aside, and how much it was, in cents
 *   CREW_DAY_REOPENED=2027-02-03T18:00:00Z     when they opened it again, after the review
 *   CREW_DAY_BUSINESS_MAX_CENTS=50000          the most that may be at risk with any one business. Unset: only the pilot's own limit
 *   CREW_DAY_BUSINESS_LIMITS=<id>:30000,<id>:0   the same for one business. The smaller of all of them holds, so none raises anything
 *   CREW_DAY_FUNDING_DAYS, CREW_DAY_COUNT_DAYS, CREW_DAY_COUNT_EXTRA_CENTS, CREW_DAY_MAX_LOSS_CENTS   optional, and only ever stricter
 */

const { DateTime } = require('luxon');

const RULES = {
  sets: {
    first: { funded_cents: 100000, max_cents: 80000, protected_cents: 20000 },
    second: { funded_cents: 150000, max_cents: 125000, protected_cents: 25000 },
  },
  zone: 'America/Los_Angeles',
  funding_days: 7,
  count_days: 120,
  extra_cents: 3000,
  max_loss_cents: 20000,
  // What a bank takes for a dispute, and once more for one that was contested and not won.
  dispute_fee_cents: 1500,
  contest_fee_cents: 1500,
  stops_at_first_dispute: true,
};
const DAY_MS = 24 * 60 * 60 * 1000;
const whole = (value) => (/^\d{1,9}$/.test(String(value ?? '').trim()) ? Number(value) : null);
/** A setting that may only make a rule stricter: `pick` is Math.min or Math.max. */
const stricter = (env, name, own, pick) => { const set = whole(env[name]); return set === null || set === 0 ? own : pick(own, set); };

/** What the settings say today: { on, set, limits, funding, count_days, extra_cents, max_loss_cents, missing }. */
function configured(env = process.env, now = Date.now()) {
  const days = stricter(env, 'CREW_DAY_FUNDING_DAYS', RULES.funding_days, Math.min);
  const [, date, cents] = /^(\d{4}-\d{2}-\d{2}):(\d{1,9})$/.exec(String(env.CREW_DAY_FUNDING_VERIFIED || '').trim()) || [];
  const today = DateTime.fromMillis(now, { zone: RULES.zone }).startOf('day');
  const checked = date ? DateTime.fromISO(date, { zone: RULES.zone }).startOf('day') : null;
  const age = checked?.isValid ? Math.round(today.diff(checked, 'days').days) : null;
  const good = age !== null && age >= 0 && age <= days;
  const funding = { cents: good ? Number(cents) : 0, said_cents: checked?.isValid ? Number(cents) : null, verified_on: checked?.isValid ? date : null, good_until: checked?.isValid ? checked.plus({ days }).toISODate() : null, good };
  const named = Object.hasOwn(RULES.sets, String(env.CREW_DAY_LIMITS || '').trim()) ? String(env.CREW_DAY_LIMITS).trim() : null;
  // The set that is named, or the next smaller one the checked money covers: a name alone raises nothing.
  const smaller = named && Object.entries(RULES.sets).filter(([, one]) => one.funded_cents <= RULES.sets[named].funded_cents).sort((a, b) => b[1].funded_cents - a[1].funded_cents);
  const [set, limits] = smaller ? smaller.find(([, one]) => one.funded_cents <= funding.cents) || smaller[smaller.length - 1] : [null, null];
  const business = businessLimits(env);
  const missing = [...(named ? [] : ['the set of limits']), ...(business.unread ? ['a readable limit for each business: one names nobody'] : []), ...(good ? [] : [checked?.isValid ? `a check of the money set aside: the last one, ${date}, is too old` : 'a dated check of the money set aside'])];
  return { on: String(env.CREW_DAY_PAID_ROUTES || '').trim() === 'on', named, set, limits, funding, missing, count_days: stricter(env, 'CREW_DAY_COUNT_DAYS', RULES.count_days, Math.max),
    extra_cents: stricter(env, 'CREW_DAY_COUNT_EXTRA_CENTS', RULES.extra_cents, Math.max), max_loss_cents: stricter(env, 'CREW_DAY_MAX_LOSS_CENTS', RULES.max_loss_cents, Math.min), reopened_at: Date.parse(env.CREW_DAY_REOPENED || '') || null, business };
}
/** The limits of single businesses: { all, own: Map }. One that is there and can't be read lets nothing in. */
function businessLimits(env = process.env) {
  const all = String(env.CREW_DAY_BUSINESS_MAX_CENTS ?? '').trim();
  const own = String(env.CREW_DAY_BUSINESS_LIMITS || '').split(',').map((one) => one.trim()).filter(Boolean).map((one) => { const at = one.indexOf(':'); return [one.slice(0, at < 0 ? undefined : at).trim().toLowerCase(), at < 0 ? 0 : whole(one.slice(at + 1)) ?? 0]; });
  const limits = new Map();
  // Named twice: the smaller one.
  for (const [id, cents] of own) limits.set(id, Math.min(cents, limits.get(id) ?? Infinity));
  return { all: all ? whole(all) ?? 0 : null, own: limits, unread: own.some(([id]) => !/^[0-9a-f-]{36}$/.test(id)) };
}
/** The most that may be at risk with this business, never more than the pilot's: { cents, own }. `own`: a limit of its own holds. */
function businessCeiling(config, businessUserId) {
  const { all, own } = config.business;
  const mine = [all, own.get(String(businessUserId || '').toLowerCase())].filter((one) => one !== null && one !== undefined);
  const pilots = ceiling(config);
  const cents = Math.min(pilots, ...mine);
  return { cents, own: mine.length > 0 && cents < pilots };
}
/** The most that may be at risk: the set's own, and never more than the checked money without its protected part. */
const ceiling = ({ limits, funding }) => (limits ? Math.max(0, Math.min(limits.max_cents, funding.cents - limits.protected_cents)) : 0);

/**
 * Why a charge that was taken counts, and until when: { why, until } or null. `charge`: { captured_at, service_ends_at, back_cents,
 * cents, disputed, open_case }.
 */
function counts(charge, { count_days: days }, now = Date.now()) {
  if (charge.disputed) return { why: 'A bank\'s dispute is open', until: null };
  if (charge.open_case) return { why: 'A case is open', until: null };
  if (charge.back_cents >= charge.cents) return null;
  // Its whole price, until somebody can say what its crew gets (./money.js, keptOf).
  if (charge.crew_cents === null) return { why: 'What the crew gets of it isn\'t worked out yet', until: null };
  const from = Math.max(...[charge.captured_at, charge.service_ends_at].map((at) => Date.parse(at)).filter(Number.isFinite), 0);
  // Nobody knows since when: it counts.
  if (!from) return { why: 'Its date can\'t be read', until: null };
  const until = from + days * DAY_MS;
  return until > now ? { why: `${days} days after the payment and the visit`, until: new Date(until).toISOString() } : null;
}
const atRisk = (charge, { extra_cents: extra }) => charge.cents + extra;

/**
 * What Pantopus is out of pocket on one charge, never less than nothing: what came in and stayed, less what the crew has or gets of
 * it, less the card's fee, less the bank's fees. `charge`: { cents, back_cents, crew_cents, card_fee_cents, dispute, contested, more_cents }.
 */
function lossOf(charge) {
  return Math.max(0, -(charge.cents - charge.back_cents - charge.crew_cents - charge.card_fee_cents - feesOf(charge)));
}
/** What a bank took for a dispute, and whatever it took beyond the charge. */
function feesOf(charge) {
  const fees = charge.dispute ? RULES.dispute_fee_cents + (charge.contested && charge.dispute !== 'won' ? RULES.contest_fee_cents : 0) : 0;
  return fees + (charge.more_cents || 0);
}
/**
 * The same with what came back apart: { lost_cents, recovered_cents, loss_cents }, the first less the second is the third. A dispute
 * that is open has cost nothing yet, and hides nothing that was lost before it. `recovered_cents` of the charge: what the crew really gave back.
 */
function lossesOf(charge) {
  // Nobody can say yet what its crew gets: it is at risk with its whole price (counts), and no loss until it is known.
  if (charge.crew_cents === null) return { lost_cents: 0, recovered_cents: 0, loss_cents: 0 };
  const known = charge.disputed ? { ...charge, dispute: null, more_cents: 0 } : charge;
  const [lost, loss] = [lossOf({ ...known, crew_cents: known.crew_cents + (known.recovered_cents || 0) }), lossOf(known)];
  return { lost_cents: lost, recovered_cents: lost - loss, loss_cents: loss };
}
/**
 * The losses of charges, and beside them what two people settled in writing (./moneySettled.js). All that was settled of one payment is added
 * up, or of one visit where no payment is named. Where its own charges show a loss already the larger of the two counts, never both.
 */
function withSettled(losses, settled) {
  const all = losses.map((one) => ({ ...one }));
  const together = new Map();
  // Payments first: what is said of a visit is held against them.
  for (const one of [...settled].sort((a, b) => Number(Boolean(b.payment_id)) - Number(Boolean(a.payment_id)))) {
    const id = one.payment_id || one.booking_id || one.key;
    together.set(id, { ...one, cents: one.cents + (together.get(id)?.cents || 0) });
  }
  for (const { key, payment_id: payment, booking_id: booking, day_id: day, cents } of together.values()) {
    const own = all.filter((one) => (payment ? one.payment_id === payment : booking && one.booking_id === booking));
    const more = cents - own.reduce((sum, one) => sum + one.loss_cents, 0);
    if (!own.length) all.push({ payment_id: payment || null, kind: 'settled', key, booking_id: booking || null, day_id: day || null, business_user_id: null, dispute: null, lost_cents: cents, recovered_cents: 0, loss_cents: cents });
    else if (more > 0) Object.assign(own[0], { lost_cents: own[0].lost_cents + more, loss_cents: own[0].loss_cents + more });
  }
  return all;
}

/** What a review has to say before it counts. The rest, what is at risk and the money set aside, is written down with it by the server. */
const REVIEW = { cause: 'What happened, and why?', remedy: 'What changes, so that it doesn\'t happen again?', decision: 'What did the founder decide?', next_review: 'When is the next review?' };
/** The fields that are missing, in the order they are asked. */
const missingIn = (review) => Object.keys(REVIEW).filter((key) => (key === 'next_review' ? !/^\d{4}-\d{2}-\d{2}$/.test(String(review?.[key] || '')) : String(review?.[key] || '').trim().length < 10));

/**
 * What stops everything new: [{ key, needs, text }]. `needs`: what has to come next, 'recovery', 'review' or 'founder'. `reviews`: complete
 * ones, the newest first, each { at, disputes }. A review counts only once the founder's own date lies after it. `remembered`: the last
 * time the losses reached their limit or fell below it again, { state: 'reached'|'under', at }, or null when they never reached it.
 */
function stops({ disputes, loss_cents: loss, reviews, remembered = null }, config, now = Date.now()) {
  const opened = config.reopened_at && config.reopened_at <= now ? config.reopened_at : null;
  const seen = opened ? reviews.find((review) => Date.parse(review.at) <= opened) : null;
  const newest = reviews[0] || null;
  const fresh = disputes.filter((id) => !(seen?.disputes || []).includes(id));
  const out = [];
  if (fresh.length && RULES.stops_at_first_dispute) {
    const named = fresh.every((id) => (newest?.disputes || []).includes(id));
    out.push({ key: 'dispute', disputes: fresh, needs: named ? 'founder' : 'review', text: `${fresh.length === 1 ? 'A bank\'s dispute' : `${fresh.length} bank disputes`} ${named ? `${fresh.length === 1 ? 'was' : 'were'} reviewed and ${fresh.length === 1 ? 'waits' : 'wait'} for the founder.` : `${fresh.length === 1 ? 'hasn\'t' : 'haven\'t'} been reviewed.`}` });
  }
  if (loss >= config.max_loss_cents) {
    out.push({ key: 'loss', loss_cents: loss, needs: 'recovery', text: 'The pilot\'s losses reached their limit. Nothing new is taken until money that came back brings them below it. A review alone changes nothing.' });
  } else if (remembered) {
    // Below the limit again, or not yet written down as such: closed until both the review and the founder's date are later.
    const since = remembered.state === 'under' ? Date.parse(remembered.at) : Infinity;
    if (!(seen && Date.parse(seen.at) > since)) {
      const needs = newest && Date.parse(newest.at) > since ? 'founder' : 'review';
      out.push({ key: 'loss', loss_cents: loss, needs, text: `The pilot's losses reached their limit and are below it again. Nothing new is taken until ${needs === 'founder' ? 'the founder opens it: the review since then is written' : 'a new review is written and the founder opens it after that'}.` });
    }
  }
  return out;
}

module.exports = { RULES, REVIEW, configured, ceiling, counts, atRisk, lossOf, feesOf, lossesOf, missingIn, stops, withSettled, businessCeiling };
