'use strict';
// Oregon's property classes (OAR 150-308-0310), which every county's assessor uses: the first digit is the use (1 residential, 2 commercial, 3
// industrial, 4 a tract, 5 farm, 6 forest, 7 five homes and more, 8 recreation, 9 exempt) and the last how it's improved (0 vacant, 1 improved, 2 a
// condominium, 7 a manufactured home park, 9 a manufactured home).

const WORDS = { house: 'Single-family home', condo: 'Condominium', townhouse: 'Condominium', mobile_home: 'Manufactured home', apartment: 'Apartments' };

/** A tax lot's kind of home, from its class: `built` when the assessor gives its building a year. Returns [kind, home_type]. */
function oregonKind(code, unit, built) {
  const [, use, how] = /^(\d)\d(\d)$/.exec(String(code ?? '').trim().padStart(3, '0')) || [];
  if (use === '7') return how === '0' ? ['parcel', null] : how === '7' ? ['other', null] : ['building', 'apartment'];
  if (!/^[1456]$/.test(use || '')) return ['other', null];
  if (how === '9') return ['property', 'mobile_home'];
  if (how === '2' && use === '1') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (built) return ['property', 'house'];
  return how === '0' ? ['parcel', null] : ['other', null];
}
const oregonWords = ([kind, homeType]) => WORDS[homeType] || (kind === 'parcel' ? 'Vacant land' : null);

module.exports = { oregonKind, oregonWords };
