'use strict';
// Ohio: the state's parcel file, put together from its counties' own, for the counties no connector of their own reads. Published for public use at the
// user's own risk, as is (read December 22, 2026). Address, the state's land use code and acres; no values, year built, size, bedrooms or baths,
// which stay with each county's auditor. A county's rows are from the day the state took them, most of them in 2023: what they say, an address, a
// kind of home and a lot, seldom changes. ZIP and town are the state's address list's (lib/oh-addresses.cjs). The file's mailing columns are never
// asked for. Left out: Lorain, whose own terms bar showing its data without written approval, and Meigs and Muskingum, whose rows carry no land use,
// so nothing says which are homes.

const path = require('node:path');
const { layerRows, layerShapes, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { measure, pointFinder, pointsAlone } = require('../lib/parcel-points.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { mapLot } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');
const { ohioPoints, placeParcels, landUse, useName } = require('../lib/oh-addresses.cjs');

const LAYER = 'https://services2.arcgis.com/MlJ0G8iWUyC7jAmu/arcgis/rest/services/OhioStatewidePacels_full_view/FeatureServer/0';
const COLUMNS = ['LocalParcelID', 'StateLUC', 'SitusAddressAll', 'LandArea', 'Shape__Area', 'CurrentTo'];

const COUNTIES = {
  39003: 'Allen', 39011: 'Auglaize', 39013: 'Belmont', 39015: 'Brown', 39017: 'Butler', 39019: 'Carroll', 39029: 'Columbiana', 39031: 'Coshocton', 39033: 'Crawford', 39043: 'Erie', 39047: 'Fayette', 39051: 'Fulton',
  39063: 'Hancock', 39065: 'Hardin', 39067: 'Harrison', 39069: 'Henry', 39075: 'Holmes', 39077: 'Huron', 39081: 'Jefferson', 39085: 'Lake', 39091: 'Logan', 39115: 'Morgan', 39121: 'Noble',
  39123: 'Ottawa', 39131: 'Pike', 39133: 'Portage', 39135: 'Preble', 39139: 'Richland', 39143: 'Sandusky', 39145: 'Scioto', 39147: 'Seneca', 39149: 'Shelby', 39155: 'Trumbull', 39157: 'Tuscarawas', 39163: 'Vinton',
  39165: 'Warren', 39173: 'Wood', 39175: 'Wyandot',
};
// These sent the state no addresses, or few: a parcel takes the address point standing on it, so its shape is read too.
const NO_ADDRESSES = new Set(['39065', '39069', '39081']);

const SQUARE = 0.002; // about 200 meters, in degrees
const LEAST_ACRES = 0.005;

/** A county's parcels: its rows by parcel number and, where its shapes were read, where each stands and the address points in it. */
async function parcelsOf(dir, fips, points) {
  const where = `County='${COUNTIES[fips]}'`;
  const shaped = NO_ADDRESSES.has(fips);
  const read = shaped
    ? async function* shapes() {
      for await (const { attributes, rings } of layerShapes(LAYER, COLUMNS, { where })) yield { ...attributes, rings };
    }
    : () => layerRows(LAYER, COLUMNS, { where, pageSize: 32000, standard: true });
  const pointsIn = shaped ? pointFinder(points, SQUARE) : null;
  const parcels = new Map();
  for await (const { rings, ...row } of cached(path.join(dir, `${fips}.jsonl.gz`), read)) {
    const number = word(row.LocalParcelID);
    if (!/\d/.test(number || '')) continue;
    if (parcels.has(number)) {
      parcels.get(number).area += positive(row.Shape__Area) || 0;
      continue;
    }
    // "510: Res-Single Family"
    const [, code, words] = /^(\d{3}): *(.*)$/.exec(String(row.StateLUC ?? '').trim()) || [null, '', ''];
    const parcel = { number, code, words, acres: row.LandArea, taken: row.CurrentTo || 0, area: positive(row.Shape__Area) || 0, id: row.OBJECTID, text: row.SitusAddressAll, home: /^5[1-6]|^40[1-3]/.test(code), condo: /^55/.test(code) };
    if (rings) {
      const { box } = measure(rings);
      parcel.here = pointsIn(rings, box);
      parcel.middle = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    }
    parcels.set(number, parcel);
  }
  const list = [...parcels.values()];
  if (shaped) pointsAlone(list);
  return list;
}

function recordOf({ number, code, words, acres, area, place }, { fips, name }) {
  const { address } = place;
  const [kind, homeType] = landUse(code, { unit: address.unit });
  const facts = { parcel_number: number, county: name, fips };
  put(facts, 'address_on_record', place.line);
  put(facts, 'land_use', useName(code) || (/custom code/i.test(words) ? null : word(words)));
  put(facts, 'county_use_code', code && code !== '999' ? code : null);
  // A condominium's acres are the complex's.
  let mapped = {};
  if (!/^55/.test(code) && kind !== 'unit') {
    const measured = area / 43560;
    if (acres > LEAST_ACRES && acres < measured * 10 && acres > measured / 10) facts.lot_acres = Math.round(acres * 10000) / 10000;
    else if (measured > LEAST_ACRES) {
      facts.lot_acres = Math.round(measured * 10000) / 10000;
      mapped = mapLot(facts, 'lot_acres');
    }
  }
  return { id: `pp:${kind}:${fips}:${number}`, kind, home_type: homeType, address, facts, ...mapped };
}

async function* build({ work }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const wanted = Object.keys(COUNTIES).filter((fips) => !only.length || only.includes(fips));
  const dir = path.join(work, 'oh-parcels');
  const pointsBy = ohioPoints(dir, Object.fromEntries(wanted.map((fips) => [fips, COUNTIES[fips]])));
  for (const fips of wanted) {
    const name = `${COUNTIES[fips]} County`;
    const points = pointsBy.get(fips);
    pointsBy.delete(fips);
    const parcels = await parcelsOf(dir, fips, points);
    if (!parcels.length || !points.length) throw new Error(`${name} has ${parcels.length} parcels in the state's file and ${points.length} address points`);
    const count = await placeParcels(parcels, points, { layer: LAYER, oid: 'OBJECTID', file: path.join(dir, `${fips}-middles.jsonl.gz`) });
    log(`${name}: ${parcels.length} parcels; ${count.theirs} with their own address (${count.matched} of them on the state's list), ${count.points} with an address point's, ${count.none} with none; ${count.asked} asked where they stand`);
    const found = parcels.filter(({ place }) => place).map((parcel) => recordOf(parcel, { fips, name }));
    for (const building of condoBuildings(found, { fips, county: name })) found.push(building);
    const taken = parcels.reduce((latest, parcel) => Math.max(latest, parcel.taken), 0);
    yield {
      fips, state: 'OH', name, publisher: `${name} Auditor and the State of Ohio`, dataset: 'statewide parcels', method: 'state', source: 'oh-parcels', title: 'State records', as_of: isoDate(taken) || '2023-01-01', stale_after_days: 1500,
      held_from: { mapped_lots: { lot_acres: 'Measured from the State of Ohio\u2019s parcel map', lot_sqft: 'Measured from the State of Ohio\u2019s parcel map' } }, records: found,
    };
  }
}

module.exports = { build };
