#!/usr/bin/env node
'use strict';

/**
 * Offline, one closed month. Pipe a de-identified JSON statement into this command.
 * All keys are opaque local reconciliation keys, never account details. No network,
 * credentials, storage, customer lists or fee changes. Only company totals leave here.
 *
 * One need is the original obligation and deadline, including retries across products.
 * Split payments have distinct event ids and the same obligation and fee basis.
 * Submit net earned fees AFTER fee reversals. Refunds of principal are not a second
 * expense. Exclude tips, tax, payment holds, gift loads and unsettled ad budgets.
 * Include costs even for free, failed and abandoned use. Missing costs are unknown.
 * All monetary inputs and amounts in the result are integer microdollars.
 *
 * Statement input, one currency and period per invocation:
 * needs [{id, household, outcome, incremental, provider, source, firstForProvider, introductionConfirmed, paidMail}]
 * A pickup must also have kind "pickup" and confirmed: true from the handover
 * record. A timer or acceptance is insufficient. Unmatched households are null.
 * charges [{id, need, basis, netPaid, earnedFee, settled}] (one per settled tender,
 * including a counter payment or gift redemption, never a load or a reward).
 * Mixed tender has one need. Restate all payments of a fully reversed obligation
 * and set fullyReversed on the completion if money crossed months. A fee
 * collected on a separate charge does not prove a handover. Free work has
 * no payment rows. Outside orders belong only in the separate field study.
 * locations [{location, tier, state, channel, collected, sales, matched, sellerCosts, coreSales, coreCosts, minutes, coreMinutes}]
 *   tier is the billed tier for this month even if access has since changed. Sales exclude
 *   tax and tips, sellerCosts exclude the plan. Only compare equivalent periods.
 * Optional planReview {month, paymentCount, collected, payments} to match those final
 * location bills against business software payments across channels. One allocation
 * per payment for this service month only. Use the payment id, not a product, device,
 * restoration or webhook id. Each row is {id, month, location, channel, contract, tier,
 * kind, state, charged, refunded}. A contract is one independently billed line on its
 * channel, not a whole invoice or customer. Refunds are cumulative. Use settled monthly payments
 * and their settled upgrade differences. A failed attempt has zero charged and refunded.
 * Keep Home+, advertising and physical orders out of both sides of this comparison.
 * payouts [{id, account, volume, settled, newSingleMerchant}] and payoutRates {account, event, volume_bps}
 * Optional payoutReview [{account, events, volume, instantExtra?, direct?}] per recipient.
 * instantExtra is the incremental monthly cost at the same cadence and seller proceeds.
 * direct requires sameTerms (amounts, fee bearer, tax, reporting and dispute liability),
 * sameSellerNet and incremental monthly costs for processing, onboarding, support, reporting,
 * refunds, disputes, recovery and migration. Include residual bank costs in processing.
 * Leave an unsupported option absent. Neither comparison changes observed expenses.
 * costs [{id, kind, amount}] excluding the bank events above, plus settledMail, recoveries and fixed.
 * Mark reconciled and aiReconciled true only after matching all ledgers, including unpaid activity.
 * Optional aiReview {requestCount, calls}: one row per logged turn, including unpaid work,
 * failures, background checks and retries. Each {id, need?, amount, free, failed, latencyMs,
 * inputTokens, outputTokens} uses an opaque id and its reconciled cost, null if unknown.
 * Use a distinct id for a real retry. Reconcile the union with provider costs, not token
 * estimates. Never include the source log, prompts, identities, or model responses.
 * With aiReview supply each need's path (manual, event, assisted, paused, unavailable,
 * revoked) and optional audited counts edits, badSuggestions, failedActions, duplicateEffects.
 * For an edit rate count distinct suggestions and editedSuggestions, not keystrokes.
 * Audit incorrectActor as a boolean per need and validRefusal on refused outcomes.
 * For a completed need with an equivalent same-role manual comparison, supply both
 * operatorMinutes and manualMinutes. Never add the comparison as a second completion.
 * Only attributed calls enter path totals. The company rate includes unassigned calls too.
 * For a fixed expense review use {fixedCostReview: {months, fixed, threshold, downside}}.
 * Supply three consecutive closed statements, oldest first, with month (YYYY-MM),
 * closed: true and the same fixed expense assumption, including founder compensation.
 * Include every cost category, even a reconciled zero, and a plan ledger for any bills.
 * Keep opaque ids stable across months. Report a completion only in the month it happened.
 * For a payment in another month, reference the same need with a non-completion outcome.
 * Each captured payment belongs to one statement. Restate the original for reversals.
 * Renewals have distinct payment ids even if the contract and location are unchanged.
 * downside is an optional positive reduction in contribution for a slow month. It
 * includes any extra costs and is applied to the weakest month at full fixed expense.
 * This is evidence for human review only. It cannot change a budget.
 * Optional additionalLabor is the cost of all uncounted labor including
 * founder effort. Enter zero only after reconciling it to existing expense.
 * For a separate return study use {fieldReview: {through, reconciled, needs, offers}}.
 * For a forecast instead use {projection: {baseline, payers, fixed, budget,
 * additions: [{id, units, net}], revenue?, additionalLabor?}}. Revenue is
 * the total earned by the platform, before expenses, never merchant sales.
 * Additions are mutually exclusive net changes from Core after churn. An upgrade earns the difference.
 */
