// ─────────────────────────────────────────────────────────────────────────────
// The public local news pages (Around you Magazine, founder 2026-12-02): /news, a place's page /news/<state>/<city>
// (a state's own stories under the city 'statewide') and a story's page /news/<state>/<city>/<slug>, which /posts/<id>
// also draws for the story's post. Their data is the backend's public news answers (CONTRACT §3.4: no sign-in, only
// briefs that are ready), read on the server; their addresses, tags and structured data are built here from it.
// ─────────────────────────────────────────────────────────────────────────────

import { cache } from 'react';
import type { Metadata } from 'next';
import type { PublicNewsHub, PublicNewsSitemap, PublicNewsStory, StoryActionItem, StoryCard } from '@pantopus/api';
import { API_BASE_URL, US_STATES, buildPostAppUrl } from '@pantopus/utils';
import { buildShareMetadata, summarizeText, type PublicFetchResult } from '@/lib/publicShare';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from './jsonLd';
import { publicReadLimit } from '@/lib/publicReadLimit';

const API = API_BASE_URL.replace(/\/+$/, '');

export const NEWS_PATH = '/news';
/** The city part of a state's own stories and of the state's page. */
export const STATEWIDE = 'statewide';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A page cursor as the server hands it out (`next`): a time or an opaque token, never more. */
const CURSOR = /^[A-Za-z0-9._:+=-]{1,200}$/;

export interface NewsState {
  /** Lowercase, as in the address: "wa". */
  code: string;
  /** "Washington" */
  name: string;
}

/** A state in an address ("wa"), or null for anything that isn't one. */
export function newsState(code: string): NewsState | null {
  if (!/^[a-z]{2}$/.test(code)) return null;
  const state = US_STATES.find((entry) => entry.code === code.toUpperCase());
  return state ? { code, name: state.name } : null;
}

/** A city or story part of an address: lowercase words joined by hyphens. */
export function isNewsSlug(value: string): boolean {
  return value.length <= 160 && SLUG.test(value);
}

/** A `?before=` value worth asking the server about; null when there is none, false when it can't be one. */
export function newsCursor(value: string | string[] | undefined): string | null | false {
  if (value === undefined) return null;
  const one = Array.isArray(value) ? value[0] : value;
  return one && CURSOR.test(one) ? one : false;
}

export const newsStatePath = (state: string) => `${NEWS_PATH}/${state}`;
export const newsHubPath = (state: string, city: string) => `${NEWS_PATH}/${state}/${city}`;
export const newsStoryPath = (state: string, city: string, slug: string) => `${NEWS_PATH}/${state}/${city}/${slug}`;
export const newsStateSlug = (state: NewsState) => state.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Where a story's page is: its state, its place's part of the address, its slug, its path and its canonical link. */
export interface NewsStoryWhere {
  state: NewsState;
  city: string;
  slug: string;
  path: string;
  canonical: string;
}

export function newsStoryWhere(state: NewsState, city: string, slug: string): NewsStoryWhere {
  const path = newsStoryPath(state.code, city, slug);
  return { state, city, slug, path, canonical: `${SITE_URL}${path}` };
}

/** The story page an address names (https://pantopus.com/news/wa/vancouver/<slug>, or its path), or null. */
export function newsStoryWhereOf(url: string | null | undefined): NewsStoryWhere | null {
  if (!url) return null;
  let path: string;
  try {
    path = new URL(url, SITE_URL).pathname;
  } catch {
    return null;
  }
  const match = /^\/news\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  const state = newsState(match[1]);
  return state && isNewsSlug(match[2]) && isNewsSlug(match[3]) ? newsStoryWhere(state, match[2], match[3]) : null;
}

/** The story page of an answer: the server's canonical link, else the story's share link. */
export function newsStoryWhereOfAnswer(data: PublicNewsStory): NewsStoryWhere | null {
  return newsStoryWhereOf(data.canonical_url) ?? newsStoryWhereOf(data.story.share_url);
}

/** A place page's address parts (/news/wa/vancouver), or null. */
export function newsHubOf(path: string): { state: NewsState; city: string } | null {
  const match = /^\/news\/([^/]+)\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  const state = newsState(match[1]);
  return state && isNewsSlug(match[2]) ? { state, city: match[2] } : null;
}

/** Whether a path is one of the news pages (a place's or a story's), for anything read from the server's list. */
export function isNewsPagePath(path: string): boolean {
  return Boolean(newsHubOf(path) || newsStoryWhereOf(path));
}

