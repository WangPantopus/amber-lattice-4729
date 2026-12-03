#!/usr/bin/env node
/**
 * Seeds a source directory that its publisher allows Pantopus to reuse (services/aroundYou/directories): each listed
 * outlet placed in its metro (or county, or state), its own site's feed read live through the fetch guard and
 * robots.txt, and only a live, local feed turned on by rule; the rest proposed for review or noted.
 *
 *   node scripts/seed-around-you-directory.js <file.json> [--label "<directory name>"] [--limit N] [--dry-run]
 *
 * Only for a directory whose terms allow reuse, or an export its publisher gave with permission. Reads public pages
 * only and writes seeder_config / seeder_sources rows in the database its environment names; never run it against a
 * hosted database from a laptop.
 */
const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--') && !['--label', '--limit'].includes(args[args.indexOf(arg) - 1]));
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (!file) {
  console.error('usage: node scripts/seed-around-you-directory.js <file.json> [--label "<name>"] [--limit N] [--dry-run]');
  process.exit(2);
}

(async () => {
  const { seedDirectory } = require('../services/aroundYou/directories');
  const summary = await seedDirectory(file, {
    label: opt('--label'),
    limit: opt('--limit') ? Number(opt('--limit')) : Infinity,
    dryRun: args.includes('--dry-run'),
  });
  console.log(JSON.stringify({ ...summary, results: summary.results.slice(0, 50) }, null, 1));
  process.exit(0);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