const { readFileSync } = require('node:fs');
const { isDeepStrictEqual } = require('node:util');

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function key(value) {
  check(typeof value === 'string' && value.trim().length > 0, 'Missing reconciliation key');
  return value;
}
function amount(value) {
  check(Number.isSafeInteger(value) && value >= 0, 'Missing or invalid amount');
  return value;
}
function sum(rows, read) {
  return rows.reduce((total, row) => amount(total + amount(read(row))), 0);
}
function once(rows, by = (row) => row.id) {
  check(Array.isArray(rows), 'Missing statement section');
  const entries = new Map();
  for (const row of rows) {
    const id = key(by(row));
    check(!entries.has(id) || isDeepStrictEqual(entries.get(id), row), 'Conflicting versions of a statement entry');
    entries.set(id, row);
  }
  return [...entries.values()];
}

// Reprice the remaining volume so rounding cannot create a saving.
function avoidedCosts(group, { rates, byVolume, volume }) {
  const events = sum(group, row => row.events);
  const weekly = sum(group, row => Math.min(row.events, 4));
  const moved = sum(group, row => row.volume);
  const avoided = group.length * rates.account + byVolume - Math.round((volume - moved) * rates.volume_bps / 10000);
  return {
    accounts: group.length, events, volume: moved,
    breakEven: avoided + events * rates.event, weeklyBreakEven: avoided + weekly * rates.event,
  };
}

// An account with any legacy or shared payout stays on the existing route.
// Compare each option independently. Savings from fewer bank events cannot
// also be credited to removing those events through a direct charge.
function alternatives(accounts, review, bank) {
  const rows = once(review, row => row.account);
  const costs = ['processing', 'onboarding', 'support', 'reporting', 'refunds', 'disputes', 'recovery', 'migration'];
  const direct = [];
  const instant = [];
  for (const row of rows) {
    const paid = accounts.get(row.account);
    check(paid && paid.events === row.events && paid.volume === row.volume, 'Payout review and bank events disagree');
    if (row.instantExtra != null) instant.push(amount(row.instantExtra));
    const option = row.direct;
    if (!paid.single || option?.sameTerms !== true || option.sameSellerNet !== true
      || costs.some(field => option[field] == null)) continue;
    direct.push({ ...paid, expense: sum(costs, field => option[field]) });
  }
  const ceiling = avoidedCosts(direct, bank);
  const expense = sum(direct, row => row.expense);
  return {
    modeled: true, reviewedAccounts: rows.length, excludedFromDirect: accounts.size - direct.length,
    instant: instant.length ? { accounts: instant.length, extra: sum(instant, value => value) } : null,
    direct: direct.length ? {
      ...ceiling, expense, savingsVsCurrent: ceiling.breakEven - expense,
      savingsVsFourWeeks: ceiling.weeklyBreakEven - expense,
    } : null,
  };
}

// Count bank events independently of claims, ledger transfers and products. Weekly
// consolidation can only remove events. It cannot remove account or volume costs.
function payoutComparison(events, rates, review) {
  const paid = once(events);
  const accounts = new Map();
  for (const row of paid) {
    check(row.settled === true && amount(row.volume) > 0, 'Expected settled bank events');
    const account = key(row.account);
    const entry = accounts.get(account) || { events: 0, volume: 0, single: true };
    entry.events += 1;
    entry.volume += row.volume;
    if (row.newSingleMerchant !== true) entry.single = false;
    accounts.set(account, entry);
  }
  const volume = sum(paid, (row) => row.volume);
  const byVolume = Math.round(amount(volume * amount(rates.volume_bps)) / 10000);
  const accountCost = amount(accounts.size * amount(rates.account));
  const byEvent = amount(paid.length * amount(rates.event));
  const weeklyEvents = sum([...accounts.values()], (row) => Math.min(4, row.events));
  const current = amount(accountCost + byEvent + byVolume);
  // Compare only accounts consisting entirely of new, single-merchant sales.
  // This is a ceiling before residual costs and liability, never booked as income.
  const eligible = [...accounts.values()].filter(row => row.single);
  const bank = { rates, byVolume, volume };
  const directCeiling = avoidedCosts(eligible, bank).breakEven;
  return { accounts: accounts.size, events: paid.length, volume, accountCost, byVolume, byEvent,
    ...(review === undefined ? {} : { alternatives: alternatives(accounts, review, bank) }),
    current, directCeiling, fourWeeks: current - (paid.length - weeklyEvents) * rates.event };
}

