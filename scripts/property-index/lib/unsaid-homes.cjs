'use strict';
// A property whose kind the county doesn't say can be a church, a shop or an office with a home in it, and then the size in its row is that whole building's. So in a county
// that names its houses, a living area larger than nearly any house has is given as the building's area instead (build.cjs). On December 22, 2026 that was one in four of
// these records in Los Angeles, and none of the county's houses are touched.

const LARGEST = 6000;

/** Gives such a size as the building's. @returns how many records it changed, for the log */
function settleUnsaidSizes(records) {
  const homes = records.filter(({ kind }) => kind === 'property' || kind === 'unit');
  const unsaid = homes.filter((record) => !record.home_type);
  // Where most homes have no kind, the county simply doesn't name it.
  if (unsaid.length > homes.length / 5) return 0;
  let changed = 0;
  for (const { facts } of unsaid) {
    if (!(facts?.living_sqft > LARGEST)) continue;
    facts.gross_sqft ??= facts.living_sqft;
    delete facts.living_sqft;
    changed += 1;
  }
  return changed;
}

module.exports = { settleUnsaidSizes };
