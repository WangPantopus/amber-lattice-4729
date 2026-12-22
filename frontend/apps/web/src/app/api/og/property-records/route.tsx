// ============================================================
// /api/og/property-records?state=<slug>[&county=<slug>[&city=<slug>]]
//
// Dynamic 1200x630 share card for state, county and city property-record pages.
// Every slug is validated against the backend's county-guide API (never raw query text),
// so unknown slugs return 404 and every printed figure is real and sourced.
// ============================================================

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { cityPage, countyPage, dollars, statePage } from '@/app/(site)/property-records/_lib/guide';
import { cardFonts } from '../_font';
import { markDataUri } from '../_mark';

const SLUG = /^[a-z0-9-]{1,80}$/;

function cleanSlug(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  return SLUG.test(trimmed) ? trimmed : null;
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const stateSlug = cleanSlug(sp.get('state'));
  const countySlug = cleanSlug(sp.get('county'));
  const citySlug = cleanSlug(sp.get('city'));
  if (!stateSlug) return new Response('Not found', { status: 404 });

  let eyebrow = 'Property records';
  let heading = '';
  let line = '';

  try {
    if (countySlug && citySlug) {
      const page = await cityPage(stateSlug, countySlug, citySlug);
      if (!page) return new Response('Not found', { status: 404 });
      eyebrow = `Property records · ${page.county.name}, ${page.state.abbr}`;
      heading = `${page.city.name}, ${page.state.abbr}`;
      const facts: string[] = ['Permits & zoning offices'];
      if (page.homes?.median_value) facts.push(`Median home ${dollars(page.homes.median_value)}`);
      facts.push('Free U.S. address lookup');
      line = facts.join(' · ');
    } else if (countySlug) {
      const page = await countyPage(stateSlug, countySlug);
      if (!page) return new Response('Not found', { status: 404 });
      const onePlace = page.county.name === page.state.name;
      eyebrow = `Property records · ${page.state.name}`;
      heading = onePlace ? page.county.name : `${page.county.name}, ${page.state.abbr}`;
      const facts: string[] = [];
      if (page.homes?.median_value) facts.push(`Median home ${dollars(page.homes.median_value)}`);
      if (page.radon?.zone) facts.push(`EPA Radon Zone ${page.radon.zone}`);
      if (page.offices.rows.length) facts.push('Official county offices');
      if (!facts.length) facts.push('Official offices & federal hazard ratings');
      line = facts.join(' · ');
    } else {
      const page = await statePage(stateSlug);
      if (!page) return new Response('Not found', { status: 404 });
      eyebrow = 'Property records by state';
      heading = page.state.name;
      const count = page.counties.length;
      line = `${count.toLocaleString('en-US')} ${count === 1 ? page.state.unit : page.state.units} · Official offices, hazard ratings & free lookup`;
    }
  } catch {
    return new Response('Unavailable', { status: 503 });
  }

  const earth = await readFile(join(process.cwd(), 'public/home/og-earth.jpg'));
  const background = `data:image/jpeg;base64,${earth.toString('base64')}`;
  const size = heading.length > 20 ? 62 : 78;

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', fontFamily: 'Helvetica, Arial, sans-serif' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={background} width={1200} height={630} alt="" style={{ position: 'absolute', top: 0, left: 0 }} />
        <div style={{ display: 'flex', flexDirection: 'column', padding: 64, color: '#F4F1E8', maxWidth: 640 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={markDataUri(44)} width={44} height={44} alt="" />
            <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: -0.6 }}>Pantopus</div>
          </div>
          <div style={{ fontSize: 21, letterSpacing: 3.2, textTransform: 'uppercase', color: '#FFC867', marginTop: 48 }}>
            {eyebrow}
          </div>
          <div style={{ display: 'flex', fontSize: size, letterSpacing: -1.8, lineHeight: 1.06, marginTop: 18 }}>
            {heading}
          </div>
          {line ? (
            <div style={{ fontSize: 27, color: '#C9CEE2', marginTop: 26, maxWidth: 560, lineHeight: 1.35 }}>
              {line}
            </div>
          ) : null}
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts: await cardFonts(), headers: { 'Cache-Control': 'public, max-age=86400, s-maxage=604800' } },
  );
}
