'use strict';

/** Small helpers every source of an idea shares. */

const crypto = require('node:crypto');

const OSM = { credit: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' };
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** Of these luxon times or null, the earliest, as ISO. */
function earliest(...times) {
  const ms = times.filter(Boolean).map((at) => at.toMillis());
  return new Date(Math.min(...ms)).toISOString();
}

/** A place in the day's order: the same all day, another one tomorrow. */
const shuffle = (day, id) => crypto.createHash('sha256').update(`${day}:${id}`).digest('hex');

/** What a read answers, or an error once its time is up. */
function within(ms, promise) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const article = (noun) => `${/^[aeiou]/i.test(noun) ? 'An' : 'A'} ${noun}`;

const directions = (label, style, { name, address, latitude, longitude }) => ({
  kind: 'directions', label, style, name, address: address || null, latitude, longitude,
});

module.exports = { OSM, MINUTE_MS, HOUR_MS, within, earliest, shuffle, article, directions };
