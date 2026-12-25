'use strict';

// Who the county lists as the owner of one address (VERIFY2), from a property-records service. Only the address is sent, never
// the person's name; the caller compares the names itself and keeps yes or no. Field names are the services' own, from their docs
// (read 2026-12-24):
//   RentCast  GET {base}/properties?address=Street, City, State, Zip     X-Api-Key
//             → [{ addressLine1, addressLine2, city, state, zipCode, owner: { names: [], type: 'Individual'|'Organization' } }]; none: 404
//   Realie    GET {base}/public/property/address/?state=&address=&unitNumberStripped=     Authorization: <key>
//             → { property: { propertyLocation: { addressLine1, addressLine2, unitNumber, city, state, zipCode },
//                 propertyIdentification: { currentOwner: { ownerName, ownerName2 } } } }; none: 404
// HOME_TITLE_PROVIDER names the service and its key turns it on. A hosted server (APP_ENV staging or production) always talks to the
// service itself: the base-URL override that points a local rig at its stand-in is ignored there.

const { addressMatches } = require('../fastCheck/billCheck');

const TIMEOUT_MS = 8000;
const SERVICES = {
  rentcast: { key: 'RENTCAST_API_KEY', base: 'https://api.rentcast.io/v1' },
  realie: { key: 'REALIE_API_KEY', base: 'https://app.realie.ai/api' },
};
const env = (key) => String(process.env[key] || '').trim();
const hosted = () => ['staging', 'production'].includes(env('APP_ENV').toLowerCase());

/** The service this server uses ('rentcast' or 'realie'), or null when none is set up. */
function provider() {
  const name = env('HOME_TITLE_PROVIDER').toLowerCase();
  return Object.hasOwn(SERVICES, name) && env(SERVICES[name].key) ? name : null;
}
const baseUrl = (name) => ((!hosted() && env('HOME_TITLE_BASE_URL')) || SERVICES[name].base).replace(/\/+$/, '');

const unitOnly = (value) => String(value || '').replace(/\b(apt|apartment|unit|suite|ste|no|number)\b\.?/gi, '').replace(/#/g, '').trim();

async function get(url, headers) {
  const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`property records answered ${res.status}`);
  return res.json();
}

async function fromRentcast(home, name) {
  const line = [home.address, home.address2].map((part) => String(part || '').trim()).filter(Boolean).join(' ');
  const address = `${line}, ${home.city}, ${home.state}, ${String(home.zipcode || '').slice(0, 5)}`;
  const body = await get(`${baseUrl(name)}/properties?${new URLSearchParams({ address })}`, { 'X-Api-Key': env(SERVICES[name].key) });
  return (Array.isArray(body) ? body : []).map((row) => ({
    line1: row.addressLine1, unit: row.addressLine2 || '', city: row.city, state: row.state, zip: row.zipCode,
    owners: row.owner?.type === 'Organization' ? [] : (Array.isArray(row.owner?.names) ? row.owner.names : []),
  }));
}

async function fromRealie(home, name) {
  const params = new URLSearchParams({ state: String(home.state || ''), address: String(home.address || '') });
  if (unitOnly(home.address2)) params.set('unitNumberStripped', unitOnly(home.address2));
  const body = await get(`${baseUrl(name)}/public/property/address/?${params}`, { Authorization: env(SERVICES[name].key) });
  const row = body?.property;
  if (!row) return [];
  const at = row.propertyLocation || {};
  const owner = row.propertyIdentification?.currentOwner || {};
  return [{ line1: at.addressLine1 || at.address, unit: at.addressLine2 || at.unitNumber || '', city: at.city, state: at.state, zip: at.zipCode,
    owners: [owner.ownerName, owner.ownerName2].filter(Boolean) }];
}

/**
 * The owner lines the record lists for exactly this home (street, ZIP, and the unit when the home has one), or [] when it lists the
 * home with nobody, isn't sure which home it is, or has no record. Throws when the service couldn't answer. Never log the result.
 */
async function ownersOf(home) {
  const name = provider();
  if (!name) throw new Error('property records are not set up');
  const rows = await (name === 'rentcast' ? fromRentcast(home, name) : fromRealie(home, name));
  const same = rows.filter((row) => typeof row.line1 === 'string' && addressMatches(row, home));
  return same.length === 1 ? same[0].owners.filter((line) => typeof line === 'string') : [];
}

module.exports = { provider, ownersOf };
