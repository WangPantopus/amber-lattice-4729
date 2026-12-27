// /llms.txt — what Pantopus is and its public pages, in plain text for AI assistants (the llms.txt convention: a title,
// a one-line summary, then lists of links). Written from the homepage's words, with real descriptions pulled from
// src/lib/site/guides, src/lib/site/topics and the pillar definitions.
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@pantopus/utils';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { GUIDE_PAGES } from '@/lib/site/guidePages';
import { fetchBusinessFees } from '@/lib/site/businessFees';
import { GUIDES } from '@/lib/site/guides';
import { PILLAR_PAGES } from '@/lib/site/pillarPages';
import { TOPICS } from '@/lib/site/topics';

// Written again within the hour: gift cards are named only while the server says they are on sale.
export const dynamic = 'force-static';
export const revalidate = 3600;

const SITE_URL = 'https://pantopus.com';

const PILLAR_NOTES: Record<string, string> = {
  '/place': 'Free public property records, FEMA flood zone, wildfire, seismic, radon, water and civic districts for any U.S. address.',
  '/today': 'The sky over your house, local weather and air quality, shared household tasks, pickup reminders and local headlines.',
  '/pulse': 'Local questions, recommendations, events, deals and good news from verified residents as a list or map, with no crime alerts.',
  '/moments': 'Short photo, video and text posts pinned on a map where they happened, lasting 1 to 48 hours.',
  '/mail': 'A digital home mailbox delivered at 7:00 a.m. local time, with stamped letters, bills and hand-sealed Christmas cards.',
  '/plans': 'Group plans with friends, family and people nearby: find a date, share a bring list, invite by link; exact spot shows after yes.',
  '/support-train': 'Organize meals, takeout and groceries one day at a time for a household after a new baby, surgery or loss.',
  '/gigs': 'Post a job (yard work, moving, cleaning, repairs, errands), compare bids and pay when it is done, or find odd jobs nearby and get paid. The card is held at the hire and charged when the poster confirms; only the chosen helper gets the address; licensed trades go to licensed businesses; 18 and older.',
  '/marketplace': 'Buy, sell and give away used things nearby. Offers carry a price, a day and pickup or delivery; the card is held and charged only once the buyer confirms they have the item; a listing shows an area, never an address.',
  '/chat': 'Direct and group messages with real people, plan chats, Support Train chats and messages to verified homes on your block.',
};

const TOPIC_NOTES = new Map(TOPICS.map((t) => [t.path, t.description]));
const GUIDE_NOTES = new Map(GUIDES.map((g) => [`/guides/${g.slug}`, g.description]));

const SITE_PAGES: [string, string, string][] = [
  ['/', 'Home', 'What Pantopus is: one app for the place where your life actually happens.'],
  ['/start', 'See your place', 'Type any U.S. address and see its public record and local risks, free, with no account.'],
  ['/tax-check', 'Property tax check', 'Where county records allow it, compare the county value of a home with similar houses on its street.'],
  ['/property-records', 'Property records', "Each county's own property offices, the federal hazard ratings for the area and a lookup for any U.S. home, with every source named."],
  ['/news', 'Local news', 'Short, factual local news briefs built from local outlets and official sources, each linking to every original story, with state and city hubs.'],
  ['/businesses', 'Local businesses', 'Claim and verify your business, check official licenses and registrations in the Business File, publish a free public page at /b/<username>, bring in a menu or catalog, take orders for pickup now or at a chosen time up to 14 days ahead, and offer a punch card. A customer pays by card, or at pickup with a verified home or a verified phone number.'],
  ['/businesses/explore', 'Find a business', 'Local businesses with a published page on Pantopus, by place and kind, with hours, services, prices and reviews. Never a home-based business’s street.'],
  ['/crew-day', 'Crew Day', 'A home-service crew serves up to eight homes on one street in one trip. Each home gets its own private price from a link, with no account, and pays after the work is done.'],
  ['/list-your-business', 'List your business', 'Make a free page for a business in about a minute.'],
  ['/cards', 'Cards to send', 'Birthday, thank-you, sympathy, Valentine’s, New Year, “We’ve moved” and Christmas cards, and one for any other occasion in your own words. Pick one or use your own picture, write on its back, seal it by hand and get a link to send yourself. Free, with no account for the sender or the reader.'],
  ['/cards/christmas', 'Christmas cards', 'Every Christmas card, in collections from the great paintings of the Nativity to Christmas with Santa. Sent until December 31; they can be looked at all year.'],
  ['/download', 'Get the app', 'Pantopus is free on the App Store for iPhone and on Google Play for Android, and works in a browser.'],
  ['/pricing', 'Pricing', 'What is free (the app, an account, looking up an address) and what costs money.'],
  ['/help', 'Help', 'Where to find an answer: your account, your home, each part of the app, and how to reach support.'],
  ['/register', 'Sign up', 'Create a free account. It asks for no card.'],
  ['/login', 'Sign in', 'Sign in to Pantopus on the web.'],
  ['/verify-claim', 'Verify a residency claim', 'Check a Pantopus residency claim code live against the holder’s current address verification.'],
  ['/verify-residency', 'Verify a residency letter', 'Confirm a verification code printed on a Pantopus residency letter is genuine and active.'],
  ['/about', 'About Pantopus', 'The Verified home, each part of the app, who it is for and how to reach the company.'],
  ['/about/data-sources', 'Data sources', 'The publishers of the public files behind address and property records.'],
  ['/contact', 'Contact', 'Support, business and privacy email addresses.'],
  ['/privacy', 'Privacy policy', 'What Pantopus collects, why, and your rights and choices.'],
  ['/terms', 'Terms of service', 'The terms for using Pantopus.'],
  ['/child-safety', 'Child safety standards', 'How Pantopus prevents and reports child sexual abuse and exploitation.'],
  ['/delete-account', 'Delete your account', 'How to delete a Pantopus account in the app or on the web, and what is deleted or kept.'],
];

