// ─────────────────────────────────────────────────────────────────────────────
// /news/<state>: one state's local news hub, linking every covered city/county hub in the state, its statewide news
// page (when one exists), recent local briefs across the state, and the state's property-records guide. Only exists
// for states with at least one active news hub (404 otherwise: no padded pages).
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import SiteFooter from '@/components/site/SiteFooter';
import { jsonLd } from '@/lib/site/jsonLd';
import {
  STATEWIDE, fetchNewsSitemap, hubLinkOf, newsHubLd, newsState, newsStateMetadata, newsStatePath,
  newsStateSlug, newsStoryWhereOf, placeName, stateCrumbs, type NewsState,
} from '@/lib/site/news';
import NewsDate from '../_components/NewsDate';
import { NewsAppBand, NewsBreadcrumb, NewsNav } from '../_components/NewsChrome';
import '@/components/hub/around-you/aroundYou.css';

export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ state: string }> };

async function stateOf(params: Props['params']): Promise<{ state: NewsState | null; lower: string | null }> {
  const asked = (await params).state;
  const code = asked.toLowerCase();
  const state = newsState(code);
  if (!state) return { state: null, lower: null };
  return { state, lower: asked === state.code ? null : newsStatePath(state.code) };
}

function hubsForState(sitemap: Awaited<ReturnType<typeof fetchNewsSitemap>>, state: NewsState) {
  let statewide: { path: string; name: string } | null = null;
  let indexable = false;
  const towns: { path: string; name: string; count?: number }[] = [];
  for (const hub of sitemap?.hubs ?? []) {
    const link = hubLinkOf(hub.path, hub.place_label);
    if (!link || link.state.code !== state.code) continue;
    if (hub.indexable !== false) indexable = true;
    if (link.city === STATEWIDE) {
      statewide = { path: link.path, name: `Across ${state.name}` };
    } else if (!towns.some((t) => t.path === link.path)) {
      towns.push({ path: link.path, name: placeName(state, link.city, hub.place_label), count: hub.story_count });
    }
  }
  towns.sort((a, b) => a.name.localeCompare(b.name));
  return { statewide, towns, total: towns.length + (statewide ? 1 : 0), indexable };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { state } = await stateOf(params);
  if (!state) return { title: { absolute: 'Local news not found | Pantopus' }, robots: { index: false, follow: true } };
  const sitemap = await fetchNewsSitemap();
  if (!sitemap) throw new Error('The public news list could not be read');
  const { total, indexable } = hubsForState(sitemap, state);
  if (total === 0) return { title: { absolute: 'Local news not found | Pantopus' }, robots: { index: false, follow: true } };
  return newsStateMetadata(state, total, indexable);
}

