// ─────────────────────────────────────────────────────────────────────────────
// /businesses: public landing page for local businesses on Pantopus (claiming your business, official licence/bond/
// insurance verification, your Business File, free public pages at pantopus.com/b/<name>, invoicing, Plans and Mail).
// Describes ONLY live features (business_claim and business_file turned on globally Dec 4, 2026; business pages,
// invoices, Plans and Mail live; importing a catalog and orders for pickup since Wave D, December 2026, and pickup at a
// chosen time, punch cards and a verified phone for paying at pickup since Phase C1, December 2026, with no switch:
// they are live wherever this page is. Gift cards are named only while the server says anybody can buy one (`gift_cards` on GET /api/public/business-fees).
// Square and Shopify are not named until the server has their keys). The directory (/businesses/explore) is linked only
// while its launch key is on.
// ─────────────────────────────────────────────────────────────────────────────

import { Suspense } from 'react';
import Link from 'next/link';
import BusinessLookupHero from '@/components/business/BusinessLookupHero';
import BusinessOwnerIntro from '@/components/business/BusinessOwnerIntro';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { feeAnswer, fetchBusinessFees, saleLine, type BusinessFees } from '@/lib/site/businessFees';
import { jsonLd, ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from '@/lib/site/jsonLd';
import { AppButtons, Breadcrumb, Close, Deeper, FeatureGroups, Kicker, MorePillars, Privacy, Questions, Section, Steps } from '../_components/parts';
import styles from '../_components/public.module.css';
import { pageMetadata } from '../_lib/seo';

const TITLE = 'Local businesses on Pantopus: verified pages, pickup orders and invoicing | Pantopus';
const DESCRIPTION =
  'Claim your business on Pantopus, verify state licenses, bonds and insurance from public records, publish a free page at pantopus.com/b/your-name, take orders for pickup and send invoices.';

export const metadata = pageMetadata({ path: '/businesses', title: TITLE, description: DESCRIPTION });

const GROUPS = [
  {
    title: 'Claim and verify from public records',
    items: [
      {
        text: 'Verify with what you already control',
        small: 'Confirm ownership by the phone number on record, an email at your domain, a DNS record or homepage tag, or a postcard mailed to your commercial address.',
      },
      {
        text: 'Official license, bond and insurance lines',
        small: 'Link state contractor licenses, bonds, registrations, carrier or nonprofit records directly to your public page, each labeled with its source and the date checked.',
      },
      {
        text: 'Your Business File, in your hands',
        small: 'See every public fact Pantopus holds about your business, its source and date. Confirm, correct or answer official lines right from your dashboard.',
      },
    ],
  },
  {
    title: 'A free public page built for local search',
    items: [
      {
        text: 'Your own link at pantopus.com/b/your-name',
        small: 'Show your hours, locations, service area, catalog or menu, reviews and custom pages to anyone — signed in or not.',
      },
      {
        text: 'Home-based businesses stay private',
        small: 'If you work from home, keep your street address hidden while still showing the city and area you serve.',
      },
      {
        text: 'Direct customer inquiries and team seats',
        small: 'Customers message your business inbox directly, and team members help manage replies, pages and catalog items with clear roles.',
      },
    ],
  },
  {
    title: 'Open for pickup orders',
    items: [
      {
        text: 'Bring in your menu or catalog in about a minute',
        small: 'From your website, up to six photos of a menu or price list, a PDF, a spreadsheet or a starter list for your trade. You check every item and price before it goes on your page.',
      },
      {
        text: 'Take orders ahead, by card or paid at pickup',
        small: 'Customers choose options, leave a note and order from your page. A card is held when they order and charged only when you accept. Paying at pickup is for people with a verified home or a verified phone number.',
      },
      {
        text: 'Pickup now, or at a time they choose',
        small: 'Offer pickup times from your opening hours, up to 14 days ahead, also while you’re closed. You set how much notice you need and how many orders each time takes.',
      },
      {
        text: 'One queue for the counter',
        small: 'Your team accepts, gets ready and hands over each order by its number, marks an item sold out with a tap, and pauses orders in a rush.',
      },
    ],
  },
  {
    title: 'Get paid and stay local',
    biz: true,
    items: [
      {
        text: 'Fill a day on one street',
        small: 'Open a Crew Day around a job you already have. Nearby homes get their own price from one link, reserve with a card and pay after the work is done.',
      },
      {
        text: 'Send invoices and get paid by card',
        small: 'Bill households directly through Pantopus after a job or a street Crew Day. Invoices arrive in their digital Mail with a Pay button.',
      },
      {
        text: 'A punch card that brings people back',
        small: 'Give something off after a number of orders, or an amount spent. Orders paid by card count by themselves, and the customer uses the reward with one tap.',
      },
      {
        text: 'Host local Plans and classes',
        small: 'Post events, workshops, tastings or classes with clear details, spots and optional paid seats.',
      },
      {
        text: 'Reach real homes through Mail',
        small: 'Send bills, notices or offers as your business to verified households by city, ZIP or distance.',
      },
    ],
  },
];

// A business's own gift cards (backend/services/businessCommerce/giftCards.js): $5 to $500, for card orders, at one business.
const GIFT_CARD_ITEM = {
  text: 'Sell gift cards for your shop',
  small: 'Customers buy one on your page, from $5 to $500, and it goes out by email. It pays for orders at your business only.',
};
const GIFT_CARD_QUESTION = {
  q: 'How do I buy and use a gift card for a local business?',
  a: 'Open the business’s page on Pantopus and choose Gift cards: pick an amount from $5 to $500, say who it’s for and pay by card. Pantopus emails the code to them, or to you. They enter it when they order from that business, for all or part of the order, and what is left stays on the card. A gift card works at the one business it was bought for.',
};
/** What a business gets, with gift cards beside the punch card while they are on sale. */
const groups = (fees: BusinessFees | null) => (fees?.gift_cards
  ? GROUPS.map((group) => (group.title === 'Get paid and stay local' ? { ...group, items: [...group.items.slice(0, 3), GIFT_CARD_ITEM, ...group.items.slice(3)] } : group))
  : GROUPS);

const steps = (fees: BusinessFees | null) => [
  { title: 'Search your business above — no account needed', text: 'Type your business name or state license number right on this page to see what official records are already on file.' },
  { title: 'Claim and verify in minutes', text: 'Prove ownership by phone, domain email, DNS or postcard. Official license, bond, health inspection and registration records link straight to your page.' },
  { title: 'Review your Business File', text: 'Check every public fact Pantopus holds for your business, fix anything outdated, and choose whether to show or hide optional contact lines.' },
  { title: 'Publish & get paid by card', text: `Share pantopus.com/b/your-name or your printable Counter QR — customers see verified records, pay by card with zero added fee, and leave verified paying-customer reviews.${fees ? ` ${fees.summary.founding}` : ''}` },
];

const PRIVACY_ITEMS = [
  { title: 'Home-based addresses stay private.', text: 'Home-based businesses show only their city and service area unless the owner opts to display a street address.' },
  { title: 'Every official record names its source.', text: 'License, bond, insurance and registration lines show which registry they came from and the day they were checked.' },
  { title: 'Verified names stay protected.', text: 'Once a business is verified at its address, another unverified page cannot take its name there.' },
  { title: 'Pulse stays for people.', text: 'Businesses do not interrupt local Pulse feeds with ads — trust comes from verified pages, real reviews, Plans and Mail.' },
];

const questions = (fees: BusinessFees | null) => [
  {
    q: 'Is a Pantopus business page free?',
    a: `Yes. Claiming your business, your Business File and your public page at pantopus.com/b/your-name are $0 forever, and nobody can pay to rank higher. ${feeAnswer(fees)}`,
  },
  {
    q: 'Can customers order ahead from my Pantopus page?',
    a: `Yes. Turn on pickup orders and people can order the products and menu items on your page. They pay by card, held when they order and charged only when you accept, or at pickup if you allow it (up to $50 an order unless you change it).${fees ? ['', ...saleLine(fees, 'orders'), fees.summary.pickup_paid_there].filter((part) => part !== undefined).join(' ') : ''}`,
  },
  {
    q: 'Can customers schedule a pickup for another day?',
    a: 'Yes, if you turn it on. They choose a day and time from your opening hours, up to 14 days ahead, and can order while you’re closed. You set how much notice you need and how many orders each time takes. They pay by card, or at pickup if you allow it: for that they need a verified home, or a phone number verified with a code.',
  },
  ...(fees?.gift_cards ? [GIFT_CARD_QUESTION] : []),
  {
    q: 'How do I put my menu or price list on Pantopus?',
    a: 'Paste your website, take up to six photos of your menu or price list, or upload a PDF or a spreadsheet. Pantopus reads the items and the prices printed on them, you check the list, and one tap publishes it. A price that isn’t printed is left blank, never guessed.',
  },
  {
    q: 'How do I verify my business on Pantopus?',
    a: 'You can prove ownership with a code sent to the phone number on record, an email at your business domain, a DNS TXT record or meta tag on your website, or a postcard mailed to your commercial address. You can also link official state license, bond, insurance and registration records.',
  },
  {
    q: 'What is the Business File?',
    a: 'Your Business File shows every public fact Pantopus holds about your business — name, phone, website, hours and linked official records — along with each source and date checked. You can confirm or correct details and post dated owner responses beside official lines.',
  },
  {
    q: 'Can a home-based business hide its street address?',
    a: 'Yes. When you set your location as home-based private, your street address and exact map pin are never shown on your public page or exposed to search engines — only your city, state and service area appear.',
  },
  {
    q: 'Do customers need a Pantopus account to view my business page?',
    a: 'No. Every published business page at pantopus.com/b/your-name is publicly readable on the web and indexed by search engines with your hours, services, reviews and verified credentials.',
  },
];

const DEEPER = [
  { href: '/crew-day', label: 'Crew Day', text: 'Serve several homes on one street in one trip.' },
  ...(isLaunchCutPath('/businesses/explore') ? [] : [{ href: '/businesses/explore', label: 'Find a business', text: 'Businesses with a page on Pantopus, by place and kind, with hours and reviews.' }]),
  { href: '/pricing', label: 'Pricing', text: 'What is free on Pantopus and what costs money.' },
  { href: '/mail', label: 'Mail', text: 'Bills, notices and offers delivered to verified homes at 7 a.m.' },
  { href: '/plans', label: 'Plans', text: 'Host local events, classes and group plans.' },
  { href: '/about/data-sources', label: 'Data sources', text: 'The public registries and official files Pantopus reads.' },
];

// The fees are read again within the hour, sooner when a build could not reach the server.
export const revalidate = 600;

export default async function BusinessesPage() {
  const fees = await fetchBusinessFees();
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd({
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            '@id': `${SITE_URL}/businesses#webpage`,
            url: `${SITE_URL}/businesses`,
            name: TITLE,
            description: DESCRIPTION,
            inLanguage: 'en-US',
            isPartOf: { '@id': WEBSITE_ID },
            publisher: { '@id': ORGANIZATION_ID },
            speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', 'header p'] },
          }),
        }}
      />
      <header id="for-businesses" className={styles.hero} style={{ paddingTop: 'clamp(28px, 4vw, 56px)', paddingBottom: 'clamp(36px, 5vw, 64px)' }}>
        <div className={styles.wrap}>
          <div className={styles.heroCopy}>
            <Breadcrumb
              items={[
                { name: 'Pantopus', path: '/' },
                { name: 'Businesses', path: '/businesses' },
              ]}
            />
            <Kicker icon="shield">For local businesses</Kicker>
            <h1 className={styles.h1}>
              Have an opening or something <em>ready to sell?</em>
            </h1>
            <p className={styles.lede}>
              Share one offer. See what you’ll keep before you publish. Bring customers back when you’re ready.
              {fees ? ` ${fees.summary.founding}` : ''}
            </p>

            {/* Primary working actions immediately under the headline (above the fold on 390×844 phones). */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '18px', alignItems: 'center' }}>
              <a
                href="#find-business"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: '46px',
                  padding: '10px 20px',
                  borderRadius: '999px',
                  background: '#ffc867',
                  color: '#211502',
                  fontWeight: 700,
                  fontSize: '15px',
                  textDecoration: 'none',
                }}
              >
                Find or claim my business
              </a>
              <Link
                href="/list-your-business"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: '46px',
                  padding: '10px 18px',
                  borderRadius: '999px',
                  border: '1px solid rgba(255,255,255,0.28)',
                  background: 'rgba(255,255,255,0.06)',
                  color: '#f4f1e8',
                  fontWeight: 600,
                  fontSize: '14.5px',
                  textDecoration: 'none',
                }}
              >
                List my business free
              </Link>
              <Link
                href="/pricing#businesses"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  minHeight: '44px',
                  padding: '8px 12px',
                  color: '#5cc8ff',
                  fontWeight: 600,
                  fontSize: '14px',
                  textDecoration: 'none',
                }}
              >
                See honest fees →
              </Link>
              {isLaunchCutPath('/businesses/explore') ? null : (
                <Link
                  href="/businesses/explore"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    minHeight: '44px',
                    padding: '8px 12px',
                    color: '#c4cee6',
                    fontWeight: 500,
                    fontSize: '14px',
                    textDecoration: 'none',
                  }}
                >
                  Looking for a business?
                </Link>
              )}
            </div>

            <Suspense fallback={null}>
              <BusinessLookupHero />
            </Suspense>

            <AppButtons caption="Manage your business on iPhone, Android or the web:" />
          </div>
        </div>
      </header>

      <Section
        id="offer-preview"
        kicker="One offer · real server fees"
        icon="shield"
        title={<>See what you’ll keep <em>before you publish.</em></>}
        intro="Compare a single pickup batch, cleaning visit, Crew Day route stop or shop item — no catalog migration, ad spend or forced upgrades."
      >
        <BusinessOwnerIntro fees={fees} />
      </Section>

      <Section
        id="what-you-get"
        kicker="For local businesses"
        icon="shield"
        title={<>Everything a real local business needs <em>to earn trust.</em></>}
        intro="Built for crews, trades, shops, practices and nonprofits that serve real households."
      >
        <FeatureGroups groups={groups(fees)} />
      </Section>

      <Section id="how-it-works" kicker="How it works" title={<>Claim your page <em>in minutes.</em></>}>
        <Steps items={steps(fees)} />
      </Section>

      <Privacy
        title={<>Clear records, <em>fair protection.</em></>}
        quote="Every official line names its registry and date. Home-based addresses stay private."
        items={PRIVACY_ITEMS}
      />

      <Section id="go-deeper" kicker="Go deeper" title={<>More for <em>local businesses</em></>}>
        <Deeper items={DEEPER} />
      </Section>

      <Section id="questions" kicker="Questions people ask" title={<>Questions about <em>Pantopus for businesses</em></>}>
        <Questions items={questions(fees)} />
      </Section>

      <Section id="more" kicker="More of Pantopus" title={<>One app for the place where your life <em>actually happens.</em></>}>
        <MorePillars order={['place', 'mail', 'plans', 'today']} />
      </Section>

      <Close
        title={<>Put your verified business <em>on the map.</em></>}
        text="Claim your page free, link official records, and serve real households nearby."
        route="page:businesses"
      />
    </>
  );
}
