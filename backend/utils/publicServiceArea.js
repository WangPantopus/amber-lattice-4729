'use strict';

/**
 * Where a business or a professional says they work, as anyone outside may see it: the place names and how far they go.
 * Only these are taken from what is saved; a centre point stays on the server, since for someone who works from home it is
 * their home. An old profile's area is a line its owner typed, and is shown as it is.
 */
const SHOWN = ['city', 'state', 'cities', 'radius_miles', 'radius_km'];

function publicServiceArea(area) {
  if (typeof area === 'string') return area;
  if (Array.isArray(area)) return area.filter((place) => typeof place === 'string');
  if (!area || typeof area !== 'object') return null;
  return Object.fromEntries(SHOWN.filter((field) => area[field] !== undefined).map((field) => [field, area[field]]));
}

module.exports = { publicServiceArea };
