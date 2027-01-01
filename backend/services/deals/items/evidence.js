'use strict';

/**
 * What things like this sold for (docs/product/deal-agent/07-items-contract.md, section 9). Only sales whose card payment Pantopus confirmed and
 * that still stand, of the same kind and condition, around here, in 90 days, one for each seller, and never fewer than five. Without
 * them it says asking prices and calls them that, or that there isn't enough. A listing that was marked sold is no sale, and what goes on
 * in private is never read. Distances use the point everyone is shown.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { widenBounds } = require('../../marketplace/locationPrivacy');
const words = require('../words');
const places = require('../places');
const facts = require('./facts');
const handoff = require('./handoff');

const DAYS = 90;
const LEAST_SALES = 5;
const LEAST_ASKING = 3;
const MILES = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
const POINT = 'id, user_id, latitude, longitude, location_precision, reveal_policy, location_name, location_address, condition, price, is_free, item_facts';

function boxAround({ latitude, longitude }, miles) {
  const [lat, lon] = [miles / 69, miles / (69 * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01))];
  return widenBounds({ south: latitude - lat, north: latitude + lat, west: longitude - lon, east: longitude + lon });
}
const within = (query, box, prefix = '') => query.gte(`${prefix}latitude`, box.south).lte(`${prefix}latitude`, box.north).gte(`${prefix}longitude`, box.west).lte(`${prefix}longitude`, box.east);
const near = (listing, point) => { const miles = places.milesBetween(point, handoff.shownPoint(listing)); return miles != null && miles <= MILES; };
/** One for each seller, the first of the list: nobody makes a price by selling often. */
const onePerSeller = (rows, sellerOf) => [...new Map([...rows].reverse().map((row) => [sellerOf(row), row])).values()];
function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2);
}

/**
 * The middle half of what such things were sold for, in whole five dollars: where a first offer can start (../sheet.js). From eight sellers on, and worked
 * out between two sales each time, so that neither end is what one of them got.
 */
const LEAST_FOR_RANGE = 8;
function rangeOf(prices) {
  if (prices.length < LEAST_FOR_RANGE) return null;
  const sorted = [...prices].sort((a, b) => a - b);
  const at = (part) => { const i = (sorted.length - 1) * part; const low = Math.floor(i); return sorted[low] + (sorted[Math.ceil(i)] - sorted[low]) * (i - low); };
  const five = (cents) => Math.round(cents / 500) * 500;
  return { low_cents: five(at(0.25)), high_cents: five(at(0.75)), count: prices.length };
}
async function typicalRange({ kind, condition, point }, now = Date.now()) {
  if (!kind || !condition || !point) return null;
  const range = rangeOf(await sales({ kind, condition, point, now }));
  return range && { ...range, line: `Typical here: ${words.dollars(range.low_cents)} to ${words.dollars(range.high_cents)}, from ${range.count} sales in the last ${DAYS} days.` };
}

async function sales({ kind, condition, point, now }) {
  const { data, error } = await within(supabaseAdmin.from('ListingOffer').select(`seller_id, buyer_id, final_item_cents, completed_at, listing:listing_id!inner(${POINT})`)
    .eq('status', 'completed').eq('payment_evidence', 'confirmed').is('reversal', null).gt('final_item_cents', 0).gte('completed_at', new Date(now - DAYS * DAY_MS).toISOString())
    .eq('listing.item_facts->>kind', kind).eq('listing.condition', condition), boxAround(point, MILES), 'listing.').order('completed_at', { ascending: false }).limit(500);
  if (error) throw new Error(`Sales read failed: ${error.message}`);
  return onePerSeller((data || []).filter((row) => near(row.listing, point)), (row) => row.seller_id).map((row) => row.final_item_cents);
}
async function asking({ kind, point, except, now }) {
  const { data, error } = await within(supabaseAdmin.from('Listing').select(POINT).eq('status', 'active').eq('is_wanted', false).eq('is_free', false).gt('price', 0).gt('expires_at', new Date(now).toISOString())
    .eq('item_facts->>kind', kind), boxAround(point, MILES)).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(`Asking prices read failed: ${error.message}`);
  return onePerSeller((data || []).filter((row) => row.id !== except?.listingId && row.user_id !== except?.sellerId && near(row, point)), (row) => row.user_id).map((row) => Math.round(Number(row.price) * 100));
}

/**
 * @param {{ kind: string|null, condition: string|null, point: object|null, except?: { listingId, sellerId } }} about
 * @returns {{ basis: 'sales'|'asking'|'none', count, days, median_cents, low_cents, high_cents, line }}
 */
async function about({ kind, condition = null, point, except = null }, now = Date.now()) {
  const none = { basis: 'none', count: 0, days: DAYS, median_cents: null, low_cents: null, high_cents: null, line: 'Not enough local evidence.' };
  if (!kind || !point) return none;
  const label = facts.KINDS[kind].noun;
  const sold = condition ? await sales({ kind, condition, point, now }) : [];
  const said = (basis, prices, line) => ({ basis, count: prices.length, days: basis === 'sales' ? DAYS : null, median_cents: median(prices),
    // The lowest and the highest of a few sales are what two people paid: only asking prices, which everybody can see, are given that way.
    low_cents: basis === 'sales' ? null : Math.min(...prices), high_cents: basis === 'sales' ? null : Math.max(...prices), line });
  if (sold.length >= LEAST_SALES) {
    return said('sales', sold, `${words.numberWord(sold.length)} ${label}s ${facts.inCondition(condition)} sold around here in the last ${DAYS} days. The middle price was ${words.dollars(median(sold))}.`);
  }
  const asked = await asking({ kind, point, except, now });
  if (asked.length < LEAST_ASKING) return none;
  return said('asking', asked, `I found ${words.numberWord(asked.length).toLowerCase()} local asking prices, ${words.dollars(Math.min(...asked))} to ${words.dollars(Math.max(...asked))}. There aren’t enough confirmed sales to estimate a sale price.`);
}

module.exports = { typicalRange, rangeOf, about, boxAround, within, median, DAYS, LEAST_SALES, MILES };