const titleOfSlug = (slug: string) =>
  slug.split('-').filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

const slugOf = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** The town in a place label ("Vancouver" from "Vancouver, WA"). */
export const townOfLabel = (label: string | null | undefined) => (label ?? '').split(',')[0].trim();

/**
 * A place page's name from its address: the story's own town when it is that place ("Vancouver"), else the address's
 * words ("battle-ground" → "Battle Ground"); 'statewide' is the state.
 */
export function placeName(state: NewsState, city: string, label?: string | null): string {
  if (city === STATEWIDE) return state.name;
  const town = townOfLabel(label);
  return town && slugOf(town) === city ? town : titleOfSlug(city);
}

/** A place page as the /news page lists it: "Vancouver, WA", or the state's name for its own page. */
export function hubLinkOf(path: string, label?: string | null): { path: string; state: NewsState; city: string; name: string } | null {
  const hub = newsHubOf(path);
  if (!hub) return null;
  const name = hub.city === STATEWIDE ? hub.state.name : label?.trim() || `${titleOfSlug(hub.city)}, ${hub.state.code.toUpperCase()}`;
  return { path: newsHubPath(hub.state.code, hub.city), ...hub, name };
}

// ── Reads (the backend's public answers, kept a minute like the other public pages) ──────────────────────────────

/**
 * The web's own server reading the public news: one read serves every visitor for a minute, so it carries the edge
 * secret and no visitor's address, and the public limit (per visitor) doesn't count the web's server
 * (backend/middleware/edgeClientIp.js). Server only: the secret is never in a browser's bundle.
 */
function newsReadHeaders(): Record<string, string> {
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  return edgeSecret ? { Accept: 'application/json', 'x-pantopus-edge': edgeSecret } : { Accept: 'application/json' };
}

async function fetchNewsJson<T>(path: string, revalidate = 60): Promise<PublicFetchResult<T>> {
  try {
    const response = await fetch(`${API}${path}`, { next: { revalidate }, signal: publicReadLimit(), headers: newsReadHeaders() });
    if (!response.ok) return { data: null, status: response.status };
    return { data: (await response.json()) as T, status: response.status };
  } catch {
    return { data: null, status: 500 };
  }
}

function isStoryAnswer(data: unknown): data is PublicNewsStory {
  const answer = data as PublicNewsStory | null;
  return Boolean(answer?.story?.id && answer.story.headline && answer.brief && Array.isArray(answer.sources));
}

/**
 * A story's page: null when the server has none at that address (404: no such story, or its brief isn't ready). Any
 * other failure throws, so a page rebuilt while the backend is down keeps its last copy.
 */
export const fetchNewsStory = cache(async (state: string, city: string, slug: string): Promise<PublicNewsStory | null> => {
  const result = await fetchNewsJson<PublicNewsStory>(`/api/public/news/story/${state}/${city}/${slug}`);
  if (result.status === 404) return null;
  if (!isStoryAnswer(result.data)) throw new Error(`The public news story answered ${result.status}`);
  return result.data;
});

/**
 * The story whose post this is (/posts/<id>), or null: the post is no story's, its brief isn't ready, or the server
 * didn't answer. The post page then draws the post as it always has.
 */
export const fetchNewsStoryByPost = cache(async (postId: string): Promise<PublicNewsStory | null> => {
  if (!POST_ID.test(postId)) return null;
  const result = await fetchNewsJson<PublicNewsStory>(`/api/public/news/by-post/${encodeURIComponent(postId)}`);
  return isStoryAnswer(result.data) ? result.data : null;
});

/** A place's page (`before`: the page after that cursor); null while the place has fewer than three ready briefs. */
export const fetchNewsHub = cache(async (state: string, city: string, before: string | null): Promise<PublicNewsHub | null> => {
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  const result = await fetchNewsJson<PublicNewsHub>(`/api/public/news/${state}/${city}${query}`);
  // 404: no page for the place; 400: a cursor the server can't read (a made-up ?before=).
  if (result.status === 404 || result.status === 400) return null;
  if (!result.data || !Array.isArray(result.data.stories)) throw new Error(`The public news place answered ${result.status}`);
  return result.data;
});

/**
 * Every story page and every place page that may be indexed, from the backend's one list (kept ten minutes): the
 * sitemap, the /news page's places and the breadcrumbs read it, never a call per story. Null when it can't be read.
 */
