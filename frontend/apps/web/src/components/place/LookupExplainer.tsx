// ============================================================
// Server-rendered below-the-fold guide and FAQ for /start and /tax-check.
// Keeps StartFunnel's above-the-fold hero untouched while giving visitors and
// search engines plain, sourced facts, internal links and matching JSON-LD.
// ============================================================

import Link from 'next/link';
import { jsonLd, ORGANIZATION_ID, SITE_URL, siteFaqLd, WEBSITE_ID } from '@/lib/site/jsonLd';

type Mode = 'start' | 'tax';

const START_CHECKS = [
  {
    title: 'Flood, fire and earthquake',
    detail:
      'Your FEMA flood zone, recent NFIP flood policy premiums in your census tract, U.S. Forest Service wildfire hazard potential and USGS seismic design category.',
  },
  {
    title: 'Radon, water and air',
    detail:
      'EPA radon zone for the county, pre-1978 lead-paint disclosure rule, the public water system’s EPA record, nearby registered sites and live air quality.',
  },
  {
    title: 'Property records and money',
    detail:
      'Census home value and property tax benchmarks for the area, county property facts where Pantopus carries that county, and a check of your state’s homestead exemption.',
  },
  {
    title: 'Civic districts and offices',
    detail:
      'Who represents the address, the local governments it sits inside, and links to the county offices that keep its deeds, taxes and permits.',
  },
];

const START_QUESTIONS = [
  {
    q: 'Is looking up an address on Pantopus free?',
    a: 'Yes. Looking up any U.S. address is free and needs no account. Saving a home to get daily updates takes a free account and asks for no card.',
  },
  {
    q: 'Will anyone at the address know I looked it up?',
    a: 'No. Nobody at the address is told about a lookup, and nothing is saved until you choose to save it.',
  },
  {
    q: 'Where do the facts about an address come from?',
    a: 'Public records and government agencies, named on every fact: FEMA, EPA, the U.S. Geological Survey, the U.S. Forest Service, the National Weather Service, the Census Bureau, HUD and county property offices.',
  },
  {
    q: 'Who can see my address if I add my home?',
    a: 'Others see a first name, a last initial and a street, at most — never your house number or unit. Addresses are never sold and never used for ads.',
  },
  {
    q: 'Does Pantopus carry county property records for every U.S. county?',
    a: 'Federal hazard, water, air, civic and Census facts work for any U.S. address. County-level parcel facts show where Pantopus carries that county’s file, and every county page links the county’s own offices.',
  },
];

const START_LINKS = [
  { href: '/property-records', label: 'Property records by state and county' },
  { href: '/tax-check', label: 'Property tax check' },
  { href: '/guides/how-to-read-a-property-record', label: 'How to read a property record' },
  { href: '/guides/how-to-find-your-flood-zone', label: 'How to find your flood zone' },
  { href: '/guides/what-a-radon-zone-means', label: 'What a radon zone means' },
  { href: '/guides/what-to-check-before-buying-a-house', label: 'What to check before buying a house' },
  { href: '/about/data-sources', label: 'Data sources' },
];

const TAX_CHECKS = [
  {
    title: 'Street-level value comparison',
    detail:
      'Where county property records allow it, Pantopus compares the county’s assessed value per square foot for your home against similar houses on your street.',
  },
  {
    title: '50-state homestead exemption check',
    detail:
      'In 32 U.S. jurisdictions a primary-residence exemption requires an application. Pantopus checks your state’s program and links the official agency page.',
  },
  {
    title: 'Your county’s own appeal offices',
    detail:
      'Each county page links the assessor, treasurer and appeal board pages directly, with state appeal rules where we have verified them.',
  },
  {
    title: 'Owner-only home details',
    detail:
      'Area-level values and taxes show right away with no account. A home’s own county value, sales history and street comparison unlock for the confirmed owner.',
  },
];

const TAX_QUESTIONS = [
  {
    q: 'How does the Pantopus property tax check work?',
    a: 'Look up your address free to see area home value and tax benchmarks plus your state’s property-tax relief rules. Confirmed homeowners in supported counties also see how the county’s value per square foot compares with similar houses on their street.',
  },
  {
    q: 'Does Pantopus guarantee my property taxes will go down?',
    a: 'No. Pantopus shows what the county record says and how similar homes compare so you can decide whether to contact your assessor or file a review.',
  },
  {
    q: 'Do I have to pay to file a homestead exemption or a value appeal?',
    a: 'No. Filing a homestead exemption or asking your county assessor to review a home’s value directly through your county office is free.',
  },
  {
    q: 'Is my address kept private when I check it?',
    a: 'Yes. Looking up an address needs no account and notifies nobody. If you save your home, others never see your house number or unit, and addresses are never sold.',
  },
];

