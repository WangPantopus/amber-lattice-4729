// ─────────────────────────────────────────────────────────────────────────────
// Public business pages (/b/<username> and /b/<username>/<slug>): server-side reads, metadata, canonicalization and
// LocalBusiness structured data. Strictly honors backend/services/businessAddressService.js masking — a home-based
// business never exposes its street address or exact coordinates in metadata or JSON-LD.
// ─────────────────────────────────────────────────────────────────────────────

import { cache } from 'react';
import type { Metadata } from 'next';
import { API_BASE_URL, IOS_APP_STORE_APP_ID } from '@pantopus/utils';
import type { ItemBatch, StorefrontCommerce } from '@pantopus/api/endpoints/storefrontOrders';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { summarizeText, type PublicFetchResult } from '@/lib/publicShare';
import { ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from './jsonLd';
import { publicReadLimit } from '@/lib/publicReadLimit';
import { SHOP_WAIT_MS, type ShopState } from './shopPublic';

const API = API_BASE_URL.replace(/\/+$/, '');
const USERNAME_RE = /^[a-z0-9_.-]{1,64}$/i;

export interface PublicBusinessLocation {
  id: string;
  label?: string | null;
  is_primary?: boolean;
  address?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  zipcode?: string | null;
  country?: string | null;
  location?: { latitude?: number; longitude?: number } | null;
  timezone?: string | null;
  phone?: string | null;
  email?: string | null;
  location_type?: string | null;
  is_home_based?: boolean;
}

export interface PublicBusinessHours {
  id?: string;
  location_id?: string;
  day_of_week: number;
  open_time?: string | null;
  close_time?: string | null;
  is_closed?: boolean;
}

export interface PublicBusinessCatalogItem {
  id: string;
  name: string;
  description?: string | null;
  kind?: string | null;
  price_cents?: number | null;
  price_max_cents?: number | null;
  price_unit?: string | null;
  currency?: string | null;
  image_url?: string | null;
  is_featured?: boolean;
  tags?: string[] | null;
  // Ordering (Wave D); absent from an older server.
  category_name?: string | null;
  is_orderable?: boolean;
  in_stock?: boolean;
  stock_unsure?: boolean;
  fulfillment_modes?: string[];
  /** One batch with a last moment to order; absent for an item without one. */
  batch?: ItemBatch;
}

export interface PublicBusinessPageSummary {
  id: string;
  slug: string;
  title?: string | null;
  description?: string | null;
  is_default?: boolean;
  show_in_nav?: boolean;
  icon_key?: string | null;
  nav_order?: number | null;
  published_revision?: number;
  blocks?: unknown[];
}

export interface PublicBusinessTrustLine {
  kind?: string;
  text?: string;
  state?: string;
  source_label?: string | null;
  checked_on?: string | null;
}

export interface PublicBusinessPayload {
  business: {
    id: string;
    username: string;
    name: string;
    profile_picture_url?: string | null;
    cover_photo_url?: string | null;
    bio?: string | null;
    tagline?: string | null;
    average_rating?: number | null;
    review_count?: number;
  };
  profile: {
    business_type?: string | null;
    categories?: string[] | null;
    description?: string | null;
    public_email?: string | null;
    public_phone?: string | null;
    website?: string | null;
    social_links?: Record<string, string> | null;
    founded_year?: number | null;
    service_area?: { city?: string; state?: string; radius_miles?: number; cities?: string[] } | null;
    verification_status?: string | null;
    verified_at?: string | null;
    created_at?: string | null;
  };
  locations: PublicBusinessLocation[];
  hours: PublicBusinessHours[];
  /** Holidays in the next 30 days, soonest first (absent from an older server). */
  special_hours?: { id: string; location_id: string; date: string; label?: string | null; open_time?: string | null; close_time?: string | null; is_closed?: boolean }[];
  catalog: PublicBusinessCatalogItem[];
  review_summary?: {
    average_rating?: number | null;
    review_count?: number;
    distribution?: Record<number, number>;
  };
  trust?: {
    is_new_business?: boolean;
    verification_status?: string | null;
    verified_at?: string | null;
    verification_badge?: string | null;
  };
  pages: PublicBusinessPageSummary[];
  defaultPage?: PublicBusinessPageSummary | null;
  currentPage?: PublicBusinessPageSummary | null;
  trust_lines?: PublicBusinessTrustLine[];
  trust_source?: string | null;
  trust_checked_on?: string | null;
  /** Ordering here (Wave D); absent from an older server. */
  commerce?: StorefrontCommerce | null;
}

export interface PublicBusinessSitemapEntry {
  username: string;
  updated_at?: string | null;
  pages?: { slug: string; updated_at?: string | null }[];
}

function serverReadHeaders(): Record<string, string> {
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  return {
    Accept: 'application/json',
    'x-pantopus-ssr': '1',
    ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret } : {}),
  };
}