export const fetchNewsSitemap = cache(async (): Promise<PublicNewsSitemap | null> => {
  const { data } = await fetchNewsJson<PublicNewsSitemap>('/api/public/news/sitemap', 600);
  return Array.isArray(data?.stories) && Array.isArray(data?.hubs) ? data : null;
});

/** The place pages in the list, by path; null when the list couldn't be read (every place is then linked). */
export function hubPathsOf(sitemap: PublicNewsSitemap | null): Set<string> | null {
  return sitemap ? new Set(sitemap.hubs.map((hub) => hub.path.replace(/\/+$/, ''))) : null;
}

/** Two-letter lowercase state codes that have at least one public news hub (for linking /news/<state>). */
export function stateCodesOf(sitemap: PublicNewsSitemap | null): Set<string> | null {
  if (!sitemap) return null;
  const codes = new Set<string>();
  for (const hub of sitemap.hubs) {
    const parsed = newsHubOf(hub.path);
    if (parsed) codes.add(parsed.state.code);
  }
  return codes;
}

// ── Breadcrumbs ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A breadcrumb step; `path` is null for a place without its own page yet. */
export interface NewsCrumb {
  name: string;
  path: string | null;
}

const linked = (path: string, hubs: Set<string> | null) => (!hubs || hubs.has(path) ? path : null);

function stateHubLink(stateCode: string, hubs: Set<string> | null): string | null {
  if (!hubs) return newsStatePath(stateCode);
  const prefix = `${NEWS_PATH}/${stateCode}/`;
  for (const path of hubs) {
    if (path.startsWith(prefix)) return newsStatePath(stateCode);
  }
  return null;
}

/** Home › News › Washington › Vancouver: a story's place, each step linked when its page exists. */
export function storyCrumbs(where: NewsStoryWhere, story: Pick<StoryCard, 'place_label'>, hubs: Set<string> | null): NewsCrumb[] {
  const crumbs: NewsCrumb[] = [
    { name: 'Home', path: '/' },
    { name: 'News', path: NEWS_PATH },
    { name: where.state.name, path: stateHubLink(where.state.code, hubs) },
  ];
  if (where.city !== STATEWIDE) {
    crumbs.push({ name: placeName(where.state, where.city, story.place_label), path: linked(newsHubPath(where.state.code, where.city), hubs) });
  }
  return crumbs;
}

/** Home › News › Washington › Vancouver for a place's own page (the last step is the page itself). */
export function hubCrumbs(state: NewsState, city: string, placeLabel: string, hubs: Set<string> | null): NewsCrumb[] {
  const crumbs: NewsCrumb[] = [{ name: 'Home', path: '/' }, { name: 'News', path: NEWS_PATH }];
  if (city === STATEWIDE) {
    return [
      ...crumbs,
      { name: state.name, path: stateHubLink(state.code, hubs) },
      { name: `Across ${state.name}`, path: newsHubPath(state.code, STATEWIDE) },
    ];
  }
  return [
    ...crumbs,
    { name: state.name, path: stateHubLink(state.code, hubs) },
    { name: placeName(state, city, placeLabel), path: newsHubPath(state.code, city) },
  ];
}

/** Home › News › Washington for a state's own news hub page. */
export function stateCrumbs(state: NewsState): NewsCrumb[] {
  return [
    { name: 'Home', path: '/' },
    { name: 'News', path: NEWS_PATH },
    { name: state.name, path: newsStatePath(state.code) },
  ];
}

/** The breadcrumb's structured data: the linked steps ("Pantopus" for Home) and the page itself last. */
function breadcrumbNode(id: string, crumbs: NewsCrumb[], page: { name: string; url: string } | null) {
  const steps = crumbs
    .filter((crumb): crumb is { name: string; path: string } => crumb.path !== null)
    .map((crumb) => ({ name: crumb.path === '/' ? 'Pantopus' : crumb.name, url: `${SITE_URL}${crumb.path === '/' ? '' : crumb.path}` }));
  const all = page && steps[steps.length - 1]?.url !== page.url ? [...steps, page] : steps;
  return {
    '@type': 'BreadcrumbList',
    '@id': id,
    itemListElement: all.map((step, i) => ({ '@type': 'ListItem', position: i + 1, name: step.name, item: step.url })),
  };
}

// ── A story's page: tags and structured data ─────────────────────────────────────────────────────────────────────

const OG_SIZE = { width: 1200, height: 630 };

/** The story's share picture (/api/og/news, validated there against the same public answer). */
export const newsStoryImagePath = (where: NewsStoryWhere) => `/api/og/news?story=${where.state.code}/${where.city}/${where.slug}`;

