// ─────────────────────────────────────────────────────────────────────────────
// /news: what Pantopus local news is (Around you Magazine, founder 2026-12-02), in the words people search with:
// Pantopus Briefs, where their stories come from, the topics and mutes, the questions people ask (with their
// structured data), the app, and every place that has its own news page. The places come from the backend's one
// list, kept ten minutes (the sitemap reads the same answer); the page is rebuilt as often. Every claim here was read
// from the build contract (~/pantopus-around-you/magazine/CONTRACT.md §3–4) and the app's own words.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import SiteFooter from '@/components/site/SiteFooter';
import { jsonLd, SITE_URL, siteFaqLd } from '@/lib/site/jsonLd';
import {
  NEWS_PATH, STATEWIDE, fetchNewsSitemap, hubLinkOf, hubTitle, newsHubLd, newsStatePath, newsStoryWhereOf, placeName,
  type NewsCrumb,
} from '@/lib/site/news';
import { publicPageMetadata } from '@/lib/site/pageMetadata';
import NewsDate from './_components/NewsDate';
import { NewsAppBand, NewsAppButtons, NewsBreadcrumb, NewsNav } from './_components/NewsChrome';
import '@/components/hub/around-you/aroundYou.css';

// Rendered per request from fetchNewsSitemap() (cached 10 minutes), matching /property-records/page.tsx so deploy-time
// builds with no reachable backend never bake an empty /news snapshot.
export const dynamic = 'force-dynamic';

const TITLE = 'Local news briefs';
const DESCRIPTION =
  'Short, factual local news briefs built from local outlets and official sources, each with links to the original reporting. Free on Pantopus.';
const IMAGE = {
  url: '/api/og/news',
  width: 1200,
  height: 630,
  alt: 'Pantopus local news: short, factual briefs with a link to every source.',
};

const base = publicPageMetadata({ path: NEWS_PATH, title: TITLE, description: DESCRIPTION });
export const metadata: Metadata = {
  ...base,
  alternates: {
    ...base.alternates,
    types: {
      'application/rss+xml': [
        { url: `${SITE_URL}/news/feed.xml`, title: 'Pantopus Local News' },
        { url: `${SITE_URL}/guides/feed.xml`, title: 'Pantopus Guides' },
      ],
    },
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } },
  openGraph: { ...base.openGraph, images: [IMAGE] },
  twitter: { ...base.twitter, images: [IMAGE.url] },
};

const BRIEF_PARTS = [
  { title: 'In 15 Seconds', text: 'Three short lines: what happened, and what changes.' },
  { title: 'Key facts', text: 'The dates, figures and votes, set apart so they are quick to find.' },
  { title: 'A living timeline', text: 'When a story keeps moving, each new step is added to the same brief.' },
  { title: 'Every source, linked', text: 'Each fact is numbered to its source, and every original story is one tap away, marked Official, Free or Subscription.' },
];

const TOPICS = ['Events', 'Roads & weather', 'Politics & gov', 'Kids & schools', 'Business & housing', 'Crime & safety', 'Sports'];

const QUESTIONS = [
  {
    q: 'Is Pantopus local news free?',
    a: 'Yes. Reading the briefs on pantopus.com and in the app is free, and so is a Pantopus account. Some of the outlets a brief links to ask for a subscription; each source is marked Official, Free or Subscription.',
  },
  {
    q: 'Where do the stories come from?',
    a: 'From local newspapers, TV and radio stations, and official sources such as city halls, counties, school districts, transit agencies and state transportation departments. Every brief names the sources it was built from and links each one.',
  },
  {
    q: 'How is a Pantopus Brief written?',
    a: 'Pantopus gathers the reports about one story from its local sources and writes a short brief with AI from those cited local sources, in its own words: the story in 15 seconds, the key facts and the details, each fact numbered to its source. The full reporting stays with each outlet, one tap away.',
  },
  {
    q: 'Which places have local news on Pantopus?',
    a: 'A place gets its own news page once Pantopus has at least three briefs for it, and those places are listed on this page. In the app, Today → Around you shows the briefs for the place you live, from your town out to your state.',
  },
  {
    q: 'Can I mute topics I don’t want?',
    a: 'Yes. In the app, mute Politics & gov, Crime & safety or Sports from Today → Around you. A muted topic also stays out of your Morning and Evening Briefings.',
  },
  {
    q: 'How do I join the conversation about a story?',
    a: 'Open the story in Pantopus: people nearby react, reply and repost stories there. On a story’s page, Open in Pantopus takes you to it in the app, or in Pantopus on the web.',
  },
];

