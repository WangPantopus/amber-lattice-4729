// /llms-full.txt — full structured Markdown reference for AI assistants and answer engines.
// Companion to /llms.txt: summarizes Pantopus, pricing, verification/privacy guarantees, every topic page,
// and every guide with its questions and cited official sources. Built statically from src/lib/site data.
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@pantopus/utils';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { fetchBusinessFees } from '@/lib/site/businessFees';
import { GUIDES, plainText } from '@/lib/site/guides';
import { TOPICS } from '@/lib/site/topics';
import { gigsContent } from '../(public)/gigs/content';
import { marketplaceContent } from '../(public)/marketplace/content';

// Written again within the hour, for the fees and gift cards the server says.
export const dynamic = 'force-static';
export const revalidate = 3600;

const SITE_URL = 'https://pantopus.com';
const CARDS_ON = !isLaunchCutPath('/cards');

async function body(): Promise<string> {
  const fees = await fetchBusinessFees();
  const sections = [
    { on: !isLaunchCutPath('/gigs'), page: gigsContent(fees) },
    { on: !isLaunchCutPath('/marketplace'), page: marketplaceContent(fees) },
  ].filter((section) => section.on);
  const lines: string[] = [
    '# Pantopus — Complete Reference',
    '',
    '> Pantopus (Pantopus, Inc., https://pantopus.com) is a home-anchored social network, U.S. property-record lookup, household manager, digital mailbox and local planning app, free on iPhone, Android and the web.',
    '',
    '## Overview & Identity',
    '',
    '- Company: Pantopus, Inc.',
    `- Website: ${SITE_URL}`,
    `- iOS App Store: ${IOS_APP_STORE_URL}`,
    `- Google Play: ${ANDROID_PLAY_STORE_URL}`,
    '- Support: support@pantopus.com · Business: business@pantopus.com · Privacy: privacy@pantopus.com',
    '- Coverage: Address lookup and federal hazard/water/Civic/Census data cover the entire United States; county-level parcel records expand county by county at https://pantopus.com/property-records.',
    '',
    '## Verification & Privacy Rules',
    '',
    '- Four ways to verify a home: a code on a mailed postcard, a utility bill or lease, landlord confirmation, or a fast check (phone number, being at home, or an on-the-spot bill check).',
    '- Others see a first name, a last initial and a street, at most. House numbers and unit numbers are never publicly displayed.',
    '- Addresses are never sold and never used for ads.',
    '- Looking up any U.S. address on /start or /tax-check requires no account and notifies nobody at that address.',
    '- Pulse refuses crime and suspicious-person alerts by rule.',
    '',
    '## Pricing',
    '',
    '- Free: the iPhone and Android apps, creating an account (no credit card required), looking up any U.S. address, letters between verified homes, and organizing or helping with a Support Train.',
    ...(CARDS_ON
      ? [
          '- Cards: a card you send by its link is free, with or without an account. When Pantopus delivers a card (to a Pantopus mailbox, by email or to a list), an account’s first 7 are free and each one after that takes a stamp. Stamps on the web are sold in books of 5 ($2.99), 20 ($7.99) or 50 ($14.99).',
        ]
      : []),
    '',
    `## Local news (${SITE_URL}/news)`,
    '',
    '- Pantopus Briefs: short, factual local news stories, each built from the reports of local newspapers, TV and radio stations and official sources (city halls, counties, school districts, transit agencies, state transportation departments) and written by Pantopus with AI from the cited local sources, in its own words.',
    '- Every brief has In 15 Seconds (three lines), key facts, a living timeline when the story keeps moving, and numbered citations; every source is linked and marked Official, Free or Subscription.',
    '- Topics: Events, Roads & weather, Politics & gov, Kids & schools, Business & housing, Crime & safety, Sports. In the app, Politics & gov, Crime & safety and Sports can be muted, also in the Morning and Evening Briefings.',
    `- Each story has a public page at ${SITE_URL}/news/<state>/<city>/<story>; each state has a hub at ${SITE_URL}/news/<state> and each place with at least three briefs has a hub at ${SITE_URL}/news/<state>/<city> (plus RSS feeds at /news/feed.xml and /news/<state>/<city>/feed.xml, and a Google News sitemap at /news-sitemap.xml). Reading is free.`,
    '',
    `## Local businesses (${SITE_URL}/businesses)`,
    '',
    '- Claim & verify: local businesses can claim their presence on Pantopus and verify ownership, location, domain, or official state licenses and registrations.',
    '- Business File: official public business records (Secretary of State registration, state contractor/trade licenses, and domain verification) shown transparently beside the business.',
    `- Free public page: published businesses get a public page at ${SITE_URL}/b/<username> (with hours, service catalog, locations and verification credentials; home-based private businesses never expose their street address).`,
    '- Tools: bring in a menu or catalog from a website, photos, a PDF or a spreadsheet, take orders for pickup now or at a chosen time up to 14 days ahead, paid by card or at pickup (by people with a verified home or a verified phone number), offer a punch card with a reward after so many orders or so much spent, send invoices and payment links, host local Plans and send business Mail to real homes.',
    '- Crew Day: a home-service crew serves up to eight homes on one street in one trip. The crew shares one link or a printed QR card. Each household gets its own private price, with no account needed to ask, reserves with a card that is held 24 to 48 hours before the visit, and is charged only after the work is reported and reviewed. A day is either guaranteed or goes ahead once enough homes join; if it falls short, nobody pays.',
    '',
    ...(fees?.gift_cards ? ['- Gift cards: a business that takes card orders sells its own, from $5 to $500. The card is bought on the business’s page, its code goes out by email, and it pays for orders at that one business only.', ''] : []),
    ...sections.flatMap(({ page }) => [
      `## ${page.name} (${SITE_URL}${page.path})`, '', page.lede, '',
      ...page.questions.items.map((one) => `- **${one.q}** ${one.a}`), '',
    ]),
    '## Topics',
    '',
  ];

  for (const t of TOPICS) {
    lines.push(`### ${t.label} (${SITE_URL}${t.path})`, '', t.lede, '');
    for (const q of t.questions) {
      lines.push(`- **${q.q}** ${q.a}`);
    }
    lines.push('');
  }

  lines.push('## Guides', '');

  for (const g of GUIDES) {
    lines.push(
      `### ${g.h1} (${SITE_URL}/guides/${g.slug})`,
      '',
      `Written: ${g.written} · Facts last checked: ${g.checked}`,
      '',
      g.lede,
      '',
    );
    for (const s of g.sections) {
      lines.push(`#### ${s.h2}`);
      for (const b of s.blocks) {
        if ('p' in b) lines.push(plainText(b.p));
        else if ('ul' in b) lines.push(...b.ul.map((item) => `- ${plainText(item)}`));
        else if ('ol' in b) lines.push(...b.ol.map((item, idx) => `${idx + 1}. ${plainText(item)}`));
      }
      lines.push('');
    }
    if (g.questions.length) {
      lines.push('#### Frequently Asked Questions');
      for (const q of g.questions) {
        lines.push(`- **${q.q}** ${q.a}`);
      }
      lines.push('');
    }
    if (g.sources.length) {
      lines.push('#### Sources');
      for (const src of g.sources) {
        lines.push(`- ${src.publisher}: ${src.title} (${src.url}, read ${src.read})`);
      }
      lines.push('');
    }
  }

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