/** `revalidate`: how many seconds an answer is kept; 0 reads it anew each time, for whoever is waiting. */
export async function fetchBizJson<T>(path: string, revalidate = 60): Promise<PublicFetchResult<T>> {
  try {
    const res = await fetch(`${API}${path}`, { ...(revalidate ? { next: { revalidate } } : { cache: 'no-store' }), signal: publicReadLimit(revalidate ? undefined : SHOP_WAIT_MS), headers: serverReadHeaders() });
    if (!res.ok) return { data: null, status: res.status };
    return { data: (await res.json()) as T, status: res.status };
  } catch {
    return { data: null, status: 500 };
  }
}

function sanitizeBusinessLocations(locations: PublicBusinessLocation[] | undefined): PublicBusinessLocation[] {
  if (!Array.isArray(locations)) return [];
  return locations.map((loc) => {
    const isPrivateHome = Boolean(loc.is_home_based) || loc.location_type === 'home_based_private';
    if (!isPrivateHome) return loc;
    return {
      ...loc,
      address: null,
      address2: null,
      location: null,
    };
  });
}

function sanitizeBusinessPayload(data: PublicBusinessPayload | null): PublicBusinessPayload | null {
  if (!data) return null;
  return {
    ...data,
    locations: sanitizeBusinessLocations(data.locations),
  };
}

/**
 * One business's public page, or one of its extra pages (`slug`), read anew at each view. Nothing is kept: a page kept under a username could be
 * from before it was taken down, or another business's that had the name before. `state`: what src/proxy.ts heard about it a moment ago.
 */
export const fetchPublicBusiness = cache(async (username: string, slug?: string, state?: ShopState): Promise<PublicFetchResult<PublicBusinessPayload>> => {
  const cleanUser = String(username || '').trim();
  if (!USERNAME_RE.test(cleanUser) || cleanUser.toLowerCase() === 'sitemap') {
    return { data: null, status: 404 };
  }
  if (state === 'gone') return { data: null, status: 404 };
  if (state === 'unknown') return { data: null, status: 503 };
  let res: PublicFetchResult<PublicBusinessPayload>;
  if (slug !== undefined) {
    // Any slug the server could hold (1 to 100 characters, as an owner typed it): the server says whether it exists.
    const cleanSlug = String(slug || '');
    if (!cleanSlug || cleanSlug.length > 100) return { data: null, status: 404 };
    res = await fetchBizJson<PublicBusinessPayload>(`/api/b/${encodeURIComponent(cleanUser)}/${encodeURIComponent(cleanSlug)}`, 0);
  } else {
    res = await fetchBizJson<PublicBusinessPayload>(`/api/b/${encodeURIComponent(cleanUser)}`, 0);
  }
  return { ...res, data: sanitizeBusinessPayload(res.data) };
});

export const fetchBusinessSitemap = cache(async (): Promise<PublicBusinessSitemapEntry[]> => {
  const res = await fetchBizJson<{ businesses?: PublicBusinessSitemapEntry[] }>('/api/b/sitemap', 0);
  return Array.isArray(res.data?.businesses) ? res.data.businesses : [];
});

/** A page's slug as its owner typed it: the address hands it over still encoded ("Menu%202"). */
export function businessSlugParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export const businessPath = (username: string, slug?: string | null) =>
  slug ? `/b/${encodeURIComponent(username)}/${encodeURIComponent(slug)}` : `/b/${encodeURIComponent(username)}`;

export const businessOgPath = (username: string) => `/api/og/business?u=${encodeURIComponent(username)}`;

/** Primary location (or first active location) for display & schema. */
export function primaryBusinessLocation(data: PublicBusinessPayload): PublicBusinessLocation | null {
  return data.locations.find((l) => l.is_primary) ?? data.locations[0] ?? null;
}