const TAX_LINKS = [
  { href: '/guides/how-to-appeal-a-property-tax-value', label: 'How to appeal a property tax value' },
  { href: '/guides/how-to-check-your-homestead-exemption', label: 'Homestead exemption by state' },
  { href: '/guides/how-to-read-a-property-record', label: 'How to read a property record' },
  { href: '/property-records', label: 'Property records by state and county' },
  { href: '/start', label: 'Full U.S. address lookup' },
  { href: '/about/data-sources', label: 'Data sources' },
];

export default function LookupExplainer({ mode }: { mode: Mode }) {
  const isTax = mode === 'tax';
  const path = isTax ? '/tax-check' : '/start';
  const name = isTax ? 'Property tax check' : 'Address lookup';
  const checks = isTax ? TAX_CHECKS : START_CHECKS;
  const questions = isTax ? TAX_QUESTIONS : START_QUESTIONS;
  const links = isTax ? TAX_LINKS : START_LINKS;

  const pageLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': isTax ? 'WebPage' : 'WebApplication',
        '@id': `${SITE_URL}${path}#app`,
        url: `${SITE_URL}${path}`,
        name: isTax ? 'Pantopus Property Tax Check' : 'Pantopus U.S. Address Lookup',
        description: isTax
          ? 'Compare your county’s assessed value per square foot with similar homes on your street where county records allow it, and check homestead exemptions in all 50 states.'
          : 'Free U.S. address lookup showing FEMA flood zones, EPA radon zones, wildfire and earthquake risk, drinking water, county property records and civic districts with every source named.',
        ...(isTax
          ? {}
          : {
              applicationCategory: 'UtilitiesApplication',
              operatingSystem: 'Web',
              offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            }),
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Pantopus', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name, item: `${SITE_URL}${path}` },
        ],
      },
    ],
  };

  return (
    <section
      aria-labelledby="lookup-explainer-title"
      className="border-t border-app-border-subtle bg-app-surface py-16"
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary-700 dark:text-primary-300">
            {isTax ? 'How the tax check works' : 'What every lookup checks'}
          </p>
          <h2
            id="lookup-explainer-title"
            className="mt-2 text-2xl sm:text-3xl font-bold text-app-text dark:text-white tracking-tight"
          >
            {isTax
              ? 'Public property tax records, in plain words'
              : 'Public records and local risks for any U.S. address'}
          </h2>
          <p className="mt-3 text-base text-app-text-secondary dark:text-app-text-muted leading-relaxed">
            {isTax
              ? 'Every figure names the county or state agency behind it and says when it is for the area and when it is for your home.'
              : 'Every fact names its source and date, and says when a reading is county-wide and when it applies to the exact spot.'}
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-5">
          {checks.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-app-border-subtle bg-app-surface-raised/40 p-5"
            >
              <h3 className="font-semibold text-app-text dark:text-white">{item.title}</h3>
              <p className="mt-1.5 text-sm text-app-text-secondary dark:text-app-text-muted leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </div>

        <div>
          <h2 className="text-xl font-bold text-app-text dark:text-white">Questions people ask</h2>
          <div className="mt-4 divide-y divide-app-border-subtle rounded-2xl border border-app-border-subtle bg-app-surface">
            {questions.map((item) => (
              <div key={item.q} className="px-5 py-4">
                <h3 className="font-semibold text-app-text dark:text-white">{item.q}</h3>
                <p className="mt-1 text-sm text-app-text-secondary dark:text-app-text-muted leading-relaxed">
                  {item.a}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h2 className="text-lg font-bold text-app-text dark:text-white">Explore records and guides</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {links.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="inline-flex rounded-full border border-app-border-subtle px-3.5 py-1.5 text-sm font-medium text-app-text dark:text-white hover:border-primary-300 transition"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(pageLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteFaqLd(questions)) }} />
    </section>
  );
}