// Reconcile actual payments separately from access. A restored purchase has the
// original payment id. A second monthly payment, even for the same amount or on
// another channel, needs review. No price or current entitlement implies collection.
function reconcilePlans(review, bills, sales) {
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(key(review.month)), 'Invalid plan month');
  const payments = once(review.payments);
  const orders = new Set(sales.map((sale) => sale.id));
  check(payments.length === review.paymentCount, 'Incomplete plan ledger');
  const locations = new Map(bills.map((bill) => [bill.location, { bill, net: 0 }]));
  let failed = 0;
  for (const payment of payments) {
    check(!orders.has(payment.id), 'Payment already counted as a sale');
    const entry = locations.get(key(payment.location));
    check(entry && payment.month === review.month, 'Unmatched location or month');
    const net = amount(payment.charged) - amount(payment.refunded);
    check(net >= 0 && ['growth', 'pro'].includes(payment.tier), 'Invalid plan payment');
    if (payment.state === 'failed' && payment.charged === 0) {
      failed += 1;
      continue;
    }
    check(payment.state === 'settled' && payment.charged > 0, 'Unresolved plan payment');
    check(key(payment.channel) === entry.bill.channel, 'Competing plan channels');
    const contract = key(payment.contract);
    check(!entry.contract || entry.contract === contract, 'Competing plan contracts');
    entry.contract = contract;
    check(['monthly', 'upgrade'].includes(payment.kind) && !entry[payment.kind], 'Duplicate or unknown plan charge');
    entry[payment.kind] = payment.tier;
    entry.net = amount(entry.net + net);
  }
  const paidLines = new Set();
  for (const { bill, monthly, upgrade, net, contract } of locations.values()) {
    check(!upgrade || (monthly === 'growth' && upgrade === 'pro'), 'Unmatched upgrade');
    check(!monthly || (upgrade || monthly) === bill.tier, 'Plan and payment disagree');
    check(net === bill.collected, 'Unreconciled location bill');
    // After a transfer the old bill may be fully reversed. Two positive
    // allocations of one line need reconciliation, even with different charge IDs.
    if (net > 0) {
      const line = JSON.stringify([bill.channel, contract]);
      check(!paidLines.has(line), 'Plan line counted at multiple locations');
      paidLines.add(line);
    }
  }
  check(amount(review.collected) === sum(bills, (bill) => bill.collected), 'Plan collections disagree');
  return { payments: payments.length - failed, failed };
}

// One reconciled bill per location across all products, including any upgrade
// difference and refunds. Count the paid month once, independent of sales.
function locationTotals(rows, review, sales) {
  const bills = once(rows, (bill) => bill.location);
  for (const bill of bills) {
    check(['core', 'growth', 'pro'].includes(bill.tier), 'Unknown plan');
    if (amount(bill.collected)) {
      check(bill.tier !== 'core' && bill.state === 'settled', 'Unverified plan income');
      key(bill.channel);
    }
  }
  const verified = review === undefined ? null : reconcilePlans(review, bills, sales);
  const collected = sum(bills, (bill) => bill.collected);
  const comparisons = bills.filter((bill) => bill.matched === true);
  const saved = sum(comparisons, (b) => b.coreMinutes) - sum(comparisons, (b) => b.minutes);
  const added = sum(comparisons, (b) => b.sales) - sum(comparisons, (b) => b.sellerCosts)
    - sum(comparisons, (b) => b.collected) - sum(comparisons, (b) => b.coreSales) + sum(comparisons, (b) => b.coreCosts);
  return {
    ...(verified ? { ledger: verified } : {}),
    locations: bills.length, paidMonths: bills.filter((bill) => bill.collected > 0).length,
    collected, matched: comparisons.length, grossSales: sum(bills, (bill) => bill.sales),
    marginOverCore: comparisons.length ? added : null, staffMinutesSaved: comparisons.length ? saved : null,
  };
}

