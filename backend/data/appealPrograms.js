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
 *     later. A state whose page prints none, counts from each owner's notice, goes by a weekday or leaves it to each county has none.
 *
 *   * `last_day`: the day after which hardly any owner there can still file for that year's value, where the county mails notices later
 *     than the printed date. Nobody is told of a value after it (services/propertyTaxWatch.js).
 *
 *   * `notice_days`: how many days after the county sends its notice an owner may still file, where that is the later date.
 *
 * Refresh: once a year against each `source`, and whenever a state changes its rule.
 */

// When a state without its own `read` was.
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
    notice_days: 30,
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
    notice_days: 30,
    // Its pages 9, 47 and 65: boards have to look at what similar property sold for, and can't consider the county's values of
    // it. Clark County's board says the same: https://clark.wa.gov/internal-services/board-equalization
    evidence: {
      goes_by: 'sales',
      note: 'In Washington, the boards that review a value look at recent sales of similar homes, not at the county\'s values of other homes.',
      source: { name: 'The state\'s manual for these boards, page 9', url: 'https://dor.wa.gov/sites/default/files/2022-02/BOE_Manual.pdf' },
    },
  },
  // Read December 26, 2026, each on the page named. No `evidence`: what their boards go by wasn't read, so no packet is sold there.
  AZ: {
    note: 'In Arizona, an owner files a Residential Petition for Review of Valuation (Form 82130R) with the county assessor within 60 days after the Notice of Valuation is mailed.',
    source: { name: 'Arizona Department of Revenue', url: 'https://azdor.gov/sites/default/files/2023-03/FORMS_PROPERTY_82130R_f.pdf' },
    read: '2026-12-26',
  },
  // The earlier of its two dates: each county has one or the other, and the list is certified every year.
  CA: {
    note: 'In California, an owner files an Assessment Appeal Application with the clerk of the county\'s appeals board, from July 2 to September 15 or November 30, depending on the county. After a purchase or new construction, a supplemental assessment has its own limit: 60 days from its notice.',
    source: { name: 'California State Board of Equalization', url: 'https://www.boe.ca.gov/proptaxes/pdf/pub30.pdf' },
    deadline: { month: 9, day: 15 },
    read: '2026-12-26',
  },
  // June 8 until 2026; SB26-046 moved it from January 1, 2027. Some county pages still say June 8.
  CO: {
    note: 'In Colorado, an owner protests to the county assessor by June 1, by mail postmarked that day or in person. A form comes with the Notice of Valuation.',
    source: { name: 'Colorado Division of Property Taxation', url: 'https://arl.colorado.gov/chapter-5-taxpayer-administrative-remedies' },
    deadline: { month: 6, day: 1 },
    read: '2026-12-26',
  },
  GA: {
    note: 'In Georgia, an owner files an appeal (Form PT-311A) with the county board of tax assessors within 45 days of the date the annual assessment notice was sent.',
    source: { name: 'Georgia Department of Revenue', url: 'https://dor.georgia.gov/pt-311a-appeal-assessment-form' },
    read: '2026-12-26',
  },
  ID: {
    note: 'In Idaho, an owner files an appeal with the county\'s board of equalization, on the county\'s form, by the fourth Monday of June.',
    source: { name: 'Idaho State Tax Commission', url: 'https://tax.idaho.gov/taxes/property/understanding-property-taxes/' },
    read: '2026-12-26',
  },
  IL: {
    note: 'In Illinois, an owner files a complaint with the county board of review within 30 days after the township\'s assessment list is published, so the date differs by township. In Cook County, owners can file with the County Assessor or the Board of Review, on dates set by township.',
    source: { name: 'Illinois Department of Revenue', url: 'https://tax.illinois.gov/content/dam/soi/en/web/tax/localgovernments/property/documents/ptax-1-br.pdf' },
    read: '2026-12-26',
  },
  IN: {
    note: 'In Indiana, an owner files a Notice to Initiate an Appeal (Form 130) with the township assessor, or the county assessor where there is none, by June 15 of the assessment year. If the assessment notice (Form 11) was mailed on May 1 or later, it is June 15 of the year the tax bill comes.',
    source: { name: 'Indiana Department of Local Government Finance', url: 'https://www.in.gov/dlgf/files/user-guides/251113-Fact-Sheet-Assessment-Appeals.pdf' },
    deadline: { month: 6, day: 15 },
    read: '2026-12-26',
  },
  MA: {
    note: 'In Massachusetts, an owner applies in writing to the city or town\'s assessors for an abatement, by the due date of the first installment of the actual tax bill, not the preliminary one. That is February 1 in many towns that bill quarterly, and another date elsewhere.',
    source: { name: 'Massachusetts General Laws, chapter 59, section 59', url: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section59' },
    read: '2026-12-26',
  },
  MD: {
    note: 'In Maryland, an owner appeals to the state\'s local assessment office, online or on the form that comes with the notice, within 45 days of the date on the assessment notice.',
    source: { name: 'Maryland Department of Assessments and Taxation', url: 'https://dat.maryland.gov/property-assessments/real-property-assessment-information/appeal-your-assessment' },
    read: '2026-12-26',
  },
  MI: {
    note: 'In Michigan, an owner protests to the city or township\'s March Board of Review, which starts hearing appeals in the week of the second Monday in March. The assessment notice has the dates. The next step, the Michigan Tax Tribunal, is open only to a homeowner who protested to the board first.',
    source: { name: 'Michigan Department of Treasury', url: 'https://www.michigan.gov/treasury/local/stc' },
    read: '2026-12-26',
  },
  MN: {
    note: 'In Minnesota, an owner can appeal to the Local Board of Appeal and Equalization, which meets between April 1 and May 31, and then to the county board in June. The Valuation Notice has the dates. The state suggests calling the county assessor first.',
    source: { name: 'Minnesota Department of Revenue', url: 'https://www.revenue.state.mn.us/appealing-property-value-and-classification' },
    read: '2026-12-26',
  },
  MO: {
    note: 'In Missouri, an owner appeals to the county board of equalization, through the county clerk, before the second Monday in July. In the City of St. Louis the appeal goes to the assessor.',
    source: { name: 'Missouri State Tax Commission', url: 'https://stc.mo.gov/file-an-appeal/' },
    read: '2026-12-26',
  },
  NC: {
    note: 'In North Carolina, an owner asks the county board of equalization and review for a hearing before the board adjourns. Each county sets and publishes its own date, and most take an informal appeal to the assessor first.',
    source: { name: 'North Carolina General Statutes, 105-322', url: 'https://www.ncleg.gov/EnactedLegislation/Statutes/html/BySection/Chapter_105/GS_105-322.html' },
    read: '2026-12-26',
  },
  NJ: {
    note: 'In New Jersey, an owner files a Petition of Appeal (Form A-1), which the County Board of Taxation must receive by April 1, or 45 days after the town finishes mailing its assessment notices, whichever is later. In Burlington, Gloucester and Monmouth counties it is January 15, and in a town with a revaluation, May 1.',
    source: { name: 'New Jersey Division of Taxation', url: 'https://www.nj.gov/treasury/taxation/lpt/lpt-appeal.shtml' },
    read: '2026-12-26',
  },
  NV: {
    note: 'In Nevada, an owner appeals to the county board of equalization, on a form from the county assessor, by January 15.',
    source: { name: 'Nevada Revised Statutes, chapter 361', url: 'https://www.leg.state.nv.us/nrs/nrs-361.html' },
    deadline: { month: 1, day: 15 },
    read: '2026-12-26',
  },
  NY: {
    note: 'In New York, an owner files Form RP-524 with the city or town\'s assessor or board of assessment review by Grievance Day. That is the fourth Tuesday in May in most communities, but it varies. New York City and Nassau County have their own forms and earlier dates in March.',
    source: { name: 'New York State Department of Taxation and Finance', url: 'https://www.tax.ny.gov/pit/property/contest/grievproced.htm' },
    read: '2026-12-26',
  },
  OH: {
    note: 'In Ohio, an owner files a Complaint Against the Valuation of Real Property (DTE Form 1) with the county auditor by March 31 of the year after the tax year, or the last day to pay the first half without a penalty, whichever is later.',
    source: { name: 'Ohio Department of Taxation', url: 'https://dam.assets.ohio.gov/image/upload/tax.ohio.gov/forms/real_property/dte-dte1-fi.pdf' },
    deadline: { month: 3, day: 31 },
    read: '2026-12-26',
  },
  OR: {
    note: 'In Oregon, an owner files a petition with the county\'s Property Value Appeals Board, at the county clerk\'s office, after the tax statement comes in October and by December 31. When that is a weekend or a holiday, it is the next business day.',
    source: { name: 'Oregon Department of Revenue', url: 'https://www.oregon.gov/dor/pages/appeals.aspx' },
    deadline: { month: 12, day: 31 },
    read: '2026-12-26',
  },
  PA: {
    note: 'In Pennsylvania, an owner files a written appeal with the county\'s board of assessment appeals by September 1, or an earlier date the county sets, which can be as early as August 1. After a notice of a changed assessment, it is 40 days from the notice. Philadelphia and Allegheny County have their own rules.',
    source: { name: 'Pennsylvania Consolidated Statutes, title 53, section 8844', url: 'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM&ttl=53&div=0&chpt=88&sctn=44&subsctn=0' },
    read: '2026-12-26',
  },
  SC: {
    note: 'In South Carolina, an owner sends the county assessor a written objection within 90 days after the assessor mails the property tax assessment notice.',
    source: { name: 'South Carolina Code, title 12, chapter 60', url: 'https://www.scstatehouse.gov/code/t12c060.php' },
    read: '2026-12-26',
  },
  TN: {
    note: 'In Tennessee, an owner appeals first to the county board of equalization, through the county assessor\'s office. Most boards start meeting on June 1, and each county publishes the last day it takes appeals. An informal review by the assessor doesn\'t count as an appeal.',
    source: { name: 'Tennessee Comptroller of the Treasury', url: 'https://comptroller.tn.gov/boards/state-board-of-equalization/value-appeals.html' },
    read: '2026-12-26',
  },
  UT: {
    note: 'In Utah, an owner applies to the county board of equalization by September 15, or within 45 days of the county auditor\'s notice, whichever is later.',
    source: { name: 'Utah Code, section 59-2-1004', url: 'https://le.utah.gov/xcode/Title59/Chapter2/C59-2-S1004_2026010120250507.html' },
    deadline: { month: 9, day: 15 },
    read: '2026-12-26',
  },
  VA: {
    note: 'In Virginia, an owner can object to the local assessing office at the time and place on the assessment notice, and can apply to the city or county\'s board of equalization. Each city and county can set its own date, which the notice gives.',
    source: { name: 'Code of Virginia, section 58.1-3378', url: 'https://law.lis.virginia.gov/vacode/title58.1/chapter32/section58.1-3378/' },
    read: '2026-12-26',
  },
  WI: {
    note: 'In Wisconsin, an owner tells the clerk of the town, village or city\'s Board of Review at least 48 hours before its first meeting, then files an objection form (PA-115A). Boards meet in the 45 days from the fourth Monday in April. The state suggests seeing the assessor at Open Book first.',
    source: { name: 'Wisconsin Department of Revenue', url: 'https://www.revenue.wi.gov/DOR%20Publications/pb060.pdf' },
    read: '2026-12-26',
  },
};

