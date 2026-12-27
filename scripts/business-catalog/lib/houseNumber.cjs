'use strict';
// The building's number in a street line, for the SQL that shows, hides and matches addresses and for lib/tie.cjs. On the
// mainland it comes first ("1200 Main St"), and a line that doesn't start with one has none. In the territories most
// lines start with something else, and the number comes after the street ("Ave. Ponce de León 1250") or the development
// ("Urb. Puerto Nuevo 705 Ave. Andalucía"), or is a kilometer of a road ("Carr. 2 Km 14.7"). A road's or a street's own
// number is not a building's ("PR-311", "Calle 14"). A mall, a plaza and an airport there often go by their name alone
// ("Mayaguez Mall"): 'mall' stands for their number.

const { TERRITORIES_SQL } = require('./states.cjs');

// Read by DuckDB and by JavaScript alike, on the line in lower case without accents.
// A mailbox, an apartment and a house say nothing about a shop: such a line has no number, and its street isn't shown.
const NOT_A_SHOP = '\\b(box|bzn|buz(on)?|apartado|apdo|pmb|apt|apto|apartamento|apartment)\\b|\\bcasa *#? *[0-9]';
// A ZIP in the line, and the 65th Infantry's avenue.
const NOT_A_NUMBER = '\\b(00[679][0-9]{2}|008[0-9]{2}|969[0-9]{2}|96799)(-[0-9]{4})?\\b|\\b65(th)? (de )?(la )?inf[a-z]*|\\b(infanteria|regimiento|reg\\.?) (de )?65( de inf[a-z]*)?';
const ROAD_NUMBER = '\\b(carr(etera)?|caretera|car|cr|p\\.?r|puerto rico|ruta|rte?|route|hwy|highway|rd|road|sr|calle|cll|c[./]|ave?(nida)?|expreso|desvio|exit|salida)\\.? *(estatal|puerto rico|pr|num(ero)?\\.?|no\\.)? *[#-]? *[0-9]+[a-z]?\\b';
const KILOMETER = '\\bk\\.?m\\.? *#? *([0-9]+([.,][0-9]+)?)';
const SHOPPING = '\\b(mall|shopping|centro comercial|outlets?|plaza|aeropuerto|airport)\\b';
// Homes whose name has such a word: "Condominio Plaza del Mar".
const HOMES = '\\b(cond|condominio|urb|urbanizacion|res|residencial)\\b|\\bcalle plaza\\b';

/** SQL for the number of the building in a street line in `state`, as text; NULL for none. */
function houseNumberSql(street, state) {
  const line = `lower(strip_accents(${street}))`;
  const rest = `regexp_replace(regexp_replace(${line}, '${NOT_A_NUMBER}', ' ', 'g'), '${ROAD_NUMBER}', ' ', 'g')`;
  return `(CASE WHEN regexp_matches(${street}, '^\\s*\\d') THEN regexp_extract(${street}, '^\\s*(\\d+)', 1)
    WHEN ${state} IN (${TERRITORIES_SQL}) AND NOT regexp_matches(${line}, '${NOT_A_SHOP}') THEN coalesce(
      'km' || nullif(regexp_extract(${rest}, '${KILOMETER}', 1), ''), nullif(regexp_extract(${rest}, '[0-9]+'), ''),
      CASE WHEN regexp_matches(${line}, '${SHOPPING}') AND NOT regexp_matches(${line}, '${HOMES}') THEN 'mall' END) END)`;
}

const TERRITORY_ZIP = /^(00[6-9]|969|96799)/;
const [notAShop, notANumber, roadNumber, kilometer, shopping, homes] = [NOT_A_SHOP, NOT_A_NUMBER, ROAD_NUMBER, KILOMETER, SHOPPING, HOMES].map((text, i) => new RegExp(text, i === 1 || i === 2 ? 'g' : ''));

/** The same in JavaScript, for a line whose ZIP says where it is; null for none. */
function houseNumber(street, zip) {
  const text = String(street || '');
  const first = /^\s*(\d+)/.exec(text);
  if (first) return first[1];
  if (!TERRITORY_ZIP.test(zip || '')) return null;
  const line = text.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '');
  if (notAShop.test(line)) return null;
  const rest = line.replace(notANumber, ' ').replace(roadNumber, ' ');
  const km = kilometer.exec(rest);
  if (km) return `km${km[1]}`;
  return (/[0-9]+/.exec(rest) || [null])[0] || (shopping.test(line) && !homes.test(line) ? 'mall' : null);
}

module.exports = { houseNumberSql, houseNumber };
