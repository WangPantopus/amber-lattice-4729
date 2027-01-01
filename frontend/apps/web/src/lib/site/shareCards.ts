import { GUIDE_PAGES } from './guidePages';
import { PILLAR_PAGES } from './pillarPages';
import type { ShareCard } from './sitePage';

// The share pictures of the site-wide pages, by path. The pillar and guide pages name theirs in their own lists.
const SITE_CARDS: Record<string, ShareCard> = {
  '/about': { heading: 'Real life, connected.', line: 'Pantopus starts with your home.' },
  '/about/data-sources': { heading: 'Data sources', line: 'The public files behind every address and property record.' },
  '/contact': { heading: 'Contact Pantopus', line: 'Write to us about support, business or privacy.' },
  '/privacy': { heading: 'Privacy policy', line: 'What Pantopus collects, why, and the choices you have.' },
  '/terms': { heading: 'Terms of service', line: 'What you agree to when you use Pantopus, in plain words.' },
  '/child-safety': { heading: 'Child safety standards', line: 'Zero tolerance for child sexual abuse and exploitation.' },
  '/delete-account': { heading: 'Delete your Pantopus account', line: 'How to delete your account and what is removed or kept.' },
  '/start': { heading: 'See what’s true about your address.', line: 'Public records and local risks for any U.S. address. Free, no account.' },
  '/tax-check': { heading: 'Does the county value your home higher?', line: 'Where county records allow it, compare with similar houses on your street.' },
  '/property-records': { heading: 'Property records by state and county', line: 'Each county’s own property offices, federal hazard ratings and a free address lookup.' },
  '/businesses/explore': { heading: 'Find a local business', line: 'Services, hours and reviews from paying customers. Nobody pays to be listed first.' },
  '/list-your-business': { heading: 'List your business free', line: 'Your own page in about a minute: a name, what you do and your city.' },
  '/login': { heading: 'Sign in to Pantopus', line: 'Your home, your mail, your plans and your messages.' },
  '/register': { heading: 'Create your free Pantopus account', line: 'Every account starts at a real home. Free, no card required.' },
  '/verify-claim': { heading: 'Verify a residency claim', line: 'Check a Pantopus residency claim code live.' },
  '/verify-residency': { heading: 'Verify a residency letter', line: 'Check a Pantopus residency letter code live.' },
};

/** Every page with a share picture, by path: the site-wide ones, then the pillar and guide pages that name one. */
export function shareCards(): Record<string, ShareCard> {
  const cards: Record<string, ShareCard> = { ...SITE_CARDS };
  for (const page of [...PILLAR_PAGES, ...GUIDE_PAGES]) if (page.share) cards[page.path] = page.share;
  return cards;
}