// Counties whose own page gives owners more than the state's: what differs, over the state's entry.
//   filing  what the appeal packet needs where boards go by sales (services/appealWorksheet.js): whose worksheet it follows, line by
//           line, the official forms and how to hand them in. A county without it gets no packet there, whatever the switch file says.
const COUNTY_APPEALS = {
  // Clark County, WA: https://clark.wa.gov/internal-services/frequently-asked-questions says the same. Most of its notices go out around
  // June, so for many owners the 60 days end after July 1.
  53011: {
    note: 'In Clark County, an owner files a Taxpayer Petition for Review of Property Valuation Determination with the Board of Equalization by July 1, or within 60 days of the day the county mailed the Notice of Value, whichever is later.',
    source: { name: 'Clark County Board of Equalization', url: 'https://clark.wa.gov/internal-services/board-equalization' },
    notice_days: 60,
    // 60 days from the end of September, when the last of its two big mailings goes out: https://clark.wa.gov/assessor/property-values
    last_day: { month: 11, day: 30 },
    read: '2026-12-26',
    filing: {
      county: 'Clark County',
      worksheet: 'Clark County\'s Comparable Property Sales Worksheet',
      hand_in: 'online in the county\'s portal, by email to boe@clark.wa.gov, or by mail to Clark County Board of Equalization, PO Box 5000, Vancouver, WA 98666-5000',
      look_up: { name: 'The county\'s Property Information Center', url: 'https://gis.clark.wa.gov/gishome/property/' },
      forms: [
        { name: 'The petition (a PDF you can type in)', url: 'https://clark.wa.gov/sites/default/files/media/document/2025-06/form-real-property-value-appeal-petition-form-cc-ver-12-23-22-fillable-version.pdf' },
        { name: 'The county\'s own sales worksheet (Excel)', url: 'https://clark.wa.gov/sites/default/files/media/document/2022-12/Form%20-%20Comparable%20Sales%20Worksheet%20-%20CC%20Ver%2012-22-22.xlsx' },
        { name: 'All the board\'s forms, if a link above has moved', url: 'https://clark.wa.gov/internal-services/documents' },
        { name: 'To file online', url: 'https://lf.clark.wa.gov/Forms/PortalLogin' },
      ],
    },
  },
};

