// /news/<state>/<city>/feed.xml — RSS 2.0 feed for one city, county or statewide Pantopus News hub.
// Returns 404 when the place has fewer than three ready briefs (matching the hub page).
import {
  buildNewsRssXml, fetchNewsHub, hubDescription, hubStoryPath, hubTitle, isNewsSlug, newsHubPath, newsState,
} from '@/lib/site/news';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ state: string; city: string }> };

export async function GET(_request: Request, { params }: Context) {
  const asked = await params;
  const state = newsState(asked.state.toLowerCase());
  const city = asked.city.toLowerCase();
  if (!state || !isNewsSlug(city)) {
    return new Response('Not found', { status: 404 });
  }
  let hub: Awaited<ReturnType<typeof fetchNewsHub>>;
  try {
    hub = await fetchNewsHub(state.code, city, null);
  } catch {
    // The backend didn't answer: not a missing feed, so a reader keeps its subscription and asks again.
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' } });
  }
  if (!hub) {
    return new Response('Not found', { status: 404 });
  }

  const hubPath = newsHubPath(state.code, city);
  const items = hub.stories
    .map((card) => {
      const path = hubStoryPath(card, state, city);
      if (!path) return null;
      return {
        title: card.headline,
        path,
        description: card.dek || `${card.rights_badge} — ${card.place_label}.`,
        publishedAt: card.published_at,
        categories: [card.topic_label, card.place_label, state.name],
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const xml = buildNewsRssXml({
    title: `${hubTitle(city, hub.place_label)} — Pantopus`,
    pagePath: hubPath,
    feedPath: `${hubPath}/feed.xml`,
    description: hubDescription(city, hub.place_label),
    items,
  });

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200',
    },
  });
}
