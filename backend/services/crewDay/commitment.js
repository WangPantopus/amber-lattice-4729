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
 *  - Anything new stops at $200 of loss, added up over the whole pilot, and at the first dispute. A complete review by staff and
 *    a later date set by the founder open it again, for what that review names and nothing after it.
 *  - Whatever is unset, unreadable, out of date or doubtful counts as closed.
 *
 * Settings, all the founder's:
 *   CREW_DAY_PAID_ROUTES=on                    their yes
 *   CREW_DAY_LIMITS=first|second               the approved set of limits
 *   CREW_DAY_FUNDING_VERIFIED=2027-01-10:100000  the day somebody checked the money set aside, and how much it was, in cents
 *   CREW_DAY_REOPENED=2027-02-03T18:00:00Z     when they opened it again, after the review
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
  const missing = [...(named ? [] : ['the set of limits']), ...(good ? [] : [checked?.isValid ? `a check of the money set aside: the last one, ${date}, is too old` : 'a dated check of the money set aside'])];
  return { on: String(env.CREW_DAY_PAID_ROUTES || '').trim() === 'on', named, set, limits, funding, missing, count_days: stricter(env, 'CREW_DAY_COUNT_DAYS', RULES.count_days, Math.max),
    extra_cents: stricter(env, 'CREW_DAY_COUNT_EXTRA_CENTS', RULES.extra_cents, Math.max), max_loss_cents: stricter(env, 'CREW_DAY_MAX_LOSS_CENTS', RULES.max_loss_cents, Math.min), reopened_at: Date.parse(env.CREW_DAY_REOPENED || '') || null };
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

/** What a review has to say before it counts. The rest, what is at risk and the money set aside, is written down with it by the server. */
const REVIEW = { cause: 'What happened, and why?', remedy: 'What changes, so that it doesn\'t happen again?', decision: 'What did the founder decide?', next_review: 'When is the next review?' };
/** The fields that are missing, in the order they are asked. */
const missingIn = (review) => Object.keys(REVIEW).filter((key) => (key === 'next_review' ? !/^\d{4}-\d{2}-\d{2}$/.test(String(review?.[key] || '')) : String(review?.[key] || '').trim().length < 10));

/**
 * What stops everything new: [{ key, text }]. `reviews`: complete ones, the newest first, each { at, disputes, loss_cents }. A review
 * counts only once the founder's own date lies after it.
 */
function stops({ disputes, loss_cents: loss, reviews }, config, now = Date.now()) {
  const opened = config.reopened_at && config.reopened_at <= now ? config.reopened_at : null;
  const seen = opened ? reviews.find((review) => Date.parse(review.at) <= opened) : null;
  const fresh = disputes.filter((id) => !(seen?.disputes || []).includes(id));
  const out = [];
  if (fresh.length && RULES.stops_at_first_dispute) out.push({ key: 'dispute', disputes: fresh, text: `${fresh.length === 1 ? 'A bank\'s dispute hasn\'t' : `${fresh.length} bank disputes haven't`} been reviewed.` });
  if (loss - (seen?.loss_cents || 0) >= config.max_loss_cents) out.push({ key: 'loss', loss_cents: loss, text: 'The pilot\'s losses reached their limit.' });
  return out;
}

module.exports = { RULES, REVIEW, configured, ceiling, counts, atRisk, lossOf, feesOf, missingIn, stops };
