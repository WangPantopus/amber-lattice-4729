// @ts-nocheck
'use client';

/**
 * PublicBlockRenderer — renders blocks in the public-facing business profile.
 * Higher fidelity than the builder preview — this is what visitors see.
 */

import React from 'react';
import Image from 'next/image';
import { formatHoursInterval } from './public/hoursText';
import HolidayHours, { type SpecialDay } from './public/HolidayHours';
import { streetLine } from './shared/streetLine';
import MapsButton from '@/components/map/MapsMenu';
import type { MapsPlace } from '@/lib/mapsApps';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { ServiceAction, businessBookPath } from './public/AskForQuote';
import SaveProductButton from '@/components/saved/SaveProduct';
import OrderButton from '@/components/storefront/OrderButton';
import OnlyAt from './shared/OnlyAt';
import { useStorefront } from '@/components/storefront/Storefront';
import type { InquirySource } from '@pantopus/api';

interface BlockData {
  id?: string;
  block_type: string;
  data: Record<string, any>;
  settings?: Record<string, any>;
  location_id?: string;
}

interface BusinessContext {
  locations: Record<string, any>[];
  hours: Record<string, any>[];
  /** Holidays in the next 30 days (absent from an older server). */
  specialHours?: SpecialDay[];
  catalog: Record<string, any>[];
  business: Record<string, any> | null;
  profile: Record<string, any> | null;
  onContact?: () => void | Promise<void>;
  /** Sends the contact form's message into the inquiry chat; true once it is sent. */
  onSendMessage?: (text: string) => Promise<boolean>;
  canContact?: boolean;
  /** On the live page only (the page editor's preview has no buttons that do things). */
  signedIn?: boolean;
  canAskQuote?: boolean;
  /** This viewer's own answer, for a tap that comes before it is in. */
  confirmCanAsk?: () => Promise<boolean>;
  /** Where a conversation started from this page came from (Wave F). */
  getInquirySource?: () => InquirySource;
}

/**
 * Block types with nothing to show visitors yet: the public page gets no team members or posts, and a
 * gallery can't hold photos (the editor has no uploader). Visitors see nothing rather than a placeholder,
 * and the page editor no longer offers them.
 */
export const BLOCKS_NOT_SHOWN_TO_VISITORS = new Set(['gallery', 'team', 'posts_feed']);

export function PublicBlock({ block, ctx }: { block: BlockData; ctx: BusinessContext }) {
  if (BLOCKS_NOT_SHOWN_TO_VISITORS.has(block.block_type)) return null;
  const d = block.data || {};

  switch (block.block_type) {
    case 'hero':
      return <PublicHero data={d} business={ctx.business} ctx={ctx} />;
    case 'text':
      return <PublicText data={d} />;
    case 'catalog_grid':
      return <PublicCatalogGrid data={d} catalog={ctx.catalog} ctx={ctx} />;
    case 'hours':
      return <PublicHours data={d} locations={ctx.locations} hours={ctx.hours} specialHours={ctx.specialHours || []} />;
    case 'locations_map':
      return <PublicLocationsMap data={d} locations={ctx.locations} />;
    case 'cta':
      return <PublicCta data={d} ctx={ctx} />;
    case 'faq':
      return <PublicFaq data={d} />;
    case 'reviews':
      return <PublicReviews data={d} business={ctx.business} />;
    case 'stats':
      return <PublicStats data={d} />;
    case 'contact_form':
      return (
        <PublicContactForm
          data={d}
          onContact={ctx.onContact}
          onSendMessage={ctx.onSendMessage}
          canContact={ctx.canContact}
        />
      );
    case 'divider':
      return <hr className="my-6 border-app-border" />;
    case 'embed':
      return <PublicEmbed data={d} />;
    default:
      return null; // Unknown blocks are hidden on public pages
  }
}


// ─── Button actions ───────────────────────────

// An owner-entered link, only if it is a plain http(s) web address (lib/safeHttpUrl.ts).
export { safeHttpUrl };

/**
 * A YouTube or Vimeo video's player address (their privacy-enhanced players), from an owner-entered link.
 * Any other address has no player.
 */
export function videoEmbedUrl(value: unknown): string | null {
  const href = safeHttpUrl(value);
  if (!href) return null;
  const url = new URL(href);
  const host = url.hostname.replace(/^(www|m)\./, '');
  let youtubeId: string | null = null;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    youtubeId = url.pathname === '/watch'
      ? url.searchParams.get('v')
      : url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] ?? null;
  } else if (host === 'youtu.be') {
    youtubeId = url.pathname.split('/')[1] || null;
  }
  if (youtubeId && /^[A-Za-z0-9_-]{11}$/.test(youtubeId)) return `https://www.youtube-nocookie.com/embed/${youtubeId}`;
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const vimeoId = url.pathname.match(/^\/(?:video\/)?(\d+)(?:\/|$)/)?.[1];
    if (vimeoId) return `https://player.vimeo.com/video/${vimeoId}?dnt=1`;
  }
  return null;
}