/** "Vancouver, WA" or null. Never returns a street address. */
export function businessPlaceLabel(data: PublicBusinessPayload): string | null {
  const loc = primaryBusinessLocation(data);
  const city = loc?.city?.trim() || data.profile.service_area?.city?.trim() || '';
  const state = loc?.state?.trim() || data.profile.service_area?.state?.trim() || '';
  if (city && state) return `${city}, ${state}`;
  return city || state || null;
}

/** Human-readable category label ("home_improvement" → "Home improvement"). */
export function formatCategoryLabel(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (ch) => ch.toUpperCase());
}

/** Map Pantopus category slugs to specific Schema.org LocalBusiness subtypes where unambiguous. */
function schemaTypeFor(data: PublicBusinessPayload): string {
  const cats = (data.profile.categories ?? []).map((c) => c.toLowerCase());
  const hay = `${cats.join(' ')} ${data.profile.business_type ?? ''}`.toLowerCase();
  if (/\bplumb/.test(hay)) return 'Plumber';
  if (/\belectric/.test(hay)) return 'Electrician';
  if (/\bhvac|heating|air.?condition/.test(hay)) return 'HVACBusiness';
  if (/\broof/.test(hay)) return 'RoofingContractor';
  if (/\blocksmith/.test(hay)) return 'Locksmith';
  if (/\bmoving|mover/.test(hay)) return 'MovingCompany';
  if (/\bpaint/.test(hay)) return 'HousePainter';
  if (/\brestaurant|dining|bistro/.test(hay)) return 'Restaurant';
  if (/\bcafe|coffee/.test(hay)) return 'CafeOrCoffeeShop';
  if (/\bbakery/.test(hay)) return 'Bakery';
  if (/\bfood\b/.test(hay)) return 'FoodEstablishment';
  if (/\bauto|mechanic|car.?repair/.test(hay)) return 'AutoRepair';
  if (/\bhair|barber/.test(hay)) return 'HairSalon';
  if (/\bbeauty|salon|spa|nail/.test(hay)) return 'BeautySalon';
  if (/\bdentist|dental/.test(hay)) return 'Dentist';
  if (/\blaw|legal|attorney/.test(hay)) return 'LegalService';
  if (/\baccount|cpa|tax/.test(hay)) return 'AccountingService';
  if (/\breal.?estate|realtor/.test(hay)) return 'RealEstateAgent';
  if (/\bvet|veterinar/.test(hay)) return 'VeterinaryCare';
  if (/\bhome.?service|contractor|remodel|handyman|landscap|clean/.test(hay)) return 'HomeAndConstructionBusiness';
  return 'LocalBusiness';
}

const SCHEMA_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

function openingHoursSpec(hours: PublicBusinessHours[], primaryLocId?: string) {
  const rows = primaryLocId ? hours.filter((h) => !h.location_id || h.location_id === primaryLocId) : hours;
  return rows
    .filter((h) => !h.is_closed && h.open_time && h.close_time && h.day_of_week >= 0 && h.day_of_week <= 6)
    .map((h) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: `https://schema.org/${SCHEMA_DAYS[h.day_of_week]}`,
      opens: String(h.open_time).slice(0, 5),
      closes: String(h.close_time).slice(0, 5),
    }));
}

// A page's structured data stays readable: the first of a long catalog, in its owner's order.
const SCHEMA_ITEMS = 100;
// The kinds of place whose menu a search engine reads as one (schema.org's FoodEstablishment).
const FOOD_PLACES = new Set(['FoodEstablishment', 'Restaurant', 'CafeOrCoffeeShop', 'Bakery']);

// The public page knows whether pickup is open now, but not whether a future slot is free.
// Keep the item link even when the shop cannot confirm a time, a price or a count.
function pickupAvailability(item: PublicBusinessCatalogItem, commerce: StorefrontCommerce | null | undefined, now: number) {
  if (commerce?.ordering_enabled !== true || commerce.catalog_unread || commerce.open_for_orders_now !== true) return null;
  if (commerce.paused_until !== null && !(Date.parse(commerce.paused_until) <= now)) return null;
  if (item.is_orderable !== true || !item.fulfillment_modes?.includes('pickup')) return null;
  const cents = item.price_cents;
  if (cents == null || !Number.isSafeInteger(cents) || cents < 50 || item.price_max_cents != null) return null;
  if (commerce.prepaid_available !== true &&
      !(commerce.pay_at_pickup_available === true && cents <= commerce.pay_at_pickup_cap_cents)) return null;
  if (item.in_stock === false) return 'OutOfStock';
  if (item.in_stock !== true || item.stock_unsure) return null;
  if (item.batch && (item.batch.state !== 'open' || !(Date.parse(item.batch.order_until) > now))) return null;
  return 'InStock';
}