/** The story's own words for a search result: its dek, else the first line of In 15 Seconds. */
export function newsStoryDescription(data: PublicNewsStory): string {
  // The brief's own lines say more than a dek that only names the outlets ("KXAN covers this story in Austin area"):
  // In 15 Seconds without its [n] marks, else the dek, else the headline.
  const lines = (data.brief?.in_15_seconds ?? [])
    .map((line) => line.replace(/\s*\[\d+\]/g, '').replace(/\s+([.,;:!?])/g, '$1').trim())
    .filter((line) => line.length > 12);
  const fromBrief = lines.join(' ');
  return summarizeText(fromBrief.length >= 60 ? fromBrief : data.story.dek || fromBrief || data.story.headline, 155);
}

/** A title for a search result: the headline cut near `max` characters at a word ("…"), the full one stays in the page. */
export function newsTitleOf(headline: string, max = 62): string {
  if (headline.length <= max) return headline;
  const cut = headline.slice(0, max);
  const at = cut.lastIndexOf(' ');
  const floor = Math.max(24, Math.floor(max * 0.58));
  return `${(at > floor ? cut.slice(0, at) : cut).replace(/[\s,;:.–—-]+$/u, '')}…`;
}

/**
 * Local-search-optimized `<title>` for a story page: appends the place name ("— Vancouver, WA") when the headline
 * doesn't already name the town or place, keeping total length crisp before " | Pantopus".
 */
export function newsSeoTitle(headline: string, placeLabel?: string | null): string {
  const place = (placeLabel ?? '').trim();
  const town = townOfLabel(place);
  if (!place) return `${newsTitleOf(headline)} | Pantopus`;
  const lower = headline.toLowerCase();
  const alreadyNamed = (town.length >= 3 && lower.includes(town.toLowerCase())) || lower.includes(place.toLowerCase());
  if (alreadyNamed) return `${newsTitleOf(headline)} | Pantopus`;
  const suffix = ` — ${place}`;
  const budget = Math.max(36, 68 - suffix.length);
  return `${newsTitleOf(headline, budget)}${suffix} | Pantopus`;
}

/** The share pictures of a story in the shapes Google asks for with an article (16:9, 4:3, 1:1). */
export const newsStoryImages = (where: NewsStoryWhere) => ['16x9', '4x3', '1x1']
  .map((ratio) => `${SITE_URL}${newsStoryImagePath(where)}&ratio=${ratio}`);

/**
 * The story's own pictures (CONTRACT §7b: the article's `image` is its picture): the outlets' https addresses the page
 * shows them from, first picture first. Empty for a story without one.
 */
export function newsStoryPhotos(story: StoryCard): string[] {
  const urls = [story.thumbnail?.url, ...(story.hero.kind === 'licensed_media' ? story.hero.items.map((item) => item.url) : [])];
  return [...new Set(urls.map((url) => safeHttpUrl(url)).filter((url): url is string => Boolean(url?.startsWith('https://'))))];
}

/** A road closure's page stops being found once the closure is over. */
function closureEnds(data: PublicNewsStory): string | null {
  const action = data.brief?.action_item ?? data.story.action_item;
  if (action?.kind !== 'closure' || !action.ends_at) return null;
  const at = new Date(action.ends_at);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The in-app Story Reader's address, which the app buttons and Safari's banner open. */
export const storyAppPath = (storyId: string) => `/app/today/around/${encodeURIComponent(storyId)}`;

/**
 * A story page's tags (also /posts/<id> of the story's post, whose canonical link is the story's /news page): the
 * headline as the title, its dek, index and follow, an article share card with its own picture.
 */
export function newsStoryMetadata(data: PublicNewsStory, where: NewsStoryWhere): Metadata {
  const { story } = data;
  const description = newsStoryDescription(data);
  const image = newsStoryImagePath(where);
  const alt = `${story.headline}. A Pantopus Brief about ${story.place_label}.`;
  const base = buildShareMetadata({
    title: story.headline,
    description,
    path: where.path,
    image,
    // Safari's app banner opens the story's post, a link every store app routes (CONTRACT §3.6).
    appArgument: buildPostAppUrl(story.post_id),
  });
  const hubFeedUrl = `${SITE_URL}${newsHubPath(where.state.code, where.city)}/feed.xml`;
  return {
    ...base,
    title: { absolute: newsSeoTitle(story.headline, story.place_label) },
    alternates: {
      ...base.alternates,
      types: {
        'application/rss+xml': [
          { url: hubFeedUrl, title: `${story.place_label} Local News — Pantopus` },
          { url: `${SITE_URL}/news/feed.xml`, title: 'Pantopus Local News' },
        ],
      },
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true, follow: true, 'max-image-preview': 'large',
        ...(closureEnds(data) ? { unavailable_after: closureEnds(data) as string } : {}),
      },
    },
    openGraph: {
      type: 'article',
      url: where.canonical,
      siteName: 'Pantopus',
      locale: 'en_US',
      title: story.headline,
      description,
      publishedTime: story.published_at,
      modifiedTime: newsStoryModified(data),
      section: story.topic_label,
      images: [{ url: image, ...OG_SIZE, alt }],
    },
    twitter: { card: 'summary_large_image', title: story.headline, description, images: [{ url: image, alt }] },
  };
}

