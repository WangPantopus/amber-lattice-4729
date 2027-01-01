// ─────────────────────────────────────────────────────────────────────────────
// /property-records/<state>/<county>: one county's page. Its own offices, what public records say about homes there
// and the questions people ask, each answered with the office that holds the answer; a part with nothing real for
// the county is left out. Static, built on first visit and rebuilt about daily from the backend's answer
// (backend/services/countyGuide), so a visit costs the backend nothing. No page per address, ever, and no address in
// any link here.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Breadcrumb, SiteFooter, SiteNav, linkClass } from '../../_components/Chrome';
import CountyLookup from '../../_components/CountyLookup';
import { HelpfulGuides, Holds, Homes, Land, OfficeRows, Owning, Questions, Section, faqLd } from '../../_components/CountyParts';
import {
  SITE_URL,
  cityPath,
  countyMetaDescription,
  countyPage,
  countyPath,
  jsonLd,
  placeWebPageLd,
  statePath,
  type GuideCountyPage,
} from '../../_lib/guide';
import { fetchNewsSitemap, hubPathsOf, newsHubPath, newsStatePath, stateCodesOf } from '@/lib/site/news';

export const revalidate = 86400;
export const dynamicParams = true;

// Built on first visit, not at deploy: the backend decides which pages exist.
export function generateStaticParams() {
  return [];
}

type Params = { params: Promise<{ state: string; county: string }> };

// Where the county and the state are one place (the District of Columbia), its name is said once.
const oneplace = (page: GuideCountyPage) => page.county.name === page.state.name;

