'use strict';
// Twelve Ohio counties whose Auditors offer their full real estate data ("CAMA & Tax in XML format") as a free download on their own sites, rebuilt daily:
// the extract Geauga's and Clinton's connectors read (lib/issg.cjs). Six of the sites carry a disclaimer (Brown, Fayette, Holmes, Ottawa, Seneca,
// Tuscarawas): as is, for reference only, no limit on use. The other six state no terms beside the download (read December 22, 2026). Their robots
// files leave the downloads open and close the pages of single properties, which are never read. Most of the extracts leave out the ZIP and town,
// and a platted lot's size: those come from the state's address points and parcel map (lib/oh-addresses.cjs).

const path = require('node:path');
const { issgCounty } = require('../lib/issg.cjs');
const { mapLot } = require('../lib/held.cjs');
const { fillPlaces } = require('../lib/address-places.cjs');
const { PARCELS, ohioPoints, placeParcels, mapParcels, parcelKey } = require('../lib/oh-addresses.cjs');
const { log } = require('../lib/log.cjs');

const COUNTIES = {
  39013: ['Belmont', 'https://belmont-auditor-public.issg.io/api/Document/PublicRecordsRequest.zip'],
  39015: ['Brown', 'https://brown-auditor-public.issg.io/api/Document/ExtractXML.zip'],
  39019: ['Carroll', 'https://carroll-auditor-public.issg.io/api/Document/PublicRecords.zip'],
  39031: ['Coshocton', 'https://www.coshcoauditor.org/media/Documents/PublicExtract.zip'],
  39047: ['Fayette', 'https://fayette-auditor-public.issg.io/api/Document/PublicRecordsRequest.zip'],
  39075: ['Holmes', 'https://www.holmescountyauditor.org/api/Document/PublicRecordsXml.zip'],
  39077: ['Huron', 'https://huron-auditor-public.issg.io/api/Document/PublicRecords.zip?e=t0YMq1'],
  39091: ['Logan', 'https://logan-auditor-public.issg.io/api/Document/PublicRecordsXML.zip'],
  39123: ['Ottawa', 'https://ottawa-auditor-public.issg.io/api/Document/PublicRecordsExtract.zip'],
  39147: ['Seneca', 'https://seneca-auditor-public.issg.io/api/Media?p=Documents/PublicRecords.zip'],
  39149: ['Shelby', 'https://shelby-auditor-public.issg.io/api/Document/ExtractXML.zip'],
  39157: ['Tuscarawas', 'https://auditor.co.tuscarawas.oh.us/media/Documents/PublicRecordsXML.zip'],
};
const connectorOf = (fips) => {
  const [name, file] = COUNTIES[fips];
  return issgCounty({ fips, county: `${name} County`, publisher: `${name} County Auditor`, source: 'oh-issg', folder: fips, file, unitsOnCondosOnly: true, repeats: fips === '39077' ? /^7/ : null }); // Huron gives a home's abatement (7xx) a parcel of its own.
};

const SQFT_AN_ACRE = 43560;
const ON_MAP = 'Measured from the State of Ohio\u2019s parcel map';

/** Gives a county's records the ZIP, town and platted lots' sizes its extract leaves out, changed in place. A parcel no list places is dropped. */
async function complete(county, points, dir) {
  const [name] = COUNTIES[county.fips];
  const map = await mapParcels(path.join(dir, `${county.fips}-map.jsonl.gz`), name);
  // Shelby's Auditor starts each number with the tax district, which the state's file leaves off.
  const onMap = (number) => map.get(county.fips === '39149' ? parcelKey(number).slice(2) : parcelKey(number));
  const parcels = county.records.filter(({ facts }) => facts.parcel_number).map((record) => {
    const { address, facts, kind } = record;
    const drawn = onMap(facts.parcel_number);
    // A condominium's shape is its complex's.
    if (!facts.lot_acres && kind !== 'unit' && !/^55/.test(facts.county_use_code || '') && drawn?.sqft > 200) {
      facts.lot_acres = Math.round((drawn.sqft / SQFT_AN_ACRE) * 10000) / 10000;
      Object.assign(record, mapLot(facts, 'lot_acres'));
    }
    return { record, own: address, zip: address.zip || '', home: kind === 'property' || kind === 'unit' || kind === 'building', id: drawn?.id };
  });
  const count = await placeParcels(parcels, points, { layer: PARCELS, oid: 'OBJECTID', file: path.join(dir, `${county.fips}-middles.jsonl.gz`) });
  fillPlaces(county.records, new Map(parcels.filter(({ place }) => place).map(({ record, place: { address } }) => [record.id, { zip: address.zip, city: address.city }])));
  county.records = county.records.filter(({ address }) => address.zip);
  county.held_from = { ...county.held_from, mapped_lots: { lot_acres: ON_MAP, lot_sqft: ON_MAP } };
  log(`${name} County: ${count.theirs} of ${parcels.length} parcels placed (${count.matched} of them on the state's list); ${count.asked} asked where they stand`);
  return county;
}

async function* build(options) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const wanted = Object.keys(COUNTIES).filter((fips) => !only.length || only.includes(fips));
  const dir = path.join(options.work, 'oh-issg');
  const points = ohioPoints(dir, Object.fromEntries(wanted.map((fips) => [fips, COUNTIES[fips][0]])));
  // One county's file failing leaves its last release standing and the others built; the run then ends failed, so someone looks.
  const failed = [];
  for (const fips of wanted) {
    let county = null;
    try {
      for await (const release of connectorOf(fips).build(options)) county = await complete(release, points.get(fips), dir);
    } catch (err) {
      if (err.constructor !== Error) throw err;
      log(`${COUNTIES[fips][0]} County wasn't built: ${err.message}`);
      failed.push(COUNTIES[fips][0]);
    }
    points.delete(fips);
    if (county) yield county;
  }
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built: ${failed.join(', ')}`);
}

module.exports = { build, dictionary: connectorOf('39013').dictionary };
