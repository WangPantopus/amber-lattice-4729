import fs from 'node:fs';
import path from 'node:path';

// The iPhone's link file with the checkout pages and people's own addresses in it (next.config.js answers /.well-known/apple-app-site-association
// with this while IOS_CHECKOUT_LINKS=1; otherwise the file in public/ is served as it is). It is made from that file when
// the site is built, so there is one list to keep. docs/persistent-login/ASSOCIATION-FILES.md says when to turn it on.
export const dynamic = 'force-static';

// The iPhone app opens these from its Phase A build on. Older builds open and do nothing, and iOS doesn't go back to Safari.
const CHECKOUT_PATHS = [
  '/pay/*', '/book/*', '/booking/*', '/claim-receipt',
  // What the emails about them link to. An invoice is here and not in the file: a bank sends the person who is paying back
  // to it, and only the rules below keep that in Safari. Builds without bookings would open a booking's link on nothing.
  '/app/invoice/*', '/app/scheduling/my-bookings', '/app/scheduling/bookings/*',
  // Crew Day: a street's invitation and the household's own visits. A visit opened from its private link stays in the
  // browser: the link is its key, and the person holding it may have no account.
  'NOT /crew-day/visit/*', '/crew-day/*', '/app/crew-days', '/app/crew-days/*',
];

type Detail = { appID: string; paths: string[] };
type Component = { '/'?: string; '?'?: Record<string, string>; exclude?: true; comment?: string };

/** Today's "NOT /auth/callback" and "/auth/*" as the rules iOS 13 and later read: the first that fits decides. */
const componentOf = (entry: string): Component => (entry.startsWith('NOT ')
  ? { '/': entry.slice(4), exclude: true } : { '/': entry });

const RULES_FIRST: Component[] = [
  // Stripe adds this to every address a bank's own page returns to. That person is paying in Safari, and the tab they left
  // has their receipt, so the app must not take the link.
  { '?': { payment_intent: '?*' }, exclude: true, comment: 'Back from a bank: stays in the browser that is paying' },
  { '/': '/book/*/packages/*', exclude: true, comment: 'The app has no screen that sells a package' },
];

const APP_DIR = path.join(/* turbopackIgnore: true */ process.cwd(), 'src/app');

/**
 * The site's own one-word pages ("pricing"), read from the app folder: a page added later is never taken for a person.
 * Read while the site is built, so nothing here goes with the server: without the turbopackIgnore notes, Turbopack packs
 * the whole project (190 MB) into this route.
 */
const ownPages = (dir = APP_DIR): string[] => fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap(({ name }) => {
    if (name.startsWith('(')) return ownPages(path.join(/* turbopackIgnore: true */ dir, name));
    return /^[a-z0-9][a-z0-9_]{2,29}$/.test(name) ? [name] : [];
  });

/**
 * A person's own address, pantopus.com/<username>, which the app opens from its build after 2.3.0 (ProfileWebLink.swift);
 * 2.3.0 and the ones just before send it on to Safari. Last, after everything the rules above decide: what isn't one
 * word of letters, numbers and underscores, and the site's own pages, stay in the browser.
 */
const personRules = (): Component[] => [
  ...['card', 'piece', 'circle', 'known', 'preview'].map((key): Component => ({
    '?': { [key]: '?*' }, exclude: true, comment: 'Only the web opens this part of a profile',
  })),
  ...['/*/*', '/*-*', '/*.*', '/@*', ...[...new Set(ownPages()), 'signin'].sort().map((name) => `/${name}`)]
    .map((entry): Component => ({ '/': entry, exclude: true })),
  { '/': '/???*', comment: 'A username is 3 to 30 letters, numbers or underscores' },
];

export function GET() {
  const file = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/.well-known/apple-app-site-association'), 'utf8'));
  const details = (file.applinks.details as Detail[]).map((detail) => ({
    // `appID` and `paths` are what iOS 12 and earlier read; a later one reads the two under them and ignores `paths`.
    ...detail,
    appIDs: [detail.appID],
    components: [...RULES_FIRST, ...[...detail.paths, ...CHECKOUT_PATHS].map(componentOf), ...personRules()],
  }));
  // Cached as the file itself is: not at all. Next would let shared caches, Apple's among them, keep it for a year.
  return Response.json({ ...file, applinks: { ...file.applinks, details } }, { headers: { 'Cache-Control': 'public, max-age=0' } });
}
