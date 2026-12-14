// ============================================================
// /api/og/plan?id=<planId>[&open=<token>|&invite=<token>]
// Dynamic 1200x630 OpenGraph preview card for shared Plans and /plan-link invites.
//
// Privacy invariants:
// - Never reads a guest's personal HttpOnly cookie key.
// - Never prints a person's home street address or exact coordinates.
// - A person's playdate renders only its kind and city (no title, time, or host).
// - A private plan without a live open/invite token renders only that it is private.
// ============================================================

import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { visitorAddress } from '@/lib/server/visitorAddress';
import { lockup, markDataUri } from '../_mark';

export const runtime = 'edge';

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/+$/, '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

type PlanKind =
  | 'watch_party'
  | 'playdate'
  | 'pickup_game'
  | 'walk_coffee'
  | 'study_group'
  | 'food_drinks'
  | 'game_night'
  | 'outdoors'
  | 'something_else';

type PublicPlanPreview = {
  id?: string;
  kind?: PlanKind;
  title?: string;
  starts_at?: string | null;
  time_text?: string | null;
  timezone?: string;
  area?: { label?: string; city?: string | null };
  place_kind?: 'public' | 'home' | 'online';
  host?: { display_name?: string };
  going_count?: number;
  spots_left?: number;
  is_full?: boolean;
  state?: 'upcoming' | 'live' | 'ended' | 'cancelled';
  city?: string | null;
  private?: boolean;
  removed?: boolean;
  occasion?: { key?: string; text?: string } | null;
  business?: { name?: string; verified?: boolean } | null;
  label_text?: string | null;
  place?: { name?: string | null; address?: string | null } | null;
  price?: { cents?: number; currency?: string; per?: string } | null;
  answer?: { can?: boolean } | null;
  invite?: { host_first_name?: string; available?: boolean } | null;
};

const KIND_LABEL: Record<PlanKind, string> = {
  watch_party: 'Watch party',
  playdate: 'Playdate',
  pickup_game: 'Pickup game',
  walk_coffee: 'Walk & coffee',
  study_group: 'Study group',
  food_drinks: 'Food & drinks',
  game_night: 'Game night',
  outdoors: 'Outdoors',
  something_else: 'Plan',
};

type Theme = {
  bg: string;
  cardBg: string;
  accent: string;
  pillBg: string;
  pillFg: string;
  text: string;
  muted: string;
  ctaBg: string;
  ctaFg: string;
  markVariant: 'brand' | 'reverse';
};

function themeFor(kind?: PlanKind, occasionKey?: string): Theme {
  const occ = (occasionKey || '').toLowerCase();
  if (occ.includes('birthday') || occ.includes('celebrat') || occ.includes('party')) {
    return {
      bg: 'linear-gradient(135deg, #fff5f5 0%, #ffe4e6 50%, #fef3c7 100%)',
      cardBg: 'rgba(255, 255, 255, 0.92)',
      accent: '#be123c',
      pillBg: '#ffe4e6',
      pillFg: '#9f1239',
      text: '#1c1917',
      muted: '#57534e',
      ctaBg: '#be123c',
      ctaFg: '#ffffff',
      markVariant: 'brand',
    };
  }
  if (kind === 'food_drinks' || occ.includes('dinner') || occ.includes('potluck') || occ.includes('thanksgiving') || occ.includes('christmas') || occ.includes('holiday')) {
    return {
      bg: 'linear-gradient(135deg, #fdf8f1 0%, #f7ebd9 55%, #efe0c9 100%)',
      cardBg: 'rgba(255, 253, 249, 0.94)',
      accent: '#b45309',
      pillBg: '#fef3c7',
      pillFg: '#92400e',
      text: '#1c1917',
      muted: '#57534e',
      ctaBg: '#b45309',
      ctaFg: '#ffffff',
      markVariant: 'brand',
    };
  }
  if (kind === 'outdoors' || kind === 'walk_coffee' || kind === 'playdate') {
    return {
      bg: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 55%, #ecfeff 100%)',
      cardBg: 'rgba(255, 255, 255, 0.93)',
      accent: '#15803d',
      pillBg: '#dcfce7',
      pillFg: '#166534',
      text: '#14261c',
      muted: '#4b5563',
      ctaBg: '#15803d',
      ctaFg: '#ffffff',
      markVariant: 'brand',
    };
  }
  if (kind === 'watch_party' || kind === 'game_night') {
    return {
      bg: 'linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #1e1b4b 100%)',
      cardBg: 'rgba(30, 41, 59, 0.86)',
      accent: '#38bdf8',
      pillBg: 'rgba(56, 189, 248, 0.18)',
      pillFg: '#bae6fd',
      text: '#f8fafc',
      muted: '#cbd5e1',
      ctaBg: '#0284c7',
      ctaFg: '#ffffff',
      markVariant: 'reverse',
    };
  }
  return {
    bg: 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 55%, #f8fafc 100%)',
    cardBg: 'rgba(255, 255, 255, 0.94)',
    accent: '#0284c7',
    pillBg: '#e0f2fe',
    pillFg: '#075985',
    text: '#0f172a',
    muted: '#475569',
    ctaBg: '#0284c7',
    ctaFg: '#ffffff',
    markVariant: 'brand',
  };
}

