// ─────────────────────────────────────────────────────────────────────────────
// The public directory of businesses on Pantopus (/businesses/explore, Phase A): server-side reads, addresses, tags and
// structured data. Only businesses with a published page are in it, never an unclaimed listing; a home-based business has
// its city and no point, as the server answers it (backend/routes/publicBusinesses.js). The whole of it is the launch key
// business_directory: off, the server answers 404 and the middleware sends these addresses home.
// ─────────────────────────────────────────────────────────────────────────────

import { cache } from 'react';
import type { Metadata } from 'next';
import type { publicBusinesses } from '@pantopus/api';
import type { PublicFetchResult } from '@/lib/publicShare';
import { businessPath, fetchBizJson } from './business';
import { ORGANIZATION_ID, SITE_URL, WEBSITE_ID, breadcrumbLd } from './jsonLd';
import { publicPageMetadata, shareImage } from './pageMetadata';

export type DirectoryPage = publicBusinesses.DirectoryPage;
export type DirectoryBusiness = publicBusinesses.DirectoryBusiness;
export type DirectoryPlace = publicBusinesses.DirectoryPlace;

export const EXPLORE_PATH = '/businesses/explore';
const PAGE_SIZE = 24;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** What a person asked for beyond the page itself, as it is in the address. */
export interface ExploreFilters {
  q: string;
  city: string;
  category: string;
  open: boolean;
  bookable: boolean;
  /** "south,west,north,east": the map's "Search this area". */
  box: string;
  page: number;
}

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value || '').trim().slice(0, 100);

export function exploreFilters(params: Params): ExploreFilters {
  const page = Number.parseInt(one(params.page), 10);
  const box = one(params.area);
  return {
    q: one(params.q),
    city: one(params.city),
    category: one(params.category),
    open: one(params.open) === '1',
    bookable: one(params.book) === '1',
    box: /^-?[\d.]+(,-?[\d.]+){3}$/.test(box) ? box : '',
    page: Number.isFinite(page) && page > 1 ? Math.min(page, 200) : 1,
  };
}

/** The address of a page with these filters; what is empty isn't in it. */
export function exploreHref(base: string, filters: Partial<ExploreFilters> = {}): string {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.city) params.set('city', filters.city);
  if (filters.category) params.set('category', filters.category);
  if (filters.open) params.set('open', '1');
  if (filters.bookable) params.set('book', '1');
  if (filters.box) params.set('area', filters.box);
  if (filters.page && filters.page > 1) params.set('page', String(filters.page));
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

/** "Portland, OR" or "portland or" as a city and its state; the state only when it is a two-letter one at the end. */
export function cityAndState(text: string): { city?: string; state?: string } {
  const typed = text.trim().replace(/\s+/g, ' ');
  if (!typed) return {};
  const match = /^(.*?)[,\s]+([A-Za-z]{2})$/.exec(typed);
  return match && match[1].trim() ? { city: match[1].replace(/,$/, '').trim(), state: match[2].toUpperCase() } : { city: typed };
}

export interface ExplorePlace {
  city: string;
  state: string;
  slug: string;
  category: { key: string; label: string } | null;
}

/** The place pages (/businesses/explore/portland-or) that have enough businesses to be worth finding. */
export const fetchDirectoryPlaces = cache(async (): Promise<PublicFetchResult<{ places: DirectoryPlace[] }>> =>
  fetchBizJson<{ places: DirectoryPlace[] }>('/api/public/businesses/sitemap-entries', 600));

/** The place an address names, with its kind of business; null when no such page exists. */
export function placeOf(where: string[], places: DirectoryPlace[]): ExplorePlace | null {
  const [slug, key, ...rest] = where;
  if (rest.length || !SLUG.test(slug || '') || (key !== undefined && !SLUG.test(key))) return null;
  const place = places.find((entry) => entry.slug === slug);
  if (!place) return null;
  const category = key === undefined ? null : place.categories.find((entry) => entry.key === key);
  if (category === undefined) return null;
  return { city: place.city, state: place.state, slug: place.slug, category: category && { key: category.key, label: category.label } };
}

