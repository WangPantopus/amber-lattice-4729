'use strict';
// A county whose map layer says each thing in a column of its own, for one-layer.cjs: the connector names the columns once, and those are the only ones asked for.

const path = require('node:path');
const { homeRecord } = require('./one-layer.cjs');
const { addressPoints, addressesByPlace, addressesByParcel } = require('./address-lists.cjs');
const { parcelRecords, homesFirst } = require('./parcel-addresses.cjs');
const { word, positive } = require('./values.cjs');
const { zipCode } = require('./addresses.cjs');

// The fact each column gives, for the dictionary.
const FACTS = {
  year: 'year_built', effective: 'effective_year_built', sqft: 'living_sqft', stories: 'stories', beds: 'bedrooms', full: 'full_baths', half: 'half_baths', baths: 'bathrooms', market: 'market_value', assessed: 'assessed_value', land: 'land_value',
  building: 'building_value', valueYear: 'value_year', acres: 'lot_acres', sqftLot: 'lot_sqft', drawnAcres: 'lot_acres', drawnSqft: 'lot_sqft', code: 'county_use_code', words: 'land_use', zoning: 'zoning',
};
const columnsOf = (at) => (typeof at === 'string' ? [at] : Array.isArray(at) ? at.flatMap(columnsOf) : at?.columns || (at && typeof at === 'object' ? Object.values(at).flatMap(columnsOf) : []));
/** What a row says: one column's value, several columns' words in order, or `of(row)`, with the `columns` it reads. */
const read = (row, at) => (typeof at === 'string' ? row[at] : Array.isArray(at) ? at.map((part) => word(read(row, part))).filter(Boolean).join(' ') : at?.of ? at.of(row) : undefined);

/** "123 A MAIN ST" as "123A MAIN ST"; "123 A ST" and "123 D HWY" are streets. */
const withLetter = (line) => String(line ?? '').replace(/^\s*(\d+) +([A-D]) +(?!(?:ST|AVE|RD|DR|LN|CT|STREET|AVENUE|ROAD|HWY|HIGHWAY)\b)(?=[A-Z0-9]{3,} )/i, '$1$2 ');