type CtaTarget = { href: string; external?: boolean; cta?: string } | { maps: MapsPlace } | { onClick: () => void | Promise<void> };

/**
 * Where a hero or CTA-block button goes, from the action picked in the page editor. A button whose target
 * is missing (no public phone, no mappable location, no valid link) isn't shown. Book opens the business's
 * booking page, the one the header's Book opens; while nothing can be booked online it opens the inquiry
 * chat, as Message and any other action do.
 */
function ctaTarget(c: Record<string, any>, ctx: BusinessContext): CtaTarget | null {
  const action = (c?.action as string) || (c?.url ? 'link' : 'message');
  const primary = (ctx.locations || []).find((l) => l.is_primary) || (ctx.locations || [])[0];
  if (action === 'call') {
    const phone = String(ctx.profile?.public_phone || primary?.phone || '').replace(/[^\d+]/g, '');
    return phone ? { href: `tel:${phone}` } : null;
  }
  if (action === 'directions') {
    // A home-based business's public point is deliberately approximate, so it gets no directions.
    const point = primary && !primary.is_home_based ? primary.location : null;
    return point?.latitude != null && point?.longitude != null
      ? { maps: { latitude: Number(point.latitude), longitude: Number(point.longitude), name: ctx.business?.name } }
      : null;
  }
  if (action === 'link') {
    const href = safeHttpUrl(c?.url);
    // A link to a Pantopus page, such as one offer's own, doesn't leave.
    return href ? { href, external: !/^(www\.)?pantopus\.com$/.test(new URL(href).hostname) } : null;
  }
  if (action === 'book') {
    const href = businessBookPath(ctx.catalog as Parameters<typeof businessBookPath>[0]);
    if (href) return { href, cta: 'cta_book' };
  }
  return ctx.onContact ? { onClick: ctx.onContact } : null;
}

function CtaButton({ target, className, children }: { target: CtaTarget; className: string; children: React.ReactNode }) {
  if ('maps' in target) return <MapsButton place={target.maps} className={`${className} text-center`}>{children}</MapsButton>;
  if ('href' in target) {
    return (
      <a
        href={target.href}
        className={`${className} text-center`}
        data-cta={target.cta}
        {...(target.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {children}
        {target.external ? (
          // It leaves Pantopus, whatever the business calls it: where to stands on the button itself.
          <span className="block text-xs font-normal opacity-80 [overflow-wrap:anywhere]">{new URL(target.href).hostname.replace(/^www\./, '')} <span aria-hidden="true">↗</span><span className="sr-only">(opens in a new tab)</span></span>
        ) : null}
      </a>
    );
  }
  return (
    <button type="button" onClick={() => void target.onClick()} className={className} data-cta="cta_message">
      {children}
    </button>
  );
}

const leaves = (target: CtaTarget) => 'href' in target && target.external === true;

/** Under buttons that lead to a site of the business's own: who takes an order or a payment there, and who helps. */
function LeavesNote({ targets, className }: { targets: CtaTarget[]; className: string }) {
  if (!targets.some(leaves)) return null;
  return <p className={`mt-3 text-xs ${className}`}>Buttons with ↗ open another site. What you order or pay for there is with them, and they help you with it. It isn’t in your Pantopus orders.</p>;
}

function actionableCtas(list: unknown, ctx: BusinessContext) {
  return (Array.isArray(list) ? list : [])
    .map((c: Record<string, any>) => ({ c, target: ctaTarget(c, ctx) }))
    .filter((x): x is { c: Record<string, any>; target: CtaTarget } => x.target !== null);
}


// ─── Public Block Components ──────────────────

function PublicHero({ data, business, ctx }: { data: Record<string, any>; business: Record<string, any> | null; ctx: BusinessContext }) {
  const ctas = actionableCtas(data.cta, ctx);
  return (
    <section className="relative rounded-2xl overflow-hidden bg-gradient-to-br from-violet-600 via-purple-600 to-indigo-700 text-white">
      {data.background_file_id && (
        <div className="absolute inset-0 bg-black/40" />
      )}
      <div className="relative z-10 px-8 py-16 md:py-24">
        <h1 className="text-3xl md:text-5xl font-bold leading-tight">
          {(data.headline as string) || (business?.name as string) || 'Welcome'}
        </h1>
        {data.subhead && (
          <p className="mt-3 text-lg md:text-xl text-white/80 max-w-2xl">{data.subhead as string}</p>
        )}
        {ctas.length > 0 && (
          <div className="mt-6 flex flex-wrap gap-3">
            {ctas.map(({ c, target }, i: number) => (
              <CtaButton
                key={i}
                target={target}
                className={`px-5 py-2.5 rounded-lg text-sm font-semibold transition ${
                  i === 0
                    ? 'bg-app-surface text-app-text hover:bg-app-hover'
                    : 'bg-glass/20 text-white hover:bg-glass/30 backdrop-blur-sm'
                }`}
              >
                {(c.label as string) || 'Learn More'}
              </CtaButton>
            ))}
          </div>
        )}
        <LeavesNote targets={ctas.map(({ target }) => target)} className="text-white/80" />
      </div>
    </section>
  );
}

function PublicText({ data }: { data: Record<string, any> }) {
  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-3">{data.heading as string}</h2>
      )}
      <div className="text-app-text-secondary leading-relaxed whitespace-pre-wrap">
        {(data.body as string) || ''}
      </div>
    </section>
  );
}

