'use client';

// A trade with both sides and what a yes does, and the rows it has in a list of offers, below the offers of money.

import Link from 'next/link';
import Image from 'next/image';
import { ArrowRightLeft, Info, Lock, MessageCircle, Undo2 } from 'lucide-react';
import type { listings } from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { Caption, InfoCard } from '@/components/deals/parts';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import TradeSides, { Picture } from './TradeSides';
import { useTradeActions } from './useTrades';
import { cashOf, dayOf, everythingIn, firstOf, nameOf, offeredWords, titleOf, theOf } from './words';

type Trade = listings.ListingTrade;
export const messagePath = (trade: Trade) => `/app/chat/conversation/${trade.other_person?.id ?? trade.other_person?.userId ?? ''}`;
export const canReach = (trade: Trade) => !!(trade.other_person?.id ?? trade.other_person?.userId);

function Person({ trade, size = 40 }: { trade: Trade; size?: number }) {
  const name = nameOf(trade);
  return trade.other_person?.avatarUrl
    ? <Image src={trade.other_person.avatarUrl} alt="" width={size} height={size} sizes={`${size}px`} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
    : <span aria-hidden className="flex shrink-0 items-center justify-center rounded-full bg-primary-100 text-[15px] font-bold text-primary-700" style={{ width: size, height: size }}>{name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>;
}

/** Something in it can't be had now: a yes would be refused. */
export const gone = (trade: Trade) => trade.status === 'proposed' && everythingIn(trade).some((thing) => !thing.available);

export function TradeWhole({ trade, headingId, onChanged, titled }: { trade: Trade; headingId: string; onChanged?: () => void; /** The page's own bar says "Trade offer". */ titled?: boolean }) {
  const { busy, accept, decline } = useTradeActions(onChanged);
  const first = firstOf(trade);
  const missing = gone(trade);
  const state = trade.status === 'accepted' ? 'You two have a trade. Everything here is off sale and kept.'
    : trade.status === 'declined' ? 'This trade was declined.'
      : trade.status === 'completed' ? 'This trade is finished.'
        : trade.status !== 'cancelled' ? '' : trade.ended === 'taken_back' ? `${first} took this offer back.` : trade.ended === 'no_answer' ? 'This offer ended after 7 days without an answer.' : 'This trade was called off.';
  return (
    <div className="space-y-4" data-testid="trade.whole">
      <h2 id={headingId} tabIndex={-1} className={titled ? 'sr-only' : 'pr-10 text-[21px] font-bold leading-7 text-app-text outline-none'}>Trade offer</h2>
      <div className="flex items-center gap-3">
        <Person trade={trade} />
        <span className="min-w-0">
          <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{nameOf(trade)}</span>
          <span className="block text-[14px] leading-5 text-app-text-secondary">{formatTimeAgo(trade.created_at)}{trade.other_person?.handle ? <> · <Link href={`/${encodeURIComponent(trade.other_person.handle)}`} className={`text-primary-600 hover:underline ${FOCUS}`}>See their profile</Link></> : null}</span>
        </span>
      </div>
      <div className="rounded-xl border border-app-border bg-app-surface p-3"><TradeSides trade={trade} open />
        {trade.message ? <blockquote className="mt-2 whitespace-pre-line break-words rounded-lg bg-app-surface-sunken p-3 text-[15px] leading-6 text-app-text">“{trade.message}”</blockquote> : null}
      </div>
      {trade.status === 'proposed' && canReach(trade) ? <Link href={messagePath(trade)} className={`w-full ${TEXT_BUTTON}`} data-testid="trade.ask">Ask {first} a question</Link> : null}
      {state ? <InfoCard tone="plain" title={state} status /> : null}
      {missing ? <InfoCard tone="warn" title="This can’t be accepted any more" line={`Something in this trade isn’t available now.${trade.side === 'owner' && trade.target_listing.available ? ` Your ${titleOf(trade.target_listing)} is still on sale.` : ''}`} status testId="trade.gone" /> : null}
      {trade.can.includes('accept') && !missing ? (
        <div className="space-y-2 rounded-xl border border-app-border bg-app-surface p-4">
          <h3 className="text-[16px] font-bold text-app-text">If you accept</h3>
          {([[Lock, 'Everything in this trade comes off sale and is kept for it.'], [MessageCircle, 'You two agree in a message where and when to meet.'], [Undo2, 'Either of you can still call it off.'], [Info, 'Look everything over before you swap. Pantopus doesn’t check it and can’t get it back for you.']] as const).map(([Icon, line]) => (
            <p key={line} className="flex gap-2.5 text-[14px] leading-5 text-app-text-secondary"><Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />{line}</p>
          ))}
        </div>
      ) : null}
      {trade.status === 'proposed' || trade.status === 'accepted' ? (
        <div className="flex flex-wrap gap-2 [&>*]:flex-1">
          {trade.can.includes('decline') ? <button type="button" onClick={() => { void decline(trade); }} disabled={busy === trade.id} className={`min-h-[48px] ${QUIET_BUTTON}`} data-testid="trade.decline">Decline</button> : null}
          {trade.status === 'accepted' && canReach(trade) ? <Link href={messagePath(trade)} className={`min-h-[48px] ${QUIET_BUTTON}`} data-testid="trade.ask">Message {first}</Link> : null}
          {trade.can.includes('accept') ? <button type="button" onClick={() => { void accept(trade); }} disabled={missing || busy === trade.id} className={`min-h-[48px] ${FILLED_BUTTON}`} data-testid="trade.accept">{busy === trade.id ? 'Accepting…' : 'Accept trade'}</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function Chip() {
  return <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-50 px-2.5 py-1 text-[13px] font-bold text-primary-700"><ArrowRightLeft aria-hidden className="h-3.5 w-3.5" />Trade</span>;
}

function Row({ trade, open, keptFor, onOpen, onChanged }: { trade: Trade; open: boolean; /** The first name of who it is kept for by another trade. */ keptFor?: string; onOpen: () => void; onChanged?: () => void }) {
  const { busy, decline } = useTradeActions(onChanged);
  const kept = trade.status === 'accepted';
  const target = trade.target_listing;
  const blocked = !kept && !target.available;
  return (
    <li className={`space-y-3 rounded-xl border-2 p-3 ${open ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface'}`} data-testid="trade.row">
      <div className="flex items-center gap-3">
        <Person trade={trade} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold leading-5 text-app-text">{nameOf(trade)}</span>
          <span className="block text-[13px] leading-5 text-app-text-secondary">{kept && trade.responded_at ? `Accepted ${dayOf(trade.responded_at)}` : formatTimeAgo(trade.created_at)}</span>
        </span>
        <Chip />
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-hidden>
        {trade.offered_listings.slice(0, 3).map((thing) => <Picture key={thing.id} thing={thing} size={40} />)}
        {trade.cash_supplement > 0 ? <span className="rounded-full bg-green-50 px-2.5 py-1 text-[13px] font-bold text-green-700">+ {cashOf(trade.cash_supplement)}</span> : null}
        <ArrowRightLeft className="h-4 w-4 text-app-text-muted" />
        <Picture thing={target} size={40} />
      </div>
      <p className="break-words text-[14px] leading-5 text-app-text-secondary"><span className="font-semibold text-app-text">{offeredWords(trade)}</span> for your {titleOf(target)}</p>
      {trade.message && !blocked ? <p className="line-clamp-3 break-words text-[14px] leading-5 text-app-text">“{trade.message}”</p> : null}
      {blocked ? <p className="text-[14px] leading-5 text-app-warning">You can’t accept this while {theOf(target)} {keptFor ? `is kept for ${keptFor}` : 'isn’t on sale'}.</p> : null}
      <div className="flex gap-2 [&>*]:flex-1">
        {!kept && trade.can.includes('decline') ? <button type="button" onClick={() => { void decline(trade); }} disabled={busy === trade.id} className={QUIET_BUTTON} data-testid="trade.rowDecline">Decline</button> : null}
        {!blocked ? <button type="button" onClick={onOpen} className={kept ? QUIET_BUTTON : FILLED_BUTTON} data-testid="trade.look">{kept ? 'See this trade' : 'Look at it'}</button> : null}
      </div>
    </li>
  );
}

/** The trades offered for my item that still wait or stand: the accepted one first, then the newest. */
export const rowsOf = (trades: Trade[] | undefined, listingId: string) => (trades ?? [])
  .filter((trade) => trade.side === 'owner' && trade.target_listing.id === listingId && (trade.status === 'proposed' || trade.status === 'accepted'))
  .sort((a, b) => Number(b.status === 'accepted') - Number(a.status === 'accepted'));

export function TradeRows({ trades, openId, onOpen, onChanged }: { trades: Trade[]; openId?: string | null; onOpen: (trade: Trade) => void; onChanged?: () => void }) {
  if (!trades.length) return null;
  const kept = trades.filter((trade) => trade.status === 'accepted');
  const waiting = trades.filter((trade) => trade.status !== 'accepted');
  const list = (rows: Trade[]) => <ul className="space-y-3">{rows.map((trade) => <Row key={trade.id} trade={trade} open={openId === trade.id} keptFor={kept[0] ? firstOf(kept[0]) : undefined} onOpen={() => onOpen(trade)} onChanged={onChanged} />)}</ul>;
  return (
    <section aria-label="Trades" className="space-y-2.5" data-testid="trade.rows">
      {kept.length ? <><Caption>Kept for</Caption>{list(kept)}</> : null}
      {waiting.length ? <>{kept.length ? <Caption>Still waiting for your answer</Caption> : null}{list(waiting)}</> : null}
    </section>
  );
}