const CATEGORIES = ['processing', 'support', 'acquisition', 'incentives', 'communications', 'onboarding',
  'ai', 'losses', 'operations', 'other'];

// Missing audits are unknown. Count each edited suggestion once, even after
// several revisions. A refusal alone does not prove the decision was right.
function outcomes(rows, completed) {
  const refused = rows.filter(row => row.outcome === 'refused');
  const audited = (group, field) => group.every(row => typeof row[field] === 'boolean')
    ? group.filter(row => row[field]).length : null;
  const matched = completed.filter(row => row.operatorMinutes != null && row.manualMinutes != null);
  const reviewed = rows.filter(row => row.suggestions != null && row.editedSuggestions != null);
  for (const row of reviewed) {
    check(amount(row.editedSuggestions) <= amount(row.suggestions), 'More edits than suggestions');
  }
  const suggestions = sum(reviewed, row => row.suggestions);
  const edited = sum(reviewed, row => row.editedSuggestions);
  return {
    refused: refused.length, validRefusals: audited(refused, 'validRefusal'),
    canceled: rows.filter(row => ['canceled', 'cancelled'].includes(row.outcome)).length,
    incorrectActorNeeds: audited(rows, 'incorrectActor'),
    reviewedNeeds: reviewed.length, suggestions, editedSuggestions: edited,
    editRate: suggestions && reviewed.length === rows.length ? edited / suggestions : null,
    matchedCompletions: matched.length,
    minutesSaved: matched.length ? sum(matched, row => row.manualMinutes) - sum(matched, row => row.operatorMinutes) : null,
  };
}

// The request log covers more than successful paid turns. Compare the entire
// population with the independently reconciled expense total. The calls explain
// that expense, never add it again. No per-person or per-business breakdown.
function activity(review, byNeed, cost) {
  const calls = once(review.calls);
  const needs = [...byNeed.values()];
  const paths = ['manual', 'event', 'assisted', 'paused', 'unavailable', 'revoked'];
  const knownSum = (rows, field) => rows.some(r => r[field] == null) ? null : sum(rows, r => r[field]);
  const attempted = new Map();
  for (const row of calls) {
    if (row.need != null) {
      check(byNeed.has(row.need), 'Unknown outcome for a model call');
      if (!attempted.has(row.need)) attempted.set(row.need, []);
      attempted.get(row.need).push(row);
    }
    check(typeof row.free === 'boolean' && typeof row.failed === 'boolean', 'Incomplete model call classification');
  }
  for (const need of needs) check(paths.includes(need.path), 'Unknown outcome path');
  const total = knownSum(calls, 'amount');
  const reconciled = calls.length === amount(review.requestCount) && total !== null && cost !== null && total === cost;
  const free = calls.filter(row => row.free);
  const unassigned = calls.filter(row => row.need == null);
  const failed = calls.filter(row => row.failed);
  const byPath = {};
  for (const path of paths) {
    const rows = needs.filter(row => row.path === path);
    const completed = rows.filter(row => row.outcome === 'completed');
    const called = rows.filter(row => attempted.has(row.id));
    const turns = called.flatMap(row => attempted.get(row.id));
    const assignedCost = reconciled ? sum(turns, row => row.amount) : null;
    byPath[path] = {
      needs: rows.length, completed: completed.length, ...outcomes(rows, completed),
      withCalls: called.length, calls: turns.length, assignedCost,
      assignedCostPerCompletion: completed.length && reconciled ? Math.round(assignedCost / completed.length) : null,
      edits: knownSum(rows, 'edits'), badSuggestions: knownSum(rows, 'badSuggestions'),
      failedActions: knownSum(rows, 'failedActions'), duplicateEffects: knownSum(rows, 'duplicateEffects'),
    };
  }
  return {
    reconciled, logged: calls.length, expected: review.requestCount, withCalls: attempted.size,
    inputTokens: knownSum(calls, 'inputTokens'), outputTokens: knownSum(calls, 'outputTokens'),
    latencyMs: knownSum(calls, 'latencyMs'), byPath,
    // These subsets may overlap. Never sum them to calculate spend.
    freeCalls: free.length, failedCalls: failed.length, unassignedCalls: unassigned.length,
    freeCost: reconciled ? knownSum(free, 'amount') : null,
    failedCost: reconciled ? knownSum(failed, 'amount') : null,
    unassignedCost: reconciled ? knownSum(unassigned, 'amount') : null,
  };
}

