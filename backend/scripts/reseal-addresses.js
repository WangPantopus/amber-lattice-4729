#!/usr/bin/env node

/**
 * After a sealing key was changed: seals what the old key sealed again with the new one (P35). Addresses of orders and the places of delivery
 * photos (ORDER_ADDRESS_ENCRYPTION_KEY), and the access notes of requests (DISPATCH_ACCESS_ENCRYPTION_KEY).
 *
 * Changing a key:
 *   1. Move the old value to <NAME>_PREV, set the new one as <NAME>, and restart the API and the worker. Both open now; the new one seals.
 *   2. node scripts/reseal-addresses.js            looks only: how many still need the old key
 *   3. node scripts/reseal-addresses.js --apply    seals those again
 *   4. Only when it says that <NAME>_PREV may go, take it away and restart.
 *
 * Nothing runs this by itself. Safe to stop and to run again. Prints counts and record ids, never an address, a note or a key. On a hosted
 * server it is the founder's step.
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const { look, oldKeyMayGo } = require('../services/sealedTexts');

const WORDS = { set: 'set', none: 'not set', not_a_key: 'set, but not 64 hex characters' };

async function main() {
  const write = process.argv.includes('--apply');
  // Twice when it writes: the second look says how it stands now, also for what was sealed by a server that still had the old key.
  const first = await look({ write });
  const found = write ? await look() : first;
  for (const one of found) {
    const moved = write ? `, ${first.find((was) => was.kind === one.kind).moved} sealed again now` : '';
    console.log(`${one.name}: ${one.current} with the key in use, ${one.older} with the old one, ${one.unopened} that no key here opens${moved}`);
    if (one.unopened) console.log(`  not opened (first 20): ${one.unopened_ids.slice(0, 20).join(', ')}`);
  }
  for (const name of new Set(found.map((one) => one.key.name))) {
    const { key } = found.find((one) => one.key.name === name);
    const before = key.older === 'none' ? '' : oldKeyMayGo(found, name) ? ` ${name}_PREV may go.` : ` KEEP ${name}_PREV: something still needs it, or can't be opened.`;
    console.log(`${name}: ${WORDS[key.now]}. ${name}_PREV: ${WORDS[key.older]}.${before}`);
  }
  if (!write && found.some((one) => one.older)) console.log('Nothing was changed. Run it with --apply to seal them again.');
}

main().then(() => process.exit(0), (err) => { console.error(err.message); process.exit(1); });
