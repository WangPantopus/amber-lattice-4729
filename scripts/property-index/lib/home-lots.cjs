'use strict';
// A home that stands on two or three lots often has a parcel for each, all with its address, and then the app can't tell which of them is the home. Where one is the only one whose building the
// county describes, or is worth three times any other and as much as a home is, the home stands there and the rest are the land beside it. A connector asks for it (one-layer.cjs, `homeLots`)
// where the county gives a parcel's value whole, so land can't be told from a house on it, and never for a county that's already published: a record's id says its kind.

const BUILDING = ['year_built', 'effective_year_built', 'living_sqft', 'stories', 'bedrooms', 'bathrooms'];
const TIMES = 3;

const worth = ({ facts }) => facts.market_value || facts.assessed_value || 0;
const described = ({ home_type: homeType, facts }) => Boolean(homeType) || BUILDING.some((name) => facts[name]);
const placeOf = ({ address }) => JSON.stringify(Object.entries(address).filter(([, value]) => value).sort());

/**
 * @param {object[]} records  A county's records, each with its ZIP
 * @param {number} least      The least a home is worth there, in the kind of value the county gives
 * @returns {number} How many addresses now have one home, for the log
 */
function settleHomeLots(records, least) {
  const places = new Map();
  for (const record of records) {
    if (record.kind !== 'property' || record.address.unit) continue;
    const place = placeOf(record);
    if (!places.has(place)) places.set(place, []);
    places.get(place).push(record);
  }
  let settled = 0;
  for (const here of places.values()) {
    if (here.length < 2) continue;
    const [first, second] = [...here].sort((a, b) => worth(b) - worth(a));
    const told = here.filter(described);
    const home = told.length === 1 && worth(told[0]) * TIMES >= worth(first) ? told[0] : !told.length && worth(first) >= least && worth(first) >= TIMES * worth(second) ? first : null;
    if (!home) continue;
    for (const record of here) if (record !== home) Object.assign(record, { kind: 'parcel', home_type: null, id: record.id.replace(/^pp:property:/, 'pp:parcel:') });
    settled += 1;
  }
  return settled;
}

module.exports = { settleHomeLots };
