// ─────────────────────────────────────────────────────────────────────────────
// /news/<state>/<city>: a place's local news (Around you Magazine, founder 2026-12-02); /news/<state>/statewide is the
// state's own. Its stories from the backend's public answer, newest first, each to its story page, then "More
// stories" (?before=<cursor>) for as long as there are any. A place with fewer than three ready briefs has no page
// (the server answers 404): no padded pages. Indexed only while the server says `indexable`; a later page is
// noindex, follow, with its canonical link on the place's page.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import type { StoryCard } from '@pantopus/api';
import { PictureTile } from '@/components/hub/around-you/StoryPicture';
import SiteFooter from '@/components/site/SiteFooter';
import { jsonLd } from '@/lib/site/jsonLd';
import {
  STATEWIDE, fetchNewsHub, fetchNewsSitemap, hubCrumbs, hubDescription, hubPathsOf, hubStoryPath, hubTitle, isNewsSlug,
  newsCursor, newsHubLd, newsHubMetadata, newsHubPath, newsState, newsStatePath, newsStateSlug, type NewsState,
} from '@/lib/site/news';
import NewsDate from '../../_components/NewsDate';
import { NewsAppBand, NewsBreadcrumb, NewsNav } from '../../_components/NewsChrome';
import '@/components/hub/around-you/aroundYou.css';

type Props = {
  params: Promise<{ state: string; city: string }>;
  searchParams: Promise<{ before?: string | string[] }>;
};

/** The address's place, checked; `lower` is set when the address only differs from its own by capital letters. */
async function placeOf(params: Props['params']): Promise<{ place: { state: NewsState; city: string } | null; lower: string | null }> {
  const asked = await params;
  const state = newsState(asked.state.toLowerCase());
  const city = asked.city.toLowerCase();
  if (!state || !isNewsSlug(city)) return { place: null, lower: null };
  const path = newsHubPath(state.code, city);
  return { place: { state, city }, lower: asked.state === state.code && asked.city === city ? null : path };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { place } = await placeOf(params);
  const before = newsCursor((await searchParams).before);
  const hub = place && before !== false ? await fetchNewsHub(place.state.code, place.city, before) : null;
  if (!place || before === false || !hub) {
    return { title: { absolute: 'Local news not found | Pantopus' }, robots: { index: false, follow: true } };
  }
  return newsHubMetadata(place.state, place.city, hub, before);
}

// A story's picture on a place's page (CONTRACT §7b): the magazine's tile, a little larger from the small breakpoint.
const HUB_TILE = 'pointer-events-none h-16 w-16 rounded-xl border border-app sm:h-24 sm:w-24';

function HubStory({ card, href }: { card: StoryCard; href: string }) {
  return (
    <article className="relative flex items-start gap-4 px-4 py-4 transition hover:bg-surface-raised sm:px-5" data-testid="newsHubStory">
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold">
          <span className={card.is_sensitive ? 'text-amber-700' : 'text-primary-600'}>{card.topic_label}</span>
          {/* A story from the metro area or the state names its place, as the app's magazine does. */}
          {(card.geo_tier === 'metro' || card.geo_tier === 'state') && card.place_label ? (
            <>
              <span className="text-app-text-muted" aria-hidden="true">·</span>
              <span className="text-app-text-secondary">{card.place_label}</span>
            </>
          ) : null}
          <span className="text-app-text-muted" aria-hidden="true">·</span>
          <span className="text-app-text-secondary">{card.source_count} {card.source_count === 1 ? 'source' : 'sources'}</span>
          <span className="text-app-text-muted" aria-hidden="true">·</span>
          <span className="text-app-text-muted"><NewsDate iso={card.published_at} /></span>
        </div>
        <h2 className="aym-serif m-0 text-lg font-bold leading-snug text-app-text sm:text-xl">
          {/* The whole card opens the story. */}
          <Link
            href={href}
            className="after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-none focus-visible:after:rounded-sm focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-500"
          >
            {card.headline}
          </Link>
        </h2>
        {card.dek ? <p className="m-0 mt-1.5 line-clamp-2 text-sm leading-relaxed text-app-text-secondary">{card.dek}</p> : null}
        <p className="m-0 mt-2 text-xs text-app-text-muted">{card.rights_badge}</p>
      </div>
      {/* The outlet's own picture, from its own address; the card's link covers it, so a click opens the story. */}
      {card.thumbnail?.url ? (
        <PictureTile src={card.thumbnail.url} credit={card.thumbnail.credit} box={HUB_TILE} topic={card.topic} topicLabel={card.topic_label} />
      ) : null}
    </article>
  );
}

