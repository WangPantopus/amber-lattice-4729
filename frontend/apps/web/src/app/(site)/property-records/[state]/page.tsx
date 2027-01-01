// ─────────────────────────────────────────────────────────────────────────────
// /property-records/<state>: the state's counties that have a page. Static, built on first visit and rebuilt hourly
// from the backend's answer (backend/services/countyGuide); an unknown state is a 404.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Breadcrumb, SiteFooter, SiteNav } from '../_components/Chrome';
import { HelpfulGuides, Section } from '../_components/CountyParts';
import { SITE_URL, collectionItemListLd, countyPath, jsonLd, statePage, statePath } from '../_lib/guide';
import { STATEWIDE, fetchNewsSitemap, hubLinkOf, newsStatePath, stateCodesOf } from '@/lib/site/news';

// Rebuilt within the hour of a release, so a newly released county is listed (the backend answer is cached too).
export const revalidate = 3600;
export const dynamicParams = true;

// Built on first visit, not at deploy: the backend decides which pages exist.
export function generateStaticParams() {
  return [];
}

type Params = { params: Promise<{ state: string }> };

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { state } = await params;
  const page = await statePage(state);
  if (!page) return { title: { absolute: 'Property records not found | Pantopus' }, robots: { index: false, follow: true } };
  const title = `${page.state.name} property records by ${page.state.unit}`;
  const count = page.counties.length;
  const unitWord = count === 1 ? page.state.unit : page.state.units;
  const description = page.state.town_records
    ? `${page.state.name} property records across ${count} ${unitWord}: town property offices, FEMA hazard ratings, EPA radon zones and free address lookup.`
    : `${page.state.name} property records across ${count} ${unitWord}: official ${page.state.unit} assessor and deed offices, hazard ratings and free address lookup.`;
  const path = statePath(page.state.slug);
  const ogUrl = `/api/og/property-records?state=${encodeURIComponent(page.state.slug)}`;
  const ogImage = { url: ogUrl, width: 1200, height: 630, alt: `${title} on Pantopus` };
  return {
    metadataBase: new URL(SITE_URL),
    title: `${title} | Pantopus`,
    description,
    alternates: { canonical: path },
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } },
    openGraph: { type: 'website', url: path, siteName: 'Pantopus', title, description, images: [ogImage] },
    twitter: { card: 'summary_large_image', title, description, images: [ogUrl] },
  };
}

export default async function StatePage({ params }: Params) {
  const { state } = await params;
  const [page, newsSitemap] = await Promise.all([statePage(state), fetchNewsSitemap()]);
  if (!page) notFound();
  const path = statePath(page.state.slug);
  const stateCode = page.state.abbr.toLowerCase();
  const hasStateNews = Boolean(stateCodesOf(newsSitemap)?.has(stateCode));
  const stateNewsCities = hasStateNews && newsSitemap
    ? newsSitemap.hubs
        .map((hub) => hubLinkOf(hub.path, hub.place_label))
        .filter((item): item is NonNullable<typeof item> => Boolean(item && item.state.code === stateCode && item.city !== STATEWIDE))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 8)
    : [];
  const listLd = collectionItemListLd({
    name: `${page.state.name} property records by ${page.state.unit}`,
    description: `${page.state.name} property records and official offices by ${page.state.unit}.`,
    path,
    items: page.counties.map((county) => ({ name: `${county.name}, ${page.state.abbr} property records`, path: countyPath(page.state.slug, county.slug) })),
  });
  return (
    <div className="min-h-screen bg-app-surface">
      <SiteNav />
      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 pb-16">
        <Breadcrumb items={[{ name: 'Property records', path: '/property-records' }, { name: page.state.name, path }]} />
        <h1 className="mt-4 text-3xl sm:text-4xl font-extrabold text-app-text dark:text-white leading-tight tracking-tight">
          {page.state.name} property records by {page.state.unit}
        </h1>
        <p className="mt-3 text-base sm:text-lg text-app-text-secondary dark:text-app-text-muted leading-relaxed">
          {page.state.town_records
            ? `In ${page.state.name}, each town keeps its own property records. Pick a ${page.state.unit} for its towns' offices and what public records say about homes there.`
            : `Pick a ${page.state.unit} for its own offices and what public records say about homes there.`}
        </p>
        <h2 className="mt-10 text-xl font-bold text-app-text dark:text-white">{capitalized(page.state.units)}</h2>
        <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {page.counties.map((county) => (
            <li key={county.slug}>
              <Link
                href={countyPath(page.state.slug, county.slug)}
                className="flex items-center justify-between gap-3 rounded-xl border border-app-border-subtle bg-app-surface px-4 py-3 hover:border-primary-300 hover:bg-primary-50/40 dark:hover:bg-primary-900/10 transition"
              >
                <span className="font-semibold text-app-text dark:text-white">{county.name}</span>
                {county.live ? (
                  <span className="shrink-0 rounded-full bg-app-success-bg px-2 py-0.5 text-xs font-medium text-app-success">
                    County records in Pantopus
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
        {hasStateNews ? (
          <Section id="local-news" title={`Local news in ${page.state.name}`}>
            <ul className="flex flex-wrap gap-2">
              <li>
                <Link
                  href={newsStatePath(stateCode)}
                  className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm font-medium text-app-text dark:text-white hover:border-primary-300"
                >
                  All {page.state.name} news
                </Link>
              </li>
              {stateNewsCities.map((city) => (
                <li key={city.path}>
                  <Link
                    href={city.path}
                    className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm text-app-text dark:text-white hover:border-primary-300"
                  >
                    {city.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        <HelpfulGuides hasTax hasFlood hasRadon />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(listLd) }} />
      </main>
      <SiteFooter />
    </div>
  );
}