/** A state's entry, or null: no entry is no appeal line. */
const appealForState = (state) => STATE_APPEALS[String(state || '').trim().toUpperCase()] || null;

/** The rule for a home: its county's where that gives more time, on top of its state's. `fips` may be unknown. */
function appealFor(state, fips) {
  const appeal = appealForState(state);
  return appeal && COUNTY_APPEALS[fips] ? { ...appeal, ...COUNTY_APPEALS[fips] } : appeal;
}

/** Today as a calendar date, by the last clock in the fifty states to get there: a date never passes while an owner still has its evening. */
const HAWAII_MS = 10 * 60 * 60 * 1000;
const todayIn50States = (now = new Date()) => new Date(new Date(now).getTime() - HAWAII_MS).toISOString().slice(0, 10);

const dayOf = (year, { month, day }) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The date a state prints for questioning a value of `year` ("2027-05-15"), or null where its page prints none. */
function filingDate(appeal, year) {
  return appeal?.deadline && Number.isInteger(year) ? dayOf(year, appeal.deadline) : null;
}

/** The day after which a value of `year` is past questioning for nearly everybody there: `last_day`, or the printed date. Null without either. */
function lastFilingDay(appeal, year) {
  return appeal?.last_day && Number.isInteger(year) ? dayOf(year, appeal.last_day) : filingDate(appeal, year);
}

/**
 * The next printed date to file by in a state, with what the state says about it, or null: for the property tax check's
 * "Remind me" (routes/public.js) and Tax appeal (services/taxAppeal.js). Today's own date still counts; from the day after it
 * is next year's.
 */
function nextAppealDeadline(state, now = new Date()) {
  const appeal = appealForState(state);
  if (!appeal?.deadline) return null;
  const today = todayIn50States(now);
  const year = Number(today.slice(0, 4));
  const date = filingDate(appeal, year);
  return { date: date >= today ? date : filingDate(appeal, year + 1), note: appeal.note, source: appeal.source };
}

module.exports = { CHECKED_AT, STATE_APPEALS, COUNTY_APPEALS, appealForState, appealFor, filingDate, lastFilingDay, nextAppealDeadline, todayIn50States };