export default async function NewsHubPage({ params, searchParams }: Props) {
  const { place, lower } = await placeOf(params);
  if (!place) notFound();
  const before = newsCursor((await searchParams).before);
  if (before === false) notFound();
  if (lower) permanentRedirect(before ? `${lower}?before=${encodeURIComponent(before)}` : lower);
  const hub = await fetchNewsHub(place.state.code, place.city, before);
  if (!hub) notFound();

  const path = newsHubPath(place.state.code, place.city);
  const statewide = place.city === STATEWIDE;
  const title = hubTitle(place.city, hub.place_label);
  const crumbs = hubCrumbs(place.state, place.city, hub.place_label, hubPathsOf(await fetchNewsSitemap()));
  const stories = hub.stories
    .map((card) => ({ card, href: hubStoryPath(card, place.state, place.city) }))
    .filter((entry): entry is { card: StoryCard; href: string } => entry.href !== null);
  const ld = newsHubLd({
    path,
    name: title,
    description: hubDescription(place.city, hub.place_label),
    items: stories.map(({ card, href }) => ({ name: card.headline, path: href })),
    crumbs,
  });

  return (
    <div className="min-h-screen bg-app">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <NewsNav />
      <main className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
        <NewsBreadcrumb items={crumbs} />
        <h1 className="aym-serif m-0 mt-4 text-3xl font-bold leading-tight tracking-tight text-app-text sm:text-4xl">{title}</h1>
        <p className="m-0 mt-3 max-w-2xl text-base leading-relaxed text-app-text-secondary">
          {statewide
            ? `Pantopus Briefs from across ${hub.place_label}: short, factual stories built from statewide outlets and official sources. Each one names and links every source.`
            : `Pantopus Briefs about ${hub.place_label}: short, factual stories built from local outlets and official sources. Each one names and links every source.`}
        </p>
        {before ? (
          <p className="m-0 mt-3 text-sm text-app-text-secondary">
            Earlier stories ·{' '}
            <Link href={path} className="font-semibold text-primary-600 underline-offset-2 hover:underline">Newest stories</Link>
          </p>
        ) : null}

        {stories.length ? (
          <ol className="m-0 mt-8 list-none divide-y divide-app overflow-hidden rounded-2xl border border-app bg-surface p-0 shadow-sm" data-testid="newsHubStories">
            {stories.map(({ card, href }) => (
              <li key={card.id}>
                <HubStory card={card} href={href} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-8 rounded-2xl border border-app bg-surface p-6 text-sm text-app-text-secondary">No earlier stories.</p>
        )}

        {hub.next ? (
          <div className="mt-6 flex justify-center">
            <Link
              href={`${path}?before=${encodeURIComponent(hub.next)}`}
              rel="next"
              className="inline-flex h-11 items-center rounded-full border border-app bg-surface px-6 text-sm font-semibold text-app-text shadow-sm transition hover:bg-surface-raised"
              data-testid="newsHubMore"
            >
              More stories
            </Link>
          </div>
        ) : null}

        <section className="mt-10 rounded-2xl border border-app bg-surface p-5 shadow-sm" aria-labelledby="news-hub-more">
          <h2 id="news-hub-more" className="m-0 text-base font-bold text-app-text">
            Public records &amp; local safety for {hub.place_label}
          </h2>
          <p className="m-0 mt-1.5 text-sm leading-relaxed text-app-text-secondary">
            Check any address in {hub.place_label} for official property offices, FEMA flood zones, wildfire and earthquake
            ratings, EPA radon zones and drinking water records — free, with no account.
          </p>
          <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
            <Link href={`/property-records/${newsStateSlug(place.state)}`} className="text-primary-600 underline-offset-2 hover:underline">
              {place.state.name} property records
            </Link>
            <Link href="/home-safety" className="text-primary-600 underline-offset-2 hover:underline">
              Home safety check
            </Link>
            <Link href="/start" className="text-primary-600 underline-offset-2 hover:underline">
              Look up an address
            </Link>
            <Link href={newsStatePath(place.state.code)} className="text-primary-600 underline-offset-2 hover:underline">
              All {place.state.name} news
            </Link>
            <Link href={`${path}/feed.xml`} className="text-app-text-secondary underline-offset-2 hover:underline">
              RSS feed
            </Link>
          </div>
        </section>

        <NewsAppBand
          title="Local news for your own place, every day"
          text="In the Pantopus app, Today → Around you gathers the briefs for your town, your county, your area and your state, with the topics you choose. Reply to a story, save it for later, or share it."
        />
      </main>
      <SiteFooter />
    </div>
  );
}
