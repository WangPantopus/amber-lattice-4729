// ============================================================
// /api/og/business?u=<username> — 1200x630 share card for a published business page (/b/<username>).
// Validated against GET /api/b/:username (404 for missing or unpublished businesses). Never prints a street address
// of a home-based business (only city/state).
// ============================================================

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { businessPlaceLabel, fetchPublicBusiness, formatCategoryLabel } from '@/lib/site/business';
import { cardFonts } from '../_font';
import { markDataUri } from '../_mark';

const notFound = () => new Response('Not found', { status: 404 });

export async function GET(request: NextRequest) {
  const username = request.nextUrl.searchParams.get('u')?.trim() || '';
  if (!username) return notFound();

  const { data, status } = await fetchPublicBusiness(username);
  if (!data) {
    if (status === 404) return notFound();
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const { business, profile, trust } = data;
  const place = businessPlaceLabel(data);
  const category = profile.categories?.[0] ? formatCategoryLabel(profile.categories[0]) : 'Local business';
  const verified = Boolean(trust?.verification_badge);
  const eyebrow = verified ? `${category} · Verified on Pantopus` : category;
  const ratingCount = Number(data.review_summary?.review_count ?? business.review_count ?? 0);
  const ratingValue = Number(data.review_summary?.average_rating ?? business.average_rating ?? 0);
  const detailParts = [
    place,
    ratingCount > 0 && ratingValue > 0 ? `${ratingValue.toFixed(1)}/5 (${ratingCount} ${ratingCount === 1 ? 'review' : 'reviews'})` : null,
    `pantopus.com/b/${business.username}`,
  ].filter(Boolean);
  const line = detailParts.join(' · ');

  const earth = await readFile(join(process.cwd(), 'public/home/og-earth.jpg'));
  const background = `data:image/jpeg;base64,${earth.toString('base64')}`;
  const name = business.name.length > 52 ? `${business.name.slice(0, 51).trimEnd()}…` : business.name;
  const size = name.length > 28 ? 64 : 78;

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', fontFamily: 'Helvetica, Arial, sans-serif' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={background} width={1200} height={630} alt="" style={{ position: 'absolute', top: 0, left: 0 }} />
        <div style={{ display: 'flex', flexDirection: 'column', padding: 64, color: '#F4F1E8', maxWidth: 820 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={markDataUri(44)} width={44} height={44} alt="" />
            <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: -0.6 }}>Pantopus</div>
          </div>
          <div style={{ fontSize: 21, letterSpacing: 2.8, textTransform: 'uppercase', color: verified ? '#6EE7B7' : '#FFC867', marginTop: 48 }}>
            {eyebrow}
          </div>
          <div style={{ display: 'flex', fontSize: size, letterSpacing: -1.8, lineHeight: 1.06, marginTop: 18 }}>
            {name}
          </div>
          {business.tagline ? (
            <div style={{ fontSize: 27, color: '#D8DFEC', marginTop: 22, maxWidth: 680, lineHeight: 1.3 }}>
              {business.tagline.length > 110 ? `${business.tagline.slice(0, 109).trimEnd()}…` : business.tagline}
            </div>
          ) : null}
          <div style={{ fontSize: 22, color: '#A9B4CC', marginTop: 'auto' }}>{line}</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts: await cardFonts(), headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' } },
  );
}
