// The top menu of the homepage and the public pages: the driving engines (Address, Plans, Cards when open,
// Businesses), then the assisting engines (Today, Pulse). An engine whose page is off points at its section on
// the homepage instead, and launch-cut pages are omitted.
import { isLaunchCutPath } from '@/lib/featureFlags';
import { PILLAR_PAGES } from '@/lib/site/pillarPages';

const LIVE = new Set(PILLAR_PAGES.map((page) => page.path));

const ALL_HOME_MENU: { label: string; href: string; page: boolean }[] = [
  { label: 'Address', href: '/start', page: true },
  { label: 'Plans', href: '/plans', page: true },
  { label: 'Cards', href: '/cards', page: true },
  { label: 'Businesses', href: '/businesses', page: true },
  { label: 'Today', href: LIVE.has('/today') ? '/today' : '#today', page: LIVE.has('/today') },
  { label: 'Pulse', href: LIVE.has('/pulse') ? '/pulse' : '#pulse', page: LIVE.has('/pulse') },
];

export const HOME_MENU: { label: string; href: string; page: boolean }[] = ALL_HOME_MENU.filter(
  (item) => item.href.startsWith('#') || !isLaunchCutPath(item.href),
);
