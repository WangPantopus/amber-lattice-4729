'use strict';

/**
 * The address registry's join key: the house number, the street as `pre|name|suffix|post`, and the ZIP, as addressKey.js
 * reads an address. "15005 SE 172nd Avenue" on a listing and "172 AVE" with SE in its own column in a county's file get
 * the same one. The only place the key is made: the registry's compact state files (scripts/property-index), the business
 * catalog build that matches listings and permits to them (scripts/business-catalog), and the server's check that no
 * Pantopus home is at a storefront's address (businessMap/exclusions.js) all use it. Changing it means building the
 * compact files again.
 */

const { parse, zip5 } = require('./addressKey');

// One highway has many names: US-101, Highway 101, Hwy 101, State Route 410, WA-410. At one house number in one ZIP its
// number says which it is. A county road keeps its own name.
const HIGHWAY = /^(US|SR|HIGHWAY|ROUTE|UNITED STATES HIGHWAY|[A-Z]{2}) (\d+[A-Z]?)$/;

function roadOf({ name, suffix }, state) {
  if (suffix === 'HWY' && /^\d+[A-Z]?$/.test(name)) return { name: `HWY ${name}`, suffix: '' };
  const [, word = '', number] = HIGHWAY.exec(name) || [];
  return number && (word.length !== 2 || word === 'US' || word === 'SR' || word === state) ? { name: `HWY ${number}`, suffix: '' } : { name, suffix };
}

/** The key of an address the parser has read: the house number without padding, and `pre|name|suffix|post`. */
function keyOf(address, state) {
  const { name, suffix } = roadOf(address, state);
  return {
    house_num: String(address.number).replace(/^0+(?=\d)/, ''),
    street_norm: [address.pre, name, suffix, address.post].map((part) => part || '').join('|'),
  };
}

/**
 * `{ zip5, house_num, street_norm }` for a written street line, or null for one with no house on a street: a PO box, a
 * rural route, a missing house number or ZIP.
 */
function compactKey(street, zipcode, state) {
  const zip = zip5(zipcode);
  const address = zip ? parse(street, '', { state, zip }) : null;
  return address?.form === 'street' ? { zip5: zip, ...keyOf(address, state) } : null;
}

/** The same house number on the same street, where one of the two may leave a direction or a street type out. */
function sameHouse(a, b) {
  if (!a || !b || a.house_num !== b.house_num) return false;
  const [mine, theirs] = [a.street_norm.split('|'), b.street_norm.split('|')];
  return mine.every((part, i) => part === theirs[i] || (i !== 1 && (!part || !theirs[i])));
}

/** A unit as both sides of a comparison write it: "Ste 0B-2" and "B2" are one. */
const unitKey = (unit) => String(unit || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=\w)/, '');

/**
 * The key and the unit as one line with the street's name before its direction and type, so every way of writing one
 * house is one range of an index: `98607|322|ADAMS|NE|ST||104`. A storefront pinned from a public permit carries it
 * (`places.permit_key` in the business catalog).
 */
function permitKey({ zip5: zip, house_num: number, street_norm: street, unit = '' }) {
  const [pre, name, suffix, post] = street.split('|');
  return [zip, number, name, pre, suffix, post, unitKey(unit)].join('|');
}

/** permitKey read back. */
function readPermitKey(text) {
  const [zip, number, name, pre, suffix, post, unit = ''] = String(text).split('|');
  return { zip5: zip, house_num: number, street_norm: [pre, name, suffix, post].join('|'), unit };
}

module.exports = { keyOf, compactKey, sameHouse, unitKey, permitKey, readPermitKey };