function words(page: GuideCountyPage) {
  const { county, state } = page;
  const title = oneplace(page) ? `${county.name} property records` : `${county.name}, ${state.abbr} property records`;
  const description = countyMetaDescription(page);
  return { title, description };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { state, county } = await params;
  const page = await countyPage(state, county);
  if (!page) return { title: { absolute: 'Property records not found | Pantopus' }, robots: { index: false, follow: true } };
  const { title, description } = words(page);
  const path = countyPath(page.state.slug, page.county.slug);
  const ogUrl = `/api/og/property-records?state=${encodeURIComponent(page.state.slug)}&county=${encodeURIComponent(page.county.slug)}`;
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

function Offices({ page }: { page: GuideCountyPage }) {
  const { rows, towns } = page.offices;
  if (!rows.length && !towns.length) return null;
  return (
    <Section id="offices" title={page.town_records ? `Where records are kept in ${page.county.in_name}` : `${page.county.name}'s own offices`}>
      {page.town_records ? (
        <p className="text-app-text-secondary dark:text-app-text-muted leading-relaxed">
          In {page.state.name}, each city and town keeps its own property records.
        </p>
      ) : null}
      <OfficeRows rows={rows} />
      {towns.length ? (
        <>
          <h3 className="mt-5 font-semibold text-app-text dark:text-white">Each town&apos;s property cards</h3>
          <ul className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5">
            {towns.map((town) => (
              <li key={town.name}>
                <a href={town.url} target="_blank" rel="noopener noreferrer" className={`text-sm ${linkClass}`}>{town.name}</a>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-app-text-muted">From Connecticut&apos;s 2026 Parcel and CAMA Data on data.ct.gov.</p>
        </>
      ) : null}
    </Section>
  );
}

/** The county's cities that have a page of their own: their permit and zoning offices. */
function Cities({ page }: { page: GuideCountyPage }) {
  if (!page.cities?.length) return null;
  return (
    <Section id="cities" title={`Cities in ${page.county.in_name}`}>
      <p className="text-app-text-secondary dark:text-app-text-muted leading-relaxed">
        Building permits and zoning are a city&apos;s own. These cities&apos; offices were read on their own sites.
      </p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {page.cities.map((city) => (
          <li key={city.slug}>
            <Link href={cityPath(page.state.slug, page.county.slug, city.slug)} className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm font-medium text-app-text dark:text-white hover:border-primary-300">
              {city.name}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function NextTo({ page }: { page: GuideCountyPage }) {
  return (
    <Section id="near" title={`Next to ${page.county.in_name}`}>
      <ul className="flex flex-wrap gap-2">
        <li>
          <Link href={statePath(page.state.slug)} className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm font-medium text-app-text dark:text-white hover:border-primary-300">
            All of {page.state.name}
          </Link>
        </li>
        {page.near.map((near) => (
          <li key={`${near.state_slug}/${near.slug}`}>
            <Link href={countyPath(near.state_slug, near.slug)} className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm text-app-text dark:text-white hover:border-primary-300">
              {near.name}{near.state_abbr !== page.state.abbr ? `, ${near.state_abbr}` : ''}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export default async function CountyPage({ params }: Params) {
  const { state, county } = await params;
  const [page, newsSitemap] = await Promise.all([countyPage(state, county), fetchNewsSitemap()]);
  if (!page) notFound();
  const { title, description } = words(page);
  const path = countyPath(page.state.slug, page.county.slug);
  const placeName = oneplace(page) ? page.county.name : `${page.county.name}, ${page.state.name}`;
  const stateCode = page.state.abbr.toLowerCase();
  const newsHubs = hubPathsOf(newsSitemap);
  const hasStateNews = Boolean(stateCodesOf(newsSitemap)?.has(stateCode));
  const cityNewsLinks = (page.cities ?? [])
    .map((city) => ({ name: `${city.name}, ${page.state.abbr} news`, href: newsHubPath(stateCode, city.slug) }))
    .filter((item) => Boolean(newsHubs?.has(item.href)));
  return (
    <div className="min-h-screen bg-app-surface">
      <SiteNav />
      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 pb-16">
        <Breadcrumb
          items={[
            { name: 'Property records', path: '/property-records' },
            { name: page.state.name, path: statePath(page.state.slug) },
            { name: page.county.name, path },
          ]}
        />
        <h1 className="mt-4 text-3xl sm:text-4xl font-extrabold text-app-text dark:text-white leading-tight tracking-tight">
          {title}
        </h1>
        <p className="mt-3 text-base sm:text-lg text-app-text-secondary dark:text-app-text-muted leading-relaxed">
          {page.town_records
            ? `Where the towns of ${page.county.in_name}, ${page.state.name}, keep their property records, and what public records say about homes there.`
            : `${page.county.name}'s own offices, and what public records say about homes in ${oneplace(page) ? page.county.in_name : `${page.county.in_name}, ${page.state.name}`}.`}
        </p>
        <CountyLookup fips={page.county.fips} inName={page.county.in_name} />
        <Offices page={page} />
        <Holds page={page} />
        <Land page={page} />
        <Owning page={page} />
        <Homes page={page} />
        <Questions questions={page.questions} />
        <HelpfulGuides
          hasRadon={Boolean(page.radon)}
          hasFlood={Boolean(page.flood_cost || page.hazards)}
          hasTax={Boolean(page.exemption || page.appeal)}
        />
        <Cities page={page} />
        {cityNewsLinks.length || hasStateNews ? (
          <Section id="local-news" title={`Local news in ${page.state.name}`}>
            <ul className="flex flex-wrap gap-2">
              {cityNewsLinks.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm font-medium text-app-text dark:text-white hover:border-primary-300">
                    {item.name}
                  </Link>
                </li>
              ))}
              {hasStateNews ? (
                <li>
                  <Link href={newsStatePath(stateCode)} className="inline-flex rounded-full border border-app-border-subtle px-3 py-1.5 text-sm text-app-text dark:text-white hover:border-primary-300">
                    {page.state.name} local news
                  </Link>
                </li>
              ) : null}
            </ul>
          </Section>
        ) : null}
        <NextTo page={page} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLd(
              placeWebPageLd({
                path,
                name: title,
                description,
                placeName,
                containedInPlace: oneplace(page) ? null : page.state.name,
                built: page.built,
              }),
            ),
          }}
        />
        {page.questions.length ? (
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(faqLd(page.questions)) }} />
        ) : null}
      </main>
      <SiteFooter />
    </div>
  );
}
