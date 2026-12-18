// The homepage's top menu leads with the 4 driving engines (Address, Plans, Cards, Businesses) followed by the
// 2 assisting engines (Today, Pulse). Lower chapters still read `pillarPageFor(sectionId)` for their "More about" link.
import { PILLAR_PAGES } from '@/lib/site/pillarPages';

const CHAPTER_SECTIONS: { id: string; label: string; path: string }[] = [
  { id: 'place', label: 'Place', path: '/place' },
  { id: 'today', label: 'Today', path: '/today' },
  { id: 'mail', label: 'Mail', path: '/mail' },
  { id: 'pulse', label: 'Pulse', path: '/pulse' },
  { id: 'train', label: 'Support Train', path: '/support-train' },
  { id: 'plans', label: 'Plans', path: '/plans' },
  { id: 'moments', label: 'Moments', path: '/moments' },
];

const LIVE = new Set(PILLAR_PAGES.map((page) => page.path));

/** The homepage top navigation: 4 driving engines + 2 assisting engines. */
export const HOME_MENU: { label: string; href: string; page: boolean }[] = [
  { label: 'Address', href: '/start', page: true },
  { label: 'Plans', href: '/plans', page: true },
  { label: 'Cards', href: '/cards', page: true },
  { label: 'Businesses', href: '/businesses', page: true },
  { label: 'Today', href: LIVE.has('/today') ? '/today' : '#today', page: LIVE.has('/today') },
  { label: 'Pulse', href: LIVE.has('/pulse') ? '/pulse' : '#pulse', page: LIVE.has('/pulse') },
];

/** The live page of the pillar whose section has this id, for its "More about" link; null for any other section. */
export function pillarPageFor(sectionId: string): { label: string; path: string } | null {
  const section = CHAPTER_SECTIONS.find((s) => s.id === sectionId);
  return section && LIVE.has(section.path) ? { label: section.label, path: section.path } : null;
}
