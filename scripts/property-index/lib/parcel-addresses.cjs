'use strict';
// The records of a parcel whose county keeps addresses in a list of their own, several to a parcel where it has several homes. What the county says of the parcel (its
// value, lot, year and size) is then all of its homes' together, so it's said only of a parcel with one street line.

const { homeRecord } = require('./one-layer.cjs');

const clean = (text) => String(text ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
// "123 MAIN ST APT 4": some lists have the unit in the line.
const WITH_UNIT = /^(.*?\S)\s+(?:(?:APT|APARTMENT|UNIT|STE|SUITE|SPC|SPACE|TRLR|RM|LOT)\b\.?\s*#?|#)\s*([A-Z0-9][A-Z0-9-]*)$/;

/**
 * @param {object} said         What the county says of the parcel, as homeRecord takes it, without `line`, `unit`, `city` and `zip`
 * @param {object[]} addresses  Its addresses: { line, unit, city, zip, point: [lng, lat] }
 * @param {string} today        YYYY-MM-DD
 * @returns {object[]} A record for its home, for the building its units share, or for each of its street lines, each with its address's `point`
 */
function parcelRecords(said, addresses, today) {
  const lines = new Map();
  for (const address of addresses) {
    let [line, unit] = [clean(address.line), clean(address.unit)];
    const parts = WITH_UNIT.exec(line);
    if (parts) [line, unit] = [parts[1], unit || parts[2]];
    if (!line) continue;
    if (!lines.has(line)) lines.set(line, new Map());
    if (!lines.get(line).has(unit)) lines.get(line).set(unit, { ...address, line, unit });
  }
  const { fips, county, number, id = number, code, zoning } = said;
  const alone = lines.size === 1;
  const records = [];
  for (const [line, units] of lines) {
    const [first] = units.values();
    const [what, home] = said.kind(units.size === 1 ? first.unit : '');
    let [kind, address] = [[what, home], first];
    if (units.size > 1) {
      // A house keeps its own address beside one for a second dwelling. Anything else people live in is the building its units share. Where the county
      // doesn't say what stands there they may be offices, so it's a building and no more.
      const own = what === 'property' && home && units.get('');
      const homes = home || said.words ? (units.size > 4 ? 'apartment' : 'multi_unit') : null;
      address = own || { ...first, unit: '' };
      if (!own && what !== 'other' && what !== 'parcel') kind = what === 'building' && home ? [what, home] : ['building', homes];
    } else if (!alone && what !== 'other' && what !== 'parcel') kind = ['property', null];
    const made = homeRecord({
      ...(alone ? said : { fips, county, number, code, zoning, shared: true }), id: alone ? id : `${id}-${line.replace(/[^A-Z0-9]+/g, '-')}`, line, unit: address.unit, city: address.city, zip: address.zip, kind: () => kind,
      ...(kind[0] === 'building' && what !== 'building' ? { words: { apartment: 'Apartments', multi_unit: 'Two to four homes' }[kind[1]] || null, shared: false } : {}),
    }, today);
    if (made) records.push(Object.assign(made, address.point ? { point: address.point } : {}));
  }
  return records;
}

/** What stands on a parcel where the county's list says which addresses are homes (`use: 'home'`): theirs and a property, or every address and another use where none is. */
function homesFirst(addresses) {
  const homes = addresses.filter(({ use }) => use === 'home');
  return homes.length ? [homes, ['property', null]] : [addresses, ['other', null]];
}

/** Takes the points back off records once a ZIP has been found for them: Map(record id -> [lng, lat]). */
function takePoints(records) {
  const points = new Map();
  for (const record of records) {
    if (record.point) points.set(record.id, record.point);
    delete record.point;
  }
  return points;
}

module.exports = { parcelRecords, homesFirst, takePoints };
