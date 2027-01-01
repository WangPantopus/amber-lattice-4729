// ─────────────────────────────────────────────────────────────────────────────
// /businesses/explore: the public directory of businesses on Pantopus (Phase A, PA-11), signed in or out, and a page per
// place, and per kind of business in a place, only where enough businesses fill it (/businesses/explore/portland-or,
// …/portland-or/bakery). The list, the search box and the filters are addresses rendered here, so they work before any
// script and a search engine reads them; the map is the one thing a browser adds. Only with the launch key
// business_directory on (src/lib/featureFlags.ts sends these addresses home otherwise).
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Search, Store } from 'lucide-react';
import { PantopusMark } from '@/components/brand/PantopusMark';
import SiteFooter from '@/components/site/SiteFooter';
import ExploreCard from '@/components/site/explore/ExploreCard';
import ExploreLayout from '@/components/site/explore/ExploreLayout';
import { NewsBreadcrumb } from '@/app/(site)/news/_components/NewsChrome';
import {
  EXPLORE_PATH, directoryQuery, exploreCrumbs, exploreFilters, exploreHeading, exploreHref, exploreJsonLd, exploreMetadata,
  fetchDirectory, fetchDirectoryPlaces, placeOf, placePath, type ExploreFilters, type ExplorePlace,
} from '@/lib/site/directory';
import { jsonLd } from '@/lib/site/jsonLd';