/** The site, once in a page's graph, for its pages to be part of by its @id. */
const WEBSITE_NODE = {
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  url: SITE_URL,
  name: 'Pantopus',
  alternateName: ['Pantopus', 'pantopus.com', 'Pantopus News'],
  publisher: { '@id': ORGANIZATION_ID },
};

/** Pantopus as publisher and NewsMediaOrganization, once in a page's graph, for every node to reference by @id. */
const ORGANIZATION_NODE = {
  '@type': ['Organization', 'NewsMediaOrganization'],
  '@id': ORGANIZATION_ID,
  name: 'Pantopus',
  legalName: 'Pantopus, Inc.',
  url: SITE_URL,
  logo: { '@type': 'ImageObject', url: `${SITE_URL}/icon-512.png`, width: 512, height: 512 },
  publishingPrinciples: `${SITE_URL}/news#how-briefs-work`,
  correctionsPolicy: `${SITE_URL}/contact`,
  masthead: `${SITE_URL}/about`,
  areaServed: { '@type': 'Country', name: 'United States' },
};

/** "2026-12-20" in the event's own time zone, for an all-day event. */
function localDay(iso: string, timeZone: string): string {
  const at = new Date(iso);
  try {
    return at.toLocaleDateString('en-CA', { timeZone });
  } catch {
    return iso.slice(0, 10);
  }
}

/** An event or a public hearing the story asks people to: its own node in the page's graph. */
/** "2026-12-12T18:30:00-08:00": an instant in the event's own time zone, as Google prefers for an event. */
function isoInZone(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      second: '2-digit', timeZoneName: 'longOffset',
    }).formatToParts(at).map((part) => [part.type, part.value]));
    const offset = String(parts.timeZoneName ?? '').replace('GMT', '') || '+00:00';
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
  } catch {
    return iso;
  }
}

function eventNode(item: StoryActionItem, story: StoryCard, url: string, image: string) {
  const online = /^online$/i.test(item.place_label?.trim() ?? '');
  const day = (iso: string) => (item.all_day ? localDay(iso, item.timezone) : isoInZone(iso, item.timezone));
  return {
    '@type': 'Event',
    '@id': `${url}#event`,
    name: item.title,
    startDate: day(item.starts_at),
    ...(item.ends_at ? { endDate: day(item.ends_at) } : {}),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: online ? 'https://schema.org/OnlineEventAttendanceMode' : 'https://schema.org/OfflineEventAttendanceMode',
    // A public place by its name, in its town: never a home.
    location: online
      ? { '@type': 'VirtualLocation', url: safeHttpUrl(item.url) ?? url }
      : { '@type': 'Place', name: item.place_label?.trim() || story.place_label, address: story.place_label },
    ...(item.detail ? { description: item.detail } : {}),
    ...(safeHttpUrl(item.url) ? { url: safeHttpUrl(item.url) } : {}),
    image: [image],
    subjectOf: { '@id': `${url}#article` },
  };
}

// The server's own structured data (`json_ld`) names the web address it was configured with (the rig's, staging's), so
// nothing that can hold an address is taken from it: only plain words and figures this page doesn't build itself, and
// the place (its name and point) below.
const SERVER_FIELDS = ['keywords', 'dateline', 'wordCount', 'genre'] as const;

const plain = (value: unknown) =>
  typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
  || (Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === 'string'));

function serverFields(ld: Record<string, unknown> | null): Record<string, unknown> {
  if (!ld || typeof ld !== 'object' || ld['@type'] !== 'NewsArticle') return {};
  return Object.fromEntries(SERVER_FIELDS.filter((key) => plain(ld[key])).map((key) => [key, ld[key]]));
}