function formatWhen(plan: PublicPlanPreview): string | null {
  if (plan.time_text) return plan.time_text;
  if (!plan.starts_at) return null;
  const start = new Date(plan.starts_at);
  if (Number.isNaN(start.getTime())) return null;
  const timeZone = plan.timezone || 'America/Los_Angeles';
  try {
    const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'short', day: 'numeric' }).format(start);
    const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(start);
    return `${day} · ${time}`;
  } catch {
    return null;
  }
}

function safeAreaText(plan: PublicPlanPreview): string | null {
  if (plan.place_kind === 'online' && !plan.business) {
    return plan.area?.city ? `Online · ${plan.area.city}` : 'Online';
  }
  if (plan.business && plan.place?.name) {
    const city = plan.area?.city;
    return city ? `${plan.place.name} · ${city}` : plan.place.name;
  }
  const label = plan.area?.label || '';
  const city = plan.area?.city || plan.city || '';
  if (!label) return city ? `Near ${city}` : null;
  if (!city || label === city || label.endsWith(city)) return label;
  return `${label}, ${city}`;
}

function firstNameOf(name: string | undefined): string {
  return String(name || 'Someone').trim().split(/\s+/)[0] || 'Someone';
}

function clamp(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function headers(): Record<string, string> {
  return {
    'Cache-Control': 'private, max-age=300',
    'X-Robots-Tag': 'noindex, nofollow',
  };
}

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get('id') || '').trim();
  const rawOpen = (req.nextUrl.searchParams.get('open') || '').trim();
  const rawInvite = (req.nextUrl.searchParams.get('invite') || '').trim();
  const open = TOKEN.test(rawOpen) ? rawOpen : null;
  const invite = TOKEN.test(rawInvite) ? rawInvite : null;

  if (!UUID.test(id)) return new Response('Not found', { status: 404, headers: headers() });

  let plan: PublicPlanPreview | null = null;
  try {
    const qs = new URLSearchParams();
    if (open) qs.set('open', open);
    else if (invite) qs.set('invite', invite);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    // As the profile's picture: for whoever fetched it (a link-preview crawler), with the edge secret, so each keeps its
    // own limit, and marked as a picture, so it doesn't count as someone opening the plan.
    const edgeSecret = process.env.EDGE_PROXY_SECRET;
    const address = visitorAddress(req.headers);
    const res = await fetch(`${API_BASE}/api/public/plans/${encodeURIComponent(id)}${query}`, {
      headers: {
        Accept: 'application/json',
        'x-pantopus-share-card': '1',
        ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret, ...(address ? { 'x-forwarded-for': address } : {}) } : {}),
      },
      cache: 'no-store',
    });
    if (res.ok) plan = (await res.json()) as PublicPlanPreview;
  } catch {
    plan = null;
  }

  if (!plan || plan.removed) return new Response('Not found', { status: 404, headers: headers() });

  const brand = lockup(38);
  const isPrivateOnly = plan.private === true && !plan.kind;
  const isPersonPlaydate = plan.kind === 'playdate' && !plan.business;

  if (isPrivateOnly || isPersonPlaydate) {
    const theme = themeFor(isPersonPlaydate ? 'playdate' : undefined);
    const pill = isPersonPlaydate ? 'Playdate' : 'Private plan';
    const headline = isPersonPlaydate
      ? `A playdate${plan.city ? ` near ${plan.city}` : ' nearby'}`
      : 'You’re invited to a private plan';
    const subline = isPersonPlaydate
      ? 'Playdate details stay private in Pantopus. Open in the app to see the time and place.'
      : 'Only the people invited can see this plan. Use your invitation link or open Pantopus.';

    return new ImageResponse(
      (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: 56,
            background: theme.bg,
            color: theme.text,
            fontFamily: 'Helvetica, Arial, sans-serif',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div
              style={{
                display: 'flex',
                background: theme.pillBg,
                color: theme.pillFg,
                fontSize: 22,
                fontWeight: 700,
                padding: '10px 22px',
                borderRadius: 999,
              }}
            >
              {pill}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: brand.gap }}>
              {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
              <img src={markDataUri(brand.markSize, theme.markVariant)} width={brand.markSize} height={brand.markSize} />
              <div style={{ fontSize: brand.wordmarkSize, fontWeight: 800, letterSpacing: '-0.02em', color: theme.text }}>
                Pantopus
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              background: theme.cardBg,
              borderRadius: 28,
              padding: '44px 48px',
              boxShadow: '0 18px 40px rgba(15, 23, 42, 0.08)',
            }}
          >
            <div style={{ fontSize: 54, fontWeight: 800, lineHeight: 1.12, letterSpacing: '-0.02em' }}>
              {headline}
            </div>
            <div style={{ fontSize: 26, color: theme.muted, marginTop: 18, lineHeight: 1.4 }}>
              {subline}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: 22, color: theme.muted, fontWeight: 600 }}>pantopus.com/plans</div>
            <div
              style={{
                display: 'flex',
                background: theme.ctaBg,
                color: theme.ctaFg,
                fontSize: 22,
                fontWeight: 700,
                padding: '12px 26px',
                borderRadius: 14,
              }}
            >
              Open in Pantopus
            </div>
          </div>
        </div>
      ),
      { width: 1200, height: 630, headers: headers() },
    );
  }

  const theme = themeFor(plan.kind, plan.occasion?.key);
  const pill = (plan.business && plan.label_text) || plan.occasion?.text || (plan.kind ? KIND_LABEL[plan.kind] : 'Plan');
  const title = clamp(plan.title || pill, 68);
  const when = formatWhen(plan);
  const where = safeAreaText(plan);
  const hostDisplay = plan.business
    ? plan.business.name || plan.host?.display_name || 'Local business'
    : plan.invite?.available && plan.invite.host_first_name
      ? plan.invite.host_first_name
      : firstNameOf(plan.host?.display_name);
  const going = Math.max(0, Number(plan.going_count) || 0);
  const over = plan.state === 'ended' || plan.state === 'cancelled';
  const ctaText = over
    ? 'See plan details'
    : plan.answer
      ? 'Tap to RSVP · No app needed'
      : 'Tap to see plan';

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 48,
          background: theme.bg,
          color: theme.text,
          fontFamily: 'Helvetica, Arial, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                background: theme.pillBg,
                color: theme.pillFg,
                fontSize: 22,
                fontWeight: 700,
                padding: '10px 22px',
                borderRadius: 999,
              }}
            >
              {pill}
            </div>
            {plan.private ? (
              <div
                style={{
                  display: 'flex',
                  border: `2px solid ${theme.muted}`,
                  color: theme.muted,
                  fontSize: 19,
                  fontWeight: 700,
                  padding: '8px 18px',
                  borderRadius: 999,
                }}
              >
                Invited guests
              </div>
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: brand.gap }}>
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
            <img src={markDataUri(brand.markSize, theme.markVariant)} width={brand.markSize} height={brand.markSize} />
            <div style={{ fontSize: brand.wordmarkSize, fontWeight: 800, letterSpacing: '-0.02em', color: theme.text }}>
              Pantopus
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            background: theme.cardBg,
            borderRadius: 28,
            padding: '40px 44px',
            boxShadow: '0 20px 48px rgba(15, 23, 42, 0.08)',
          }}
        >
          <div style={{ fontSize: 56, fontWeight: 800, lineHeight: 1.1, letterSpacing: '-0.025em' }}>
            {title}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 24 }}>
            {when ? (
              <div style={{ fontSize: 28, fontWeight: 700, color: theme.accent }}>
                {when}
              </div>
            ) : null}
            {where ? (
              <div style={{ fontSize: 24, fontWeight: 500, color: theme.muted }}>
                {where}
              </div>
            ) : null}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{ display: 'flex', fontSize: 24, fontWeight: 700, color: theme.text }}>
              {`Hosted by ${clamp(hostDisplay, 28)}`}
            </div>
            {going > 0 && !over ? (
              <div
                style={{
                  display: 'flex',
                  background: theme.pillBg,
                  color: theme.pillFg,
                  fontSize: 20,
                  fontWeight: 700,
                  padding: '8px 18px',
                  borderRadius: 999,
                }}
              >
                {`${going} going`}
              </div>
            ) : null}
          </div>
          <div
            style={{
              display: 'flex',
              background: theme.ctaBg,
              color: theme.ctaFg,
              fontSize: 22,
              fontWeight: 700,
              padding: '14px 28px',
              borderRadius: 16,
            }}
          >
            {ctaText}
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: headers() },
  );
}
