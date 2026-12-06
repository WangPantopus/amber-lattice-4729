// ─────────────────────────────────────────────────────────────────────────────
// /property-records: every state with county pages, the way in for search engines and people.
// Rendered per request from the backend's list, which the fetch keeps a day (backend/services/countyGuide), so a visit
// costs the backend nothing. Not prerendered at build: a build has no backend to ask, and a page with no params would
// otherwise be built then, and kept a day as built.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { shareImage } from '@/lib/site/pageMetadata';
import { Breadcrumb, SiteFooter, SiteNav } from './_components/Chrome';
import { HelpfulGuides } from './_components/CountyParts';
import { SITE_URL, collectionItemListLd, guideIndex, jsonLd, statePath } from './_lib/guide';

export const dynamic = 'force-dynamic';

const TITLE = 'Property records by state and county';
const DESCRIPTION =
  "Find each county's own property offices, the federal hazard ratings for the area and a lookup for any U.S. home, with every source named.";
const OG_IMAGE = shareImage('/property-records');

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: `${TITLE} | Pantopus`,
  description: DESCRIPTION,
  alternates: { canonical: '/property-records' },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } },
  openGraph: { type: 'website', url: '/property-records', siteName: 'Pantopus', title: TITLE, description: DESCRIPTION, images: [OG_IMAGE] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [OG_IMAGE.url] },
};

export default async function PropertyRecordsIndex() {
  const index = await guideIndex();
  if (!index?.states.length) notFound();
  const listLd = collectionItemListLd({
    name: TITLE,
    description: DESCRIPTION,
    path: '/property-records',
    items: index.states.map((state) => ({ name: `${state.name} property records`, path: statePath(state.slug) })),
  });
  return (
    <div className="min-h-screen bg-app-surface">
      <SiteNav />
      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 pb-16">
        <Breadcrumb items={[{ name: 'Property records', path: '/property-records' }]} />
        <h1 className="mt-4 text-3xl sm:text-4xl font-extrabold text-app-text dark:text-white leading-tight tracking-tight">
          {TITLE}
        </h1>
        <p className="mt-3 text-base sm:text-lg text-app-text-secondary dark:text-app-text-muted leading-relaxed">
          Each county page lists the county&apos;s own offices and what public records say about homes there, with each
          source named.
        </p>
        <ul className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {index.states.map((state) => (
            <li key={state.slug}>
              <Link
                href={statePath(state.slug)}
                className="flex items-baseline justify-between gap-3 rounded-xl border border-app-border-subtle bg-app-surface px-4 py-3 hover:border-primary-300 hover:bg-primary-50/40 dark:hover:bg-primary-900/10 transition"
              >
                <span className="font-semibold text-app-text dark:text-white">{state.name}</span>
                <span className="text-sm text-app-text-muted">
                  {state.counties.toLocaleString('en-US')} {state.counties === 1 ? state.unit : state.units}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <HelpfulGuides hasTax hasFlood hasRadon />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(listLd) }} />
      </main>
      <SiteFooter />
    </div>
  );
}
