'use strict';

/**
 * A model of what Crew Days could lose, for later, when there are more of them (docs/product/crew-day/README.md). Analysis alone: pure, handed what it
 * works on, and no rule, limit, setting or payout reads its answer. What decides today is ./commitment.js, which counts every charge in full.
 *
 * Three numbers, each of another kind, never added up and never set off against each other:
 *  - `at_risk`: every charge that counts, whole and with its extra, as the rule of today has it.
 *  - `expected_loss`: open cases in full, and the late claims that are still to come from the rest, by what finished charges really cost.
 *  - `set_aside`: the cash this model would keep: each charge once, at the most that is asked of it by an open case, by its crew failing, or by
 *    late claims. Never less than one shared mistake would cost, and never less than the floor.
 *
 * Without enough finished charges there is no rate. Then nothing is expected (null, not nothing), and every charge is backed in full.
 */

const DAY = 24 * 60 * 60 * 1000;
/** How much has to be finished before a rate means anything. */
const ENOUGH = { charges: 100, crews: 3, claims: 10 };
/** One mistake of ours in every charge at once, as shares of the charge. Examples, not forecasts. */
const ERRORS = [5, 10, 25];

const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
const median = (list) => { if (!list.length) return null; const sorted = [...list].sort((a, b) => a - b); const half = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
const m = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const pct = (share) => Math.round(share * 1000) / 10;

/** What finished charges cost, for each dollar taken: { rate, days, charges, crews, claims } or the reason there is no rate. `finished`: [{ crew, cents, loss_cents, claim_days }]. */
function rateOf(finished) {
  const crews = new Set(finished.map((one) => one.crew)).size;
  const claims = finished.filter((one) => one.claim_days !== null && one.claim_days !== undefined);
  const base = { charges: finished.length, crews, claims: claims.length };
  const gaps = [];
  if (finished.length < ENOUGH.charges) gaps.push(`${count(finished.length, 'charge')} ${finished.length === 1 ? 'is' : 'are'} finished. A rate needs ${ENOUGH.charges}.`);
  if (crews < ENOUGH.crews) gaps.push(`They come from ${count(crews, 'crew')}. A rate needs ${ENOUGH.crews}.`);
  if (gaps.length) return { ...base, rate: null, days: null, gaps };
  const taken = sum(finished, (one) => one.cents);
  if (claims.length < ENOUGH.claims) gaps.push(`Only ${count(claims.length, 'late claim')} so far, so when they come is taken as even over the time.`);
  return { ...base, rate: sum(finished, (one) => one.loss_cents) / taken, days: claims.length < ENOUGH.claims ? null : claims.map((one) => one.claim_days), gaps };
}
/** The part of all late claims that is still to come for a charge of this age. */
function stillToCome(age, whole, days) {
  const known = Math.max(0, age);
  return days ? days.filter((one) => one > known).length / days.length : Math.max(0, Math.min(1, (whole - known) / whole));
}

/**
 * `charges`: what counts now, [{ key, crew (null when nobody can tell), cents, risk_cents, open_case, since (ISO, null when not paid yet), lost_cents }].
 * `finished`: charges whose time is over. `recoveries`: [{ asked_cents, back_cents, days }]. `floor_cents`: the least cash. `count_days`: how long a charge counts.
 */
function model({ charges, finished = [], recoveries = [], floor_cents: floor, count_days: whole, now }) {
  const seen = new Set();
  // One charge is one line, whoever hands it in twice.
  const list = charges.filter((one) => !seen.has(one.key) && seen.add(one.key));
  const past = rateOf(finished);
  const all = sum(list, (one) => one.risk_cents);
  // What was lost already is gone, and can't be lost again.
  const most = (one) => Math.max(0, one.risk_cents - (one.lost_cents || 0));
  const cases = list.filter((one) => one.open_case);
  const rest = list.filter((one) => !one.open_case);
  const late = (one) => (past.rate === null ? null : Math.min(most(one), one.cents * past.rate * stillToCome(one.since ? (now - Date.parse(one.since)) / DAY : 0, whole, past.days)));
  const casesCents = sum(cases, most);
  const lateCents = past.rate === null ? null : Math.ceil(sum(rest, late));

  const byCrew = new Map();
  for (const one of list) byCrew.set(one.crew, [...(byCrew.get(one.crew) || []), one]);
  const crews = [...byCrew].map(([crew, mine]) => ({ crew, charges: mine.length, at_risk_cents: sum(mine, (one) => one.risk_cents), share_pct: all ? pct(sum(mine, (one) => one.risk_cents) / all) : 0, fails_cents: sum(mine, most) })).sort((a, b) => b.fails_cents - a.fails_cents || (String(a.crew) < String(b.crew) ? -1 : 1));
  // Charges of nobody knows whom could all be one crew's.
  const named = crews.filter((one) => one.crew !== null);
  const unnamed = crews.find((one) => one.crew === null);
  const biggest = named[0] || null;
  const failing = new Set([...(biggest ? [biggest.crew] : []), ...(unnamed ? [null] : [])]);
  const wrong = (one, share) => Math.min(most(one), Math.ceil((one.cents * share) / 100));
  // In each, a charge is lost once, at the most that is asked of it.
  const scenarios = [
    { key: 'one_crew', cents: sum(list, (one) => (one.open_case || failing.has(one.crew) ? most(one) : 0)), text: 'The crew with the most open charges fails, and every one of them goes back. Open cases are lost too.' },
    ...ERRORS.map((share) => ({ key: `shared_error_${share}`, cents: sum(list, (one) => (one.open_case ? most(one) : wrong(one, share))), text: `One mistake of ours in every charge costs ${share}% of each. Open cases are lost too.` })),
    { key: 'both', cents: sum(list, (one) => (one.open_case || failing.has(one.crew) ? most(one) : wrong(one, ERRORS[ERRORS.length - 1]))), text: `That crew fails, and the mistake costs ${ERRORS[ERRORS.length - 1]}% of every other charge.` },
  ];
  const backed = past.rate === null ? sum(list, most) : Math.ceil(sum(list, (one) => (one.open_case || failing.has(one.crew) ? most(one) : late(one))));
  const back = recoveries.filter((one) => one.asked_cents > 0);
  const whole_back = back.filter((one) => one.back_cents >= one.asked_cents && Number.isFinite(one.days));
  const asked = sum(back, (one) => one.asked_cents);
  const gaps = [...past.gaps, ...(unnamed ? [`${count(unnamed.charges, 'charge')} can't be told by crew, and count as one crew's.`] : []), ...(back.length < ENOUGH.claims ? [`${count(back.length, 'time')} money had to come back from a crew. That is too few to say how fast it does.`] : []), 'How the money at the bank stands isn\'t known here.'];
  return {
    at_risk: { cents: all, charges: list.length, text: `${m(all)} counts, by today's rule.` },
    expected_loss: { cents: lateCents === null ? null : casesCents + lateCents, text: lateCents === null ? 'Not known. Too little is finished to expect anything.' : `${m(casesCents + lateCents)}: open cases in full, and late claims by what finished charges cost.` },
    set_aside: { cents: Math.max(floor, backed, ...scenarios.filter((one) => one.key !== 'both').map((one) => one.cents)), in_full: past.rate === null, floor_cents: floor, text: past.rate === null ? 'Every charge in full, since too little is known.' : 'Open cases and the biggest crew in full with late claims for the rest, or the worst of the mistakes below if that is more. Never less than the floor.' },
    cases: { cents: casesCents, charges: cases.length }, late_claims: { cents: lateCents, charges: rest.length, rate_pct: past.rate === null ? null : Math.round(past.rate * 10000) / 100, finished: past.charges },
    crews, scenarios, recovery: { asked_cents: asked, back_cents: sum(back, (one) => Math.min(one.back_cents, one.asked_cents)), back_pct: asked ? pct(sum(back, (one) => Math.min(one.back_cents, one.asked_cents)) / asked) : null, median_days: whole_back.length < ENOUGH.claims ? null : Math.round(median(whole_back.map((one) => one.days)) * 10) / 10, times: back.length },
    gaps,
  };
}

module.exports = { ENOUGH, ERRORS, rateOf, stillToCome, model };
