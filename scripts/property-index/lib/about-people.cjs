'use strict';
// A county's words for a property sometimes say something about the people in it. Hennepin's class for a home is "Blind" or "Disabled" where that lowers its owner's
// tax, Pierce's is "MH SR/disabled exempt", Cumberland's in Pennsylvania "Veteran, exempt", Solano's "Exclusion for transfer btwn parent and child"; others say
// homestead, hardship, low income, public housing, a group home or land held for a tribe. That isn't a fact about the home, so the build leaves those words out, with
// the county's code for them, for every connector (build.cjs). On a home it also leaves out that no tax is paid on it, which says who its owner is, and what care is
// given in it. A connector may still read them to tell that a home stands there.

const FACTS = ['land_use', 'property_class', 'style', 'county_use_code'];
const HOMES = new Set(['property', 'unit', 'building']);
const VETERAN = /\bVETERANS?\b(?!'? *(?:ORG|POST|CLUB|HALL|ASSOC|LODGE|MEMORIAL|CEMET|HOSP|AFFAIRS))/i;
const ABOUT_PEOPLE = new RegExp([
  VETERAN.source, 'ELDERLY|DISABL|HANDICAP|HARDSHIP|\\bBLIND\\b|\\bSENIORS?\\b|PARENT.{1,5}CHILD|SPECIAL RELATIVE|SON\\/DAU|TRANSFER BASE YEAR|REPLACEMENT PRIMARY',
  'HOMESTEAD|\\bHO?M?STE?A?D\\b|HMST|\\bHSTD|OWNER[- ]?OCC|\\bLEGAL RES', 'LOW[- ]?INC|AFFORDABLE|SUBSIDIZED|SECTION 8|QUALIFY LI\\b|LAND TRUST|FORFEIT',
  'HOUS(?:ING)?\\W+(?:AND |& )?AU(?:TH|$)|HOUSING\\W+(?:& )?REDEV|HSNG AUTH|METRO\\w* HOUSING|PUBLIC HOUSING|\\bHRA\\b|\\bHUD\\b', 'GROUP HOME|EMERGENCY SHELTER|TRANSITIONAL HOUSING',
  '\\bINDIAN\\b|\\bTRIBAL\\b|NATIVE AMERICAN|PARSONAGE|\\bRECTORY\\b|\\bMANSE\\b|\\bCONVENT\\b',
].join('|'), 'i');
const ABOUT_ITS_OWNER = /^(?:COUNTY|MUNICIPAL|STATE|FEDERAL) :|EXE?MPT|\bEXMT\b|PERCENT TAX|LIEU OF TAX|\bPILT\b|CHARIT|CARE FACILIT|RESIDENTIAL CARE|ASSISTED LIV|NURSING|RETIREMENT|\bAGED\b/i;
// Where a state gives every county one list of codes, those that say no tax is paid: Ohio's 600s (Ohio Administrative Code 5703-25-10).
const UNTAXED_CODES = { 39: /^6\d\d$/ };

/** Drops words about a home's people from every record. @returns counts by fact, for the log */
function dropAboutPeople(records) {
  const dropped = {};
  for (const { kind, facts } of records) {
    if (!facts) continue;
    const home = HOMES.has(kind);
    const personal = (text) => typeof text === 'string' && (ABOUT_PEOPLE.test(text) || (home && ABOUT_ITS_OWNER.test(text)));
    const words = FACTS.filter((fact) => fact !== 'county_use_code' && personal(facts[fact]));
    const code = facts.county_use_code !== undefined
      && (personal(facts.county_use_code) || words.some((fact) => fact !== 'style') || (home && UNTAXED_CODES[String(facts.fips).slice(0, 2)]?.test(facts.county_use_code)));
    for (const fact of code ? [...words, 'county_use_code'] : words) {
      delete facts[fact];
      dropped[fact] = (dropped[fact] || 0) + 1;
    }
  }
  return dropped;
}

module.exports = { ABOUT_PEOPLE, dropAboutPeople };