function introduction(need) {
  if (need.household != null && need.firstForProvider === true && need.introductionConfirmed === true && !need.paidMail
    && ['search', 'global_search', 'accepted_request'].includes(need.source)) {
    return JSON.stringify([key(need.household), key(need.provider)]);
  }
  return null;
}

// Reconcile before computing any denominator, including the AI path breakdown.
// Keep the financial ledger even when a handover is unconfirmed. A free
// completion is different from a sale for which all the money went back.
function reconciledNeeds(statement, charges) {
  const net = new Map();
  for (const row of charges) {
    const id = key(row.need);
    net.set(id, amount((net.get(id) || 0) + amount(row.netPaid)));
  }
  return once(statement.needs).map(need => {
    if (need.outcome !== 'completed') return need;
    if (need.kind === 'pickup' && need.confirmed !== true) return { ...need, outcome: 'unconfirmed' };
    if (need.channel === 'outside') return { ...need, outcome: 'outside' };
    if (need.fullyReversed === true || net.get(need.id) === 0) return { ...need, outcome: 'reversed' };
    return need;
  });
}

function monthly(statement) {
  const charges = once(statement.charges);
  const needs = reconciledNeeds(statement, charges);
  const byNeed = new Map(needs.map((row) => [row.id, row]));
  const bases = new Map();
  const payers = new Set();
  let unmatched = false;
  for (const row of charges) {
    const need = byNeed.get(row.need);
    check(need && row.settled === true, 'Missing need or unresolved payment');
    check(need.channel !== 'outside', 'An outside payment is not a platform receipt');
    check(need.fullyReversed !== true || row.netPaid === 0, 'Unreconciled reversal');
    const basis = key(row.basis);
    check(['own', 'pantopus'].includes(basis), 'Unresolved fee basis');
    check(!bases.has(row.need) || basis === bases.get(row.need), 'Changed fee basis within one obligation');
    bases.set(row.need, basis);
    if (row.netPaid > 0) {
      if (need.household == null) unmatched = true;
      else payers.add(key(need.household));
    }
  }
  const completed = needs.filter((need) => need.outcome === 'completed');
  // A matched first introduction and additional work answer different questions.
  // A referral parameter, a model turn and a link are never introduction evidence.
  const introductions = new Set();
  for (const need of completed) {
    const pair = introduction(need);
    if (pair) introductions.add(pair);
  }
  const extra = completed.filter((need) => need.incremental === true).length;
  const displaced = needs.filter((need) => need.outcome === 'displaced').length;
  const costs = Object.fromEntries(CATEGORIES.map((name) => [name, 0]));
  const unknown = new Set();
  const expenses = once(statement.costs);
  for (const row of expenses) {
    check(Object.hasOwn(costs, row.kind), 'Unknown expense category');
    if (row.amount === null) unknown.add(row.kind);
    else costs[row.kind] = amount(costs[row.kind] + amount(row.amount));
  }
  // An absent expense line is not evidence of zero spend. A reconciled
  // zero-call statement can explicitly establish a model-free month.
  if (!expenses.some(row => row.kind === 'ai') && statement.aiReview?.requestCount !== 0) unknown.add('ai');
  const aiCost = unknown.has('ai') || statement.aiReconciled !== true ? null : costs.ai;
  const usage = statement.aiReview ? activity(statement.aiReview, byNeed, aiCost) : null;
  if (usage && !usage.reconciled) unknown.add('ai');
  const plans = locationTotals(statement.locations, statement.planReview, charges);
  const payouts = payoutComparison(statement.payouts, statement.payoutRates, statement.payoutReview);
  const fees = sum(charges, (row) => row.earnedFee);
  const revenue = amount(fees + plans.collected + amount(statement.settledMail));
  const expense = amount(payouts.current + sum(Object.values(costs), (v) => v));
  const complete = !unknown.size && statement.reconciled === true && statement.aiReconciled === true;
  const result = complete ? amount(revenue + amount(statement.recoveries)) - expense : null;
  const ai = unknown.has('ai') ? null : aiCost;
  const allCosts = CATEGORIES.every(kind => expenses.some(row => row.kind === kind));
  return {
    introductions: introductions.size, completed: completed.length, incremental: extra, displaced, netAdditional: extra - displaced,
    ...(unmatched ? { unmatchedPayers: true } : {}),
    payingHouseholds: unmatched ? null : payers.size, plans, payouts, fees, revenue, costs, unknownCosts: [...unknown],
    contribution: result, recoveries: amount(statement.recoveries),
    perPayer: !unmatched && payers.size && result !== null ? Math.round(result / payers.size) : null,
    ...(usage ? { aiReview: usage } : {}),
    aiPerCompletion: completed.length && ai !== null ? Math.round(ai / completed.length) : null,
    operatingResult: result === null ? null : result - amount(statement.fixed),
    ...(Object.hasOwn(statement, 'additionalLabor') ? { economics: economics({
      payers: unmatched ? 0 : payers.size, revenue: statement.reconciled === true ? revenue : null,
      contribution: allCosts ? result : null, fixed: statement.fixed, additionalLabor: statement.additionalLabor,
    }) } : {}),
  };
}