/** Where the story is: the server's place (a street, a park: never a home) with PostalAddress & geo when present. */
function contentLocation(data: PublicNewsStory, where: NewsStoryWhere) {
  const place = data.json_ld?.contentLocation as { '@type'?: unknown; name?: unknown; geo?: { latitude?: unknown; longitude?: unknown } } | undefined;
  const placeText = place && place['@type'] === 'Place' && typeof place.name === 'string' && place.name.trim()
    ? place.name.trim()
    : data.story.place_label;
  const latitude = Number(place?.geo?.latitude);
  const longitude = Number(place?.geo?.longitude);
  const point = Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  const town = where.city === STATEWIDE ? null : placeName(where.state, where.city, data.story.place_label);
  return {
    '@type': 'Place',
    name: placeText,
    address: {
      '@type': 'PostalAddress',
      ...(town ? { addressLocality: town } : {}),
      addressRegion: where.state.code.toUpperCase(),
      addressCountry: 'US',
    },
    ...(point ? { geo: { '@type': 'GeoCoordinates', latitude, longitude } } : {}),
  };
}

/** Count visible brief words on the web side too, so older servers still produce wordCount. */
function storyWordCount(data: PublicNewsStory): number {
  const parts: string[] = [data.story.headline, data.story.dek ?? ''];
  if (data.brief?.in_15_seconds?.length) parts.push(...data.brief.in_15_seconds);
  if (data.brief?.sections?.length) {
    for (const sec of data.brief.sections) {
      if (sec.heading) parts.push(sec.heading);
      if (sec.paragraphs?.length) parts.push(...sec.paragraphs);
    }
  }
  const clean = parts.join(' ').replace(/\[\d{1,3}\]/g, ' ').trim();
  return clean ? clean.split(/\s+/).filter(Boolean).length : 0;
}

