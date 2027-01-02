import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@pantopus/utils';
import { isLaunchCutPath, launchFeatures } from '@/lib/featureFlags';

export const SITE_URL = 'https://pantopus.com';
export const ORGANIZATION_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;
const LOGO_ID = `${SITE_URL}/#logo`;

/** Structured data as the text of a `<script type="application/ld+json">`, with `<` escaped so it can't end the tag. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

const APP_SCREENSHOTS = [
  `${SITE_URL}/home/poster-place.jpg`,
  `${SITE_URL}/home/poster-today.jpg`,
  `${SITE_URL}/home/poster-mail.jpg`,
  `${SITE_URL}/home/poster-pulse.jpg`,
  `${SITE_URL}/home/poster-plans.jpg`,
  `${SITE_URL}/home/poster-moments.jpg`,
];

const APP_FEATURES = [
  'Public property records and hazard checks for any U.S. address',
  'Shared household Today view, reminders and cited local news briefs',
  ...(launchFeatures.mailbox
    ? [
        launchFeatures.holidayCards
          ? 'Digital home mailbox delivered at 7:00 a.m. and keepsake cards'
          : 'Digital home mailbox delivered at 7:00 a.m.',
      ]
    : []),
  'Local Pulse feed and map with no crime alerts',
  'Verified local business pages, Business File, local pickup orders and invoices',
  'Plans with friends, family and people nearby',
  'Support Train meal calendars for families in need',
  ...(isLaunchCutPath('/gigs') ? [] : ['Gigs: local help with bids to compare, paid when the work is done']),
  ...(isLaunchCutPath('/marketplace') ? [] : ['Marketplace for used things nearby, paid for once the buyer has them']),
  'Map-pinned Moments, direct chat and residency verification passes',
];

const LOGO_OBJECT = {
  '@type': 'ImageObject',
  '@id': LOGO_ID,
  url: `${SITE_URL}/icon-512.png`,
  contentUrl: `${SITE_URL}/icon-512.png`,
  width: 512,
  height: 512,
  caption: 'Pantopus',
};

// One store's app. No ratings: they'd have to be read from the stores, and a made-up one is never written.
function appLd(operatingSystem: string, url: string, description: string) {
  return {
    '@type': 'MobileApplication',
    name: 'Pantopus',
    operatingSystem,
    applicationCategory: 'SocialNetworkingApplication',
    url,
    installUrl: url,
    downloadUrl: url,
    description,
    screenshot: APP_SCREENSHOTS,
    featureList: APP_FEATURES,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    author: { '@id': ORGANIZATION_ID },
    publisher: { '@id': ORGANIZATION_ID },
  };
}

function webAppLd(description: string) {
  return {
    '@type': 'WebApplication',
    name: 'Pantopus',
    operatingSystem: 'Web',
    browserRequirements: 'Requires JavaScript',
    applicationCategory: 'SocialNetworkingApplication',
    url: SITE_URL,
    description,
    screenshot: APP_SCREENSHOTS,
    featureList: APP_FEATURES,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    author: { '@id': ORGANIZATION_ID },
    publisher: { '@id': ORGANIZATION_ID },
  };
}

function orgLd(description?: string) {
  return {
    '@type': 'Organization',
    '@id': ORGANIZATION_ID,
    name: 'Pantopus',
    legalName: 'Pantopus, Inc.',
    alternateName: 'Pantopus, Inc.',
    slogan: 'Real life, connected.',
    url: SITE_URL,
    logo: LOGO_OBJECT,
    image: { '@id': LOGO_ID },
    ...(description ? { description } : {}),
    areaServed: { '@type': 'Country', name: 'United States' },
    knowsAbout: [
      'Address verification',
      'Proof of residency',
      'Local news briefs',
      'U.S. property records',
      'FEMA flood zones',
      'Wildfire hazard ratings',
      'Earthquake seismic risk',
      'Drinking water safety',
      'EPA radon zones',
      'Property tax exemptions and appeals',
      'Verified local businesses',
      'Household management',
      'Digital mailbox',
      'Local community plans',
      'Meal support trains',
    ],
    contactPoint: [
      { '@type': 'ContactPoint', contactType: 'customer support', email: 'support@pantopus.com', url: `${SITE_URL}/contact` },
      { '@type': 'ContactPoint', contactType: 'sales', email: 'business@pantopus.com', url: `${SITE_URL}/contact` },
      { '@type': 'ContactPoint', contactType: 'privacy', email: 'privacy@pantopus.com', url: `${SITE_URL}/contact` },
    ],
  };
}

/** The two apps (plus web app), for /download: the same data the homepage gives, with the company they name. */
export function appsLd(description: string) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      orgLd(),
      appLd('iOS', IOS_APP_STORE_URL, description),
      appLd('Android', ANDROID_PLAY_STORE_URL, description),
      webAppLd(description),
    ],
  };
}

/**
 * What Pantopus is, for search engines: the company, the site and the apps. No `sameAs`: no social account of the
 * company's is known (add one here only once it exists). No ratings: they'd have to be read from the stores.
 */
export function siteLd(description: string) {
  const app = (operatingSystem: string, url: string) => appLd(operatingSystem, url, description);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      orgLd(description),
      {
        '@type': 'WebSite',
        '@id': WEBSITE_ID,
        name: 'Pantopus',
        alternateName: ['Pantopus', 'pantopus.com', 'Pantopus App'],
        url: SITE_URL,
        description,
        inLanguage: 'en-US',
        publisher: { '@id': ORGANIZATION_ID },
      },
      app('iOS', IOS_APP_STORE_URL),
      app('Android', ANDROID_PLAY_STORE_URL),
      webAppLd(description),
    ],
  };
}

/** The breadcrumb of a page below the homepage: Pantopus › … › the page. */
export function breadcrumbLd(items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: 'Pantopus', path: '/' }, ...items].map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: `${SITE_URL}${item.path === '/' ? '' : item.path}`,
    })),
  };
}

/** A WebPage (or AboutPage / ContactPage) linked to Pantopus's site graph, with its breadcrumb. */
export function webPageLd({
  type = 'WebPage',
  path,
  name,
  description,
  breadcrumb,
  mainEntityOrg = false,
}: {
  type?: 'WebPage' | 'AboutPage' | 'ContactPage';
  path: string;
  name: string;
  description: string;
  breadcrumb: { name: string; path: string }[];
  mainEntityOrg?: boolean;
}) {
  const url = `${SITE_URL}${path === '/' ? '' : path}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': type,
        '@id': `${url}#webpage`,
        url,
        name,
        description,
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
        ...(mainEntityOrg ? { mainEntity: { '@id': ORGANIZATION_ID } } : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [{ name: 'Pantopus', path: '/' }, ...breadcrumb].map((item, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: item.name,
          item: `${SITE_URL}${item.path === '/' ? '' : item.path}`,
        })),
      },
    ],
  };
}

/** FAQPage from questions visible on the page. */
export function siteFaqLd(items: { q: string; a: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };
}
