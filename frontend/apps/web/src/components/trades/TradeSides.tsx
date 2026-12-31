'use client';

// Both sides of a trade, from the reader: "You give" first, "You get" second. The money is only said, never moved.

import Image from 'next/image';
import Link from 'next/link';
import { ArrowRightLeft, Banknote, ChevronRight, Package } from 'lucide-react';
import type { listings } from '@pantopus/api';
import { Caption } from '@/components/deals/parts';
import { FOCUS } from '@/components/takenCareOf/parts';
import { cashOf, firstOf, mineOf, priceLine, theirsOf, titleOf } from './words';

export function Picture({ thing, size = 48 }: { thing: { media_url?: string | null; title?: string }; size?: number }) {
  return thing.media_url
    ? <Image src={thing.media_url} alt="" width={size} height={size} sizes={`${size}px`} className="shrink-0 rounded-lg object-cover" style={{ width: size, height: size }} />
    : <span aria-hidden className="flex shrink-0 items-center justify-center rounded-lg bg-app-surface-sunken" style={{ width: size, height: size }}><Package className="h-5 w-5 text-app-text-muted" /></span>;
}

function Thing({ thing, theirs, done, own }: { thing: listings.TradeThing; /** It is the other person's: they can be asked about it from its own page. */ theirs: boolean; /** The trade is finished. */ done?: boolean; /** Mine, and its own page opens: it can be put back on sale there. */ own?: boolean }) {
  const body = (
    <>
      <Picture thing={thing} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{titleOf(thing)}</span>
        <span className="block text-[14px] leading-5 text-app-text-secondary">{done && thing.status === 'sold' ? 'Marked sold' : [priceLine(thing), theirs && thing.title ? 'See photos and details' : ''].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
  return (own || theirs) && thing.title
    ? <Link href={`/app/marketplace/${encodeURIComponent(thing.id)}`} className={`flex items-center gap-3 rounded-lg py-1.5 hover:bg-app-hover ${FOCUS}`}>{body}<ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted" /></Link>
    : <div className="flex items-center gap-3 py-1.5">{body}</div>;
}

function Money({ dollars, line }: { dollars: number; line: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-green-50"><Banknote className="h-5 w-5 text-green-700" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold leading-6 text-app-text">{cashOf(dollars)}</span>
        <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{line}</span>
      </span>
    </div>
  );
}

export default function TradeSides({ trade, done, onPage, open }: { trade: listings.ListingTrade; /** Finished: what each gave and got. */ done?: boolean; /** The whole view: the other one's things open their pages. */ open?: boolean; /** Ended by itself: my own things open their pages, but for the one this page is about. */ onPage?: string }) {
  const first = firstOf(trade);
  const cash = trade.cash_supplement;
  const settled = 'Settled between you two';
  return (
    <div data-testid="trade.sides">
      <Caption>{done ? 'You gave' : 'You give'}</Caption>
      {mineOf(trade).map((thing) => <Thing key={thing.id} thing={thing} theirs={false} done={done} own={!!onPage && thing.id !== onPage} />)}
      {trade.side === 'proposer' && cash > 0 ? <Money dollars={cash} line={done ? settled : `You give it to ${first} when you meet. It doesn’t go through Pantopus.`} /> : null}
      <div aria-hidden className="my-1 flex items-center gap-2 text-app-text-muted"><span className="h-px flex-1 bg-app-border" /><ArrowRightLeft className="h-4 w-4" /><span className="h-px flex-1 bg-app-border" /></div>
      <Caption>{done ? 'You got' : 'You get'}</Caption>
      {theirsOf(trade).map((thing) => <Thing key={thing.id} thing={thing} theirs={!!open && !done} done={done} />)}
      {trade.side === 'owner' && cash > 0 ? <Money dollars={cash} line={done ? settled : `${first} gives it to you when you meet. It doesn’t go through Pantopus.`} /> : null}
    </div>
  );
}
