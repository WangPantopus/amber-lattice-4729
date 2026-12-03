#!/usr/bin/env node
/**
 * Around you's four tiers, made ahead of time (Around you Magazine build, December 2026): every state's (and DC's)
 * region reading its capitol outlet, each feed checked live through the fetch guard and robots.txt before it is
 * turned on (services/seederProvisioningService.js ensureStateRegions). The worker's hourly feeds job does the same
 * once a day on its own; this script is for a local database or a first run.
 *
 *   node scripts/seed-around-you-tiers.js [--force] [--metros] [--county <5-digit FIPS> ...]
 *
 *   --force        check paused state feeds again even if they were checked today
 *   --metros       also make every metro and micro area's region (935, each with its GDELT source; about 10 seconds),
 *                  so the admin page lists them before anyone reads there. Without it a metro's region is made when
 *                  its first person reads Around you; GDELT reads only the metros people open either way.
 *   --county FIPS  also make that county's region (and its metro's), as a person's first read there would
 *
 * Reads only public feeds and writes only seeder_config / seeder_sources rows in the database its environment names.
 * Never run it against a hosted database from a laptop: hosted databases are changed by the deployed worker or by the
 * founder.
 */
const args = process.argv.slice(2);
const force = args.includes('--force');
const metros = args.includes('--metros');
const counties = args.flatMap((arg, i) => (arg === '--county' && args[i + 1] ? [args[i + 1]] : []));

(async () => {
  const provisioning = require('../services/seederProvisioningService');
  const summary = await provisioning.ensureStateRegions({ force });
  console.log('states', JSON.stringify(summary));
  if (metros) {
    let made = 0;
    for (const code of Object.keys(require('../data/metros.json').metros)) {
      if (await provisioning.ensureMetroRegion(code)) made += 1;
    }
    console.log('metros', made);
  }
  for (const fips of counties) {
    const row = await provisioning.ensureCountyRegion(fips);
    console.log('county', fips, row ? `${row.region} ${row.geo_key}` : 'unknown county');
  }
  process.exit(0);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