function PublicCatalogGrid({ data, catalog, ctx }: { data: Record<string, any>; catalog: Record<string, any>[]; ctx: BusinessContext }) {
  // Where people order, what is sold out is read again while the page is open (nothing in the page editor's preview).
  const store = useStorefront();
  let items: Record<string, any>[] = store?.catalog ?? catalog ?? [];
  if (data.filter_kind) {
    items = items.filter((i) => i.kind === data.filter_kind);
  }
  const maxItems = (data.max_items as number) || 8;
  items = items.slice(0, maxItems);

  if (items.length === 0) return null;

  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-4">{data.heading as string}</h2>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((item) => (
          <div key={item.id as string} className="relative rounded-xl border border-app-border bg-app-surface overflow-hidden hover:shadow-md transition">
            <SaveProductButton item={{ id: String(item.id), name: String(item.name) }} />
            {item.image_url && (
              <Image src={item.image_url as string} alt={item.name as string} className="w-full h-36 object-cover" width={400} height={144} sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw" quality={80} />
            )}
            {!item.image_url && (
              <div className="w-full h-24 bg-app-surface-sunken flex items-center justify-center">
                <span className="text-2xl">
                  {item.kind === 'menu_item' ? '🍽️' : item.kind === 'product' ? '📦' : '⚡'}
                </span>
              </div>
            )}
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-app-text">{item.name as string}</h3>
                  {item.description && (
                    <p className="text-xs text-app-text-secondary mt-0.5 line-clamp-2">{item.description as string}</p>
                  )}
                </div>
                {item.price_cents != null && (
                  <span className="text-sm font-bold text-app-text whitespace-nowrap">
                    ${((item.price_cents as number) / 100).toFixed(2)}
                    {item.price_max_cents != null && ` – $${((item.price_max_cents as number) / 100).toFixed(2)}`}
                  </span>
                )}
              </div>
              {Array.isArray(item.tags) && item.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {(item.tags as string[]).slice(0, 3).map((tag: string, i: number) => (
                    <span key={i} className="text-[10px] px-1.5 py-0.5 rounded-full bg-app-surface-sunken text-app-text-secondary">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              <OnlyAt ids={item.sold_at_location_ids} locations={ctx.locations} />
              {ctx.signedIn !== undefined && <OrderButton item={item} />}
              {ctx.signedIn !== undefined && ctx.business?.id && (
                <ServiceAction item={item} businessId={String(ctx.business.id)} signedIn={ctx.signedIn} canAskQuote={Boolean(ctx.canAskQuote)} confirm={ctx.confirmCanAsk} getSource={ctx.getInquirySource} />
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export { formatHoursInterval };

/** Minutes past midnight of an 'HH:MM[:SS]' opening time, or -1 for a row with none, such as a closed day. */
function openingMinutes(time?: string | null): number {
  const m = time ? /^(\d{1,2}):(\d{2})/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

/** By day, then by opening time with a closed row first: the hours reads order by day only. */
export function compareHoursRows(
  a: { day_of_week: number; open_time?: string | null },
  b: { day_of_week: number; open_time?: string | null },
): number {
  return a.day_of_week - b.day_of_week || openingMinutes(a.open_time) - openingMinutes(b.open_time);
}

function PublicHours({ data, locations, hours, specialHours }: { data: Record<string, any>; locations: Record<string, any>[]; hours: Record<string, any>[]; specialHours: SpecialDay[] }) {
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // Group hours by location
  const locationHoursMap: Record<string, Record<string, any>[]> = {};
  for (const h of hours) {
    const locId = h.location_id as string;
    if (!locationHoursMap[locId]) locationHoursMap[locId] = [];
    locationHoursMap[locId].push(h);
  }

  const locsWithHours = locations.filter((l) => locationHoursMap[l.id as string]?.length > 0);
  if (locsWithHours.length === 0 && hours.length === 0) return null;

  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-4">{data.heading as string}</h2>
      )}
      <div className="space-y-4">
        {locsWithHours.map((loc) => {
          const locHours = (locationHoursMap[loc.id as string] || []).sort(compareHoursRows);
          return (
            <div key={loc.id as string} className="rounded-xl border border-app-border bg-app-surface p-5">
              <h3 className="text-sm font-semibold text-app-text mb-3">{loc.label as string}</h3>
              <div className="space-y-1.5">
                {locHours.map((h) => (
                  <div key={h.id as string} className="flex justify-between text-sm">
                    <span className="text-app-text-strong font-medium">{DAY_NAMES[h.day_of_week as number]}</span>
                    <span className={h.is_closed ? 'text-red-500' : 'text-app-text-secondary'}>
                      {h.is_closed ? 'Closed' : formatHoursInterval(h.open_time as string | null, h.close_time as string | null)}
                    </span>
                  </div>
                ))}
              </div>
              <HolidayHours days={specialHours.filter((day) => day.location_id === loc.id)} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PublicLocationsMap({ data, locations }: { data: Record<string, any>; locations: Record<string, any>[] }) {
  if (locations.length === 0) return null;

  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-4">{data.heading as string}</h2>
      )}
      <div className="space-y-3">
        {locations.map((loc) => (
          <div key={loc.id as string} className="rounded-xl border border-app-border bg-app-surface p-5 flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-app-text">{loc.label as string}</span>
                {loc.is_primary && (
                  <span className="text-[10px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2 py-0.5">
                    Primary
                  </span>
                )}
              </div>
              <div className="text-sm text-app-text-secondary mt-0.5">
                {streetLine({ address: loc.address as string | null, address2: loc.address2 as string | null })}
              </div>
              <div className="text-sm text-app-text-secondary">
                {[loc.city, loc.state, loc.zipcode].filter(Boolean).join(', ')}
              </div>
              {loc.phone && (
                <a href={`tel:${loc.phone as string}`} className="text-sm text-violet-600 hover:underline mt-1 inline-block">
                  {loc.phone as string}
                </a>
              )}
            </div>
            {loc.location && !loc.is_home_based && (
              <MapsButton
                place={{ latitude: (loc.location as Record<string, any>).latitude, longitude: (loc.location as Record<string, any>).longitude }}
                className="px-3 py-1.5 rounded-lg border border-app-border text-xs font-medium text-app-text-secondary hover:bg-app-hover transition flex-shrink-0"
              >
                Directions
              </MapsButton>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function PublicCta({ data, ctx }: { data: Record<string, any>; ctx: BusinessContext }) {
  const buttons = actionableCtas(data.buttons, ctx);
  return (
    <section className="py-8 px-8 rounded-2xl bg-gradient-to-r from-violet-50 to-indigo-50 dark:from-violet-950/40 dark:to-indigo-950/40 text-center">
      <h2 className="text-2xl font-bold text-app-text">{(data.heading as string) || 'Get in touch'}</h2>
      {data.subhead && <p className="text-app-text-secondary mt-2 max-w-lg mx-auto">{data.subhead as string}</p>}
      {buttons.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {buttons.map(({ c: b, target }, i: number) => (
            <CtaButton
              key={i}
              target={target}
              className={`px-5 py-2.5 rounded-lg text-sm font-semibold transition ${
                // The filled purple is Pantopus's own "Order" and "Book"; one that leaves never looks like them.
                i === 0 && !leaves(target)
                  ? 'bg-violet-600 text-white hover:bg-violet-700'
                  : 'border border-app-border-strong text-app-text-strong hover:bg-app-surface'
              }`}
            >
              {(b.label as string) || 'Button'}
            </CtaButton>
          ))}
        </div>
      )}
      <LeavesNote targets={buttons.map(({ target }) => target)} className="text-app-text-secondary" />
    </section>
  );
}

function PublicFaq({ data }: { data: Record<string, any> }) {
  const items = (data.items as Record<string, any>[]) || [];
  if (items.length === 0) return null;

  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-4">{data.heading as string}</h2>
      )}
      <div className="space-y-3">
        {items.map((item, i: number) => (
          <details key={i} className="group rounded-xl border border-app-border bg-app-surface">
            <summary className="px-5 py-4 cursor-pointer text-sm font-semibold text-app-text flex items-center justify-between list-none">
              <span>{(item.q as string) || 'Question'}</span>
              <svg className="w-4 h-4 text-app-text-muted group-open:rotate-180 transition" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </summary>
            <div className="px-5 pb-4 text-sm text-app-text-secondary leading-relaxed">
              {(item.a as string) || ''}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function PublicReviews({ data, business }: { data: Record<string, any>; business: Record<string, any> | null }) {
  const rating = (business?.average_rating as number) || 0;
  const count = (business?.review_count as number) || 0;

  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-4">{data.heading as string}</h2>
      )}
      <div className="rounded-xl border border-app-border bg-app-surface p-6">
        <div className="flex items-center gap-4">
          <div className="text-4xl font-bold text-app-text">{rating ? rating.toFixed(1) : '—'}</div>
          <div>
            <div className="text-yellow-500 text-xl">
              {'★'.repeat(Math.round(rating))}{'☆'.repeat(5 - Math.round(rating))}
            </div>
            <div className="text-sm text-app-text-secondary mt-0.5">
              {count > 0 ? `Based on ${count} review${count !== 1 ? 's' : ''}` : 'No reviews yet'}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function PublicStats({ data }: { data: Record<string, any> }) {
  const stats = (data.stats as Record<string, any>[]) || [];
  if (stats.length === 0) return null;

  return (
    <section className="py-8 px-6 rounded-2xl bg-app-surface-raised">
      <div className={`grid gap-6 text-center ${
        stats.length <= 3 ? `grid-cols-${stats.length}` : 'grid-cols-2 md:grid-cols-4'
      }`}>
        {stats.map((s, i: number) => (
          <div key={i}>
            <div className="text-3xl font-bold text-app-text">{s.value as string}</div>
            <div className="text-sm text-app-text-secondary mt-1">{s.label as string}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The typed message goes into the same inquiry chat as the Message button, and the chat, not a form,
 * carries who sent it. A signed-out visitor gets only the log-in button, so nothing typed is lost.
 */
function PublicContactForm({
  data,
  onContact,
  onSendMessage,
  canContact,
}: {
  data: Record<string, any>;
  onContact?: () => void | Promise<void>;
  onSendMessage?: (text: string) => Promise<boolean>;
  canContact?: boolean;
}) {
  const [text, setText] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const messageId = React.useId();
  const message = text.trim();

  const send = async () => {
    if (!canContact) {
      if (onContact) void onContact();
      return;
    }
    if (!onSendMessage || !message || sending) return;
    setSending(true);
    try {
      if (await onSendMessage(message)) setText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="py-6">
      {data.heading && (
        <h2 className="text-2xl font-bold text-app-text mb-4">{data.heading as string}</h2>
      )}
      <div className="rounded-xl border border-app-border bg-app-surface p-6 space-y-4">
        {canContact && (
          <div>
            <label htmlFor={messageId} className="block text-sm font-medium text-app-text-strong mb-1">Message</label>
            <textarea
              id={messageId}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={10000}
              className="w-full rounded-lg border border-app-border px-3 py-2 text-sm resize-none"
              rows={4}
              placeholder="How can we help?"
            />
          </div>
        )}
        <button
          type="button"
          onClick={() => void send()}
          disabled={canContact && (!message || sending)}
          data-cta={canContact ? 'cta_message' : undefined}
          className="px-5 py-2.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {canContact ? (sending ? 'Sending…' : 'Send Message') : 'Sign in to contact'}
        </button>
      </div>
    </section>
  );
}

/** A YouTube or Vimeo video plays in place; any other web address is a link to it. */
function PublicEmbed({ data }: { data: Record<string, any> }) {
  const player = videoEmbedUrl(data.url);
  if (player) {
    return (
      <section className="py-6">
        <div className="rounded-xl overflow-hidden border border-app-border bg-app-surface-sunken aspect-video">
          <iframe
            src={player}
            title="Embedded video"
            className="w-full h-full"
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
      </section>
    );
  }
  const href = safeHttpUrl(data.url);
  if (!href) return null;
  const address = new URL(href);
  return (
    <section className="py-6">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between gap-3 rounded-xl border border-app-border bg-app-surface p-4 text-sm text-violet-600 hover:bg-app-hover transition"
      >
        <span className="break-all">{address.hostname + (address.pathname === '/' ? '' : address.pathname)}</span>
        <span aria-hidden="true">↗</span>
      </a>
    </section>
  );
}