/** Local keywords built from the story's own place, state and topic. */
function storyKeywords(data: PublicNewsStory, where: NewsStoryWhere): string[] {
  const town = where.city === STATEWIDE ? null : placeName(where.state, where.city, data.story.place_label);
  const items = [
    data.story.place_label,
    town,
    where.state.name,
    data.story.topic_label,
    town ? `${town} local news` : `${where.state.name} news`,
    'local news',
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return [...new Set(items)];
}

/**
 * When the page last changed: the story's `updated_at`, or the server's later `dateModified` (its brief written again,
 * which the sitemap's date follows too).
 */
export function newsStoryModified(data: PublicNewsStory): string {
  const own = Date.parse(data.story.updated_at);
  const server = data.json_ld?.dateModified;
  const later = typeof server === 'string' ? Date.parse(server) : Number.NaN;
  return typeof server === 'string' && Number.isFinite(later) && (!Number.isFinite(own) || later > own) ? new Date(later).toISOString() : data.story.updated_at;
}

/**
 * A story page's structured data, one connected graph: the NewsArticle (Pantopus as author and publisher by its
 * @id, based on and citing every source at its outlet, about its place with PostalAddress & geo, speakable, wordCount,
 * keywords, public local comments & interaction counts), the page with its share picture and breadcrumb, and an Event
 * when the story asks people to an event or a hearing.
 */
export function newsStoryLd(data: PublicNewsStory, where: NewsStoryWhere, crumbs: NewsCrumb[]) {
  const { story, brief } = data;
  const url = where.canonical;
  const image = `${SITE_URL}${newsStoryImagePath(where)}`;
  const description = newsStoryDescription(data);
  const action = brief?.action_item ?? story.action_item;
  const event = action && (action.kind === 'event' || action.kind === 'hearing') ? eventNode(action, story, url, image) : null;
  const sources = data.sources.filter((source) => /^https?:\/\//i.test(source.original_url));
  const headline = story.headline.length > 110 ? `${story.headline.slice(0, 109).trimEnd()}…` : story.headline;
  const modified = newsStoryModified(data);
  const location = contentLocation(data, where);
  const wordCount = storyWordCount(data);
  const keywords = storyKeywords(data, where);
  const dateline = story.place_label.trim().toUpperCase();
  const genre = story.rights_tier === 'civic_full' ? 'Official civic brief' : 'Local news brief';
  const publicComments = Array.isArray(data.comments) ? data.comments.slice(0, 10) : [];
  const commentCount = Math.max(story.post?.comment_count ?? 0, Array.isArray(data.comments) ? data.comments.length : 0);
  const likeCount = Math.max(0, story.post?.like_count ?? 0);
  const interactions = [
    ...(commentCount > 0 ? [{ '@type': 'InteractionCounter', interactionType: 'https://schema.org/CommentAction', userInteractionCount: commentCount }] : []),
    ...(likeCount > 0 ? [{ '@type': 'InteractionCounter', interactionType: 'https://schema.org/LikeAction', userInteractionCount: likeCount }] : []),
  ];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ORGANIZATION_NODE,
      WEBSITE_NODE,
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: story.headline,
        description,
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        primaryImageOfPage: { '@id': `${url}#image` },
        datePublished: story.published_at,
        dateModified: modified,
      },
      { '@type': 'ImageObject', '@id': `${url}#image`, url: image, contentUrl: image, ...OG_SIZE, caption: story.headline },
      {
        ...(dateline ? { dateline } : {}),
        ...(wordCount > 0 ? { wordCount } : {}),
        ...(keywords.length ? { keywords } : {}),
        genre,
        ...serverFields(data.json_ld),
        '@type': 'NewsArticle',
        '@id': `${url}#article`,
        url,
        mainEntityOfPage: { '@id': url },
        headline,
        description,
        // The story's picture first, then the share cards in the shapes Google asks for.
        image: [...newsStoryPhotos(story), ...newsStoryImages(where)],
        datePublished: story.published_at,
        dateModified: modified,
        author: { '@id': ORGANIZATION_ID },
        publisher: { '@id': ORGANIZATION_ID },
        articleSection: story.topic_label,
        inLanguage: 'en-US',
        isAccessibleForFree: true,
        isPartOf: { '@id': WEBSITE_ID },
        contentLocation: location,
        spatialCoverage: location,
        speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', '.aym-15-text'] },
        ...(commentCount > 0 ? { commentCount } : {}),
        ...(interactions.length ? { interactionStatistic: interactions } : {}),
        ...(publicComments.length
          ? {
              comment: publicComments.map((item) => ({
                '@type': 'Comment',
                text: summarizeText(item.comment, 300),
                dateCreated: item.created_at,
                author: { '@type': 'Person', name: item.author_name },
                ...(item.like_count > 0 ? { upvoteCount: item.like_count } : {}),
              })),
            }
          : {}),
        ...(sources.length
          ? {
              isBasedOn: sources.map((source) => source.original_url),
              citation: sources.map((source) => ({
                '@type': 'CreativeWork',
                name: source.original_title,
                url: source.original_url,
                publisher: { '@type': 'Organization', name: source.outlet_name },
                ...(source.published_at ? { datePublished: source.published_at } : {}),
              })),
            }
          : {}),
      },
      breadcrumbNode(`${url}#breadcrumb`, crumbs, { name: story.headline, url }),
      ...(event ? [event] : []),
    ],
  };
}

// ── A place's page: tags and structured data ─────────────────────────────────────────────────────────────────────

/** "Vancouver, WA local news", "Washington news". */
export const hubTitle = (city: string, placeLabel: string) => (city === STATEWIDE ? `${placeLabel} news` : `${placeLabel} local news`);

export function hubDescription(city: string, placeLabel: string): string {
  return summarizeText(
    city === STATEWIDE
      ? `${placeLabel} news briefs: short, factual stories built from statewide outlets and official sources, each with links to the original reporting.`
      : `Local news briefs for ${placeLabel}: short, factual stories built from local outlets and official sources, each with links to the original reporting.`,
    160,
  );
}

/**
 * A place page's tags: index and follow only while the server says the place may be indexed; a later page
 * (`?before=`) is noindex, follow, with its canonical link on itself (avoiding canonical+noindex conflict).
 */
export function newsHubMetadata(state: NewsState, city: string, hub: PublicNewsHub, before: string | null): Metadata {
  const path = newsHubPath(state.code, city);
  const title = hubTitle(city, hub.place_label);
  const description = hubDescription(city, hub.place_label);
  const image = { url: `/api/og/news?hub=${state.code}/${city}`, ...OG_SIZE, alt: `${title} on Pantopus` };
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: `${title} | Pantopus` },
    description,
    // A later page (?before=) names itself: it is noindex, and its own address is what it is.
    alternates: {
      canonical: before ? `${path}?before=${encodeURIComponent(before)}` : path,
      types: {
        'application/rss+xml': [
          { url: `${SITE_URL}${path}/feed.xml`, title: `${title} — Pantopus` },
          { url: `${SITE_URL}/news/feed.xml`, title: 'Pantopus Local News' },
        ],
      },
    },
    robots: hub.indexable && !before
      ? { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } }
      : { index: false, follow: true },
    openGraph: { type: 'website', url: path, siteName: 'Pantopus', locale: 'en_US', title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
}

