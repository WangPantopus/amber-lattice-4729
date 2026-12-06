// ============================================================
// /api/og/news — the share pictures of the local news pages (Around you Magazine, founder 2026-12-02), 1200x630:
//   ?story=<state>/<city>/<slug>  a story: its topic, its headline in the editorial serif, its place and
//                                 "Pantopus Brief · N sources", validated against the public story answer;
//   ?hub=<state>/<city>           a place's news page, validated against the public place answer;
//   (nothing)                     /news itself.
// An address the server doesn't answer for is a 404, so no other words can be drawn.
//
// A query, not a path segment: next.config.js rewrites /api/:path* to the backend before Next tries a dynamic route.
//
// The words are drawn in Newsreader, the homepage's serif. It ships as WOFF2, which the card renderer can't read, so
// the two files beside this one are static TrueType cuts made from the repo's own newsreader-latin.woff2 (Display
// Bold at 72 pt for the headline, Text Medium at 18 pt for the rest), under the same SIL Open Font License
// (src/app/_components/fonts/Newsreader-OFL.txt; the notice is in each file's name table too). They carry no kerning:
// the renderer places words from per-word measures but draws each line as one kerned run, which left uneven gaps
// between words (",  WA"). If they can't be read, the card draws in the renderer's default face.
// ============================================================

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import {
  STATEWIDE, fetchNewsHub, fetchNewsSitemap, fetchNewsStory, hubTitle, isNewsSlug, newsState, stateCodesOf,
} from '@/lib/site/news';
import { markDataUri } from '../_mark';

// Literals, not tokens: the renderer resolves no CSS variables. The reader's Warm Sepia paper.
const PAPER = '#FAF6EE';
const INK = '#231D15';
const INK_SECONDARY = '#5A4E3F';
const RULE = '#E2D6C0';
const PRIMARY = '#0369A1';
const AMBER = '#9A4809';

