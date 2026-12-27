import type { MetadataRoute } from 'next';
import { API_BASE_URL } from '@pantopus/utils';
import { isLaunchCutPath, launchFeatures } from '@/lib/featureFlags';
import { fetchPublicCardDesigns, openOccasions, openThankYou, publicShelvesOn } from '@/lib/publicShare';
import { businessPath, fetchBusinessSitemap } from '@/lib/site/business';
import { EXPLORE_PATH, fetchDirectoryPlaces, placePath } from '@/lib/site/directory';
import { GUIDE_PAGES } from '@/lib/site/guidePages';
import { GUIDES } from '@/lib/site/guides';
import {
  fetchNewsSitemap,
  isNewsPagePath,
  newsHubOf,
  newsStatePath,
  newsStoryImagePath,
  newsStoryWhereOf,
} from '@/lib/site/news';
import { fetchSearchPages } from '@/lib/site/publicListing';
import { PILLAR_PAGES } from '@/lib/site/pillarPages';
import { absoluteMediaUrl } from '@/lib/publicShare';
import { publicReadLimit } from '@/lib/publicReadLimit';

// The pages search engines may read, at the address every page's canonical link uses. robots.ts points to this file
// in production only; staging and local builds tell search engines to stay out, whatever is listed here.
//
// The county and city pages come from the backend's list (backend/services/countyGuide), kept an hour, so a release is listed
// within the hour. Built per request so a backend that can't answer leaves the county pages out of one answer only.
export const dynamic = 'force-dynamic';

const SITE_URL = 'https://pantopus.com';

// Public pages anyone can read, signed in or not (robots.ts keeps the private paths out).
const PUBLIC_PAGES = [
  '/', '/start', '/tax-check', '/cards', '/news', '/businesses', '/businesses/explore', '/list-your-business', '/crew-day', '/download', '/pricing', '/help', '/register', '/login',
  '/verify-claim', '/verify-residency',
  '/about', '/about/data-sources', '/contact', '/privacy', '/terms', '/child-safety', '/delete-account',
];

// The day each guide's facts were last read again (its own `checked` date, printed on the page): a "last changed" date
// the site can state truthfully, as is a news page's `updated_at` (newsPages below). Other pages carry none; a date
// that only says "today" teaches a search engine to ignore the field.
const GUIDE_CHECKED = new Map(GUIDES.map((guide) => [`/guides/${guide.slug}`, guide.checked]));

type GuideIndex = {
  states: { slug: string }[];
  counties: { state: string; slug: string }[];
  cities?: { state: string; county: string; slug: string }[];
};

