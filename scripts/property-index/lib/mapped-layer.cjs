'use strict';
// A county whose map layer says each thing in a column of its own, for one-layer.cjs: the connector names the columns once, and those are the only ones asked for.

const { homeRecord } = require('./one-layer.cjs');
const { word, positive } = require('./values.cjs');

// The fact each column gives, for the dictionary.
const FACTS = {
  year: 'year_built', effective: 'effective_year_built', sqft: 'living_sqft', stories: 'stories', beds: 'bedrooms', full: 'full_baths', half: 'half_baths', baths: 'bathrooms', market: 'market_value', assessed: 'assessed_value', land: 'land_value',
  building: 'building_value', valueYear: 'value_year', acres: 'lot_acres', sqftLot: 'lot_sqft', drawnAcres: 'lot_acres', drawnSqft: 'lot_sqft', code: 'county_use_code', words: 'land_use', zoning: 'zoning',
};
const columnsOf = (at) => (typeof at === 'string' ? [at] : Array.isArray(at) ? at.flatMap(columnsOf) : at?.columns || (at && typeof at === 'object' ? Object.values(at).flatMap(columnsOf) : []));
/** A street address without the post office box written after it. */
const street = (line) => (typeof line === 'string' ? line.replace(/[\s,]+P\.? ?O\.? ?BOX\b.*$/i, '') : line);
/** What a row says: one column's value, several columns' words in order, or `of(row)`, with the `columns` it reads. */
const read = (row, at) => (typeof at === 'string' ? row[at] : Array.isArray(at) ? at.map((part) => word(read(row, part))).filter(Boolean).join(' ') : at?.of ? at.of(row) : undefined);

/**
 * An address in one column, its parts told apart by commas or "~" ("103 N MAIN ST, NEWTON, KS 67114"): { line, city, zip } for a county.
 * @param {string} column
 * @param {string} state    Its two letters
 * @param {string[]} [towns] The county's towns, where nothing stands between the street and the town
 */
function wholeAddress(column, state, towns = []) {
  const ending = new RegExp(`[,\\s]+${state}\\b\\.?[,\\s]*(\\d{5})?(?:-?\\d{4})?\\s*$`, 'i');
  const town = towns.length ? new RegExp(`^(.*\\S)\\s+(${towns.join('|')})$`, 'i') : /^([^,~]*?)\s*[,~]+\s*([^,~]*?)\s*$/;
  const split = (row) => {
    const text = String(row[column] ?? '').replace(/\s+/g, ' ').trim();
    const [, line = text.replace(ending, ''), city = ''] = town.exec(text.replace(ending, '')) || [];
    return { line, city, zip: ending.exec(text)?.[1] || '' };
  };
  return Object.fromEntries(['line', 'city', 'zip'].map((part) => [part, { columns: [column], of: (row) => split(row)[part] }]));
}

/**
 * @param {object} county
 *   fips, state, name, publisher, dataset, layer, least, read, zones, place, slow, notice, asOf, title, stale_after_days, before, finish  As oneLayer takes them (`read` its options)
 *   areas      A map projection in feet to measure each parcel's shape in, for the lots no column gives
 *   number     The parcel number's column; `id` what tells a record apart, when the number alone doesn't
 *   line       The property's own street address: a column, several in order, or { columns, of: (row) => text }. So are unit, city, zip and each fact below
 *   year, effective, sqft, stories, beds, full, half, baths, market or assessed, land, building, valueYear, acres, sqftLot, drawnAcres, drawnSqft, code, words, zoning
 *   sale       { price, date, deed, words }, each a column; `good: { columns, of: (row) => boolean }` when the county says which sales are market ones
 *   kind       { columns, of: (row, unit) => [kind, home_type] }. Without it a parcel with a value for its land and none for a building is land, and anything else a property whose
 *              kind isn't known
 *   shared     { columns, of: (row) => boolean }: the land is a condominium's or its complex's
 */
function mapped(county) {
  const { number, id, line, unit, city, zip, sale = {}, kind, shared, ...rest } = county;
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
  return {
    ...rest,
    columns: [...new Set([number, id, line, unit, city, zip, kind, shared, ...Object.values(facts), sale.price, sale.date, sale.deed, ...[sale.words || []].flat(), sale.good].filter(Boolean).flatMap(columnsOf))],
    key: (row) => read(row, id || number),
    record: (row, { today, pieces, aged }) => {
      const told = Object.fromEntries(Object.entries(facts).map(([name, at]) => [name, read(row, at)]));
      const [stands] = what.of(row, '');
      // A class that still calls it vacant says nothing of the building.
      if (stands === 'property' && /^VACANT\b/i.test(told.words || '')) told.words = null;
      const own = String(read(row, number) ?? '').replace(/\s+/g, ' ').trim();
      if (!own) return null;
      return homeRecord({
        fips: rest.fips, county: rest.name, number: own, ...(id ? { id: String(read(row, id)).replace(/\s+/g, '') } : {}), line: street(read(row, line)), unit: unit && read(row, unit), city: city && read(row, city), zip: zip && read(row, zip), ...told,
        kind: (part) => what.of(row, part), words: told.words ?? (stands === 'parcel' ? 'Vacant land' : null),
        // A parcel drawn in several shapes has each one's size.
        drawnAcres: pieces === 1 ? told.drawnAcres : null, drawnSqft: pieces === 1 ? told.drawnSqft : null, shared: Boolean(shared?.of(row)), aged,
        sale: sale.price && { price: read(row, sale.price), date: read(row, sale.date), deed: sale.deed && read(row, sale.deed), words: [sale.words || []].flat().map((at) => read(row, at)), market: Boolean(sale.good?.of(row)) },
      }, today);
    },
    facts: {
      ...Object.fromEntries(Object.entries(facts).map(([name, at]) => [/^(land|building)$/.test(name) ? `${type}_${FACTS[name]}` : FACTS[name], columnsOf(at).length ? columnsOf(at) : 'its shape'])),
      ...(sale.price ? { sale_price: columnsOf(sale.price), sale_date: columnsOf(sale.date) } : {}),
    },
  };
}

module.exports = { mapped, wholeAddress };
