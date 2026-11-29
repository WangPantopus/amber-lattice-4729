// /guides/feed.xml — RSS 2.0 feed of Pantopus's plain home, property-record and safety guides.
// Static: generated from src/lib/site/guides at build time.
import { GUIDES } from '@/lib/site/guides';
import { SITE_URL } from '@/lib/site/jsonLd';

export const dynamic = 'force-static';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function rfc822(isoDate: string): string {
  return new Date(`${isoDate}T12:00:00Z`).toUTCString();
}

function buildFeed(): string {
  const sorted = [...GUIDES].sort((a, b) => (b.written > a.written ? 1 : b.written < a.written ? -1 : 0));
  const latest = sorted.reduce((acc, g) => (g.checked > acc ? g.checked : acc), '2026-11-23');
  const items = sorted
    .map((g) => {
      const link = `${SITE_URL}/guides/${g.slug}`;
      return [
        '    <item>',
        `      <title>${escapeXml(g.h1)}</title>`,
        `      <link>${link}</link>`,
        `      <guid isPermaLink="true">${link}</guid>`,
        `      <pubDate>${rfc822(g.written)}</pubDate>`,
        `      <description>${escapeXml(g.description)}</description>`,
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>Pantopus Guides</title>',
    `    <link>${SITE_URL}/guides</link>`,
    `    <atom:link href="${SITE_URL}/guides/feed.xml" rel="self" type="application/rss+xml" />`,
    '    <description>Plain guides from Pantopus on property records, flood zones, radon, homestead exemptions, property tax appeals, household tasks, plans and address privacy, with every source named.</description>',
    '    <language>en-us</language>',
    `    <lastBuildDate>${rfc822(latest)}</lastBuildDate>`,
    items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export function GET() {
  return new Response(buildFeed(), {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
}