/** One catalog item's offer: its own link, its price (or its range), and whether it can be had where people order it here. */
function offerOf(item: PublicBusinessCatalogItem, availability: ReturnType<typeof pickupAvailability>, pageUrl: string) {
  const price = (cents: number) => (cents / 100).toFixed(2);
  const known = typeof item.price_cents === 'number' && Number.isFinite(item.price_cents) && item.price_cents >= 0;
  const currency = item.currency || 'USD';
  const ranged = known && typeof item.price_max_cents === 'number' && item.price_max_cents > item.price_cents!;
  const inStock = availability === 'InStock';
  return {
    '@type': 'Offer',
    // The link the shop itself hands out for this item (business/catalog/ItemShare): it opens on the item.
    url: `${pageUrl}?${inStock ? 'order=1&' : ''}item=${item.id}`,
    ...(ranged
      ? { priceSpecification: { '@type': 'PriceSpecification', minPrice: price(item.price_cents!), maxPrice: price(item.price_max_cents!), priceCurrency: currency } }
      : known ? { price: price(item.price_cents!), priceCurrency: currency } : {}),
    ...(availability ? {
      availability: `https://schema.org/${availability}`,
      availableDeliveryMethod: 'https://schema.org/OnSitePickup',
      // A batch's last moment to order: said only while it can still be had.
      ...(inStock && item.batch?.state === 'open' ? { availabilityEnds: item.batch.order_until } : {}),
    } : {}),
  };
}

/** The items under their owner's own groups, in the order they come; one group with no name where there are none. */
function inGroups(items: PublicBusinessCatalogItem[]): { name: string | null; items: PublicBusinessCatalogItem[] }[] {
  const groups = new Map<string, PublicBusinessCatalogItem[]>();
  for (const item of items) {
    const name = item.category_name?.trim() || '';
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups].map(([name, list]) => ({ name: name || null, items: list }));
}

/** Build SEO metadata for /b/<username> (and optional custom /b/<username>/<slug>). */
export function businessMetadata(data: PublicBusinessPayload, slug?: string): Metadata {
  const { business, profile } = data;
  const place = businessPlaceLabel(data);
  const firstCat = profile.categories?.[0] ? formatCategoryLabel(profile.categories[0]) : null;
  const subpage = slug ? data.currentPage ?? data.pages.find((p) => p.slug === slug) : null;
  const canonicalSlug = subpage && !subpage.is_default ? subpage.slug : undefined;
  const path = businessPath(business.username, canonicalSlug);

  let titleCore: string;
  if (canonicalSlug && subpage?.title) {
    titleCore = `${subpage.title} — ${business.name}`;
  } else if (firstCat && place) {
    titleCore = `${business.name} — ${firstCat} in ${place}`;
  } else if (place) {
    titleCore = `${business.name} in ${place}`;
  } else if (firstCat) {
    titleCore = `${business.name} — ${firstCat}`;
  } else {
    titleCore = business.name;
  }

  const verifiedNote = data.trust?.verification_badge ? 'Verified on Pantopus.' : '';
  const fallbackDesc = [
    business.name,
    firstCat ? `(${firstCat})` : null,
    place ? `serving ${place}` : null,
    verifiedNote || 'See hours, services, reviews and official verification on Pantopus.',
  ].filter(Boolean).join(' ');
  const description = summarizeText(
    subpage?.description || business.tagline || profile.description || business.bio || fallbackDesc,
    160,
    fallbackDesc,
  );
  const ogUrl = businessOgPath(business.username);
  const alt = `${business.name}${place ? ` in ${place}` : ''} on Pantopus`;

  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: `${titleCore} | Pantopus` },
    description,
    alternates: { canonical: path },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
    },
    openGraph: {
      type: 'website',
      url: path,
      siteName: 'Pantopus',
      locale: 'en_US',
      title: titleCore,
      description,
      images: [{ url: ogUrl, width: 1200, height: 630, alt }],
    },
    twitter: {
      card: 'summary_large_image',
      title: titleCore,
      description,
      images: [{ url: ogUrl, alt }],
    },
    ...(IOS_APP_STORE_APP_ID ? { itunes: { appId: IOS_APP_STORE_APP_ID } } : {}),
  };
}