// An internally balanced statement can still repeat a receipt from another month.
// Keep the window local to one review. Do not guess which month owns a disputed fact.
function checkWindow(months) {
  const payments = new Set();
  const payouts = new Set();
  const calls = new Set();
  const completed = new Set();
  const introduced = new Set();
  const obligations = new Map();
  function record(seen, id) {
    check(!seen.has(id), 'Same event in multiple statements');
    seen.add(id);
  }
  for (const statement of months) {
    const pairs = new Set();
    const charges = once(statement.charges);
    for (const need of reconciledNeeds(statement, charges)) {
      const obligation = obligations.get(need.id) || {};
      for (const field of ['household', 'provider']) {
        if (need[field] == null) continue;
        check(obligation[field] == null || obligation[field] === need[field], 'Changed party on the same need');
        obligation[field] = need[field];
      }
      obligations.set(need.id, obligation);
      if (need.outcome === 'completed') {
        record(completed, need.id);
        const pair = introduction(need);
        if (pair) pairs.add(pair);
      }
    }
    for (const pair of pairs) record(introduced, pair);
    for (const sale of charges) {
      record(payments, sale.id);
      const obligation = obligations.get(sale.need);
      check(!obligation.basis || obligation.basis === sale.basis, 'Changed fee basis within one obligation');
      obligation.basis = sale.basis;
    }
    for (const bill of once(statement.planReview?.payments ?? [])) {
      if (bill.state === 'settled') record(payments, bill.id);
    }
    for (const row of once(statement.payouts)) record(payouts, row.id);
    for (const call of once(statement.aiReview?.calls ?? [])) record(calls, call.id);
  }
}

// A forecast cannot stand in for one of the three observed statements. Recompute
// the totals from each ledger, and leave the comparison unknown on incomplete costs.
function fixedCostReview({ months, fixed, threshold, downside }) {
  check(Array.isArray(months) && months.length === 3, 'Expected three closed months');
  amount(fixed);
  amount(threshold);
  if (downside != null) check(amount(downside) > 0, 'Expected a positive slow-month reduction');
  const current = new Date().toISOString().slice(0, 7);
  let previous;
  const observed = months.map(statement => {
    const { month, planReview } = statement;
    check(statement.closed === true && !statement.projection && !statement.modeled
      && /^\d{4}-(0[1-9]|1[0-2])$/.test(key(month)) && month < current, 'Expected a closed statement');
    const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
    check(previous == null || index === previous + 1, 'Months must be consecutive');
    previous = index;
    check(statement.fixed === fixed, 'Inconsistent fixed expense');
    check(planReview ? planReview.month === month : statement.locations.length === 0, 'Missing matching plan ledger');
    const report = monthly(statement);
    const missing = CATEGORIES.filter(kind => !statement.costs.some(row => row.kind === kind));
    const unknownCosts = [...new Set([...report.unknownCosts, ...missing])];
    return { month, payingHouseholds: report.payingHouseholds, completed: report.completed,
      contribution: unknownCosts.length ? null : report.contribution, unknownCosts };
  });
  checkWindow(months);
  const complete = observed.every(row => row.contribution !== null);
  const weakest = complete ? Math.min(...observed.map(row => row.contribution)) : null;
  const slowMonthResult = weakest === null || downside == null ? null : weakest - downside - fixed;
  check(slowMonthResult === null || Number.isSafeInteger(slowMonthResult), 'Invalid slow-month result');
  return { observed, fixed, threshold, downside: downside ?? null,
    aboveThresholdAllThree: complete ? weakest > threshold : null,
    slowMonthResult, founderReviewRequired: true };
}