export default async function NewsStatePage({ params }: Props) {
  const { state, lower } = await stateOf(params);
  if (!state) notFound();
  if (lower) permanentRedirect(lower);

  const sitemap = await fetchNewsSitemap();
  // The list couldn't be read: thrown, so a page rebuilt while the backend is down keeps its last copy instead of
  // answering 404 for ten minutes.
  if (!sitemap) throw new Error('The public news list could not be read');
  const { statewide, towns, total } = hubsForState(sitemap, state);
  if (total === 0) notFound();

  const recentStories = (sitemap?.stories ?? [])
    .filter((entry) => {
      const where = newsStoryWhereOf(entry.path);
      return Boolean(where && where.state.code === state.code && entry.headline);
    })
    .slice(0, 20);

  const path = newsStatePath(state.code);
  const title = `${state.name} local news`;
  const description = `Local news briefs across ${state.name}: short, factual stories built from local outlets and official sources, with every source linked.`;
  const crumbs = stateCrumbs(state);
  const listedItems = [
    ...(statewide ? [{ name: `${state.name} statewide news`, path: statewide.path }] : []),
    ...towns.map((t) => ({ name: `${t.name}, ${state.code.toUpperCase()} local news`, path: t.path })),
    ...recentStories.slice(0, 10).map((s) => ({ name: s.headline!, path: s.path })),
  ];
  const ld = newsHubLd({ path, name: title, description, items: listedItems, crumbs, order: 'descending' });
  const recordsPath = `/property-records/${newsStateSlug(state)}`;

  return (
    <div className="min-h-screen bg-app">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <NewsNav />
      <main className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
        <NewsBreadcrumb items={crumbs} />
        <h1 className="aym-serif m-0 mt-4 text-3xl font-bold leading-tight tracking-tight text-app-text sm:text-4xl">
          {title}
        </h1>
        <p className="m-0 mt-3 max-w-2xl text-base leading-relaxed text-app-text-secondary">
          Pantopus Briefs from across {state.name}: short, factual local stories built from local newspapers, TV and radio
          stations, and official city, county and state agencies. Every brief links to every original source.
        </p>

        <section className="mt-8" aria-labelledby="state-places">
          <h2 id="state-places" className="aym-serif m-0 text-xl font-bold text-app-text">
            Places in {state.name}
          </h2>
          <ul className="m-0 mt-4 flex list-none flex-wrap gap-2 p-0">
            {statewide ? (
              <li>
                <Link
                  href={statewide.path}
                  className="inline-flex items-center rounded-full border border-primary-300 bg-primary-50/60 px-3.5 py-1.5 text-sm font-semibold text-primary-700 transition hover:bg-primary-100/60 dark:border-primary-700/60 dark:bg-primary-950/40 dark:text-primary-300"
                >
                  {statewide.name}
                </Link>
              </li>
            ) : null}
            {towns.map((town) => (
              <li key={town.path}>
                <Link
                  href={town.path}
                  className="inline-flex items-center gap-1.5 rounded-full border border-app bg-surface px-3.5 py-1.5 text-sm font-semibold text-app-text transition hover:border-primary-400 hover:text-primary-700"
                >
                  <span>{town.name}</span>
                  {town.count ? <span className="text-xs font-normal text-app-text-muted">({town.count})</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {recentStories.length ? (
          <section className="mt-10" aria-labelledby="state-latest">
            <h2 id="state-latest" className="aym-serif m-0 text-xl font-bold text-app-text">
              Latest briefs in {state.name}
            </h2>
            <ol className="m-0 mt-4 list-none divide-y divide-app overflow-hidden rounded-2xl border border-app bg-surface p-0 shadow-sm">
              {recentStories.map((story) => (
                <li key={story.path}>
                  <article className="px-4 py-4 transition hover:bg-surface-raised sm:px-5">
                    <div className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold">
                      <span className="text-primary-600">{story.topic_label || 'Local news'}</span>
                      {story.place_label ? (
                        <>
                          <span className="text-app-text-muted" aria-hidden="true">·</span>
                          <span className="text-app-text-secondary">{story.place_label}</span>
                        </>
                      ) : null}
                      <span className="text-app-text-muted" aria-hidden="true">·</span>
                      <span className="text-app-text-muted">
                        <NewsDate iso={story.published_at || story.updated_at} />
                      </span>
                    </div>
                    <h3 className="aym-serif m-0 text-lg font-bold leading-snug text-app-text">
                      <Link href={story.path} className="hover:underline">
                        {story.headline}
                      </Link>
                    </h3>
                    {story.dek ? (
                      <p className="m-0 mt-1 line-clamp-2 text-sm leading-relaxed text-app-text-secondary">{story.dek}</p>
                    ) : null}
                  </article>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <section className="mt-10 rounded-2xl border border-app bg-surface p-5 shadow-sm" aria-labelledby="state-more">
          <h2 id="state-more" className="m-0 text-base font-bold text-app-text">
            More for {state.name} on Pantopus
          </h2>
          <p className="m-0 mt-1.5 text-sm leading-relaxed text-app-text-secondary">
            Look up any address in {state.name} for official county property offices, FEMA flood zones, wildfire and
            earthquake ratings, EPA radon zones and drinking water records.
          </p>
          <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
            <Link href={recordsPath} className="text-primary-600 underline-offset-2 hover:underline">
              {state.name} property records
            </Link>
            <Link href="/home-safety" className="text-primary-600 underline-offset-2 hover:underline">
              Home safety check
            </Link>
            <Link href="/start" className="text-primary-600 underline-offset-2 hover:underline">
              Look up an address
            </Link>
            <Link href="/news/feed.xml" className="text-app-text-secondary underline-offset-2 hover:underline">
              RSS feed
            </Link>
          </div>
        </section>

        <NewsAppBand
          title={`Local news for your town in ${state.name}`}
          text="Get Pantopus free on iPhone or Android, add your home, and open Today → Around you for daily local briefs, weather alerts and household reminders."
        />
      </main>
      <SiteFooter />
    </div>
  );
}
