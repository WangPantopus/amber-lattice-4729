'use client';

/* eslint-disable @next/next/no-img-element */
import type { ReactNode } from 'react';
import { BadgeCheck, Clock, Star } from 'lucide-react';

/** "BO" for "Brass Owl Bakery". */
export function businessInitials(name: string | null | undefined): string {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '·';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

/** The business's logo, or its initials on the coupon's brown. */
export function BusinessMark({ name, logoUrl, initials, size = 38 }: {
  name: string; logoUrl?: string | null; initials?: string | null; size?: number;
}) {
  if (logoUrl) {
    return <img src={logoUrl} alt="" width={size} height={size} className="flex-shrink-0 rounded-[10px] object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <div
      aria-hidden="true"
      className="flex flex-shrink-0 items-center justify-center rounded-[10px] font-extrabold tracking-wide text-white"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.34), background: 'linear-gradient(135deg, #b45309 0%, #78350f 100%)' }}
    >
      {initials || businessInitials(name)}
    </div>
  );
}

export interface CouponTicketProps {
  business: { name: string; logo_url?: string | null; initials?: string | null; verified?: boolean };
  /** "25% OFF" */
  discountLabel: string;
  /** Under the amount: the offer's headline or subline. */
  subline?: string | null;
  /** "0.4 mi · Local offer" */
  meta?: string | null;
  daysLeft?: number | null;
  /** "$8 minimum · 1 per home" */
  terms?: string | null;
  /** The right-hand stub: a QR, a code, or nothing but "Single use". */
  stub?: ReactNode;
  /** A ribbon across the corner: "Saved", "Redeemed". */
  ribbon?: { text: string; tone: 'success' | 'muted' } | null;
  /** The long trust line of the opened coupon ("Verified business"); the short "Verified" otherwise. */
  trustText?: string;
  /** The opened coupon is larger than the composer's preview. */
  size?: 'full' | 'preview';
  /** The campaign's photo (16:9), across the top of the ticket. */
  heroUrl?: string | null;
  /** The page's stars, once it has a review. */
  rating?: { value: number; count: number } | null;
}

/** "4.8 (126)" beside a star: the business page's own average. */
export function RatingText({ rating, className = '' }: { rating: { value: number; count: number }; className?: string }) {
  return (
    <span className={`inline-flex flex-shrink-0 items-center gap-0.5 tabular-nums ${className}`} aria-label={`${rating.value.toFixed(1)} stars from ${rating.count} ${rating.count === 1 ? 'review' : 'reviews'}`}>
      <Star className="h-3 w-3 fill-current" aria-hidden="true" />
      <span aria-hidden="true">{rating.value.toFixed(1)}{rating.count ? ` (${rating.count})` : ''}</span>
    </span>
  );
}

/**
 * The perforated amber coupon (design A17.5): brand and offer on the left, a stub on the right, joined by a dashed
 * perforation with a punched notch at each end. Its colours are the coupon's own in light and dark.
 */