type Props = { params: Promise<{ where?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** What this address asks for. A place no page exists for is a 404; a server that can't answer is an error, not an empty page. */
async function load({ params, searchParams }: Props) {
  const [{ where = [] }, query] = await Promise.all([params, searchParams]);
  const filters = exploreFilters(query);
  const places = await fetchDirectoryPlaces();
  if (places.status === 404) notFound();
  let place: ExplorePlace | null = null;
  if (where.length) {
    if (!places.data) throw new Error('The directory’s places could not be read');
    place = placeOf(where, places.data.places);
    if (!place) notFound();
  }
  const directory = await fetchDirectory(directoryQuery(place, filters));
  if (directory.status === 404) notFound();
  return { place, filters, places: places.data?.places ?? [], data: directory.data };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { place, filters, data } = await load(props);
  return exploreMetadata(place, filters, data ? data.total : null);
}

const chip = (on: boolean) => `inline-flex h-9 items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-medium transition ${
  on ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`;
const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-2 focus:ring-violet-500 sm:text-sm';

export default async function ExplorePage(props: Props) {
  const { place, filters, places, data } = await load(props);
  const base = place ? placePath(place.slug, place.category?.key) : EXPLORE_PATH;
  // A changed filter starts at the first page again.
  const link = (change: Partial<ExploreFilters>) => exploreHref(base, { ...filters, page: 1, ...change });
  const chosen = place?.category?.key ?? filters.category;
  const placeKinds = new Set(places.find((entry) => entry.slug === place?.slug)?.categories.map((entry) => entry.key));
  /** A kind of business: its own page where there is one, else a filter. Pressed again, it is taken off. */
  const kindHref = (key: string | null) => {
    if (!place) return link({ category: key || '' });
    const rest = { ...filters, page: 1, category: '' };
    if (!key) return exploreHref(placePath(place.slug), rest);
    return placeKinds.has(key) ? exploreHref(placePath(place.slug, key), rest) : exploreHref(placePath(place.slug), { ...rest, category: key });
  };
  const narrowed = Boolean(filters.q || filters.city || filters.category || filters.open || filters.bookable || filters.box);
  const crumbs = exploreCrumbs(place);

  return (
    <div className="min-h-screen bg-app">
      {data && !narrowed && filters.page === 1 ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(exploreJsonLd(place, data)) }} /> : null}
      <nav className="sticky top-0 z-50 border-b border-app-border-subtle bg-app-surface/90 backdrop-blur-md" aria-label="Pantopus">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link prefetch={false} href="/" className="flex min-w-0 items-center gap-2.5">
            <PantopusMark size={28} className="flex-shrink-0" />
            <span className="text-xl font-bold tracking-tight text-app-text">Pantopus</span>
          </Link>
          <div className="flex flex-shrink-0 items-center gap-2">
            <Link prefetch={false} href="/list-your-business" className="hidden px-3 py-2 text-sm font-medium text-app-text-strong hover:text-primary-700 sm:inline">List your business</Link>
            <Link prefetch={false} href={`/login?redirectTo=${encodeURIComponent(base)}`} className="px-3 py-2 text-sm font-medium text-app-text-strong hover:text-primary-700">Sign in</Link>
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6">
        <NewsBreadcrumb items={[{ name: 'Home', path: '/' }, ...crumbs]} />
        <h1 className="m-0 mt-5 text-3xl font-bold tracking-tight text-app-text">{exploreHeading(place)}</h1>
        <p className="m-0 mt-2 max-w-2xl text-base text-app-text-secondary">
          Businesses with a page on Pantopus{place ? ` in ${place.city}` : ''}: services, hours and reviews. Nobody pays to be listed first.
        </p>

        {/* Searching leaves the place's own page: the city asked for may be another. */}
        <form action={EXPLORE_PATH} method="get" role="search" className="mt-5 grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <input name="q" defaultValue={filters.q} aria-label="Business or service" placeholder="Business or service" maxLength={80} className={FIELD} />
          <input name="city" defaultValue={filters.city || (place ? `${place.city}, ${place.state}` : '')} aria-label="City" placeholder="City, like Portland, OR" maxLength={80} className={FIELD} />
          {filters.open && <input type="hidden" name="open" value="1" />}
          {filters.bookable && <input type="hidden" name="book" value="1" />}
          <button type="submit" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700">
            <Search className="h-4 w-4" aria-hidden="true" /> Search
          </button>
        </form>

        <div className="mt-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filters">
          <Link href={link({ open: !filters.open })} prefetch={false} scroll={false} rel="nofollow" aria-current={filters.open ? 'true' : undefined} className={chip(filters.open)}>Open now</Link>
          <Link href={link({ bookable: !filters.bookable })} prefetch={false} scroll={false} rel="nofollow" aria-current={filters.bookable ? 'true' : undefined} className={chip(filters.bookable)}>Book online</Link>
          {chosen && !data?.categories.some((entry) => entry.key === chosen) && (
            <Link href={kindHref(null)} prefetch={false} scroll={false} aria-current="true" className={chip(true)}>{place?.category?.label || chosen.replace(/-/g, ' ')}</Link>
          )}
          {(data?.categories || []).map((entry) => (
            <Link key={entry.key} href={kindHref(entry.key === chosen ? null : entry.key)} prefetch={false} scroll={false}
              rel={place && placeKinds.has(entry.key) ? undefined : 'nofollow'} aria-current={entry.key === chosen ? 'true' : undefined} className={chip(entry.key === chosen)}>
              {entry.label} <span className="ml-1 opacity-70">{entry.count}</span>
            </Link>
          ))}
        </div>

        <div className="mt-6">
          {!data ? (
            <div role="alert" className="rounded-2xl border border-app-border bg-app-surface p-8 text-center">
              <p className="m-0 text-sm text-app-text-secondary">We couldn&apos;t load businesses right now.</p>
              <a href={exploreHref(base, filters)} className="mt-2 inline-block text-sm font-semibold text-violet-700 hover:underline">Try again</a>
            </div>
          ) : (
            <ExploreLayout map={{
              points: data.businesses.flatMap((business) => (business.point ? [business.point] : [])),
              category: chosen, openNow: filters.open, areaHref: exploreHref(EXPLORE_PATH, { q: filters.q, category: chosen, open: filters.open, bookable: filters.bookable }),
            }}>
              <p className="m-0 mb-3 text-sm text-app-text-secondary" role="status">
                {data.total === 1 ? '1 business' : `${data.total.toLocaleString('en-US')} businesses`}{filters.box ? ' in this part of the map' : ''}
                {narrowed && <> · <Link href={place?.category ? placePath(place.slug) : base} prefetch={false} className="font-medium text-violet-700 hover:underline">Clear filters</Link></>}
              </p>
              {data.businesses.length === 0 ? (
                <div className="rounded-2xl border border-app-border bg-app-surface p-8 text-center">
                  <Store className="mx-auto mb-3 h-10 w-10 text-app-text-muted" aria-hidden="true" />
                  <p className="m-0 text-sm text-app-text">No businesses match yet.</p>
                  <p className="m-0 mt-1 text-sm text-app-text-secondary">
                    Run one here? <Link href="/list-your-business" prefetch={false} className="font-semibold text-violet-700 hover:underline">List your business free</Link>
                  </p>
                </div>
              ) : (
                <ul className="m-0 list-none space-y-3 p-0" data-testid="explore-list">
                  {data.businesses.map((business) => <ExploreCard key={business.username} business={business} />)}
                </ul>
              )}
              {(filters.page > 1 || data.has_more) && (
                <nav aria-label="Pages" className="mt-5 flex items-center justify-between text-sm font-semibold">
                  {filters.page > 1 ? <Link href={exploreHref(base, { ...filters, page: filters.page - 1 })} prefetch={false} rel="prev" className="text-violet-700 hover:underline">Previous</Link> : <span />}
                  <span className="font-normal text-app-text-secondary">Page {filters.page}</span>
                  {data.has_more ? <Link href={exploreHref(base, { ...filters, page: filters.page + 1 })} prefetch={false} rel="next" className="text-violet-700 hover:underline">Next</Link> : <span />}
                </nav>
              )}
            </ExploreLayout>
          )}
        </div>

        {places.length > 0 && (
          <section className="mt-12" aria-labelledby="explore-places">
            <h2 id="explore-places" className="m-0 text-lg font-semibold text-app-text">By place</h2>
            <ul className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0">
              {places.slice(0, 60).map((entry) => (
                <li key={entry.slug}>
                  <Link href={placePath(entry.slug)} prefetch={false} aria-current={entry.slug === place?.slug ? 'page' : undefined} className={chip(entry.slug === place?.slug)}>
                    {entry.city}, {entry.state} <span className="ml-1 opacity-70">{entry.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-12 rounded-2xl border border-app-border bg-app-surface p-6 sm:flex sm:items-center sm:justify-between sm:gap-6">
          <div>
            <h2 className="m-0 text-lg font-semibold text-app-text">Is this your business?</h2>
            <p className="m-0 mt-1 text-sm text-app-text-secondary">A page is free: your services, hours, bookings and payments in one place. Work from home? Your street stays private.</p>
          </div>
          <Link href="/businesses" prefetch={false} className="mt-4 inline-flex h-10 shrink-0 items-center rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover sm:mt-0">For businesses</Link>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
