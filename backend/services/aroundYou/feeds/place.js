/**
 * A region as the feeds see it. Its centre is the first person's point, so every outside request and every distance
 * uses the centre rounded to two decimals (about 1 km), and no point is ever logged.
 */

const { haversineM } = require('../../seederProvisioningService');
const { kmFromCounty } = require('../geoResolver');

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function centre(region) {
  return { lat: round2(region.lat), lng: round2(region.lng) };
}

function km(region, lat, lng) {
  const c = centre(region);
  return haversineM(c.lat, c.lng, Number(lat), Number(lng)) / 1000;
}

// A county's own region (four tiers, December 2026: `county:<fips>`, centred on the county's internal point, not on a
// person) covers the whole county, so distances run from its outline instead of its centre.
function countyKeyed(region) {
  return Boolean(region?.county_fips) && region.geo_key === `county:${region.county_fips}`;
}

// Kilometres from a region to a point: from a county region's outline (0 inside the county), else from the centre.
function kmFromRegion(region, lat, lng) {
  return countyKeyed(region) ? kmFromCounty(region.county_fips, lat, lng) : km(region, lat, lng);
}

// The place a title is measured from: "Camas, WA" -> "Camas", "Portland Metro" -> "Portland", "Austin area" -> "Austin".
function placeName(region) {
  const name = String(region.display_name || '').split(',')[0].replace(/\s+(metro|area)$/i, '').trim();
  return name || 'here';
}

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

// The compass direction from the region's centre to a point.
function direction(region, lat, lng) {
  const c = centre(region);
  const toRad = (deg) => (deg * Math.PI) / 180;
  const y = Math.sin(toRad(lng - c.lng)) * Math.cos(toRad(lat));
  const x = Math.cos(toRad(c.lat)) * Math.sin(toRad(lat))
    - Math.sin(toRad(c.lat)) * Math.cos(toRad(lat)) * Math.cos(toRad(lng - c.lng));
  const bearing = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return POINTS[Math.round(bearing / 45) % 8];
}

// A date as people read it, in the region's time zone: "Tuesday, Nov 24".
function dayLabel(at, timeZone, { weekday = false, year = false } = {}) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'America/Los_Angeles',
    ...(weekday ? { weekday: 'long' } : {}),
    month: 'short',
    day: 'numeric',
    ...(year ? { year: 'numeric' } : {}),
  }).format(at);
}

module.exports = { round2, centre, km, kmFromRegion, countyKeyed, placeName, direction, dayLabel };
