// ─────────────────────────────────────────────────────────────────────────────
// A listing (/listing/<id>) and a task (/gigs/<id>) as anybody may read them: the server's own signed-out answer
// (backend/services/publicSearchPages.js), its tags and its structured data. The answer names no person, no street and
// no point on the map, so nothing here can. `indexable` is the server's word on whether a search engine may hold the page.
// ─────────────────────────────────────────────────────────────────────────────

import { cache } from 'react';
import type { Metadata } from 'next';
import { API_BASE_URL } from '@pantopus/utils';
import { absoluteMediaUrl, readFailed, summarizeText } from '@/lib/publicShare';
import { publicReadLimit } from '@/lib/publicReadLimit';
import { ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from './jsonLd';

export interface PublicListing {
  id: string;
  title: string;
  description: string | null;
  price: number | null;
  is_free: boolean;
  is_wanted: boolean;
  budget_max: number | null;
  category: string | null;
  condition: string | null;
  quantity: number | null;
  location_name: string | null;
  status: string;
  is_reserved: boolean;
  photos: string[];
  indexable: boolean;
}

export interface PublicTask {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  price: number | null;
  pay_type: string;
  deadline: string | null;
  city: string | null;
  state: string | null;
  status: string;
  is_taken: boolean;
  photos: string[];
  indexable: boolean;
}

export interface Gone {
  reason: 'sold' | 'done' | 'removed';
  title?: string;
}

type Found<T> = { data: T; gone: null } | { data: null; gone: Gone } | { data: null; gone: null };

// Never from Next's cache: it keeps serving the last good answer after the server says 410. A read that failed throws
// (a 500), so that a search engine doesn't take a busy minute for a page that is gone.
async function read<T extends { photos: string[] }>(path: string): Promise<Found<T>> {
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}${path}`, {
    cache: 'no-store',
    signal: publicReadLimit(),
    headers: { Accept: 'application/json', ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret } : {}) },
  });
  if (readFailed(res.status)) throw new Error(`Public page could not be read (${res.status})`);
  if (res.status === 410) return { data: null, gone: (await res.json()) as Gone };
  if (!res.ok) return { data: null, gone: null };
  const data = (await res.json()) as T;
  return { data: { ...data, photos: data.photos.map(absoluteMediaUrl).filter((url): url is string => Boolean(url)) }, gone: null };
}

export const fetchListing = cache((id: string) => read<PublicListing>(`/api/public/listings/${encodeURIComponent(id)}`));
export const fetchTask = cache((id: string) => read<PublicTask>(`/api/public/gigs/${encodeURIComponent(id)}`));

/** The tags every such page adds to its share tags: whether it may be found, with its picture as large as it goes. */
export const robotsFor = (indexable: boolean): Metadata['robots'] => ({
  index: indexable,
  follow: true,
  ...(indexable ? { googleBot: { index: true, follow: true, 'max-image-preview': 'large' as const } } : {}),
});

/** The tags of one that is over, or was never there. */
export const goneMetadata = (title: string, description: string): Metadata => ({ title: `${title} | Pantopus`, description, robots: { index: false, follow: true } });

export const placeOf = (task: Pick<PublicTask, 'city' | 'state'>): string | null => [task.city, task.state].filter(Boolean).join(', ') || null;

const CONDITION_LD: Record<string, string> = {
  new: 'NewCondition', like_new: 'UsedCondition', good: 'UsedCondition', fair: 'UsedCondition', for_parts: 'DamagedCondition',
};

const pageLd = (path: string, name: string, section: { name: string; path: string }) => {
  const url = `${SITE_URL}${path}`;
  return [
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name, inLanguage: 'en-US', isPartOf: { '@id': WEBSITE_ID }, publisher: { '@id': ORGANIZATION_ID } },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [{ name: 'Pantopus', item: SITE_URL }, { name: section.name, item: `${SITE_URL}${section.path}` }, { name, item: url }]
        .map((crumb, i) => ({ '@type': 'ListItem', position: i + 1, ...crumb })),
    },
  ];
};

/** A thing for sale or given away: Product with its offer. One somebody is looking for, or without a price, has no offer to state. */
export function listingLd(listing: PublicListing, path: string) {
  const price = listing.is_free ? 0 : listing.price;
  const url = `${SITE_URL}${path}`;
  const product = listing.is_wanted || price === null ? [] : [{
    '@type': 'Product',
    '@id': `${url}#product`,
    name: listing.title,
    ...(listing.description ? { description: summarizeText(listing.description, 5000) } : {}),
    ...(listing.photos.length ? { image: listing.photos } : {}),
    offers: {
      '@type': 'Offer',
      url,
      price: price.toFixed(2),
      priceCurrency: 'USD',
      availability: `https://schema.org/${listing.is_reserved ? 'Reserved' : 'InStock'}`,
      ...(listing.condition && CONDITION_LD[listing.condition] ? { itemCondition: `https://schema.org/${CONDITION_LD[listing.condition]}` } : {}),
      ...(listing.location_name ? { areaServed: listing.location_name } : {}),
    },
  }];
  return { '@context': 'https://schema.org', '@graph': [...pageLd(path, listing.title, { name: 'Marketplace', path: '/marketplace' }), ...product] };
}

/** Work somebody needs done: a Demand (never a JobPosting: it isn't employment, and it has no employer to name). */
export function taskLd(task: PublicTask, path: string) {
  const place = placeOf(task);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...pageLd(path, task.title, { name: 'Gigs', path: '/gigs' }),
      ...(task.is_taken ? [] : [{
        '@type': 'Demand',
        '@id': `${SITE_URL}${path}#task`,
        name: task.title,
        ...(task.description ? { description: summarizeText(task.description, 5000) } : {}),
        itemOffered: { '@type': 'Service', name: task.title, ...(task.category ? { serviceType: task.category } : {}) },
        ...(place ? { areaServed: { '@type': 'City', name: place } } : {}),
        ...(task.deadline ? { availabilityEnds: task.deadline } : {}),
        ...(task.price !== null ? {
          priceSpecification: {
            '@type': task.pay_type === 'hourly' ? 'UnitPriceSpecification' : 'PriceSpecification',
            price: task.price, priceCurrency: 'USD', ...(task.pay_type === 'hourly' ? { unitCode: 'HUR' } : {}),
          },
        } : {}),
      }]),
    ],
  };
}

/** Every listing and task a search engine may hold, from the server's one answer (kept ten minutes). */
export const fetchSearchPages = cache(async (): Promise<{ listings: { path: string; photo: string | null }[]; gigs: { path: string }[] }> => {
  const none = { listings: [], gigs: [] };
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  try {
    const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/public/search-pages`, {
      next: { revalidate: 600 },
      signal: publicReadLimit(),
      headers: { Accept: 'application/json', ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret } : {}) },
    });
    if (!res.ok) return none;
    const body = await res.json();
    return { listings: Array.isArray(body.listings) ? body.listings : [], gigs: Array.isArray(body.gigs) ? body.gigs : [] };
  } catch {
    return none;
  }
});