const PIN = `data:image/svg+xml;base64,${btoa(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 30" width="24" height="30"><path d="M12 1C6.5 1 2 5.3 2 10.7 2 18 12 29 12 29s10-11 10-18.3C22 5.3 17.5 1 12 1z" fill="${INK_SECONDARY}"/><circle cx="12" cy="10.8" r="3.8" fill="${PAPER}"/></svg>`,
)}`;

const WHITE_PIN = `data:image/svg+xml;base64,${btoa(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 30" width="24" height="30"><path d="M12 1C6.5 1 2 5.3 2 10.7 2 18 12 29 12 29s10-11 10-18.3C22 5.3 17.5 1 12 1z" fill="#E2E8F0"/><circle cx="12" cy="10.8" r="3.8" fill="#0B1624"/></svg>`,
)}`;

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_PHOTO_HOPS = 3;
const PRIVATE_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home|corp))$/i;

/** A public https address by name: never a bare IP (v4 or v6), a single-label host or a private name. */
function publicPhotoUrl(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const host = parsed.hostname;
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (!host.includes('.') || host.includes(':') || host.startsWith('[') || /^[\d.]+$/.test(host) || /^0x/i.test(host)) return null;
  return PRIVATE_HOST.test(host) ? null : parsed;
}

/** The answer's bytes, or null once they pass `limit` (the read stops there; nothing larger is ever held). */
async function readCapped(res: Response, limit: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Loads a public-domain / open-license story photo as a data URI for photo-backed OG cards (never called for
 * commercial_brief stories so copyrighted commercial outlet photos are never copied or re-hosted). The address comes
 * from an outlet's feed, so it is treated as untrusted: each redirect is followed by hand and checked like the first
 * address, and the read stops at the size limit.
 */
async function fetchLicensedOgPhoto(rawUrl: string | null | undefined): Promise<string | null> {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const first = publicPhotoUrl(rawUrl);
  if (!first) return null;
  let target: URL = first;
  try {
    const signal = AbortSignal.timeout(2500);
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_PHOTO_HOPS; hop += 1) {
      const answer: Response = await fetch(target.href, {
        redirect: 'manual', signal, headers: { Accept: 'image/jpeg,image/png' },
      });
      if (answer.status < 300 || answer.status >= 400) {
        res = answer;
        break;
      }
      const next: string | null = answer.headers.get('location');
      await answer.body?.cancel().catch(() => {});
      const following: URL | null = next ? publicPhotoUrl(new URL(next, target).href) : null;
      if (!following) return null;
      target = following;
    }
    if (!res || !res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type !== 'image/jpeg' && type !== 'image/png') {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const buf = await readCapped(res, MAX_PHOTO_BYTES);
    if (!buf || !buf.length) return null;
    const isJpeg = type === 'image/jpeg' && buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
    const isPng = type === 'image/png' && buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (!isJpeg && !isPng) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

type FontSpec = { name: string; data: Buffer; weight: 500 | 700; style: 'normal' };
let fontsRead: Promise<FontSpec[] | null> | null = null;

/** The two Newsreader cuts, read once per server; null when they can't be read. */
function newsreader(): Promise<FontSpec[] | null> {
  fontsRead ??= Promise.all([
    readFile(join(process.cwd(), 'src/app/api/og/news/newsreader-display-bold.ttf')),
    readFile(join(process.cwd(), 'src/app/api/og/news/newsreader-text-medium.ttf')),
  ])
    .then(([display, text]): FontSpec[] => [
      { name: 'Newsreader Display', data: display, weight: 700, style: 'normal' },
      { name: 'Newsreader Text', data: text, weight: 500, style: 'normal' },
    ])
    .catch(() => null);
  return fontsRead;
}

interface Card {
  eyebrow: string;
  tone: string;
  heading: string;
  /** The place under a story (with its pin), else the site's address. */
  place: string | null;
  line: string;
  /** Public-domain / open-license photo data URI when available; never set for commercial_brief. */
  photoDataUri?: string | null;
  photoCredit?: string | null;
}

/** "wa/vancouver/<slug>": the address's parts, each checked; null for anything else. */
function partsOf(value: string | null, count: 2 | 3): string[] | null {
  if (!value) return null;
  const parts = value.trim().toLowerCase().replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length !== count || !newsState(parts[0])) return null;
  return parts.slice(1).every(isNewsSlug) ? parts : null;
}

const notFound = () => new Response('Not found', { status: 404 });

/** The picture's shape: the share card (1.91:1), or the 16:9, 4:3 and 1:1 that Google asks for with an article. */
const RATIOS: Record<string, { width: number; height: number }> = {
  card: { width: 1200, height: 630 },
  '16x9': { width: 1200, height: 675 },
  '4x3': { width: 1200, height: 900 },
  '1x1': { width: 1200, height: 1200 },
};
const KNOWN = new Set(['story', 'hub', 'state', 'ratio']);

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  // Anything but the known questions is no picture of ours (and never cached as one).
  if ([...query.keys()].some((key) => !KNOWN.has(key))) return notFound();
  const shape = RATIOS[query.get('ratio') ?? 'card'];
  if (!shape) return notFound();
  const storyKey = query.get('story');
  const hubKey = query.get('hub');
  const stateKey = query.get('state');
  let card: Card;
  let cache = 'public, max-age=86400, s-maxage=604800';
  try {
    if (storyKey !== null) {
      const parts = partsOf(storyKey, 3);
      if (!parts) return notFound();
      const data = await fetchNewsStory(parts[0], parts[1], parts[2]);
      if (!data) return notFound();
      const { story } = data;
      const mayCompositePhoto = story.rights_tier === 'civic_full' || story.rights_tier === 'open_license' || story.rights_tier === 'partner_full';
      const candidatePhoto = mayCompositePhoto
        ? (story.thumbnail?.url ?? (story.hero.kind === 'licensed_media' ? story.hero.items[0]?.url : null) ?? null)
        : null;
      const photoCredit = mayCompositePhoto
        ? (story.thumbnail?.credit ?? (story.hero.kind === 'licensed_media' ? story.hero.items[0]?.credit : null) ?? null)
        : null;
      const photoDataUri = candidatePhoto ? await fetchLicensedOgPhoto(candidatePhoto) : null;
      card = {
        eyebrow: story.topic_label,
        tone: story.is_sensitive ? AMBER : PRIMARY,
        heading: story.headline,
        place: story.place_label,
        line: `Pantopus Brief · ${story.source_count} ${story.source_count === 1 ? 'source' : 'sources'}`,
        photoDataUri,
        photoCredit,
      };
      // A living story's count of sources can grow: kept an hour by browsers and a day by the CDN.
      cache = 'public, max-age=3600, s-maxage=86400';
    } else if (hubKey !== null) {
      const parts = partsOf(hubKey, 2);
      if (!parts) return notFound();
      const hub = await fetchNewsHub(parts[0], parts[1], null);
      if (!hub) return notFound();
      card = {
        eyebrow: parts[1] === STATEWIDE ? 'Statewide news' : 'Local news',
        tone: PRIMARY,
        heading: hubTitle(parts[1], hub.place_label),
        place: null,
        line: 'Pantopus Briefs · every source linked',
      };
      cache = 'public, max-age=3600, s-maxage=86400';
    } else if (stateKey !== null) {
      const state = newsState(stateKey.trim().toLowerCase());
      if (!state) return notFound();
      const sitemap = await fetchNewsSitemap();
      if (!sitemap) throw new Error('The public news list could not be read');
      const codes = stateCodesOf(sitemap);
      if (!codes?.has(state.code)) return notFound();
      card = {
        eyebrow: 'Local news by state',
        tone: PRIMARY,
        heading: `${state.name} local news`,
        place: null,
        line: 'Pantopus Briefs · every source linked',
      };
      cache = 'public, max-age=3600, s-maxage=86400';
    } else {
      card = {
        eyebrow: 'Local news',
        tone: PRIMARY,
        heading: 'Local news in short, factual briefs',
        place: null,
        line: 'Every source linked · Free',
      };
    }
  } catch {
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const fonts = await newsreader();
  const heading = card.heading.length > 150 ? `${card.heading.slice(0, 149).trimEnd()}…` : card.heading;
  const size = heading.length <= 45 ? 80 : heading.length <= 75 ? 68 : heading.length <= 105 ? 58 : 50;

  if (card.photoDataUri) {
    const photoSize = heading.length <= 45 ? 66 : heading.length <= 75 ? 58 : heading.length <= 105 ? 50 : 44;
    return new ImageResponse(
      (
        <div
          style={{
            position: 'relative',
            width: shape.width,
            height: shape.height,
            display: 'flex',
            background: '#0B1624',
            color: '#FFFFFF',
            fontFamily: 'Newsreader Text',
          }}
        >
          {/* Full-bleed background photo sized explicitly to the canvas (Satori ignores inset inside padded boxes). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={card.photoDataUri}
            alt=""
            width={shape.width}
            height={shape.height}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: shape.width,
              height: shape.height,
              objectFit: 'cover',
            }}
          />
          {/* Editorial dark gradient scrim for crisp WCAG AA contrast over bright photography. */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: shape.width,
              height: shape.height,
              display: 'flex',
              backgroundImage: 'linear-gradient(180deg, rgba(11,22,36,0.58) 0%, rgba(11,22,36,0.18) 34%, rgba(11,22,36,0.84) 70%, rgba(11,22,36,0.96) 100%)',
            }}
          />
          <div
            style={{
              position: 'relative',
              width: shape.width,
              height: shape.height,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              padding: '44px 64px 40px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={markDataUri(44)} width={44} height={44} alt="" />
                <div style={{ display: 'flex', fontFamily: 'Newsreader Display', fontSize: 34, letterSpacing: -0.5, color: '#FFFFFF' }}>
                  Pantopus News
                </div>
              </div>
              <div
                style={{
                  display: 'flex',
                  fontSize: 20,
                  letterSpacing: 2.2,
                  textTransform: 'uppercase',
                  color: '#FFFFFF',
                  background: 'rgba(3, 105, 161, 0.9)',
                  border: '1px solid rgba(255,255,255,0.32)',
                  borderRadius: 999,
                  padding: '7px 18px',
                }}
              >
                {card.eyebrow}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div
                style={{
                  display: 'block',
                  fontFamily: 'Newsreader Display',
                  fontSize: photoSize,
                  lineHeight: 1.08,
                  letterSpacing: -1,
                  color: '#FFFFFF',
                  lineClamp: 3,
                }}
              >
                {heading}
              </div>
              <div style={{ display: 'flex', height: 1, background: 'rgba(255,255,255,0.24)' }} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 24, color: '#E2E8F0' }}>
                {card.place ? (
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={WHITE_PIN} width={20} height={26} alt="" style={{ marginRight: 10 }} />
                    <div style={{ display: 'flex' }}>{card.place}</div>
                  </div>
                ) : (
                  <div style={{ display: 'flex' }}>pantopus.com/news</div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                  <div style={{ display: 'flex' }}>{card.line}</div>
                  {card.photoCredit ? (
                    <div style={{ display: 'flex', fontSize: 18, color: '#CBD5E1' }}>· {card.photoCredit}</div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      ),
      {
        width: shape.width,
        height: shape.height,
        ...(fonts ? { fonts } : {}),
        headers: { 'Cache-Control': cache },
      },
    );
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: PAPER,
          color: INK,
          padding: '52px 72px 48px',
          fontFamily: 'Newsreader Text',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={markDataUri(44)} width={44} height={44} alt="" />
            <div style={{ display: 'flex', fontFamily: 'Newsreader Display', fontSize: 36, letterSpacing: -0.6 }}>Pantopus News</div>
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 21,
              letterSpacing: 2.4,
              textTransform: 'uppercase',
              color: card.tone,
              border: `2px solid ${card.tone}`,
              borderRadius: 999,
              padding: '7px 18px',
            }}
          >
            {card.eyebrow}
          </div>
        </div>
        <div style={{ display: 'flex', height: 3, background: INK, marginTop: 24 }} />
        <div style={{ display: 'flex', flex: 1, alignItems: 'center' }}>
          <div
            style={{
              display: 'block',
              fontFamily: 'Newsreader Display',
              fontSize: size,
              lineHeight: 1.08,
              letterSpacing: -1.2,
              lineClamp: 4,
            }}
          >
            {heading}
          </div>
        </div>
        <div style={{ display: 'flex', height: 1, background: RULE }} />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, fontSize: 27, color: INK_SECONDARY }}>
          {card.place ? (
            <div style={{ display: 'flex', alignItems: 'center' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={PIN} width={22} height={28} alt="" style={{ marginRight: 12 }} />
              <div style={{ display: 'flex' }}>{card.place}</div>
            </div>
          ) : (
            <div style={{ display: 'flex' }}>pantopus.com/news</div>
          )}
          <div style={{ display: 'flex' }}>{card.line}</div>
        </div>
      </div>
    ),
    {
      width: shape.width,
      height: shape.height,
      ...(fonts ? { fonts } : {}),
      headers: { 'Cache-Control': cache },
    },
  );
}