// Compare hypotheses separately from the actual statement. Baseline and unit amounts
// are already net of their own variable costs. The additional budget includes acquisition.
// Half volume still incurs that entire budget. No subscription revenue from households.
function projection({ baseline, payers, fixed, budget, additions, revenue, additionalLabor }) {
  check(amount(payers) > 0, 'Expected a positive paying household count');
  const lift = sum(once(additions), (row) => amount(row.units) * amount(row.net));
  const contribution = amount(amount(baseline) + lift) - amount(budget);
  return { modeled: true, contribution, perPayer: Math.round(contribution / payers),
    ...(revenue == null ? {} : { economics: economics({ payers, revenue, contribution, fixed, additionalLabor }) }),
    operatingResult: contribution - amount(fixed), halfVolumeResult: contribution - Math.round(lift / 2) - fixed };
}

// Internal field study. This is a separate observation window, never another
// source of platform income. Use the entire reconciled history of this cohort,
// including non-returners, through an inclusive UTC cutoff in milliseconds.
// A household key must come from a confirmed match. Leave it null otherwise.
// Every purchase is a need, not a receipt, deposit, reminder or reservation.
// Repeated ids are retries. Use the final net payment after all reversals.
// needs: { id, household, provider, kind: pickup|purchase|cleaning|outdoor,
//   outcome, completedAt, netPaid, refunded, channel: platform|outside,
//   confirmed, tender: card|counter|gift|mixed|unknown, source: merchant_shared|organic|paid|unknown,
//   trigger: self|reminder|founder|unknown, eventWeek: true|false|null }
// offers: { id, provider, kind, publishedAt, trigger } (actual public openings
// and batches, not revisions, drafts or renewals of the same offer).
// No seller or household breakdown. Withhold small bases and partitions that
// would disclose a small group by subtraction, even if its bucket were hidden.
function fieldReview({ through, reconciled, needs, offers }) {
  check(reconciled === true && amount(through) > 0, 'An observation cutoff and reconciled outcomes are required');
  // Internal study totals only. Use distinct households for buyer cohorts.
  // No output at a person, single business, neighborhood or offer level.
  const minimum = 10;
  const day = 86400000;
  const purchases = once(needs);
  const openings = once(offers);
  const kinds = ['pickup', 'purchase', 'cleaning', 'outdoor'];
  const triggers = ['self', 'reminder', 'founder', 'unknown'];
  const sources = ['merchant_shared', 'organic', 'paid', 'unknown'];
  const groups = new Map();
  for (const row of openings) {
    check(kinds.includes(row.kind) && triggers.includes(row.trigger), 'Unclassified opening');
    key(row.provider);
    check(amount(row.publishedAt) > 0, 'Missing publication time');
  }
  // Keep unmatched and unconfirmed needs apart. Do not use a missing
  // household key to link two events. These totals can overlap.
  const separate = { unmatched: 0, outside: 0, unconfirmed: 0, fullyReversed: 0, partiallyRefunded: 0 };
  for (const row of purchases) {
    check(kinds.includes(row.kind), 'Unknown completion category');
    if (row.outcome !== 'completed') continue;
    if (row.completedAt != null && amount(row.completedAt) > through) continue;
    if (row.confirmed !== true) {
      separate.unconfirmed++;
      continue;
    }
    check(amount(row.completedAt) > 0, 'Missing completion time');
    check(['platform', 'outside'].includes(row.channel), 'Missing confirmation channel');
    const net = amount(row.netPaid);
    const refunded = amount(row.refunded);
    if (!net) {
      if (refunded) separate.fullyReversed++;
      continue;
    }
    if (refunded) separate.partiallyRefunded++;
    if (row.channel === 'outside') separate.outside++;
    if (row.household == null) separate.unmatched++;
    if (row.channel === 'outside' || row.household == null) continue;
    const id = key(row.household);
    key(row.provider);
    check(['card', 'counter', 'gift', 'mixed', 'unknown'].includes(row.tender ?? 'unknown'), 'Unknown tender');
    check(sources.includes(row.source) && triggers.includes(row.trigger), 'Unclassified acquisition or return');
    check(row.eventWeek == null || typeof row.eventWeek === 'boolean', 'Unclassified week');
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.completedAt - b.completedAt || a.kind.localeCompare(b.kind));
    // Input order cannot decide which provider, source or return trigger came first.
    for (let i = 1; i < group.length; i++) {
      const prev = group[i - 1], curr = group[i];
      check(curr.completedAt !== prev.completedAt || (curr.kind !== prev.kind
        && ![curr.kind, prev.kind].every(k => ['pickup', 'purchase'].includes(k))),
        'Confirm the sequence of simultaneous completions before attribution');
    }
  }

  function partition(rows, read) {
    const counts = new Map();
    for (const row of rows) {
      const label = read(row);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return counts.size && [...counts.values()].every(n => n >= minimum) ? Object.fromEntries(counts) : null;
  }
  // The first return determines the return mix. A later voluntary or
  // different-seller purchase still counts once in its own overlapping total.
  const week = row => row.eventWeek == null ? 'unknown' : row.eventWeek ? 'event' : 'ordinary';
  function cohort(kind, days) {
    const first = [], follow = [], sellers = new Set();
    let pending = 0, cross = 0, voluntary = 0;
    for (const group of groups.values()) {
      const start = group.find(r => r.kind === kind);
      if (!start) continue;
      const end = amount(start.completedAt + days * day);
      if (end > through) { pending++; continue; }
      first.push(start);
      sellers.add(start.provider);
      const returns = group.filter(r => r.completedAt > start.completedAt && r.completedAt <= end
        && (r.kind === kind || (kind === 'pickup' && r.kind === 'purchase')));
      if (returns.length) follow.push(returns[0]);
      if (returns.some(r => r.trigger === 'self')) voluntary++;
      if (returns.some(r => r.provider !== start.provider)) cross++;
    }
    if (first.length < minimum || (kind === 'pickup' && sellers.size < 3)) return null;
    return {
      days, mature: first.length, pending, participatingSellers: sellers.size,
      returned: follow.length, voluntary, differentSeller: cross,
      acquisition: partition(first, r => r.source),
      firstWeek: partition(first, week),
      firstTender: partition(first, r => r.tender ?? 'unknown'),
      firstReturn: partition(follow, r => r.trigger),
      returnWeek: partition(follow, week),
      returnSource: partition(follow, r => r.source),
    };
  }
  function sellers(kind) {
    const byProvider = new Map();
    for (const row of openings) {
      if (row.kind !== kind || row.publishedAt > through) continue;
      const id = key(row.provider);
      if (!byProvider.has(id)) byProvider.set(id, []);
      byProvider.get(id).push(row);
    }
    // Internal supply study only. Never surface this as shop analytics. A
    // single opening offered repeatedly still has just one stable offer id.
    if (byProvider.size < 5) return null;
    let again = 0;
    for (const rows of byProvider.values()) {
      const first = rows.reduce((at, row) => Math.min(at, row.publishedAt), through);
      if (rows.some(row => row.publishedAt > first && row.trigger === 'self')) again++;
    }
    return { participating: byProvider.size, voluntary: again };
  }
  return {
    pickup: cohort('pickup', 28), cleaning: cohort('cleaning', 56), outdoor: cohort('outdoor', 56),
    pickupSellers: sellers('pickup'), cleaningProviders: sellers('cleaning'),
    // These are pooled need counts, not an audience or a billing input.
    separate: Object.fromEntries(Object.entries(separate).map(([k, n]) => [k, n >= minimum ? n : null])),
  };
}