/** "123 MAIN ST NE # 4" with its unit, "4", in a column of its own: the street alone. */
const withoutUnit = (line, unit) => {
  const [text, last] = [line, unit].map((part) => String(part ?? '').replace(/\s+/g, ' ').trim().toUpperCase());
  return last && text.endsWith(` ${last}`) ? text.slice(0, -last.length).replace(/[\s#]*(?:\b(?:UNIT|APT|STE|LOT))?[\s#]*$/, '') : text;
};

/** A layer's address, given as it is or by a function that finds it, as oneLayer takes it. */
const addressOf = async (layer) => (typeof layer === 'function' ? (await layer()).url : layer);

/**
 * An address in one column, its parts told apart by commas or "~" ("103 N MAIN ST, NEWTON, KS 67114"): { line, city, zip } for a county.
 * @param {string} column
 * @param {string} state    Its two letters
 * @param {string[]} [towns] The county's towns, where nothing stands between the street and the town
 */
function wholeAddress(column, state, towns = []) {
  const ending = new RegExp(`[,\\s]+${state}\\b\\.?[,\\s]*(\\d{5})?(?:-?\\d{4})?\\s*$`, 'i');
  const town = towns.length ? new RegExp(`^(.*\\S)\\s+(${towns.join('|')})$`, 'i') : /^(.*?)\s*[,~]+\s*([^,~]*?)\s*$/;
  const split = (row) => {
    const text = String(row[column] ?? '').replace(/\s+/g, ' ').trim();
    const [, line = text.replace(ending, ''), city = ''] = town.exec(text.replace(ending, '')) || [];
    return { line, city, zip: ending.exec(text)?.[1] || '' };
  };
  return Object.fromEntries(['line', 'city', 'zip'].map((part) => [part, { columns: [column], of: (row) => split(row)[part] }]));
}

/**
 * @param {object} county
 *   fips, state, name, publisher, dataset, layer, least, read, zones, place, slow, homeLots, notice, asOf, title, stale_after_days, before, finish  As oneLayer takes them (`read` its options)
 *   areas      A map projection in feet to measure each parcel's shape in, for the lots no column gives
 *   number     The parcel number's column; `id` what tells a record apart, when the number alone doesn't
 *   line       The property's own street address: a column, several in order, or { columns, of: (row) => text }. So are unit, city, zip and each fact below
 *   year, effective, sqft, stories, beds, full, half, baths, market or assessed, land, building, valueYear, acres, sqftLot, drawnAcres, drawnSqft, code, words, zoning
 *              { columns: [], from: [names], of } reads them from another table the connector keeps (`before`)
 *   sale       { price, date (or month), deed, words }, each a column; `good: { columns, of: (row) => boolean }` when the county says which sales are market ones
 *   kind       { columns, of: (row, unit) => [kind, home_type] }. Without it a parcel with a value for its land and none for a building is land, and anything else a property whose
 *              kind isn't known
 *   shared     { columns, of: (row) => boolean }: the land is a condominium's or its complex's
 *   letters    A letter after the house number is the home's ("123 A MAIN ST" is 123A), where the county's lines show it: others there share the number
 *   point      [longitude, latitude]: the columns that say where a parcel is, for a layer that gives no shapes
 *   list       { layer, columns, line, unit, city, zip, use, options }: the county's own address list, as addressPoints takes it, for parcels that give no address of their own. Each
 *              address goes to the parcel it stands on; `line` and `unit` above aren't given then. `use: (row) => 'home'` for an address people live at, where the list says, decides what
 *              stands there. A list that says which kind of home gives `homes`, { its word: [kind, home_type] }, and `use` returns the word. A list that names the parcel gives
 *              `parcel: (row) => its number`, as `number` writes it. A parcel the list has nothing for keeps the county's own `line`, where one is given beside the list
 *   lines      { columns, of: (row) => [text] }: a parcel's addresses, where one column holds several
 */
function mapped(county) {
  const { number, id, line, unit, city, zip, sale = {}, kind, shared, point, letters = false, list, lines, ...rest } = county;
  const facts = Object.fromEntries(Object.keys(FACTS).filter((name) => rest[name] !== undefined).map((name) => [name, rest[name]]));
  for (const name of Object.keys(facts)) delete rest[name];
  // Shapes measured for the county (`areas`) give the lot where no column does.
  if (rest.areas && !facts.drawnSqft) facts.drawnSqft = { columns: [], of: (row) => row.area };
  const type = facts.assessed ? 'assessed' : 'market';
  // Land with no building on it, by the county's own values: only where it gives both.
  const bare = (row) => facts.land !== undefined && facts.building !== undefined && positive(read(row, facts.land)) && !positive(read(row, facts.building));
  const said = kind || { of: (row) => (bare(row) ? ['parcel', null] : ['property', null]) };
  // A lot or a farm that its class calls land, with a building worth $20,000 or more on it: what stands there isn't said.
  const what = {
    of: (row, part) => {
      const [stands, home] = said.of(row, part);
      return stands === 'parcel' && positive(read(row, facts.building)) >= 20000 ? ['property', null] : [stands, home];
    },
  };
  let addresses = null;
  const placed = async (work) => {
    await rest.before?.(work);
    const { layer: named, ...how } = list;
    const layer = await addressOf(named);
    const dir = path.join(work, 'placed', rest.fips);
    if (list.parcel) {
      const { columns, parcel, line: street, unit: part = () => '', city: town = () => '', zip: code = () => '', use, options } = how;
      const address = (row) => ({ line: street(row), unit: part(row), city: word(town(row))?.toUpperCase() || '', zip: zipCode(code(row)), ...(use ? { use: use(row) } : {}) });
      addresses = await addressesByParcel(path.join(dir, 'points.jsonl.gz'), layer, { columns, parcel, address, least: 0.5 * rest.least, read: options });
      return;
    }
    const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), layer, { ...how, mapped: Boolean(rest.zones) });
    if (points.length < 0.5 * rest.least) throw new Error(`${rest.name}'s address list has only ${points.length} addresses: it has changed`);
    addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), await addressOf(rest.layer), { field: number, points, read: { ...rest.read, outlines: undefined } });
  };
  return {
    ...rest,
    ...(list ? { before: placed } : {}),
    columns: [...new Set([number, id, line, lines, unit, city, zip, kind, shared, ...Object.values(facts), sale.price, sale.date, sale.month, sale.deed, ...[sale.words || []].flat(), sale.good, ...(point || [])].filter(Boolean).flatMap(columnsOf))],
    ...(point ? { pointOf: (row) => (Number(row[point[1]]) > 0 ? [Number(row[point[0]]), Number(row[point[1]])] : null) } : {}),
    key: (row) => read(row, id || number),
    record: (row, { today, pieces, aged }) => {
      const told = Object.fromEntries(Object.entries(facts).map(([name, at]) => [name, read(row, at)]));
      const [stands] = what.of(row, '');
      // A class that still calls it vacant says nothing of the building.
      if (stands === 'property' && /^VACANT\b/i.test(told.words || '')) told.words = null;
      const own = String(read(row, number) ?? '').replace(/\s+/g, ' ').trim();
      if (!own) return null;
      const parcel = {
        fips: rest.fips, county: rest.name, number: own, ...(id ? { id: String(read(row, id)).replace(/\s+/g, '') } : {}), line: letters ? withLetter(read(row, line)) : read(row, line), unit: unit && read(row, unit), city: city && read(row, city), zip: zip && read(row, zip), ...told,
        kind: (part) => what.of(row, part), words: told.words ?? (stands === 'parcel' ? 'Vacant land' : null),
        // A parcel drawn in several shapes has each one's size.
        drawnAcres: pieces === 1 ? told.drawnAcres : null, drawnSqft: pieces === 1 ? told.drawnSqft : null, shared: Boolean(shared?.of(row)), aged,
        sale: sale.price && { price: read(row, sale.price), date: read(row, sale.date), month: read(row, sale.month), deed: sale.deed && read(row, sale.deed), words: [sale.words || []].flat().map((at) => read(row, at)), market: Boolean(sale.good?.of(row)) },
      };
      if (lines) return parcelRecords(parcel, read(row, lines).map((text) => ({ line: text, unit: '', city: parcel.city, zip: parcel.zip })), today);
      const here = (list && addresses.get(String(row[number]).trim())) || [];
      if (!list || (line && !here.length)) return homeRecord(parcel, today);
      if (!list.use) return parcelRecords(parcel, here, today);
      const lived = list.homes ? here.map((address) => ({ ...address, said: list.homes[address.use], use: list.homes[address.use] ? 'home' : 'other' })) : here;
      const [homes, some] = homesFirst(lived);
      // Every address there of one kind says what stands there.
      const standing = homes[0]?.said && homes.every(({ said }) => said === homes[0].said) ? homes[0].said : some;
      return parcelRecords({ ...parcel, kind: () => standing }, homes, today);
    },
    facts: {
      ...Object.fromEntries(Object.entries(facts).map(([name, at]) => [/^(land|building)$/.test(name) ? `${type}_${FACTS[name]}` : FACTS[name], at.from || (columnsOf(at).length ? columnsOf(at) : 'its shape')])),
      ...(sale.price ? { sale_price: columnsOf(sale.price), ...(sale.month ? { sale_month: columnsOf(sale.month) } : { sale_date: columnsOf(sale.date) }) } : {}),
    },
  };
}

module.exports = { mapped, wholeAddress, withLetter, withoutUnit };