/** Metadata for a state news hub (/news/<state>). Indexed only while at least one hub in the state is indexable. */
export function newsStateMetadata(state: NewsState, placeCount: number, indexable = true): Metadata {
  const path = newsStatePath(state.code);
  const title = `${state.name} local news`;
  const description = summarizeText(
    `Local news briefs across ${state.name}${placeCount > 1 ? ` covering ${placeCount} cities and statewide sources` : ''}: short, factual stories with every source linked, free on Pantopus.`,
    160,
  );
  const image = { url: `/api/og/news?state=${state.code}`, ...OG_SIZE, alt: `${title} on Pantopus` };
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: `${title} | Pantopus` },
    description,
    alternates: {
      canonical: path,
      types: {
        'application/rss+xml': [{ url: `${SITE_URL}/news/feed.xml`, title: 'Pantopus Local News' }],
      },
    },
    robots: indexable
      ? { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } }
      : { index: false, follow: true },
    openGraph: { type: 'website', url: path, siteName: 'Pantopus', locale: 'en_US', title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
}

/** Escape text for XML/RSS/Sitemap output. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface NewsRssItem {
  title: string;
  path: string;
  description: string;
  publishedAt: string;
  categories?: string[];
}

/** Build a standards-compliant RSS 2.0 XML document for local news briefs. */
export function buildNewsRssXml({
  title,
  pagePath,
  feedPath,
  description,
  items,
}: {
  title: string;
  pagePath: string;
  feedPath: string;
  description: string;
  items: NewsRssItem[];
}): string {
  const latest = items[0]?.publishedAt ? new Date(items[0].publishedAt).toUTCString() : new Date().toUTCString();
  const body = items
    .map((item) => {
      const link = `${SITE_URL}${item.path}`;
      const pubDate = Number.isFinite(Date.parse(item.publishedAt)) ? new Date(item.publishedAt).toUTCString() : latest;
      const cats = (item.categories ?? [])
        .filter((cat) => Boolean(cat && cat.trim()))
        .map((cat) => `      <category>${escapeXml(cat.trim())}</category>`);
      return [
        '    <item>',
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${link}</link>`,
        `      <guid isPermaLink="true">${link}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <description>${escapeXml(item.description)}</description>`,
        ...cats,
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${SITE_URL}${pagePath}</link>`,
    `    <atom:link href="${SITE_URL}${feedPath}" rel="self" type="application/rss+xml" />`,
    `    <description>${escapeXml(description)}</description>`,
    '    <language>en-us</language>',
    `    <lastBuildDate>${latest}</lastBuildDate>`,
    body,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

/** The address of a story listed on a place's page: its own page, else the place's address with its slug. */
export function hubStoryPath(card: StoryCard, state: NewsState, city: string): string | null {
  const own = newsStoryWhereOf(card.share_url);
  if (own) return own.path;
  return card.slug && isNewsSlug(card.slug) ? newsStoryPath(state.code, city, card.slug) : null;
}

/** A place page's structured data: the collection, its stories in order, and its breadcrumb. */
export function newsHubLd({ path, name, description, items, crumbs, order = 'descending' }: {
  path: string;
  name: string;
  description: string;
  items: { name: string; path: string }[];
  crumbs: NewsCrumb[];
  /** A place's stories are newest first; /news's places are in no order of their own. */
  order?: 'descending' | 'unordered';
}) {
  const url = `${SITE_URL}${path}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ORGANIZATION_NODE,
      WEBSITE_NODE,
      {
        '@type': 'CollectionPage',
        '@id': url,
        url,
        name,
        description,
        inLanguage: 'en-US',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        mainEntity: { '@id': `${url}#stories` },
      },
      {
        '@type': 'ItemList',
        '@id': `${url}#stories`,
        name,
        numberOfItems: items.length,
        itemListOrder: order === 'descending' ? 'https://schema.org/ItemListOrderDescending' : 'https://schema.org/ItemListUnordered',
        itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, url: `${SITE_URL}${item.path}` })),
      },
      breadcrumbNode(`${url}#breadcrumb`, crumbs, null),
    ],
  };
}