/**
 * Connected Schema.org @graph for a public business page: LocalBusiness (or specific subtype), WebPage,
 * BreadcrumbList, openingHoursSpecification, OfferCatalog and Menu, verified credentials, and real AggregateRating (only when
 * actual reviews exist). Strictly omits streetAddress and exact geo for home-based private businesses.
 */
export function businessJsonLd(data: PublicBusinessPayload, slug?: string) {
  const { business, profile } = data;
  const subpage = slug ? data.currentPage ?? data.pages.find((p) => p.slug === slug) : null;
  const canonicalSlug = subpage && !subpage.is_default ? subpage.slug : undefined;
  const path = businessPath(business.username, canonicalSlug);
  const canonicalUrl = `${SITE_URL}${path}`;
  const mainUrl = `${SITE_URL}${businessPath(business.username)}`;
  const primaryLoc = primaryBusinessLocation(data);
  const place = businessPlaceLabel(data);
  const hoursSpec = openingHoursSpec(data.hours || [], primaryLoc?.id);

  // Privacy guard: home-based private businesses NEVER emit streetAddress or exact coordinates.
  const isPrivateHome = Boolean(primaryLoc?.is_home_based) || primaryLoc?.location_type === 'home_based_private';
  const address = primaryLoc && (primaryLoc.city || primaryLoc.state || (!isPrivateHome && primaryLoc.address))
    ? {
        '@type': 'PostalAddress',
        ...(!isPrivateHome && primaryLoc.address ? { streetAddress: primaryLoc.address } : {}),
        ...(primaryLoc.city ? { addressLocality: primaryLoc.city } : {}),
        ...(primaryLoc.state ? { addressRegion: primaryLoc.state } : {}),
        ...(!isPrivateHome && primaryLoc.zipcode ? { postalCode: primaryLoc.zipcode } : {}),
        addressCountry: primaryLoc.country || 'US',
      }
    : null;

  const geo = primaryLoc && !isPrivateHome
    && typeof primaryLoc.location?.latitude === 'number'
    && typeof primaryLoc.location?.longitude === 'number'
    ? {
        '@type': 'GeoCoordinates',
        latitude: primaryLoc.location.latitude,
        longitude: primaryLoc.location.longitude,
      }
    : null;

  // The business's own profiles elsewhere. `booking` is where the phone apps keep its booking link: not another profile.
  const sameAs = [
    safeHttpUrl(profile.website),
    ...Object.entries(profile.social_links || {}).filter(([key]) => key !== 'booking').map(([, url]) => safeHttpUrl(url)),
  ].filter((url): url is string => Boolean(url));

  const images = [
    safeHttpUrl(business.cover_photo_url),
    safeHttpUrl(business.profile_picture_url),
    `${SITE_URL}${businessOgPath(business.username)}`,
  ].filter((url): url is string => Boolean(url));

  // What it sells (Wave D): a menu's dishes as a Menu with its sections, everything else as offers of a product or a
  // service, and how to order for pickup while the business takes orders.
  const businessType = schemaTypeFor(data);
  const now = Date.now();
  const pickup = (item: PublicBusinessCatalogItem) => pickupAvailability(item, data.commerce, now);
  const sold = (data.catalog || []).slice(0, SCHEMA_ITEMS);
  const aboutItem = (item: PublicBusinessCatalogItem) => ({
    name: item.name,
    ...(item.description ? { description: summarizeText(item.description, 200) } : {}),
    ...(safeHttpUrl(item.image_url) ? { image: safeHttpUrl(item.image_url) } : {}),
  });
  const dishes = FOOD_PLACES.has(businessType) ? sold.filter((item) => item.kind === 'menu_item') : [];
  const offerFor = (item: PublicBusinessCatalogItem) => ({
    ...offerOf(item, pickup(item), mainUrl),
    itemOffered: { '@type': item.kind === 'product' || item.kind === 'menu_item' ? 'Product' : 'Service', ...aboutItem(item) },
  });
  const offerGroups = inGroups(sold.filter((item) => !dishes.includes(item)));
  // One list where the owner made no groups, as it always was; else a list in each group.
  const offers = offerGroups.length > 1
    ? offerGroups.map((group) => ({ '@type': 'OfferCatalog', name: group.name ?? 'More', itemListElement: group.items.map(offerFor) }))
    : (offerGroups[0]?.items ?? []).map(offerFor);
  const menuId = `${mainUrl}#menu`;
  const dish = (item: PublicBusinessCatalogItem) => ({ '@type': 'MenuItem', ...aboutItem(item), offers: offerOf(item, pickup(item), mainUrl) });
  const menuSections = inGroups(dishes);
  const menu = dishes.length ? {
    '@type': 'Menu',
    '@id': menuId,
    name: `${business.name} menu`,
    url: mainUrl,
    ...(menuSections.length > 1 || menuSections[0].name
      ? { hasMenuSection: menuSections.map((section) => ({ '@type': 'MenuSection', name: section.name ?? 'More', hasMenuItem: section.items.map(dish) })) }
      : { hasMenuItem: dishes.map(dish) }),
  } : null;

  const ratingCount = Number(data.review_summary?.review_count ?? business.review_count ?? 0);
  const ratingValue = Number(data.review_summary?.average_rating ?? business.average_rating ?? 0);

  const credentials = (data.trust_lines || [])
    .filter((line) => line.text && line.state !== 'expired' && line.state !== 'revoked')
    .map((line) => ({
      '@type': 'EducationalOccupationalCredential',
      credentialCategory: line.kind || 'official_record',
      name: line.text,
      ...(line.source_label ? { recognizedBy: { '@type': 'Organization', name: line.source_label } } : {}),
    }));

  const breadcrumbs = [
    { name: 'Pantopus', url: SITE_URL },
    { name: 'Businesses', url: `${SITE_URL}/businesses` },
    { name: business.name, url: mainUrl },
    ...(canonicalSlug && subpage?.title ? [{ name: subpage.title, url: canonicalUrl }] : []),
  ];

  const description = summarizeText(
    business.tagline || profile.description || business.bio || '',
    300,
    `${business.name}${place ? ` in ${place}` : ''} on Pantopus.`,
  );

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': canonicalUrl,
        url: canonicalUrl,
        name: canonicalSlug && subpage?.title ? `${subpage.title} — ${business.name}` : business.name,
        description,
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
        mainEntity: { '@id': `${mainUrl}#business` },
        breadcrumb: { '@id': `${canonicalUrl}#breadcrumb` },
      },
      {
        '@type': businessType,
        '@id': `${mainUrl}#business`,
        name: business.name,
        url: mainUrl,
        description,
        image: [...new Set(images)],
        ...(safeHttpUrl(business.profile_picture_url) ? { logo: safeHttpUrl(business.profile_picture_url) } : {}),
        ...(profile.public_phone || primaryLoc?.phone ? { telephone: profile.public_phone || primaryLoc?.phone } : {}),
        ...(profile.public_email || primaryLoc?.email ? { email: profile.public_email || primaryLoc?.email } : {}),
        ...(sameAs.length ? { sameAs: [...new Set(sameAs)] } : {}),
        ...(address ? { address } : {}),
        ...(geo ? { geo } : {}),
        ...(place ? { areaServed: { '@type': 'Place', name: place } } : {}),
        ...(hoursSpec.length ? { openingHoursSpecification: hoursSpec } : {}),
        ...(offers.length
          ? {
              hasOfferCatalog: {
                '@type': 'OfferCatalog',
                name: `${business.name} services and catalog`,
                itemListElement: offers,
              },
            }
          : {}),
        ...(menu ? { hasMenu: { '@id': menuId } } : {}),
        ...(sold.some((item) => pickup(item) === 'InStock')
          ? {
              potentialAction: {
                '@type': 'OrderAction',
                target: { '@type': 'EntryPoint', urlTemplate: `${mainUrl}?order=1` },
                deliveryMethod: 'https://schema.org/OnSitePickup',
              },
            }
          : {}),
        ...(ratingCount > 0 && ratingValue > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: Number(ratingValue.toFixed(2)),
                reviewCount: ratingCount,
                bestRating: 5,
                worstRating: 1,
              },
            }
          : {}),
        ...(credentials.length ? { hasCredential: credentials } : {}),
        ...(profile.categories?.length ? { knowsAbout: profile.categories.map(formatCategoryLabel) } : {}),
      },
      ...(menu ? [menu] : []),
      {
        '@type': 'BreadcrumbList',
        '@id': `${canonicalUrl}#breadcrumb`,
        itemListElement: breadcrumbs.map((step, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: step.name,
          item: step.url,
        })),
      },
    ],
  };
}