export default function CouponTicket({
  business, discountLabel, subline, meta, daysLeft, terms, stub, ribbon, trustText, size = 'full', heroUrl, rating,
}: CouponTicketProps) {
  const full = size === 'full';
  const urgent = typeof daysLeft === 'number' && daysLeft <= 3;
  return (
    <div
      className="relative overflow-hidden rounded-[18px]"
      style={{ boxShadow: '0 6px 18px rgba(217,119,6,0.18), 0 1px 2px rgba(0,0,0,0.04)', background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)', color: '#451a03' }}
      data-testid="coupon-ticket"
    >
      {ribbon ? (
        <div
          className="absolute right-[-38px] top-[14px] z-[4] rotate-[34deg] px-11 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] text-white shadow"
          style={{ background: ribbon.tone === 'success' ? '#059669' : '#6b7280' }}
        >
          {ribbon.text}
        </div>
      ) : null}
      {heroUrl ? <img src={heroUrl} alt="" className={`block w-full object-cover ${full ? 'aspect-[16/7]' : 'aspect-[16/6]'}`} data-testid="coupon-photo" /> : null}
      <div className={`relative grid ${full ? 'grid-cols-[1fr_128px]' : 'grid-cols-[1fr_104px]'}`}>
        <div className={`relative flex min-w-0 flex-col border-r-[1.5px] border-dashed border-[#f59e0b] ${full ? 'p-4 pb-[18px]' : 'p-3.5'}`}>
          <div className="mb-3 flex items-center gap-1.5">
            {business.verified !== false ? (
              <span className="inline-flex min-w-0 items-center gap-1 rounded-full border border-[#a7f3d0] bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#047857]">
                <BadgeCheck className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                {trustText && trustText !== 'Verified' ? (
                  <><span className="sm:hidden">Verified</span><span className="hidden truncate sm:inline">{trustText}</span></>
                ) : <span className="truncate">Verified</span>}
              </span>
            ) : null}
            <span className="flex-1" />
            {typeof daysLeft === 'number' ? (
              <span
                className="inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                style={{ background: urgent ? '#fef2f2' : '#fff', color: urgent ? '#b91c1c' : '#92400e', border: `1px solid ${urgent ? '#fecaca' : '#fcd34d'}` }}
              >
                <Clock className="h-[11px] w-[11px]" aria-hidden="true" />
                {daysLeft <= 1 ? 'Last day' : `${daysLeft}d left`}
              </span>
            ) : null}
          </div>
          <div className="mb-3 flex items-center gap-2.5">
            <BusinessMark name={business.name} logoUrl={business.logo_url} initials={business.initials} size={full ? 38 : 34} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#111827]">
                <span className="truncate">{business.name}</span>
                {rating ? <RatingText rating={rating} className="text-[11px] font-semibold text-[#92400e]" /> : null}
              </div>
              {meta ? <div className="truncate text-[11px] text-[#78350f]">{meta}</div> : null}
            </div>
          </div>
          <div className={`break-words font-extrabold leading-[0.95] tracking-tight tabular-nums text-[#b45309] ${full ? 'text-[40px] sm:text-[44px]' : 'text-3xl'}`}>
            {discountLabel}
          </div>
          {subline ? <div className={`mt-1.5 font-semibold text-[#78350f] ${full ? 'text-[13px]' : 'text-xs'}`}>{subline}</div> : null}
          {terms ? <div className="mt-2.5 border-t border-amber-300/70 pt-2 text-[11px] text-[#92400e]">{terms}</div> : null}
        </div>
        <div className="flex min-w-0 flex-col items-center justify-center gap-2 bg-white/45 p-3 text-center">
          {stub ?? <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-[#92400e]">Single<br />use</div>}
        </div>
        {/* The punched notches at each end of the perforation take the page's own colour. */}
        {(['top', 'bottom'] as const).map((edge) => (
          <div
            key={edge}
            aria-hidden="true"
            className="absolute h-5 w-5 -translate-x-1/2 rounded-full border border-app-border bg-app-surface"
            style={{ [edge]: -10, left: `calc(100% - ${full ? 128 : 104}px - 0.75px)` }}
          />
        ))}
      </div>
    </div>
  );
}

/** A tiny drawn QR for the composer's preview stub: a picture of one, never a working code. */
export function QrGlyph({ size = 72 }: { size?: number }) {
  return (
    <div className="flex items-center justify-center rounded-lg border border-amber-300 bg-white p-1.5" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 36 36" className="h-full w-full" fill="#111827">
        <rect x="2" y="2" width="10" height="10" rx="1.5" /><rect x="4.5" y="4.5" width="5" height="5" fill="#fff" /><rect x="6" y="6" width="2" height="2" />
        <rect x="24" y="2" width="10" height="10" rx="1.5" /><rect x="26.5" y="4.5" width="5" height="5" fill="#fff" /><rect x="28" y="6" width="2" height="2" />
        <rect x="2" y="24" width="10" height="10" rx="1.5" /><rect x="4.5" y="26.5" width="5" height="5" fill="#fff" /><rect x="6" y="28" width="2" height="2" />
        <rect x="15" y="4" width="3" height="3" /><rect x="19" y="8" width="3" height="3" /><rect x="14" y="14" width="5" height="5" />
        <rect x="21" y="16" width="4" height="3" /><rect x="28" y="15" width="5" height="4" /><rect x="15" y="22" width="4" height="4" />
        <rect x="22" y="23" width="3" height="6" /><rect x="27" y="23" width="6" height="3" /><rect x="28" y="29" width="5" height="4" />
      </svg>
    </div>
  );
}
