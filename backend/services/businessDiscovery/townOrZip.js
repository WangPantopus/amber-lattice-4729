'use strict';

/**
 * A town or a ZIP out of what somebody typed, for the public page /pickup, whose address is shared. Only what the Census lists of towns and ZIP codes
 * know counts (cardTravel.js, data/travelTowns.json): nothing is guessed from words, as "Federal Way, WA" is a town and "Sample Lane" is somebody's
 * street. What comes out is the list's own name, never what was typed, and no map service is asked.
 *
 *   "camas", "Camas, Washington", "123 Example St, Camas, WA"  → { near: 'Camas, WA' }
 *   "98607", "123 Example St Camas WA 98607-1234"              → { near: '98607' }
 *   "Sample Lane", "123 Example St Camas", a point             → null
 */

const cardTravel = require('../cardTravel');

const COUNTRY = /[\s,]+(?:usa?|u\.s\.a?\.?|united states(?: of america)?)\.?$/i;
const ZIP = /(?:^|[\s,])(\d{5})(?:-\d{4})?$/;

const placed = (town, near = null) => (town ? { near: near || cardTravel.label(town), label: cardTravel.label(town), lat: town.lat, lon: town.lon } : null);

/** A town by its whole name alone: the one where most people live, of those that are called so. */
function byName(name) {
  for (const { town, state } of cardTravel.searchTowns(name, { limit: 200 })) {
    const found = cardTravel.matchTown({ city: name, state });
    if (found && found.town === town && found.state === state) return found;
  }
  return null;
}

/** "Camas", "Camas WA", "Camas Washington": the name, and at its end the state. */
function townIn(text) {
  const words = text.split(' ');
  for (let i = 1; i < words.length; i += 1) {
    const state = cardTravel.stateCode(words.slice(i).join(' '));
    const found = state && cardTravel.matchTown({ city: words.slice(0, i).join(' '), state });
    if (found) return found;
  }
  return byName(text);
}

/** @returns {{ near: string, label: string, lat: number, lon: number }|null}  `near`: for the address; the same comes out when it is typed in again */
function townOrZip(typed) {
  const text = String(typed ?? '').replace(/\s+/g, ' ').trim().slice(0, 160).replace(COUNTRY, '');
  const zip = ZIP.exec(text)?.[1];
  if (zip) return placed(cardTravel.townById(`zip:${zip}`), zip);
  const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  const last = parts[parts.length - 1];
  const state = parts.length > 1 ? cardTravel.stateCode(last) : null;
  if (!state) return placed(townIn(last));
  // One town has a comma of its own (Islamorada, Village of Islands).
  return placed(cardTravel.matchTown({ city: parts.slice(0, -1).join(' '), state }) || cardTravel.matchTown({ city: parts[parts.length - 2], state }));
}

module.exports = { townOrZip };
