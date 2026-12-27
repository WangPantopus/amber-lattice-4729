'use strict';
// The checks a build must pass before it is published (07-data-design.md 9.4, plan Layer D). A build is refused, and
// the last good one stays live, when against the last good build of the same scope:
//  - its total rows moved more than 5%;
//  - more than 1% of the last build's Pantopus ids are gone (not live, and not folded into a live business);
//  - any state lost more than 10% of its rows (rows with no state only leave that group by finding one, or show in the
//    other checks);
//  - any source loaded under 90% of its last good load (a source that loaded nothing counts).
// The first build after a change of what counts as a business (RULES, categories.cjs) has fewer rows on purpose: its
// sources and ids get the wider limits below, once. Its total and its states get no such allowance.
// A refused build is quarantined (kept beside, never published) and the run fails, which is the alert. A person who
// has read the report can publish it anyway (--accept-changes); the report says so.

const LIMITS = { total_moved: 0.05, ids_vanished: 0.01, state_lost: 0.10, source_floor: 0.90 };
const LIMITS_NEW_RULES = { ...LIMITS, ids_vanished: 0.03, source_floor: 0.70 };

const pct = (x) => `${(x * 100).toFixed(2)}%`;

/**
 * @param {object} report this build's report (counts.businesses, counts.by_state, counts.by_source, ids.vanished, …)
 * @param {object|null} previous the last good build's report, or null
 * @returns {{ passed: boolean, refused: string[], compared_with: string|null, notes: string[] }}
 */
function checkBuild(report, previous) {
  const refused = [];
  const notes = [];
  if (!previous) {
    notes.push('No earlier build to compare with: the first build of this scope.');
    return { passed: true, refused, compared_with: null, notes, limits: LIMITS };
  }
  if (JSON.stringify(previous.scope) !== JSON.stringify(report.scope)) {
    notes.push(`The last good build covered ${JSON.stringify(previous.scope)}, this one ${JSON.stringify(report.scope)}: not compared.`);
    return { passed: true, refused, compared_with: previous.month, notes, limits: LIMITS };
  }
  const newRules = (previous.rules || 1) !== report.rules;
  if (newRules) notes.push(`What counts as a business changed since the last good build (rules ${previous.rules || 1} to ${report.rules}).`);
  const limits = newRules ? LIMITS_NEW_RULES : LIMITS;
  const before = previous.counts.businesses;
  const now = report.counts.businesses;
  if (before > 0) {
    const moved = Math.abs(now - before) / before;
    if (moved > limits.total_moved) refused.push(`Total rows moved ${pct(moved)} (${before} to ${now}); the limit is 5%.`);
  }
  if (report.ids.previous_live > 0) {
    const gone = report.ids.vanished / report.ids.previous_live;
    if (gone > limits.ids_vanished) {
      refused.push(`${pct(gone)} of the last build's ids are gone (${report.ids.vanished} of ${report.ids.previous_live}); the limit is ${limits.ids_vanished * 100}%.`);
    }
  }
  for (const [state, count] of Object.entries(previous.counts.by_state || {})) {
    const nowCount = (report.counts.by_state || {})[state] || 0;
    if (state !== 'none' && count >= 100 && nowCount < count * (1 - limits.state_lost)) {
      refused.push(`${state} lost ${pct(1 - nowCount / count)} of its rows (${count} to ${nowCount}); the limit is 10%.`);
    }
  }
  for (const [source, count] of Object.entries(previous.counts.by_source || {})) {
    const nowCount = (report.counts.by_source || {})[source] || 0;
    if (count > 0 && nowCount < count * limits.source_floor) {
      refused.push(`${source} loaded ${nowCount} rows, under ${limits.source_floor * 100}% of its last good load (${count}).`);
    }
  }
  return { passed: refused.length === 0, refused, compared_with: previous.month, notes, limits };
}

module.exports = { checkBuild, LIMITS };
