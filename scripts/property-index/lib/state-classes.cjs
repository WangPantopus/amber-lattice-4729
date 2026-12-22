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

module.exports = { michigan, michiganWords: (code) => MICHIGAN_WORDS[Number(code)] || null, illinois, illinoisWords: (code) => ILLINOIS_WORDS[Number(code)] || null };
