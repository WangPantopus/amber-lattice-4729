// /news-sitemap.xml — Google News Sitemap (official spec: last 48 hours of local news stories, max 1,000 URLs).
// Built from the backend's one cached news sitemap payload (GET /api/public/news/sitemap), never a call per story.
// Listed alongside /sitemap.xml in robots.ts for production only.
import { SITE_URL } from '@/lib/site/jsonLd';
import { escapeXml, fetchNewsSitemap, isNewsPagePath, newsStoryImagePath, newsStoryWhereOf } from '@/lib/site/news';

export const dynamic = 'force-dynamic';

const GOOGLE_NEWS_WINDOW_MS = 48 * 3_600_000;
const GOOGLE_NEWS_MAX_URLS = 1000;

export async function GET() {
  const data = await fetchNewsSitemap();
  if (!data) {
    // Backend unavailable: answer 503 with no-store so Googlebot and CDN never cache an empty news sitemap.
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' } });
  }
  const cutoff = Date.now() - GOOGLE_NEWS_WINDOW_MS;
  const recent = data.stories
    .filter((entry) => {
      if (!entry?.path || !isNewsPagePath(entry.path)) return false;
      const where = newsStoryWhereOf(entry.path);
      if (!where || !entry.headline) return false;
      const pubMs = Date.parse(entry.published_at || entry.updated_at);
      return Number.isFinite(pubMs) && pubMs >= cutoff;
    })
    .slice(0, GOOGLE_NEWS_MAX_URLS);

  const urls = recent.map((entry) => {
    const where = newsStoryWhereOf(entry.path)!;
    const pubDate = new Date(Date.parse(entry.published_at || entry.updated_at)).toISOString();
    const keywords = [entry.place_label, entry.topic_label, where.state.name, 'local news']
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    const uniqueKeywords = [...new Set(keywords)].join(', ');
    const ogImage = `${SITE_URL}${newsStoryImagePath(where)}&amp;ratio=16x9`;
    return [
      '  <url>',
      `    <loc>${SITE_URL}${where.path}</loc>`,
      '    <news:news>',
      '      <news:publication>',
      '        <news:name>Pantopus</news:name>',
      '        <news:language>en</news:language>',
      '      </news:publication>',
      `      <news:publication_date>${escapeXml(pubDate)}</news:publication_date>`,
      `      <news:title>${escapeXml(entry.headline ?? '')}</news:title>`,
      ...(uniqueKeywords ? [`      <news:keywords>${escapeXml(uniqueKeywords)}</news:keywords>`] : []),
      '    </news:news>',
      '    <image:image>',
      `      <image:loc>${ogImage}</image:loc>`,
      `      <image:title>${escapeXml(entry.headline ?? '')}</image:title>`,
      '    </image:image>',
      '  </url>',
    ].join('\n');
  });

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    '        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"',
    '        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200',
    },
  });
}
