'use strict';
// The checks a build must pass before it is published (07-data-design.md 9.4, plan Layer D). A build is refused, and
// the last good one stays live, when against the last good build of the same scope:
//  - its total rows moved more than 5%;
//  - more than 1% of the last build's Pantopus ids are gone (not live, and not folded into a live business);
//  - any state lost more than 10% of its rows;
//  - any source loaded under 90% of its last good load (a source that loaded nothing counts).
// A refused build is quarantined (kept beside, never published) and the run fails, which is the alert. A person who
// has read the report can publish it anyway (--accept-changes); the report says so.

const LIMITS = { total_moved: 0.05, ids_vanished: 0.01, state_lost: 0.10, source_floor: 0.90 };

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
  const before = previous.counts.businesses;
  const now = report.counts.businesses;
  if (before > 0) {
    const moved = Math.abs(now - before) / before;
    if (moved > LIMITS.total_moved) refused.push(`Total rows moved ${pct(moved)} (${before} to ${now}); the limit is 5%.`);
  }
  if (report.ids.previous_live > 0) {
    const gone = report.ids.vanished / report.ids.previous_live;
    if (gone > LIMITS.ids_vanished) {
      refused.push(`${pct(gone)} of the last build's ids are gone (${report.ids.vanished} of ${report.ids.previous_live}); the limit is 1%.`);
    }
  }
  for (const [state, count] of Object.entries(previous.counts.by_state || {})) {
    const nowCount = (report.counts.by_state || {})[state] || 0;
    if (count >= 100 && nowCount < count * (1 - LIMITS.state_lost)) {
      refused.push(`${state} lost ${pct(1 - nowCount / count)} of its rows (${count} to ${nowCount}); the limit is 10%.`);
    }
  }
  for (const [source, count] of Object.entries(previous.counts.by_source || {})) {
    const nowCount = (report.counts.by_source || {})[source] || 0;
    if (count > 0 && nowCount < count * LIMITS.source_floor) {
      refused.push(`${source} loaded ${nowCount} rows, under 90% of its last good load (${count}).`);
    }
  }
  return { passed: refused.length === 0, refused, compared_with: previous.month, notes, limits: LIMITS };
}

module.exports = { checkBuild, LIMITS };
