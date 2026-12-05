// ─────────────────────────────────────────────────────────────────────────────
// /businesses: public landing page for local businesses on Pantopus (claiming your business, official licence/bond/
// insurance verification, your Business File, free public pages at pantopus.com/b/<name>, invoicing, Plans and Mail).
// Describes ONLY live features (business_claim and business_file turned on globally Dec 4, 2026; business pages,
// invoices, Plans and Mail live). Does not promise switched-off directory search.
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link';
import { jsonLd, ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from '@/lib/site/jsonLd';
import { AppButtons, Breadcrumb, Close, Deeper, FeatureGroups, Kicker, MorePillars, Privacy, Questions, Section, Steps } from '../_components/parts';
import styles from '../_components/public.module.css';
import { pageMetadata } from '../_lib/seo';

const TITLE = 'Local businesses on Pantopus: verified pages, licenses and invoicing | Pantopus';
const DESCRIPTION =
  'Claim your business on Pantopus, verify state licenses, bonds and insurance from public records, publish a free page at pantopus.com/b/your-name, send invoices and reach real homes.';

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
    title: 'Get paid and stay local',
    biz: true,
    items: [
      {
        text: 'Send invoices and get paid by card',
        small: 'Bill households directly through Pantopus after a job or a street Crew Day. Invoices arrive in their digital Mail with a Pay button.',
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

const STEPS = [
  { title: 'Find or add your business', text: 'Create a free Pantopus account, open the side menu, and choose Add a business to search public business records or enter your own details.' },
  { title: 'Claim and verify', text: 'Prove ownership by phone, domain email, DNS or postcard. Official license, bond and registration records link straight to your page.' },
  { title: 'Review your Business File', text: 'Check every public fact Pantopus holds for your business, fix anything outdated, and choose whether to show or hide optional contact lines.' },
  { title: 'Publish your page', text: 'Share pantopus.com/b/your-name anywhere — customers see verified trust records, hours, services and reviews without needing an account.' },
];

const PRIVACY_ITEMS = [
  { title: 'Home-based addresses stay private.', text: 'Home-based businesses show only their city and service area unless the owner opts to display a street address.' },
  { title: 'Every official record names its source.', text: 'License, bond, insurance and registration lines show which registry they came from and the day they were checked.' },
  { title: 'Verified names stay protected.', text: 'Once a business is verified at its address, another unverified page cannot take its name there.' },
  { title: 'Pulse stays for people.', text: 'Businesses do not interrupt local Pulse feeds with ads — trust comes from verified pages, real reviews, Plans and Mail.' },
];

const QUESTIONS = [
  {
    q: 'Is a Pantopus business page free?',
    a: 'Yes. Creating and publishing a business page at pantopus.com/b/your-name, claiming your business, and reviewing your Business File are free. Card payments on business invoices carry a payout fee (10% for the first 50 founding businesses, 15% for standard home services, and reduced rates for verified nonprofits and community groups).',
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
  { href: '/pricing', label: 'Pricing', text: 'What is free on Pantopus and what costs money.' },
  { href: '/mail', label: 'Mail', text: 'Bills, notices and offers delivered to verified homes at 7 a.m.' },
  { href: '/plans', label: 'Plans', text: 'Host local events, classes and group plans.' },
  { href: '/about/data-sources', label: 'Data sources', text: 'The public registries and official files Pantopus reads.' },
];

export default function BusinessesPage() {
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
      <header className={styles.hero}>
        <div className={styles.wrap}>
          <div className={styles.heroCopy}>
            <Breadcrumb
              items={[
                { name: 'Pantopus', path: '/' },
                { name: 'Businesses', path: '/businesses' },
              ]}
            />
            <Kicker icon="shield">Businesses</Kicker>
            <h1 className={styles.h1}>
              Verified local businesses, <em>backed by public records.</em>
            </h1>
            <p className={styles.lede}>
              Claim your business on Pantopus, verify your licenses, bond and insurance from official registries, and
              publish a free public page built for local search.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '24px', alignItems: 'center' }}>
              <Link
                href="/register"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '12px 22px',
                  borderRadius: '10px',
                  background: '#0284c7',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: '15px',
                  textDecoration: 'none',
                }}
              >
                Claim your business free
              </Link>
              <Link
                href="/login"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '12px 18px',
                  borderRadius: '10px',
                  border: '1px solid rgba(255,255,255,0.2)',
                  color: 'inherit',
                  fontWeight: 600,
                  fontSize: '15px',
                  textDecoration: 'none',
                }}
              >
                Sign in
              </Link>
            </div>
            <AppButtons caption="Manage your business on iPhone, Android or the web:" />
          </div>
        </div>
      </header>

      <Section
        id="what-you-get"
        kicker="For local businesses"
        icon="shield"
        title={<>Everything a real local business needs <em>to earn trust.</em></>}
        intro="Built for crews, trades, shops, practices and nonprofits that serve real households."
      >
        <FeatureGroups groups={GROUPS} />
      </Section>

      <Section id="how-it-works" kicker="How it works" title={<>Claim your page <em>in minutes.</em></>}>
        <Steps items={STEPS} />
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
        <Questions items={QUESTIONS} />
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