// One month annualized. Revenue includes the platform's share of work,
// earned Mail and software. It is never the household's bill. Only labor
// outside both recorded variable costs and fixed compensation is additional.
function economics({ payers, revenue, contribution, fixed, additionalLabor }) {
  const households = amount(payers);
  const earned = revenue == null ? null : amount(revenue);
  const perYear = households && earned !== null ? Math.round(amount(earned * 12) / households) : null;
  const result = contribution == null || additionalLabor == null ? null
    : contribution - amount(amount(fixed) + amount(additionalLabor));
  check(result === null || Number.isSafeInteger(result), 'Invalid operating result');
  return {
    annualRevenuePerPayer: perYear,
    // Planning headroom, not authorization to spend. Round ceilings down.
    maxFixedAt20Percent: contribution == null || !earned ? null : contribution - Math.ceil(earned / 5),
    maxFixedAt25Percent: contribution == null || !earned ? null : contribution - Math.ceil(earned / 4),
    operatingResultAfterLabor: result,
    operatingMargin: result !== null && earned ? result / earned : null,
  };
}

if (require.main === module) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const modes = ['fixedCostReview', 'projection', 'fieldReview', 'needs'];
    check(modes.filter(name => Object.hasOwn(input, name)).length === 1,
      'Provide exactly one statement, projection, fixed cost review or return study');
    const report = input.fixedCostReview ? fixedCostReview(input.fixedCostReview)
      : input.projection ? projection(input.projection)
        : input.fieldReview ? fieldReview(input.fieldReview) : monthly(input);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    // Never include supplied data or parser excerpts in errors.
    console.error(error.constructor === Error ? error.message : 'Could not read the monthly statement');
    process.exitCode = 1;
  }
}

module.exports = { monthly, payoutComparison, projection, fixedCostReview, fieldReview };