const CRUMBS: NewsCrumb[] = [
  { name: 'Home', path: '/' },
  { name: 'News', path: NEWS_PATH },
];

type PlaceLink = { name: string; path: string };

/** The places with a news page, by state (A to Z): the state's own page first, then its towns. */
function placesByState(hubs: { path: string; place_label?: string | null }[]) {
  const states = new Map<string, { code: string; name: string; statewide: PlaceLink | null; towns: PlaceLink[] }>();
  for (const hub of hubs) {
    const link = hubLinkOf(hub.path, hub.place_label);
    if (!link) continue;
    const group = states.get(link.state.code) ?? { code: link.state.code, name: link.state.name, statewide: null, towns: [] };
    if (link.city === STATEWIDE) group.statewide = { name: `Across ${link.state.name}`, path: link.path };
    else if (!group.towns.some((town) => town.path === link.path)) {
      group.towns.push({ name: placeName(link.state, link.city, hub.place_label), path: link.path });
    }
    states.set(link.state.code, group);
  }
  return [...states.values()]
    .map((group) => ({ ...group, towns: group.towns.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export default async function NewsPage() {
  const sitemap = await fetchNewsSitemap();
  const hubs = (sitemap?.hubs ?? []) as { path: string; place_label?: string | null }[];
  const states = placesByState(hubs);
  const listed = hubs.map((hub) => hubLinkOf(hub.path, hub.place_label)).filter((link) => link !== null);
  const latestStories = (sitemap?.stories ?? [])
    .filter((entry) => Boolean(entry?.path && entry.headline && newsStoryWhereOf(entry.path)))
    .slice(0, 12);
  const ld = newsHubLd({
    path: NEWS_PATH,
    name: TITLE,
    description: DESCRIPTION,
    items: [
      ...latestStories.map((story) => ({ name: story.headline!, path: story.path })),
      ...listed.map((link) => ({ name: hubTitle(link.city, link.name), path: link.path })),
    ],
    crumbs: CRUMBS,
    order: 'unordered',
  });

  return (
    <div className="min-h-screen bg-app">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteFaqLd(QUESTIONS)) }} />
      <NewsNav wide />
      <main>
        <header className="border-b border-app bg-surface">
          <div className="mx-auto max-w-4xl px-4 pb-12 pt-8 sm:px-6">
            <NewsBreadcrumb items={CRUMBS} />
            <p className="m-0 mt-8 text-xs font-bold uppercase tracking-widest text-primary-600">Pantopus News</p>
            <h1 className="aym-serif m-0 mt-3 text-4xl font-bold leading-tight tracking-tight text-app-text sm:text-5xl">
              Local news in short, factual briefs
            </h1>
            <p className="m-0 mt-5 max-w-2xl text-lg leading-relaxed text-app-text-secondary">
              Pantopus reads local newspapers, TV and radio stations, city halls, counties, school districts and state
              agencies, gathers the reports about each story, and writes one short brief that links to every original.
            </p>
            <div className="mt-7">
              <NewsAppButtons />
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-4xl px-4 pb-16 sm:px-6">
          {latestStories.length ? (
            <section className="pt-12" aria-labelledby="news-latest" data-testid="newsLatestStories">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="news-latest" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">Latest local briefs</h2>
                <Link href="/news/feed.xml" className="text-xs font-semibold text-primary-600 underline-offset-2 hover:underline">
                  RSS feed
                </Link>
              </div>
              <ol className="m-0 mt-6 list-none divide-y divide-app overflow-hidden rounded-2xl border border-app bg-surface p-0 shadow-sm">
                {latestStories.map((story) => (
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
                        <span className="text-app-text-muted"><NewsDate iso={story.published_at || story.updated_at} /></span>
                      </div>
                      <h3 className="aym-serif m-0 text-lg font-bold leading-snug text-app-text">
                        <Link href={story.path} className="hover:underline">{story.headline}</Link>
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

          <section id="how-briefs-work" className="pt-12" aria-labelledby="news-brief">
            <h2 id="news-brief" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">What a Pantopus Brief is</h2>
            <p className="m-0 mt-3 max-w-2xl text-base leading-relaxed text-app-text-secondary">
              One story from every source that covered it, read in a minute or two.
            </p>
            <ul className="m-0 mt-6 grid list-none gap-3 p-0 sm:grid-cols-2">
              {BRIEF_PARTS.map((part) => (
                <li key={part.title} className="rounded-2xl border border-app bg-surface p-5 shadow-sm">
                  <h3 className="m-0 text-sm font-bold uppercase tracking-wider text-primary-600">{part.title}</h3>
                  <p className="m-0 mt-2 text-sm leading-relaxed text-app-text-secondary">{part.text}</p>
                </li>
              ))}
            </ul>
          </section>

          <section className="pt-12" aria-labelledby="news-sources">
            <h2 id="news-sources" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">Where the news comes from</h2>
            <p className="m-0 mt-3 max-w-2xl text-base leading-relaxed text-app-text-secondary">
              Briefs are built from official sources, such as city and county governments, school districts, transit
              agencies and state transportation departments, and from local newspapers, TV and radio stations. Each brief
              says how many sources it was built from and links every one, marked Official, Free or Subscription, so the
              full reporting is always one tap away.
            </p>
          </section>

          <section className="pt-12" aria-labelledby="news-topics">
            <h2 id="news-topics" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">Topics, and the ones you mute</h2>
            <ul className="m-0 mt-5 flex list-none flex-wrap gap-2 p-0" aria-label="Topics">
              {TOPICS.map((topic) => (
                <li key={topic} className="rounded-full border border-app bg-surface px-3.5 py-1.5 text-sm font-semibold text-app-text-strong">
                  {topic}
                </li>
              ))}
            </ul>
            <p className="m-0 mt-5 max-w-2xl text-base leading-relaxed text-app-text-secondary">
              In the app, mute Politics &amp; gov, Crime &amp; safety or Sports, and the mute holds in your Morning and
              Evening Briefings too. Sensitive stories get a quieter set of reactions.
            </p>
          </section>

          <section className="pt-12" aria-labelledby="news-talk">
            <h2 id="news-talk" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">Talk about it with people nearby</h2>
            <p className="m-0 mt-3 max-w-2xl text-base leading-relaxed text-app-text-secondary">
              Under every story in the app, locals react, reply and repost it to their connections in Pulse. Save a story to
              read later, or add its event to your calendar.
            </p>
          </section>

          <section className="pt-12" aria-labelledby="news-places" data-testid="newsPlaces">
            <h2 id="news-places" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">Places with local news</h2>
            <p className="m-0 mt-3 max-w-2xl text-base leading-relaxed text-app-text-secondary">
              A place gets its own news page once it has at least three briefs. More places are added as Pantopus finds
              their local sources.
            </p>
            {states.length ? (
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                {states.map((state) => (
                  <div key={state.name} className="rounded-2xl border border-app bg-surface p-5 shadow-sm">
                    <h3 className="m-0 text-base font-bold text-app-text">
                      <Link href={newsStatePath(state.code)} className="underline-offset-2 hover:text-primary-600 hover:underline">
                        {state.name}
                      </Link>
                    </h3>
                    <ul className="m-0 mt-3 list-none space-y-2 p-0 text-sm">
                      {[...(state.statewide ? [state.statewide] : []), ...state.towns].map((place) => (
                        <li key={place.path}>
                          <Link href={place.path} className="font-semibold text-primary-600 underline-offset-2 hover:underline">
                            {place.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="pt-12" aria-labelledby="news-questions">
            <h2 id="news-questions" className="aym-serif m-0 text-2xl font-bold text-app-text sm:text-3xl">Questions people ask</h2>
            <dl className="m-0 mt-6 space-y-3">
              {QUESTIONS.map((item) => (
                <div key={item.q} className="rounded-2xl border border-app bg-surface p-5 shadow-sm">
                  <dt className="text-base font-bold text-app-text">{item.q}</dt>
                  <dd className="m-0 mt-2 text-sm leading-relaxed text-app-text-secondary">{item.a}</dd>
                </div>
              ))}
            </dl>
          </section>

          <NewsAppBand
            title="Your place’s news, every day"
            text="Get Pantopus free on iPhone or Android, add your home, and open Today → Around you: the briefs for your town, your county, your area and your state, with the topics you choose."
          />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
