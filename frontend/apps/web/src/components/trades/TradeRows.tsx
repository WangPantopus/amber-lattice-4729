'use client';

// The trades offered for an item, under its offers of money: the newest first, what waits before what is over.
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeftRight } from 'lucide-react';
import { formatTimeAgo } from '@pantopus/ui-utils';
import type { ListingTrade } from '@pantopus/api';
import { listingDollars } from '@/lib/listingPrice';
import { CARD, Photo } from './parts';
import { offeredLine, titleOf, tradePath, useTrades } from './trades';

export function Person({ trade, line }: { trade: ListingTrade; line: string }) {
  const person = trade.other_person;
  const name = person?.displayName || person?.handle || 'Someone';
  return (
    <span className="flex min-w-0 items-center gap-3">
      {person?.avatarUrl ? <Image src={person.avatarUrl} alt="" width={44} height={44} sizes="44px" quality={75} className="h-11 w-11 shrink-0 rounded-full object-cover" />
        : <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-100 text-[15px] font-bold text-primary-700">{name.charAt(0).toUpperCase()}</span>}
      <span className="min-w-0"><span className="block break-words text-[15px] font-semibold text-app-text">{name}</span><span className="block text-[14px] text-app-text-secondary">{line}</span></span>
    </span>
  );
}

const STANDS: Record<string, string> = { accepted: 'Kept for this trade', declined: 'You said no', completed: 'Traded', cancelled: 'Called off', taken_back: 'Taken back', no_answer: 'Not answered within 7 days', called_off: 'Called off' };

export default function TradeRows({ listingId, on = true, current }: { listingId: string; on?: boolean; current?: string }) {
  const trades = (useTrades(listingId, on).data ?? []).filter((trade) => trade.side === 'owner');
  if (!trades.length) return null;
  const rank = (trade: ListingTrade) => ({ accepted: 0, proposed: 1 }[trade.status as string] ?? 2);
  return (
    <section aria-label="Trades" className="space-y-3" data-testid="trades.list">
      <h2 className="px-1 text-[15px] font-bold text-app-text">Trades</h2>
      <ul className="space-y-3">
        {[...trades].sort((a, b) => rank(a) - rank(b)).map((trade) => (
          <li key={trade.id}>
            <Link href={tradePath(listingId, trade.id)} replace={!!current} aria-current={trade.id === current ? 'page' : undefined}
              className={`block space-y-3 p-4 transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 ${CARD} ${trade.id === current ? 'border-primary-600' : ''}`}>
              <span className="flex flex-wrap items-center justify-between gap-2">
                <Person trade={trade} line={formatTimeAgo(trade.created_at)} />
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2.5 py-1 text-[13px] font-semibold text-primary-700 dark:bg-primary-950/40 dark:text-primary-300"><ArrowLeftRight aria-hidden className="h-3.5 w-3.5" />Trade</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {trade.offered_listings.slice(0, 3).map((item) => <Photo key={item.id} src={item.media_url} size={52} />)}
                {trade.cash_supplement > 0 ? <span className="rounded-full bg-green-50 px-3 py-1.5 text-[14px] font-semibold text-green-700 dark:bg-green-950/40 dark:text-green-400">{`+ ${listingDollars(trade.cash_supplement)}`}</span> : null}
                <ArrowLeftRight aria-hidden className="h-4 w-4 text-app-text-secondary" /><Photo src={trade.target_listing.media_url} size={52} />
              </span>
              <span className="block break-words text-[14px] leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">{offeredLine(trade)}</strong>{` for ${titleOf(trade.target_listing)}`}</span>
              {trade.status === 'proposed' ? <span className="block text-[14px] font-semibold text-primary-600">Look at it</span> : <span className="block text-[14px] font-semibold text-app-text-secondary">{STANDS[trade.ended ?? trade.status]}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
