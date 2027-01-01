import type { MetadataRoute } from 'next';

// Without this file /robots.txt fell through to the /[username] profile route
// and answered with an HTML page. Only the production app's primary Vercel
// deployment is indexable; staging, previews and local builds stay out.
// Signed-in pages and link-token pages (status, guest passes, invitations,
// verification) are never crawled. A letter's claim page (/open/), a card's
// short link (/c/), its journey (/cards/journey/) and a plan's guest pages (/plan-link/,
// /plan-invitation/) stay crawlable on purpose: they rely on noindex (the
// X-Robots-Tag header in next.config.js), which a crawler only sees on a page
// it may fetch, and link previews that obey robots.txt need them.
const PRIVATE_PATHS = [
  '/app/', '/api/', '/auth/', '/dev/', '/status/', '/guest/', '/invite/', '/join/',
  '/verify-claim/', '/verify-residency/', '/session/', '/shared/', '/unlisted/', '/book/o/',
  '/booking/', '/fridge-card/', '/no-mail/',
  '/plans/unsubscribe', '/start/record', '/identity-check/', '/payout-setup/', '/chat-offline',
  // Support Train link pages are for the people a train is shared with.
  '/support-trains/',
  // A business's payment link or counter QR (Wave A) is a private request.
  '/pay/',
  // An order's page (Wave D): private to whoever placed it, and a guest's link is its key.
  '/order/',
  // One home's Crew Day visit: the link is its key. The invitation itself (/crew-day/<code>) is shared and needs its
  // link preview, so it stays crawlable and says noindex.
  '/crew-day/visit/',
];

export default function robots(): MetadataRoute.Robots {
  const appEnvironment = (
    process.env.NEXT_PUBLIC_APP_ENV || process.env.VERCEL_ENV || ''
  ).toLowerCase();
  if (
    process.env.VERCEL_ENV !== 'production' ||
    !['production', 'prod'].includes(appEnvironment)
  ) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }
  return {
    // The share pictures (/api/og/home, /api/og/place, /api/og/page) live under /api/: the longer Allow wins over
    // Disallow: /api/, so link previews and image search may fetch them.
    rules: { userAgent: '*', allow: ['/', '/api/og/'], disallow: PRIVATE_PATHS },
    // The public pages, county pages, business pages and local news (sitemap.ts + Google News sitemap), at canonical URLs.
    sitemap: [
      'https://pantopus.com/sitemap.xml',
      'https://pantopus.com/news-sitemap.xml',
    ],
  };
}