export const placePath = (slug: string, category?: string | null) => `${EXPLORE_PATH}/${slug}${category ? `/${category}` : ''}`;

export const fetchDirectory = cache(async (key: string): Promise<PublicFetchResult<DirectoryPage>> => fetchBizJson<DirectoryPage>(`/api/public/businesses/directory?${key}`, 60));

/** The read for a page: its place (when it has one) and the filters, as one string so one render asks once. */
export function directoryQuery(place: ExplorePlace | null, filters: ExploreFilters): string {
  const typed = cityAndState(filters.city);
  const params = new URLSearchParams();
  const set = (name: string, value?: string | null) => { if (value) params.set(name, value); };
  set('city', place?.city ?? typed.city);
  set('state', place?.state ?? typed.state);
  set('category', place?.category?.key ?? filters.category);
  set('q', filters.q);
  set('bbox', filters.box);
  set('open_now', filters.open ? '1' : '');
  set('bookable', filters.bookable ? '1' : '');
  params.set('page', String(filters.page));
  params.set('page_size', String(PAGE_SIZE));
  return params.toString();
}

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

/** "Bakery in Portland, OR"; "Businesses in Portland, OR"; "Local businesses". */
export function exploreHeading(place: ExplorePlace | null): string {
  if (!place) return 'Local businesses';
  const where = `${place.city}, ${place.state}`;
  return place.category ? `${place.category.label} in ${where}` : `Businesses in ${where}`;
}

const filtered = (filters: ExploreFilters) => Boolean(filters.q || filters.city || filters.category || filters.open || filters.bookable || filters.box || filters.page > 1);

/** Tags: the page itself and its place pages can be found; a filtered or later page points at the page it came from. */
export function exploreMetadata(place: ExplorePlace | null, filters: ExploreFilters, total: number | null): Metadata {
  const path = place ? placePath(place.slug, place.category?.key) : EXPLORE_PATH;
  const where = place ? `${place.city}, ${place.state}` : null;
  const base = publicPageMetadata({
    path,
    title: place ? exploreHeading(place) : 'Find local businesses: hours, services, reviews and booking',
    description: place
      ? `${place.category ? `Businesses for ${lower(place.category.label)}` : 'Local businesses'} in ${where} with a page on Pantopus: services and prices, hours, and reviews from paying customers. No account needed.`
      : 'Find a local business by what it does and where it is. See its services, prices, hours and reviews from paying customers, then message, book or pay. Nobody pays to be listed first.',
  });
  // A place's page has the directory's own share picture.
  const image = shareImage(EXPLORE_PATH);
  const tags: Metadata = { ...base, openGraph: { ...base.openGraph, images: [image] }, twitter: { ...base.twitter, images: [image.url] } };
  // Nothing to find on an empty page, and a filter's page is a view of this one.
  return filtered(filters) || total === 0 ? { ...tags, robots: { index: false, follow: true } } : tags;
}

export function exploreCrumbs(place: ExplorePlace | null): { name: string; path: string }[] {
  return [
    { name: 'Businesses', path: '/businesses' },
    { name: 'Find a business', path: EXPLORE_PATH },
    ...(place ? [{ name: `${place.city}, ${place.state}`, path: placePath(place.slug) }] : []),
    ...(place?.category ? [{ name: place.category.label, path: placePath(place.slug, place.category.key) }] : []),
  ];
}

/** The page and the businesses it lists, each by its own page's address. No point or street: those are on that page, when public. */
export function exploreJsonLd(place: ExplorePlace | null, data: DirectoryPage) {
  const path = place ? placePath(place.slug, place.category?.key) : EXPLORE_PATH;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE_URL}${path}#webpage`,
        url: `${SITE_URL}${path}`,
        name: exploreHeading(place),
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: data.businesses.length,
          itemListElement: data.businesses.map((business, index) => ({
            '@type': 'ListItem', position: index + 1, name: business.name, url: `${SITE_URL}${businessPath(business.username)}`,
          })),
        },
      },
      breadcrumbLd(exploreCrumbs(place)),
    ],
  };
}