async function countyPages(): Promise<string[]> {
  try {
    const edgeSecret = process.env.EDGE_PROXY_SECRET;
    const headers: Record<string, string> = edgeSecret
      ? { Accept: 'application/json', 'x-pantopus-edge': edgeSecret }
      : { Accept: 'application/json' };
    const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/public/county-guide`, {
      next: { revalidate: 3600 },
      signal: publicReadLimit(),
      headers,
    });
    if (!res.ok) return [];
    const index = (await res.json()) as GuideIndex;
    if (!index?.states?.length) return [];
    return [
      '/property-records',
      ...index.states.map((state) => `/property-records/${state.slug}`),
      ...index.counties.map((county) => `/property-records/${county.state}/${county.slug}`),
      ...(index.cities || []).map((city) => `/property-records/${city.state}/${city.county}/${city.slug}`),
    ];
  } catch {
    return [];
  }
}

// Every Christmas card's page, the page of all of them and, with the shelves on, each collection's: from the one answer /cards itself
// reads (cached a minute), never a call per card. The backend answers 404 while Christmas cards are off.
// A card's entry names its picture too, so the card can be found in a picture search.
async function cardPages(): Promise<{ paths: string[]; pictures: Map<string, string> }> {
  const { data } = await fetchPublicCardDesigns();
  if (!data?.designs?.length) return { paths: [], pictures: new Map() };
  // Thank-you cards (Wave 5): a collection's pages and its cards' pages only while the server lists it as open.
  const thanks = openThankYou(data);
  const collections = [
    ...(publicShelvesOn(data) ? (data.collections ?? []).map((c) => `/cards/collection/${c.slug}`) : []),
    ...thanks.collections.map((c) => `/cards/collection/${c.slug}`),
  ];
  const cards = [...data.designs, ...thanks.designs].filter((d) => d.slug);
  // Another day's cards (New Year's) are made on one page, there while they can be sent.
  const occasions = launchFeatures.cardTable ? openOccasions(data) : [];
  return {
    paths: ['/cards/christmas', ...occasions.map((o) => `/cards/${o.slug}`), ...cards.map((d) => `/cards/${d.slug}`), ...collections],
    pictures: new Map([
      ...occasions.map((o): [string, string] => [`/cards/${o.slug}`, `${SITE_URL}/holiday-cards/${o.designs[0].id}.jpg`]),
      ...cards.map((d): [string, string] => [`/cards/${d.slug}`, `${SITE_URL}/holiday-cards/${d.id}.jpg`]),
    ]),
  };
}

// The local news pages (Around you): every story whose brief is ready, each indexable place hub, and each state news
// hub, from the backend's one list (kept ten minutes), never a call per story. Only indexable hubs are submitted (never
// a noindex hub), and a state only when one of its places has a hub: /news/<state> answers 404 for any other state.
// Story entries carry their share card image URL too.
async function newsPages(): Promise<{ paths: string[]; changed: Map<string, string>; pictures: Map<string, string> }> {
  const data = await fetchNewsSitemap();
  if (!data) return { paths: [], changed: new Map(), pictures: new Map() };

  const indexableHubs = data.hubs.filter(
    (entry) => typeof entry?.path === 'string' && isNewsPagePath(entry.path) && entry.indexable !== false,
  );
  const stories = data.stories.filter((entry) => typeof entry?.path === 'string' && isNewsPagePath(entry.path));

  const changed = new Map<string, string>();
  const pictures = new Map<string, string>();
  const stateLatest = new Map<string, string>();

  const bumpState = (stateCode: string, iso: string | undefined) => {
    const ms = iso ? Date.parse(iso) : Number.NaN;
    if (!Number.isFinite(ms)) {
      if (!stateLatest.has(stateCode)) stateLatest.set(stateCode, '');
      return;
    }
    const prev = stateLatest.get(stateCode);
    if (!prev || ms > Date.parse(prev)) stateLatest.set(stateCode, iso as string);
  };

  for (const hub of indexableHubs) {
    if (Number.isFinite(Date.parse(hub.updated_at))) changed.set(hub.path, hub.updated_at);
    const parsed = newsHubOf(hub.path);
    if (parsed) bumpState(parsed.state.code, hub.updated_at);
  }

  for (const story of stories) {
    if (Number.isFinite(Date.parse(story.updated_at))) changed.set(story.path, story.updated_at);
    const where = newsStoryWhereOf(story.path);
    if (where) {
      pictures.set(story.path, `${SITE_URL}${newsStoryImagePath(where)}`);
    }
  }

  const statePaths: string[] = [];
  for (const [code, updated] of stateLatest.entries()) {
    const path = newsStatePath(code);
    statePaths.push(path);
    if (updated) changed.set(path, updated);
  }

  return {
    paths: [...statePaths, ...indexableHubs.map((entry) => entry.path), ...stories.map((entry) => entry.path)],
    changed,
    pictures,
  };
}

// Published local business pages (/b/<username> and published sub-pages /b/<username>/<slug>), from one cached call.
async function businessPages(): Promise<{ paths: string[]; changed: Map<string, string>; pictures: Map<string, string> }> {
  const entries = await fetchBusinessSitemap();
  if (!entries.length) return { paths: [], changed: new Map(), pictures: new Map() };
  const paths: string[] = [];
  const changed = new Map<string, string>();
  const pictures = new Map<string, string>();
  for (const entry of entries) {
    if (!entry?.username) continue;
    const basePath = businessPath(entry.username);
    paths.push(basePath);
    if (entry.updated_at && Number.isFinite(Date.parse(entry.updated_at))) {
      changed.set(basePath, entry.updated_at);
    }
    pictures.set(basePath, `${SITE_URL}/api/og/business?u=${encodeURIComponent(entry.username)}`);
    for (const sub of entry.pages ?? []) {
      if (!sub?.slug) continue;
      const subPath = businessPath(entry.username, sub.slug);
      paths.push(subPath);
      if (sub.updated_at && Number.isFinite(Date.parse(sub.updated_at))) {
        changed.set(subPath, sub.updated_at);
      }
    }
  }
  return { paths, changed, pictures };
}

// The directory's place pages (/businesses/explore/portland-or, and one per kind of business there), only where enough
// businesses fill them: from one cached answer, and none at all while the directory is switched off.
async function directoryPages(): Promise<string[]> {
  if (isLaunchCutPath(EXPLORE_PATH)) return [];
  const { data } = await fetchDirectoryPlaces();
  return (data?.places ?? []).flatMap((place) => [
    placePath(place.slug),
    ...place.categories.map((category) => placePath(place.slug, category.key)),
  ]);
}

// The listings and open tasks the server lets a search engine hold (never one that names an address, a private match or a
// sold one), from one cached answer; none while the Marketplace or Gigs is off.
async function listedPages(): Promise<{ paths: string[]; pictures: Map<string, string> }> {
  const { listings, gigs } = await fetchSearchPages();
  const pictures = new Map<string, string>();
  for (const { path, photo } of listings) {
    const url = absoluteMediaUrl(photo);
    if (url) pictures.set(path, url);
  }
  return { paths: [...listings, ...gigs].map((page) => page.path), pictures };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [cards, counties, news, businesses, directory, listed] = await Promise.all([
    cardPages(),
    countyPages(),
    newsPages(),
    businessPages(),
    directoryPages(),
    listedPages(),
  ]);
  const pages = [
    ...PUBLIC_PAGES,
    ...PILLAR_PAGES.map((page) => page.path),
    ...GUIDE_PAGES.map((page) => page.path),
    ...cards.paths,
    ...counties,
    ...news.paths,
    ...businesses.paths,
    ...directory,
    ...listed.paths,
  ];
  // A page listed twice (a pillar page also named in PUBLIC_PAGES) is listed once; a switched-off feature's pages,
  // which redirect home, not at all.
  return [...new Set(pages)]
    .filter((path) => !isLaunchCutPath(path))
    .map((path) => {
      const changed = GUIDE_CHECKED.get(path) ?? news.changed.get(path) ?? businesses.changed.get(path);
      const picture = cards.pictures.get(path) ?? news.pictures.get(path) ?? businesses.pictures.get(path) ?? listed.pictures.get(path);
      return { url: `${SITE_URL}${path}`, ...(changed ? { lastModified: changed } : {}), ...(picture ? { images: [picture] } : {}) };
    });
}
