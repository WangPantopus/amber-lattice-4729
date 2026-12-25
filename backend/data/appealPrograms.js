/**
 * How a homeowner asks for a county's value to be reviewed, by state: the small, deliberately conservative table
 * behind the Home Money Check's property tax card (services/placeIntelligenceService.js `ownerMoneyCards`).
 *
 * Honesty rules, as for data/homesteadPrograms.js:
 *   * every entry states only what its state's own page says (`source`), read on CHECKED_AT; where that page gives
 *     no deadline, the entry gives none;
 *   * a state missing here gets no appeal line at all, not a guess;
 *   * facts only: who takes the filing, what it is called and the state's own window. Never "you should appeal",
 *     never a saving;
 *   * `evidence` is what the state's own pages say its boards go by, for the comparison with similar homes
 *     (services/propertyRecords/similarHomes.js) and the appeal packet (services/appealPacket.js):
 *       goes_by  'county_values'  the county's values of similar homes are a ground of their own
 *                'sales'          only what similar homes sold for; the county's values of other homes aren't counted
 *     A state without it had a page read that doesn't say: nothing is said about reasons there, and no packet is sold.
 *
 *   * `deadline` is the date that page prints, the earliest a filing can be due: an owner's own notice can only move it
 *     later. A state whose page prints none has none.
 *
 * Refresh: once a year against each `source`, and whenever a state changes its rule.
 */

const CHECKED_AT = '2026-12-21';

const STATE_APPEALS = {
  // No `evidence`: neither the Value Adjustment Board page, its taxpayer guide (PT-101) nor the state's 2026 manual for these
  // boards says whether the county's values of similar homes, or their sales, count.
  FL: {
    note: 'In Florida, a petition about a property\'s value is filed with the Value Adjustment Board clerk in the county where the property is.',
    source: { name: 'Florida Department of Revenue', url: 'https://floridarevenue.com/property/Pages/VAB.aspx' },
  },
  TX: {
    note: 'In Texas, an owner files a notice of protest (Form 50-132) with the appraisal review board, usually by May 15 or 30 days after the appraisal district mails the notice of appraised value, whichever is later.',
    source: { name: 'Texas Comptroller', url: 'https://comptroller.texas.gov/taxes/property-tax/protests/' },
    deadline: { month: 5, day: 15 },
    // Its pages 25 and 26 (the file's 28 and 29): an owner can protest the value itself, or an unequal appraisal, which is a
    // value out of line with those of similar properties.
    evidence: {
      goes_by: 'county_values',
      note: 'In Texas, owners can protest a value they think is too high, and a value out of line with similar homes is one of the grounds.',
      source: { name: 'Texas Property Tax Basics', url: 'https://comptroller.texas.gov/taxes/property-tax/docs/96-1425.pdf' },
    },
  },
  WA: {
    note: 'In Washington, an owner files a Taxpayer Petition for Review of Property Valuation Determination with the county\'s Board of Equalization, by July 1 of the assessment year or within 30 days of the assessor\'s Change of Value Notice, whichever is later. Some counties allow 60 days.',
    source: { name: 'Washington Department of Revenue', url: 'https://dor.wa.gov/taxes-rates/property-tax/appealing-your-property-assessment-county-board-equalization' },
    deadline: { month: 7, day: 1 },
    // Its pages 9, 47 and 65: boards have to look at what similar property sold for, and can't consider the county's values of
    // it. Clark County's board says the same: https://clark.wa.gov/internal-services/board-equalization
    evidence: {
      goes_by: 'sales',
      note: 'In Washington, the boards that review a value look at recent sales of similar homes, not at the county\'s values of other homes.',
      source: { name: 'The state\'s manual for these boards, page 9', url: 'https://dor.wa.gov/sites/default/files/2022-02/BOE_Manual.pdf' },
    },
  },
};

/** A state's entry, or null: no entry is no appeal line. */
const appealForState = (state) => STATE_APPEALS[String(state || '').trim().toUpperCase()] || null;

/**
 * The next printed date to file by in a state, with what the state says about it, or null: for the property tax check's
 * "Remind me" (routes/public.js). Today's own date still counts; from the day after it is next year's.
 */
function nextAppealDeadline(state, now = new Date()) {
  const appeal = appealForState(state);
  if (!appeal?.deadline) return null;
  const { month, day } = appeal.deadline;
  const today = new Date(now).toISOString().slice(0, 10);
  const dateIn = (year) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const year = Number(today.slice(0, 4));
  return { date: dateIn(year) >= today ? dateIn(year) : dateIn(year + 1), note: appeal.note, source: appeal.source };
}

module.exports = { CHECKED_AT, STATE_APPEALS, appealForState, nextAppealDeadline };
