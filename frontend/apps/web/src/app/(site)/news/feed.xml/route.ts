// /news/feed.xml — RSS 2.0 feed of the latest Pantopus local news briefs across all covered places.
// Built from the single cached GET /api/public/news/sitemap response (never a call per story).
import { buildNewsRssXml, fetchNewsSitemap, newsStoryWhereOf } from '@/lib/site/news';

export const dynamic = 'force-dynamic';

const FEED_LIMIT = 50;

export async function GET() {
  const data = await fetchNewsSitemap();
  if (!data) {
    // Backend unavailable: answer 503 with no-store so feed readers keep subscriptions and retry.
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' } });
  }
  const items = data.stories
    .filter((entry) => Boolean(entry?.path && entry.headline && newsStoryWhereOf(entry.path)))
    .slice(0, FEED_LIMIT)
    .map((entry) => {
      const where = newsStoryWhereOf(entry.path)!;
      const place = entry.place_label || where.state.name;
      return {
        title: entry.headline!,
        path: where.path,
        description: entry.dek || `Local news brief for ${place} on Pantopus, with links to every original source.`,
        publishedAt: entry.published_at || entry.updated_at,
        categories: [entry.topic_label ?? 'Local news', place, where.state.name],
      };
    });

  const xml = buildNewsRssXml({
    title: 'Pantopus Local News Briefs',
    pagePath: '/news',
    feedPath: '/news/feed.xml',
    description:
      'Short, factual local news briefs built from local outlets and official sources, each with links to the original reporting.',
    items,
  });

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200',
    },
  });
}