function noteForGuidePage(path: string, fallback?: string): string | undefined {
  if (path === '/guides') return 'All plain Pantopus guides on property records, home safety, taxes, meals, tasks, plans and address privacy.';
  return TOPIC_NOTES.get(path) ?? GUIDE_NOTES.get(path) ?? fallback;
}

const GIFT_CARDS = ' A business that takes card orders also sells its own gift cards, from $5 to $500: bought on its page, sent by email and spent at that one business only.';

async function body(): Promise<string> {
  const giftCards = (await fetchBusinessFees())?.gift_cards === true;
  const link = (path: string, label: string, note?: string) => `- [${label}](${SITE_URL}${path === '/' ? '' : path})${note ? `: ${note}` : ''}`;
  const lines = [
    '# Pantopus',
    '',
    '> Pantopus (Pantopus, Inc., pantopus.com) is one app for the place where your life actually happens. Every account starts at a real home, so the people, the mail and the news around you are real. Free on iPhone, Android and the web.',
    '',
    'Pantopus starts with your home.',
    '',
    "Anyone can make an account, but nobody can make up the address they live at: each person is tied to a real home, verified by a code on a postcard, a bill or lease, a landlord's yes, or a phone number and being at home. Others see a first name, a last initial and a street, at most. Addresses are never sold and never used for ads.",
    '',
    'The parts of the app:',
    '',
    '- Place: the public record of any U.S. address in plain words; every fact names its source.',
    '- Today: the sky over your house and the day under it; what is due at home, shared with everyone who lives there.',
    '- Mail: a mailbox for your home, on your phone; mail arrives once each morning at 7:00, stamped and sealed.',
    '- Cards for birthdays, thank-yous, Valentine’s Day, New Year, Christmas, “We’ve moved” and, in your own words, any other occasion: written, signed and sealed by hand on the website, and opened in any browser. One can stay sealed until its day where its reader is, and a “We’ve moved” card carries the new address. No account is needed to make one by link or to open one.',
    '- Pulse: questions, recommendations, events and good news from around you, as a list or on a map. No crime alerts.',
    '- Support Train: organize meals and help for a household after a new baby, a surgery or a loss.',
    '- Plans: make plans with friends, family and the people nearby; the exact spot shows once the host says yes.',
    '- Moments: short photo and video posts pinned where they happened, gone in a day or two.',
    ...(isLaunchCutPath('/gigs') ? [] : ['- Gigs: get a job done by someone nearby, or get paid for one; pay when it is done.']),
    ...(isLaunchCutPath('/marketplace') ? [] : ['- Marketplace: buy, sell and give things away nearby; the card is charged once the buyer has the item.']),
    "- Messages: direct and group chats, a plan's chat and a Support Train's group chat.",
    '- Pantopus AI: one assistant that knows your place, your day, your mail and your plans; nothing happens without your yes.',
    '',
    '## Pages',
    '',
    // A switched-off feature's pages redirect home, so they are left out (as in the sitemap).
    ...SITE_PAGES.filter(([path]) => !isLaunchCutPath(path)).map(([path, label, note]) => link(path, label, path === '/businesses' && giftCards ? note + GIFT_CARDS : note)),
  ];
  if (PILLAR_PAGES.length) {
    lines.push('', '## Parts of the app', '', ...PILLAR_PAGES.map((page) => link(page.path, page.label, PILLAR_NOTES[page.path] ?? page.share?.line)));
  }
  if (GUIDE_PAGES.length) {
    lines.push('', '## Topics and guides', '', ...GUIDE_PAGES.map((page) => link(page.path, page.label, noteForGuidePage(page.path, page.share?.line))));
  }
  lines.push(
    '',
    '## Full reference and feeds',
    '',
    `- [Complete guide and FAQ reference (llms-full.txt)](${SITE_URL}/llms-full.txt): Full structured overview of Pantopus, pricing, topics, guides, FAQs and cited official sources.`,
    `- [Local News RSS feed](${SITE_URL}/news/feed.xml): RSS 2.0 feed of the latest Pantopus local news briefs (each place also publishes /news/<state>/<city>/feed.xml).`,
    `- [Guides RSS feed](${SITE_URL}/guides/feed.xml): RSS 2.0 feed of Pantopus guides.`,
    `- [Google News Sitemap](${SITE_URL}/news-sitemap.xml): Last 48 hours of local news briefs in Google News sitemap format.`,
    `- [XML Sitemap](${SITE_URL}/sitemap.xml): Complete index of public pages, county and city property-record pages, cards, verified business pages, local news, and open tasks and listings.`,
    '',
    '## Apps',
    '',
    `- [Pantopus on the App Store](${IOS_APP_STORE_URL})`,
    `- [Pantopus on Google Play](${ANDROID_PLAY_STORE_URL})`,
    '',
  );
  return lines.join('\n');
}

export async function GET() {
  return new Response(await body(), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
}
