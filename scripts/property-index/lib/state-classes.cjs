'use strict';
// What a state's own property classes say, the same in each of its counties: the kind of record a class makes, and its words. A class that covers a house and a
// pair of homes alike names neither.

/** Michigan (State Tax Commission): 401 a home or a pair of them, 402 a vacant lot, 403 a condominium's shared land, 407 a residential condominium, 101 and 102 farms with and without buildings. */
function michigan(code, unit) {
  const n = Number(code);
  if (n === 401) return ['property', null];
  if (n === 407) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (n === 101) return ['property', null];
  return [402, 102, 202, 302].includes(n) ? ['parcel', null] : ['other', null];
}
const MICHIGAN_WORDS = {
  101: 'Agricultural, improved', 102: 'Agricultural, vacant', 201: 'Commercial, improved', 202: 'Commercial, vacant', 301: 'Industrial, improved', 302: 'Industrial, vacant', 401: 'Residential, improved', 402: 'Residential, vacant',
  403: 'Residential common element, assessed with others', 407: 'Residential condominium',
};

/** Illinois (Department of Revenue): 0011 a home on farmland, 0021 farmland, 0030 and 0032 a vacant lot, 0040 a lot with a building of up to six homes, 0050 and 0052 vacant commercial land. A unit in such an address is a condominium's or half of a pair's, and the class doesn't say which. */
function illinois(code) {
  if (/^00(11|40|41|43)$/.test(code)) return ['property', null];
  return /^00[235]\d$/.test(code) ? ['parcel', null] : ['other', null];
}
const ILLINOIS_WORDS = { 11: 'Home on farmland', 21: 'Farmland', 30: 'Vacant land', 32: 'Vacant land', 40: 'Residential', 41: 'Residential', 43: 'Residential', 50: 'Vacant commercial land', 60: 'Commercial', 70: 'Commercial', 80: 'Industrial' };

/** A kind of record from an assessor's own words for what stands on a parcel. Words that only say people live there ("Residential") name no kind of home. */
function kindInWords(words, unit) {
  const said = String(words ?? '').toUpperCase();
  if (/VACANT|UNIMPROVED|UNDEVELOPED|\bLAND ONLY|\bNO BUILDING|^LOTS?\b/.test(said)) return ['parcel', null];
  if (/MOBILE HOME PARK|\bMH PARK|TRAILER PARK/.test(said)) return ['other', null];
  if (/MOBILE|MANUFACTURED|TRAILER|(?:DOUBLE|SINGLE)[- ]?WIDE/.test(said)) return ['property', 'mobile_home'];
  if (/CONDO/.test(said)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/TOWN ?-?HO/.test(said)) return ['property', 'townhouse'];
  if (/DUPLEX|TRIPLEX|FOURPLEX|QUAD|\b(?:TWO|THREE|FOUR|2|3|4|2-4)[- ]?(?:FAM|UNIT)/.test(said)) return ['building', 'multi_unit'];
  if (/APARTMENT|MULTI|\bAPTS?\b/.test(said)) return ['building', 'apartment'];
  if (/COMMERCIAL|INDUSTR|UTILIT|EXEMPT|CHURCH|SCHOOL|GOVERN|COMMON/.test(said)) return ['other', null];
  if (/SINGLE[- ]?FAM|ONE[- ]?FAM|\b1[- ]?FAM|\bSFR\b|\bHOUSE\b/.test(said)) return ['property', 'house'];
  return /RESID|DWELL|FARM|AGRI|RURAL|HOMESITE|CABIN|\bRES\b/.test(said) ? ['property', null] : ['other', null];
}

module.exports = { kindInWords, michigan, michiganWords: (code) => MICHIGAN_WORDS[Number(code)] || null, illinois, illinoisWords: (code) => ILLINOIS_WORDS[Number(code)] || null };
