'use client';

// What a trade is made of: the things on both sides, always read from whoever looks ("You give" first), and how it stands.
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeftRight, Banknote, ChevronRight, Package, type LucideIcon } from 'lucide-react';
import type { ListingTrade, TradeItem } from '@pantopus/api';
import { FOCUS } from '@/components/takenCareOf/parts';
import { listingDollars } from '@/lib/listingPrice';
import { firstOf, titleOf } from './trades';

export const MAIN = `inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-[15px] font-semibold text-white transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
export const QUIET = `inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-app-border bg-app-surface px-4 py-2 text-[15px] font-semibold text-app-text transition hover:bg-app-hover disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
export const LEAVE = `inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 py-2 text-[15px] font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:text-red-400 dark:hover:bg-red-950/40 ${FOCUS}`;
export const CARD = 'rounded-xl border border-app-border bg-app-surface';

export function Photo({ src, size = 48 }: { src?: string | null; size?: number }) {
  const box = { width: size, height: size };
  return src
    ? <Image src={src} alt="" width={size} height={size} sizes={`${size}px`} quality={75} style={box} className="shrink-0 rounded-lg object-cover" />
    : <span style={box} className="flex shrink-0 items-center justify-center rounded-lg bg-app-surface-sunken"><Package aria-hidden className="h-5 w-5 text-app-text-muted" /></span>;
}

const priceOf = (item: { is_free?: boolean; price?: number | null }, before: string) => (item.is_free ? 'Free' : item.price ? `${before} ${listingDollars(item.price)}` : null);
export { priceOf };

function Thing({ item, line, href }: { item: TradeItem; line: string | null; href?: string }) {
  const inside = (
    <>
      <Photo src={item.media_url} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-semibold text-app-text">{titleOf(item)}</span>
        {line ? <span className="block text-[14px] leading-5 text-app-text-secondary">{line}</span> : null}
      </span>
      {href ? <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-app-text-muted" /> : null}
    </>
  );
  const row = 'flex items-center gap-3';
  return href ? <Link href={href} className={`${row} rounded-lg transition hover:bg-app-hover ${FOCUS}`}>{inside}</Link> : <div className={row}>{inside}</div>;
}

/** Both sides. `open`: the things that somebody else gives lead to their own pages. */
export function Sides({ trade, open = false }: { trade: ListingTrade; open?: boolean }) {
  const done = trade.status === 'completed';
  const mine = trade.side === 'proposer';
  const name = firstOf(trade);
  const line = (item: TradeItem, link: boolean) => (done ? 'Marked sold' : [priceOf(item, 'Asking'), link ? 'See photos and details' : null].filter(Boolean).join(' · ') || null);
  const target = <Thing item={trade.target_listing} line={line(trade.target_listing, false)} />;
  const offered = (
    <>
      {trade.offered_listings.map((item) => {
        const link = open && !mine && !!item.title;
        return <Thing key={item.id} item={item} line={line(item, link)} href={link ? `/app/marketplace/${item.id}` : undefined} />;
      })}
      {trade.cash_supplement > 0 ? (
        <div className="flex items-center gap-3" data-testid="trade.money">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400"><Banknote aria-hidden className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-app-text">{listingDollars(trade.cash_supplement)}</span>
            <span className="block text-[14px] leading-5 text-app-text-secondary">
              {done ? 'Settled between you two' : mine ? `You give it to ${name} when you meet. It doesn’t go through Pantopus.` : `${name} gives it to you when you meet. It doesn’t go through Pantopus.`}
            </span>
          </span>
        </div>
      ) : null}
    </>
  );
  const heading = 'text-[13px] font-semibold uppercase tracking-wide text-app-text-secondary';
  return (
    <div className="space-y-3" data-testid="trade.sides">
      <section className="space-y-3"><h3 className={heading}>{done ? 'You gave' : 'You give'}</h3>{mine ? offered : target}</section>
      <div aria-hidden className="flex items-center gap-3 text-app-text-secondary"><span className="h-px flex-1 bg-app-border" /><ArrowLeftRight className="h-4 w-4" /><span className="h-px flex-1 bg-app-border" /></div>
      <section className="space-y-3"><h3 className={heading}>{done ? 'You got' : 'You get'}</h3>{mine ? target : offered}</section>
    </div>
  );
}

const TONE = {
  info: 'bg-primary-50 text-primary-600 dark:bg-primary-950/40 dark:text-primary-300', good: 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400',
  warn: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300', over: 'bg-app-surface-sunken text-app-text-secondary',
};
export function Standing({ icon: Icon, title, line, tone = 'info' }: { icon: LucideIcon; title: string; line: ReactNode; tone?: keyof typeof TONE }) {
  return (
    <div className="flex items-start gap-3">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${TONE[tone]}`}><Icon aria-hidden className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <h2 className="break-words text-[17px] font-bold leading-6 text-app-text">{title}</h2>
        <p className="mt-0.5 break-words text-[14px] leading-5 text-app-text-secondary">{line}</p>
      </div>
    </div>
  );
}

export function Hint({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return <p className="flex items-start gap-2.5 text-[14px] leading-5 text-app-text-secondary"><Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /><span className="min-w-0">{children}</span></p>;
}
