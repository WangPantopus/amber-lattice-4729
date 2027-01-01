import { isLaunchCutPath } from '@/lib/featureFlags';
import type { SitePage } from './sitePage';

// The public page of each pillar (/place, /today, /pulse, …). The sitemap lists every entry and the homepage footer
// links each one, so add a page here only once it opens signed out. Owned by the pillar pages' build (SEOPILLAR).
// The public pages' top bar and "More of Pantopus" read it too ((public)/_lib/pillars.ts): a pillar listed here is
// linked to its page there, and until then to its section of the homepage. A page whose feature is switched off
// redirects home, so it is left out here and with that everywhere.
const PAGES: SitePage[] = [
  { path: '/place', label: 'Place' },
  { path: '/today', label: 'Today' },
  { path: '/pulse', label: 'Pulse' },
  { path: '/moments', label: 'Moments' },
  { path: '/mail', label: 'Mail' },
  { path: '/plans', label: 'Plans' },
  { path: '/support-train', label: 'Support Train' },
  { path: '/gigs', label: 'Gigs', share: { heading: 'Get it done by someone nearby.', line: 'Post a job, compare bids, pay when it’s done.' } },
  { path: '/marketplace', label: 'Marketplace', share: { heading: 'Buy, sell and give things away nearby.', line: 'Your card is charged once you have it.' } },
  { path: '/chat', label: 'Chat' },
];

export const PILLAR_PAGES: SitePage[] = PAGES.filter((page) => !isLaunchCutPath(page.path));
