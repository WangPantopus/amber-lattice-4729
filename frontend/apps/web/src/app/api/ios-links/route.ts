import fs from 'node:fs';
import path from 'node:path';

// The iPhone's link file with the checkout pages in it (next.config.js answers /.well-known/apple-app-site-association
// with this while IOS_CHECKOUT_LINKS=1; otherwise the file in public/ is served as it is). It is made from that file when
// the site is built, so there is one list to keep. docs/persistent-login/ASSOCIATION-FILES.md says when to turn it on.
export const dynamic = 'force-static';

// The iPhone app opens these from its Phase A build on. Older builds open and do nothing, and iOS doesn't go back to Safari.
const CHECKOUT_PATHS = ['/pay/*', '/book/*', '/booking/*', '/claim-receipt'];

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

export function GET() {
  const file = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/.well-known/apple-app-site-association'), 'utf8'));
  const details = (file.applinks.details as Detail[]).map((detail) => ({
    // `appID` and `paths` are what iOS 12 and earlier read; a later one reads the two under them and ignores `paths`.
    ...detail,
    appIDs: [detail.appID],
    components: [...RULES_FIRST, ...[...detail.paths, ...CHECKOUT_PATHS].map(componentOf)],
  }));
  // Cached as the file itself is: not at all. Next would let shared caches, Apple's among them, keep it for a year.
  return Response.json({ ...file, applinks: { ...file.applinks, details } }, { headers: { 'Cache-Control': 'public, max-age=0' } });
}
